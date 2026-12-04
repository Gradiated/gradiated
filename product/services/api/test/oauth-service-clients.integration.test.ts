import {
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readBearer, servicePrincipal } from "../src/auth/credentials.js";
import {
  createInClusterTokenEndpoint,
  IN_CLUSTER_HEADER,
  IN_CLUSTER_TOKEN_PATH,
} from "../src/auth/in-cluster.js";
import { createTrainingInternalApp } from "../src/training-internal.js";
import { SERVICE_ACCOUNT_ASSERTION_TYPE } from "../src/auth/service-accounts.js";
import {
  baseUrl,
  createOAuthHarness,
  inferenceResource,
  redirectUri,
  trainingResource,
  type OAuthHarness,
} from "./support/oauth-harness.js";

const clusterIssuer = "https://oidc.eks.example/id/TESTCLUSTER";
const jwksUrl = `${clusterIssuer}/keys`;
const tokenEndpoint = `${baseUrl}/api/auth/oauth2/token`;
const internalResource = `${baseUrl}/internal`;
const gradAccount = "system:serviceaccount:training:grad-server";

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

describe("service clients on PostgreSQL (docs/AUTH_TOKENS.md §5)", () => {
  let harness: OAuthHarness;
  let jwksFetches = 0;

  beforeAll(async () => {
    harness = await createOAuthHarness({
      serviceAccounts: {
        issuer: clusterIssuer,
        jwksUrl,
        clients: { [gradAccount]: "service:grad" },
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

  it("issues the eval-lane token for the gateway", async () => {
    const response = await clientCredentials({
      resource: inferenceResource,
      scope: "inference:eval",
    });
    expect(response.status).toBe(200);
    const { access_token } = (await response.json()) as {
      access_token: string;
    };

    const claims = await harness.auth.verifyAccessToken(
      access_token,
      inferenceResource,
    );
    expect(servicePrincipal(claims!, "inference:eval")).toBeDefined();
  });

  it.each([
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
    [
      "a scope the internal resource does not allow",
      internalResource,
      "inference:eval",
    ],
    ["grad's training audience", trainingResource, "billing:prices"],
    // models:* and traces:pull act for a member: only by exchange.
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
    ["inference:eval", inferenceResource],
  ])("issues %s, one channel's scope", async (scope, resource) => {
    const response = await clientCredentials({ resource, scope });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scope });
  });

  it("requires the resource, since grad's client has several", async () => {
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

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_target" });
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
});
