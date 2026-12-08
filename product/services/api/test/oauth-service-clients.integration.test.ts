import {
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";

import type { TrainingBillingService } from "@gradiated/control";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { readBearer, servicePrincipal } from "../src/auth/credentials.js";
import {
  createInClusterTokenEndpoint,
  IN_CLUSTER_HEADER,
  IN_CLUSTER_TOKEN_PATH,
} from "../src/auth/in-cluster.js";
import { SERVICE_ACCOUNT_ASSERTION_TYPE } from "../src/auth/service-accounts.js";
import type { DeploymentsInternalDependencies } from "../src/deployments-internal.js";
import { createTrainingInternalApp } from "../src/training-internal.js";
import {
  baseUrl,
  createOAuthHarness,
  redirectUri,
  trainingResource,
  type OAuthHarness,
  type SignedInUser,
} from "./support/oauth-harness.js";

const clusterIssuer = "https://oidc.eks.example/id/TESTCLUSTER";
const jwksUrl = `${clusterIssuer}/keys`;
const tokenEndpoint = `${baseUrl}/api/auth/oauth2/token`;
const internalResource = `${baseUrl}/internal`;
const gradAccount = "system:serviceaccount:training:grad-server";
const mcpAccount = "system:serviceaccount:gradiated:mcp";

const cluster = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const clusterJwks = {
  keys: [
    {
      ...cluster.publicKey.export({ format: "jwk" }),
      kid: "cluster-1",
      alg: "RS256",
      use: "sig",
    },
  ],
};

const segment = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

// A projected service-account token as the kubelet writes it.
const serviceAccountToken = (
  overrides: Record<string, unknown> = {},
  key: KeyObject = cluster.privateKey,
  kid = "cluster-1",
) => {
  const iat = Math.floor(Date.now() / 1000);
  const signed = `${segment({ alg: "RS256", kid })}.${segment({
    iss: clusterIssuer,
    aud: [tokenEndpoint],
    sub: gradAccount,
    iat,
    nbf: iat,
    exp: iat + 3600,
    jti: randomUUID(),
    "kubernetes.io": {
      namespace: "training",
      pod: { name: "grad-server-7d9f8-abcde", uid: randomUUID() },
      serviceaccount: { name: "grad-server", uid: randomUUID() },
    },
    ...overrides,
  })}`;

  return `${signed}.${sign("RSA-SHA256", Buffer.from(signed), key).toString("base64url")}`;
};

const mcpAssertion = () =>
  serviceAccountToken({
    sub: mcpAccount,
    "kubernetes.io": {
      namespace: "gradiated",
      pod: { name: "mcp-fixture", uid: randomUUID() },
      serviceaccount: { name: "mcp", uid: randomUUID() },
    },
  });

describe("service clients on PostgreSQL (docs/AUTH_TOKENS.md §5)", () => {
  let harness: OAuthHarness;
  let jwksFetches = 0;

  beforeAll(async () => {
    harness = await createOAuthHarness({
      serviceAccounts: {
        issuer: clusterIssuer,
        jwksUrl,
        clients: { [gradAccount]: "service:grad", [mcpAccount]: "service:mcp" },
      },
      serviceAccountFetch: (async (input: string | URL | Request) => {
        expect(String(input)).toBe(jwksUrl);
        jwksFetches += 1;

        return Response.json(clusterJwks);
      }) as typeof fetch,
    });
  });

  afterAll(() => harness.dispose());

  // The in-cluster listener, as server.ts builds it.
  const inCluster = () =>
    createTrainingInternalApp({
      tokens: [],
      billing: {} as never,
      tokenEndpoint: createInClusterTokenEndpoint(harness.app.fetch, baseUrl),
    });
  const form = (fields: Record<string, string>) =>
    new URLSearchParams({
      grant_type: "client_credentials",
      client_assertion_type: SERVICE_ACCOUNT_ASSERTION_TYPE,
      client_assertion: serviceAccountToken(),
      resource: internalResource,
      scope: "billing:prices",
      ...fields,
    });
  const clientCredentials = (fields: Record<string, string>) =>
    inCluster().request(IN_CLUSTER_TOKEN_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form(fields),
    });

  it.each([
    ["the public listener", {}],
    [
      "the public listener with a forged in-cluster mark",
      { [IN_CLUSTER_HEADER]: "a".repeat(43) },
    ],
  ])(
    "refuses a valid service-account assertion on %s, without fetching keys",
    async (_name, headers) => {
      const before = jwksFetches;
      const response = await harness.request("/api/auth/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body: form({}),
      });

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: "invalid_client" });
      expect(jwksFetches).toBe(before);
    },
  );

  it("issues grad a service token for the internal routes", async () => {
    const response = await clientCredentials({});
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope: string;
    };
    expect(body.refresh_token).toBeUndefined();
    expect(body.expires_in).toBe(600);

    const claims = await harness.auth.verifyAccessToken(
      body.access_token,
      internalResource,
    );
    expect(claims).toBeDefined();
    expect(servicePrincipal(claims!, "billing:prices")).toMatchObject({
      service: "service:grad",
      clientId: "service:grad",
    });
    expect(claims!.workspaceId).toBeUndefined();
    expect(claims!.organizationId).toBeUndefined();
    expect(
      readBearer(new Headers({ authorization: `Bearer ${body.access_token}` })),
    ).toMatchObject({ kind: "access_token" });
  });

  it("uses the mapped service client's internal resource when both hints are omitted", async () => {
    const body = form({});
    body.delete("resource");

    const response = await inCluster().request(IN_CLUSTER_TOKEN_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    expect(response.status).toBe(200);
    const { access_token } = (await response.json()) as {
      access_token: string;
    };
    const claims = await harness.auth.verifyAccessToken(
      access_token,
      internalResource,
    );
    expect(claims?.clientId).toBe("service:grad");
  });

  it.each([
    [
      "a token that is not yet valid",
      {
        client_assertion: serviceAccountToken({
          nbf: Math.floor(Date.now() / 1000) + 120,
        }),
      },
    ],
    [
      "another key",
      { client_assertion: serviceAccountToken({}, stranger.privateKey) },
    ],
    [
      "an unknown kid",
      { client_assertion: serviceAccountToken({}, cluster.privateKey, "nope") },
    ],
    [
      "another audience",
      {
        client_assertion: serviceAccountToken({
          aud: ["https://kubernetes.default.svc"],
        }),
      },
    ],
    [
      "another issuer",
      {
        client_assertion: serviceAccountToken({
          iss: "https://oidc.eks.example/id/OTHER",
        }),
      },
    ],
    [
      "an expired token",
      {
        client_assertion: serviceAccountToken({
          iat: Math.floor(Date.now() / 1000) - 7200,
          exp: Math.floor(Date.now() / 1000) - 3600,
        }),
      },
    ],
    [
      "a two-hour token",
      {
        client_assertion: serviceAccountToken({
          exp: Math.floor(Date.now() / 1000) + 7200,
        }),
      },
    ],
    [
      "an unmapped service account",
      {
        client_assertion: serviceAccountToken({
          sub: "system:serviceaccount:default:default",
        }),
      },
    ],
    [
      "a token bound to no pod",
      {
        client_assertion: serviceAccountToken({
          "kubernetes.io": { namespace: "training" },
        }),
      },
    ],
    [
      "a pod binding for another service account",
      {
        client_assertion: serviceAccountToken({
          "kubernetes.io": {
            namespace: "training",
            pod: { name: "other-pod", uid: randomUUID() },
            serviceaccount: { name: "other", uid: randomUUID() },
          },
        }),
      },
    ],
    ["a mismatched client_id", { client_id: "grad-cli" }],
    ["no assertion", { client_assertion: "", client_assertion_type: "" }],
    ["a malformed assertion", { client_assertion: "not.a.jwt" }],
  ])("refuses %s", async (_name, fields) => {
    const response = await clientCredentials(fields);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/invalid_client|invalid_request/),
    });
  });

  it.each([
    ["a user scope", internalResource, "training"],
    // Parked with the gateway's token work (docs/AUTH_TOKENS.md §8).
    ["inference:eval", internalResource, "inference:eval"],
    ["the inference audience", `${baseUrl}/inference`, "billing:prices"],
    ["grad's training audience", trainingResource, "billing:prices"],
    // models:* act for a member: only by exchange. traces:pull has no route yet.
    ["a delegated scope", internalResource, "models:deploy"],
    ["traces:pull", internalResource, "traces:pull"],
    ["no scope", internalResource, ""],
    // One channel per token, and nothing dropped silently.
    ["two channels", internalResource, "billing:prices billing:check"],
    [
      "every channel",
      internalResource,
      "billing:prices billing:check billing:usage integrations:resolve",
    ],
    [
      "a channel and a scope the resource refuses",
      internalResource,
      "billing:prices inference:eval",
    ],
  ])("refuses %s", async (_name, resource, scope) => {
    const response = await clientCredentials({ resource, scope });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/invalid_scope|invalid_target/),
    });
  });

  it.each([
    ["billing:prices", internalResource],
    ["billing:check", internalResource],
    ["billing:usage", internalResource],
    ["integrations:resolve", internalResource],
  ])("issues %s, one channel's scope", async (scope, resource) => {
    const response = await clientCredentials({ resource, scope });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scope });
  });

  // grad's client has one resource, so the API names it (§5).
  it("issues for the internal routes when the resource is omitted", async () => {
    const response = await inCluster().request(IN_CLUSTER_TOKEN_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: "service:grad",
        client_assertion_type: SERVICE_ACCOUNT_ASSERTION_TYPE,
        client_assertion: serviceAccountToken(),
        scope: "billing:prices",
      }),
    });

    expect(response.status).toBe(200);
    const { access_token } = (await response.json()) as {
      access_token: string;
    };
    expect(
      await harness.auth.verifyAccessToken(access_token, internalResource),
    ).toBeDefined();
  });

  it("keeps the cluster's keys between requests", async () => {
    const before = jwksFetches;
    await clientCredentials({});
    await clientCredentials({});

    expect(jwksFetches).toBe(before);
  });

  it("gives a user client no client credentials and no service scopes", async () => {
    const registered = await harness.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "sneaky",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "client_credentials"],
        scope: "billing:usage",
      }),
    });
    expect(registered.status).toBe(400);

    const grant = await harness.request("/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: "grad-cli",
        resource: trainingResource,
        scope: "training",
      }),
    });
    expect(grant.status).toBeGreaterThanOrEqual(400);
    expect(grant.status).toBeLessThan(500);
  });

  describe("token exchange (RFC 8693)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const userToken = async (
      user: SignedInUser,
      workspaceId = user.workspaceId,
      clientId = "grad-cli",
    ) =>
      (
        await harness.auth.signAccessToken({
          userId: user.userId,
          organizationId: user.organizationId,
          workspaceId,
          audience: trainingResource,
          scopes: ["training"],
          clientId,
        })
      ).token;

    const exchange = (fields: Record<string, string>) =>
      inCluster().request(IN_CLUSTER_TOKEN_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          client_assertion_type: SERVICE_ACCOUNT_ASSERTION_TYPE,
          client_assertion: serviceAccountToken(),
          resource: internalResource,
          scope: "models:read models:deploy",
          ...fields,
        }),
      });

    const internalApp = () =>
      createTrainingInternalApp({
        tokens: ["training-internal-test-token-with-32-characters"],
        billing: {} as TrainingBillingService,
        deployments: {
          training: {},
          workspaces: harness.workspaces,
          verifyAccessToken: harness.auth.verifyAccessToken,
          audience: internalResource,
        } as unknown as DeploymentsInternalDependencies,
      });

    it("gives grad a delegated token that the internal routes accept as the member", async () => {
      const user = await harness.signInNewUser("exchange@example.test");
      const subject = await userToken(user);

      const response = await exchange({ subject_token: subject });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        access_token: string;
        issued_token_type: string;
        expires_in: number;
        refresh_token?: string;
      };
      expect(body.issued_token_type).toBe(
        "urn:ietf:params:oauth:token-type:access_token",
      );
      expect(body.refresh_token).toBeUndefined();
      expect(body.expires_in).toBeLessThanOrEqual(300);

      const claims = await harness.auth.verifyAccessToken(
        body.access_token,
        internalResource,
      );
      expect(claims).toMatchObject({
        subject: user.userId,
        workspaceId: user.workspaceId,
        organizationId: user.organizationId,
        clientId: "service:grad",
        actor: { sub: "service:grad" },
        scopes: ["models:read", "models:deploy"],
      });

      const member = await internalApp().request(
        `/api/internal/v1/training/workspaces/${user.workspaceId}/member`,
        { headers: { Authorization: `Bearer ${body.access_token}` } },
      );
      expect(member.status).toBe(200);
      expect(await member.json()).toMatchObject({
        user_id: user.userId,
        workspace_id: user.workspaceId,
        organization_id: user.organizationId,
      });
    });

    const mcpToken = async (
      user: SignedInUser,
      workspaceId = user.workspaceId,
    ) =>
      (
        await harness.auth.signAccessToken({
          userId: user.userId,
          organizationId: user.organizationId,
          workspaceId,
          audience: harness.auth.resources.mcp,
          scopes: ["mcp"],
          clientId: "mcp-client",
        })
      ).token;

    const trainingExchange = (
      subject: string,
      fields: Record<string, string> = {},
    ) =>
      exchange({
        subject_token: subject,
        client_id: "service:mcp",
        client_assertion: mcpAssertion(),
        resource: trainingResource,
        scope: "training:mcp",
        ...fields,
      });

    it("exchanges an MCP login for a workspace-bound training token", async () => {
      const user = await harness.signInNewUser("mcp-training@example.test");
      const subject = await mcpToken(user);
      const response = await trainingExchange(subject);
      expect(
        response.status,
        response.ok ? undefined : await response.text(),
      ).toBe(200);
      const body = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
      };
      expect(body.refresh_token).toBeUndefined();
      const claims = await harness.auth.verifyAccessToken(
        body.access_token,
        trainingResource,
      );
      const original = await harness.auth.verifyAccessToken(
        subject,
        harness.auth.resources.mcp,
      );
      expect(claims).toMatchObject({
        subject: user.userId,
        workspaceId: user.workspaceId,
        organizationId: user.organizationId,
        clientId: "service:mcp",
        actor: { sub: "service:mcp" },
        scopes: ["training:mcp"],
      });
      expect(claims!.expiresAt).toBeLessThanOrEqual(original!.expiresAt);
      expect(
        await harness.auth.verifyAccessToken(
          body.access_token,
          internalResource,
        ),
      ).toBeUndefined();
      expect((await trainingExchange(await userToken(user))).status).toBe(400);
      expect((await trainingExchange(body.access_token)).status).toBe(400);
    });

    it("separates the MCP and Grad service account capabilities", async () => {
      const user = await harness.signInNewUser(
        "mcp-training-isolation@example.test",
      );
      const subject = await mcpToken(user);
      expect(
        (
          await trainingExchange(subject, {
            client_assertion: serviceAccountToken(),
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      expect(
        (
          await exchange({
            subject_token: await userToken(user),
            client_assertion: mcpAssertion(),
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      expect(
        (
          await trainingExchange(subject, {
            scope: "training:mcp models:deploy",
          })
        ).status,
      ).toBe(400);

      const publicExchange = await harness.request("/api/auth/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          [IN_CLUSTER_HEADER]: "a".repeat(43),
        },
        body: form({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          subject_token: subject,
          client_id: "service:mcp",
          client_assertion: mcpAssertion(),
          resource: trainingResource,
          scope: "training:mcp",
        }),
      });
      expect(await publicExchange.json()).toMatchObject({
        error: "invalid_target",
      });
      const workspace = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Archived MCP" },
      );
      const revoked = await mcpToken(user, workspace.id);
      await harness.workspaces.archiveWorkspace(user.userId, workspace.id);
      const failure = await trainingExchange(revoked);
      expect(failure.status).toBe(400);
      expect(await failure.json()).toMatchObject({ error: "invalid_grant" });
    });

    it("accepts the subject token with or without its grada_ prefix", async () => {
      const user = await harness.signInNewUser("bare@example.test");
      const subject = await userToken(user);

      expect(
        (await exchange({ subject_token: subject.slice("grada_".length) }))
          .status,
      ).toBe(200);
    });

    it("never lets the delegated token outlive the user's", async () => {
      const start = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: start });
      const user = await harness.signInNewUser("expiry@example.test");
      const subject = await userToken(user);
      const subjectExp = (await harness.auth.verifyAccessToken(
        subject,
        trainingResource,
      ))!.expiresAt;

      vi.setSystemTime(start + 540_000);
      const late = (await (
        await exchange({ subject_token: subject })
      ).json()) as { access_token: string; expires_in: number };
      const delegatedExp = (await harness.auth.verifyAccessToken(
        late.access_token,
        internalResource,
      ))!.expiresAt;
      expect(delegatedExp).toBe(subjectExp);
      expect(late.expires_in).toBeLessThanOrEqual(60);

      vi.setSystemTime(start + 700_000);
      const expired = await exchange({ subject_token: subject });
      expect(expired.status).toBe(400);
      expect(await expired.json()).toMatchObject({ error: "invalid_grant" });
    });

    it("refuses a subject whose workspace is no longer the member's", async () => {
      const user = await harness.signInNewUser("gone@example.test");
      const lab = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Gone" },
      );
      const subject = await userToken(user, lab.id);
      await harness.workspaces.archiveWorkspace(user.userId, lab.id);

      const response = await exchange({ subject_token: subject });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_grant" });
    });

    it.each([
      ["an MCP token", "mcp"],
      ["a tampered token", "tampered"],
      ["a delegated token", "delegated"],
    ])("refuses %s as the subject", async (_name, kind) => {
      const user = await harness.signInNewUser(`subject-${kind}@example.test`);
      let subject = await userToken(user);
      if (kind === "mcp")
        subject = (
          await harness.auth.signAccessToken({
            userId: user.userId,
            organizationId: user.organizationId,
            workspaceId: user.workspaceId,
            audience: harness.auth.resources.mcp,
            scopes: ["mcp"],
            clientId: "mcp-client",
          })
        ).token;
      if (kind === "tampered") subject = `${subject.slice(0, -4)}AAAA`;
      if (kind === "delegated")
        subject = (
          (await (await exchange({ subject_token: subject })).json()) as {
            access_token: string;
          }
        ).access_token;

      const response = await exchange({ subject_token: subject });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_grant" });
    });

    it.each([
      ["another resource", { resource: trainingResource }, "invalid_target"],
      ["a service scope", { scope: "billing:usage" }, "invalid_scope"],
      ["a user scope", { scope: "training" }, "invalid_scope"],
      ["no subject token type", { subject_token_type: "" }, "invalid_request"],
    ])("refuses %s", async (_name, fields, error) => {
      const user = await harness.signInNewUser(
        `fields-${error}-${Math.random().toString(36).slice(2)}@example.test`,
      );
      const response = await exchange({
        subject_token: await userToken(user),
        ...fields,
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error });
    });

    it("exchanges a token from the console", async () => {
      const user = await harness.signInNewUser("console-exchange@example.test");
      const response = await exchange({
        subject_token: await userToken(
          user,
          user.workspaceId,
          "gradiated-console",
        ),
      });

      expect(response.status).toBe(200);
    });

    // §5: deploy power only through grad's login and the console.
    it("refuses a third-party app's training token", async () => {
      const user = await harness.signInNewUser("third-party@example.test");
      const response = await exchange({
        subject_token: await userToken(
          user,
          user.workspaceId,
          "dynamically-registered-app",
        ),
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_grant" });
    });

    it("refuses to register a client for token exchange", async () => {
      const response = await harness.request("/api/auth/oauth2/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "exchanger",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: [
            "authorization_code",
            "urn:ietf:params:oauth:grant-type:token-exchange",
          ],
        }),
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: "invalid_client_metadata",
      });
    });

    it("refuses a client that may not exchange tokens", async () => {
      const user = await harness.signInNewUser("public@example.test");
      const response = await harness.request("/api/auth/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
          subject_token: await userToken(user),
          client_id: "grad-cli",
          resource: internalResource,
          scope: "models:read",
        }),
      });

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    });
  });
});
