import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  consoleUrl,
  createOAuthHarness,
  mcpResource,
  pkcePair,
  redirectLocation,
  redirectUri,
  trainingResource,
  type OAuthHarness,
  type SignedInUser,
} from "./support/oauth-harness.js";
import { builtInOAuthClients } from "../src/auth/oauth.js";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

interface TokenBody {
  access_token: string;
  refresh_token?: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

const decodePart = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

describe("the auth-token standard on PostgreSQL (docs/AUTH_TOKENS.md §2-§5)", () => {
  let harness: OAuthHarness;

  beforeAll(async () => {
    harness = await createOAuthHarness();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => harness.dispose());

  const form = (fields: [string, string][]) => {
    const body = new URLSearchParams();
    for (const [key, value] of fields) body.append(key, value);

    return body;
  };

  const token = (fields: [string, string][]) =>
    harness.request("/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form(fields),
    });

  // Verifies the grada_ token against the published keys and returns its parts.
  const verifiedAccessToken = async (accessToken: string) => {
    expect(accessToken.startsWith("grada_")).toBe(true);
    const [header, payload, signature] = accessToken
      .slice("grada_".length)
      .split(".") as [string, string, string];
    const { keys } = await harness.fetchJwks();
    const jwk = keys.find((key) => key.kid === decodePart(header).kid);
    expect(jwk).toBeDefined();
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        {
          key: createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);

    return { header: decodePart(header), claims: decodePart(payload) };
  };

  const expectAccessToken = async (
    body: TokenBody,
    expected: { audience: string; user: SignedInUser; workspaceId: string },
  ) => {
    const { header, claims } = await verifiedAccessToken(body.access_token);

    expect(header).toMatchObject({ alg: "ES256", typ: "at+jwt" });
    expect(claims).toMatchObject({
      iss: harness.auth.resources.training,
      aud: expected.audience,
      sub: expected.user.userId,
      ws: expected.workspaceId,
      org: expected.user.organizationId,
    });
    expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    expect(body.expires_in).toBe(600);
    expect(body.token_type).toBe("Bearer");

    return claims;
  };

  const registerMcpClient = async () => {
    const response = await harness.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Desktop MCP",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    });
    expect(response.status).toBe(201);

    return ((await response.json()) as { client_id: string }).client_id;
  };

  // Authorization code + PKCE through the console's consent with a chosen workspace.
  const authorize = async (input: {
    user: SignedInUser;
    clientId: string;
    scope: string;
    resources: string[];
    workspaceId: string;
  }) => {
    const { verifier, challenge } = pkcePair();
    const query = new URLSearchParams({
      response_type: "code",
      client_id: input.clientId,
      redirect_uri: redirectUri,
      scope: input.scope,
      state: "state",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    for (const resource of input.resources) query.append("resource", resource);

    const consentPage = await redirectLocation(
      await harness.request(`/api/auth/oauth2/authorize?${query}`, {
        headers: { Cookie: input.user.cookie },
      }),
    );
    expect(`${consentPage.origin}${consentPage.pathname}`).toBe(
      `${consoleUrl}/oauth/consent`,
    );

    const selected = await harness.request("/api/v1/me/oauth-workspace", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: input.user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({ workspace_id: input.workspaceId }),
    });
    expect(selected.status).toBe(204);

    const callback = await redirectLocation(
      await harness.request("/api/auth/oauth2/consent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: input.user.cookie,
          Origin: consoleUrl,
        },
        body: JSON.stringify({
          accept: true,
          oauth_query: consentPage.search.slice(1),
        }),
      }),
    );
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);

    return { code: callback.searchParams.get("code")!, verifier };
  };

  const startDevice = async (fields: [string, string][]) =>
    harness.request("/api/auth/oauth2/device/code", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form(fields),
    });

  const approveDevice = async (
    user: SignedInUser,
    userCode: string,
    workspaceId: string,
    accept = true,
  ) =>
    harness.request("/api/v1/me/oauth-device", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: userCode,
        accept,
        ...(accept ? { workspace_id: workspaceId } : {}),
      }),
    });

  const deviceLogin = async (user: SignedInUser, workspaceId: string) => {
    const started = await startDevice([
      ["client_id", "grad-cli"],
      ["scope", "training offline_access"],
      ["resource", trainingResource],
    ]);
    expect(started.status).toBe(200);
    const { device_code, user_code } = (await started.json()) as {
      device_code: string;
      user_code: string;
    };
    expect((await approveDevice(user, user_code, workspaceId)).status).toBe(
      200,
    );

    return device_code;
  };

  it.each(["JWT", "legacy"])(
    "advertises the issuer, device endpoint, grant and scopes in %s mode",
    async (mode) => {
      const request =
        mode === "legacy" ? harness.legacyRequest : harness.request;
      const response = await request("/.well-known/oauth-authorization-server");
      const metadata = (await response.json()) as Record<string, unknown>;

      // RFC 8414: the issuer equals the access tokens' iss.
      expect(metadata).toMatchObject({
        issuer: trainingResource,
        device_authorization_endpoint: expect.stringMatching(
          /\/api\/auth\/oauth2\/device\/code$/,
        ),
        scopes_supported: [
          "mcp",
          "training",
          "offline_access",
          "models:read",
          "models:deploy",
          "billing:check",
          "billing:usage",
          "billing:prices",
          "integrations:resolve",
        ],
      });
      expect(metadata.grant_types_supported).toEqual(
        expect.arrayContaining([
          "authorization_code",
          "refresh_token",
          DEVICE_GRANT,
        ]),
      );
    },
  );

  describe("authorization code + PKCE for a registered (MCP) client", () => {
    it("issues a grada_ token per audience and rotates gradr_ refresh tokens", async () => {
      const user = await harness.signInNewUser("pkce@example.test");
      const lab = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Lab" },
      );
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: lab.id,
      });

      const issued = await token([
        ["grant_type", "authorization_code"],
        ["code", code],
        ["redirect_uri", redirectUri],
        ["client_id", clientId],
        ["code_verifier", verifier],
        ["resource", mcpResource],
      ]);
      expect(issued.status).toBe(200);
      expect(issued.headers.get("cache-control")).toBe("no-store");
      const first = (await issued.json()) as TokenBody;
      const claims = await expectAccessToken(first, {
        audience: mcpResource,
        user,
        workspaceId: lab.id,
      });
      expect(claims).toMatchObject({ client_id: clientId });
      expect(String(claims.scope).split(" ")).toContain("mcp");
      expect(first.refresh_token).toMatch(/^gradr_/);

      const refreshed = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", first.refresh_token!],
        ["client_id", clientId],
        ["resource", mcpResource],
      ]);
      expect(refreshed.status).toBe(200);
      const second = (await refreshed.json()) as TokenBody;
      await expectAccessToken(second, {
        audience: mcpResource,
        user,
        workspaceId: lab.id,
      });
      expect(second.refresh_token).toMatch(/^gradr_/);
      expect(second.refresh_token).not.toBe(first.refresh_token);

      const backToTraining = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", second.refresh_token!],
        ["client_id", clientId],
        ["resource", mcpResource],
      ]);
      expect(backToTraining.status).toBe(200);
    });

    it("refuses several resources, another resource and the training audience", async () => {
      const user = await harness.signInNewUser("resource@example.test");
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: user.workspaceId,
      });

      const two = await token([
        ["grant_type", "authorization_code"],
        ["code", code],
        ["redirect_uri", redirectUri],
        ["client_id", clientId],
        ["code_verifier", verifier],
        ["resource", mcpResource],
        ["resource", "https://elsewhere.example/api"],
      ]);
      expect(two.status).toBe(400);
      expect(await two.json()).toMatchObject({ error: "invalid_target" });

      const issued = (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
          ["resource", mcpResource],
        ])
      ).json()) as TokenBody;

      for (const resource of [
        trainingResource,
        "https://elsewhere.example/api",
      ]) {
        const refreshed = await token([
          ["grant_type", "refresh_token"],
          ["refresh_token", issued.refresh_token!],
          ["client_id", clientId],
          ["resource", resource],
        ]);
        expect(refreshed.status, resource).toBe(400);
        expect(await refreshed.json(), resource).toMatchObject({
          error: "invalid_target",
        });
      }
    });

    it("answers a replay within 30 s with the same tokens and revokes the grant after", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
      const user = await harness.signInNewUser("replay@example.test");
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: user.workspaceId,
      });
      const issued = (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
          ["resource", mcpResource],
        ])
      ).json()) as TokenBody;
      const refresh = (refreshToken: string) =>
        token([
          ["grant_type", "refresh_token"],
          ["refresh_token", refreshToken],
          ["client_id", clientId],
          ["resource", mcpResource],
        ]);

      const rotated = (await (
        await refresh(issued.refresh_token!)
      ).json()) as TokenBody;
      vi.setSystemTime(Date.now() + 10_000);
      const replayed = await refresh(issued.refresh_token!);
      expect(replayed.status).toBe(200);
      const replayBody = (await replayed.json()) as TokenBody;
      expect(replayBody.refresh_token).toBe(rotated.refresh_token);

      vi.setSystemTime(Date.now() + 60_000);
      const late = await refresh(issued.refresh_token!);
      expect(late.status).toBe(400);
      expect(await late.json()).toMatchObject({ error: "invalid_grant" });

      const afterReuse = await refresh(rotated.refresh_token!);
      expect(afterReuse.status).toBe(400);
    });

    it("stops issuing once the workspace is archived", async () => {
      const user = await harness.signInNewUser("archived@example.test");
      const lab = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Doomed" },
      );
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: lab.id,
      });
      const issued = (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
          ["resource", mcpResource],
        ])
      ).json()) as TokenBody;

      await harness.workspaces.archiveWorkspace(user.userId, lab.id);
      const refreshed = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", issued.refresh_token!],
        ["client_id", clientId],
        ["resource", mcpResource],
      ]);

      expect(refreshed.status).toBe(400);
      expect(await refreshed.json()).toMatchObject({ error: "invalid_grant" });
    });
  });

  it("answers a malformed Basic client ID as a client error", async () => {
    const response = await harness.request("/api/auth/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from("client%:secret").toString("base64")}`,
      },
      body: form([
        ["grant_type", "refresh_token"],
        ["refresh_token", "gradr_unknown"],
      ]),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_target" });
  });

  describe("authorization code for an MCP client", () => {
    it("issues a grada_ token for the MCP resource without the client naming it", async () => {
      const user = await harness.signInNewUser("mcp@example.test");
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [],
        workspaceId: user.workspaceId,
      });

      const issued = await token([
        ["grant_type", "authorization_code"],
        ["code", code],
        ["redirect_uri", redirectUri],
        ["client_id", clientId],
        ["code_verifier", verifier],
      ]);
      expect(issued.status).toBe(200);
      const body = (await issued.json()) as TokenBody;
      const claims = await expectAccessToken(body, {
        audience: mcpResource,
        user,
        workspaceId: user.workspaceId,
      });
      expect(claims.scope).toBe("mcp offline_access");
      expect(body.refresh_token).toMatch(/^gradr_/);
    });

    it("fills in the client's one resource on a POST authorization request", async () => {
      const user = await harness.signInNewUser("post-authorize@example.test");
      const clientId = await registerMcpClient();

      const response = await harness.request("/api/auth/oauth2/authorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: user.cookie,
          Origin: consoleUrl,
        },
        body: new URLSearchParams({
          response_type: "code",
          client_id: clientId,
          redirect_uri: redirectUri,
          scope: "mcp offline_access",
          state: "state",
          code_challenge: pkcePair().challenge,
          code_challenge_method: "S256",
        }),
      });

      expect(response.status).toBeLessThan(400);
      const location = await redirectLocation(response);
      expect(`${location.origin}${location.pathname}`).toBe(
        `${consoleUrl}/oauth/consent`,
      );
    });

    it("refuses the mcp scope next to training", async () => {
      const user = await harness.signInNewUser("mixed@example.test");
      const clientId = await registerMcpClient();
      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "mcp training",
        code_challenge: pkcePair().challenge,
        code_challenge_method: "S256",
      });

      const response = await harness.request(
        `/api/auth/oauth2/authorize?${query}`,
        { headers: { Cookie: user.cookie } },
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_target" });
    });
  });

  // §5: grad's CLI and the console are the only clients with training tokens.
  // A third-party app a workspace admin consents to never gets grad rights.
  describe("training tokens for grad's CLI and the console only", () => {
    const register = (fields: Record<string, unknown>) =>
      harness.request("/api/auth/oauth2/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Third-party app",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          ...fields,
        }),
      });

    it.each([
      ["the training scope", { scope: "training offline_access" }],
      ["the training resource", { resources: [trainingResource] }],
    ])("refuses to register a client for %s", async (_name, fields) => {
      const response = await register(fields);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_scope" });
    });

    // A client registered before registration was limited to MCP.
    const legacyClient = async () => {
      const clientId = await registerMcpClient();
      await harness.pool.query(
        "update oauth_clients set scopes = $2 where client_id = $1",
        [clientId, ["mcp", "training", "offline_access"]],
      );
      await harness.pool.query(
        "insert into oauth_client_resources (id, client_id, resource_id) values (gen_random_uuid(), $1, $2)",
        [clientId, trainingResource],
      );

      return clientId;
    };

    it("refuses an earlier registered client a training token at every step", async () => {
      const user = await harness.signInNewUser("third-party@example.test");
      const clientId = await legacyClient();

      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "training offline_access",
        resource: trainingResource,
        code_challenge: pkcePair().challenge,
        code_challenge_method: "S256",
      });
      const authorized = await harness.request(
        `/api/auth/oauth2/authorize?${query}`,
        { headers: { Cookie: user.cookie } },
      );
      expect(authorized.status).toBe(400);
      expect(await authorized.json()).toMatchObject({
        error: "invalid_target",
      });

      const device = await startDevice([
        ["client_id", clientId],
        ["resource", trainingResource],
      ]);
      expect(device.status).toBeGreaterThanOrEqual(400);

      // Its MCP grant cannot be refreshed into a training token.
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: user.workspaceId,
      });
      const issued = (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
          ["resource", mcpResource],
        ])
      ).json()) as TokenBody;
      const refreshed = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", issued.refresh_token!],
        ["client_id", clientId],
        ["resource", trainingResource],
      ]);
      expect(refreshed.status).toBe(400);
      expect(await refreshed.json()).toMatchObject({ error: "invalid_target" });
    });
  });

  describe("device flow with grad's built-in client", () => {
    it("binds the approved workspace and every approved resource to the grant", async () => {
      const user = await harness.signInNewUser("device@example.test");
      const lab = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Device lab" },
      );
      const deviceCode = await deviceLogin(user, lab.id);

      const issued = await token([
        ["grant_type", DEVICE_GRANT],
        ["device_code", deviceCode],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(issued.status).toBe(200);
      const body = (await issued.json()) as TokenBody;
      const claims = await expectAccessToken(body, {
        audience: trainingResource,
        user,
        workspaceId: lab.id,
      });
      expect(claims.client_id).toBe("grad-cli");
      expect(body.refresh_token).toMatch(/^gradr_/);

      // The refresh token keeps the approved workspace.
      const refreshed = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", body.refresh_token!],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(refreshed.status).toBe(200);
      await expectAccessToken((await refreshed.json()) as TokenBody, {
        audience: trainingResource,
        user,
        workspaceId: lab.id,
      });
    });

    it("keeps training device login and refresh on legacy training JWTs during compatibility", async () => {
      const user = await harness.signInNewUser("staged-training@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const legacyToken = (fields: [string, string][]) =>
        harness.legacyRequest("/api/auth/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form(fields),
        });

      const issued = await legacyToken([
        ["grant_type", DEVICE_GRANT],
        ["device_code", deviceCode],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(issued.status).toBe(200);
      const credentials = (await issued.json()) as TokenBody;
      const refreshed = await legacyToken([
        ["grant_type", "refresh_token"],
        ["refresh_token", credentials.refresh_token!],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(refreshed.status).toBe(200);

      for (const body of [credentials, (await refreshed.json()) as TokenBody]) {
        expect(body.access_token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
        expect(decodePart(body.access_token.split(".")[1]!)).toMatchObject({
          aud: "training",
          sub: `user:${user.userId}`,
          ws: user.workspaceId,
        });
      }
    });

    // What grad's CLI login asks for: the training resource with
    // `training offline_access`, and refreshes for it. Nothing else.
    it("registers grad-cli for the training resource only, and refreshes it", async () => {
      const { rows } = await harness.pool.query<{
        scopes: string[];
        grant_types: string[];
      }>(
        "select scopes, grant_types from oauth_clients where client_id = 'grad-cli'",
      );
      expect(rows).toEqual([
        {
          scopes: ["training", "offline_access"],
          grant_types: [DEVICE_GRANT, "refresh_token"],
        },
      ]);

      const user = await harness.signInNewUser("cli-login@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const issued = (await (
        await token([
          ["grant_type", DEVICE_GRANT],
          ["device_code", deviceCode],
          ["client_id", "grad-cli"],
          ["resource", trainingResource],
        ])
      ).json()) as TokenBody;
      expect(issued.scope.split(" ").sort()).toEqual([
        "offline_access",
        "training",
      ]);

      const refresh = (resource: string, refreshToken: string) =>
        token([
          ["grant_type", "refresh_token"],
          ["refresh_token", refreshToken],
          ["client_id", "grad-cli"],
          ["resource", resource],
        ]);
      const refreshed = await refresh(trainingResource, issued.refresh_token!);
      expect(refreshed.status).toBe(200);
      const next = (await refreshed.json()) as TokenBody;
      await expectAccessToken(next, {
        audience: trainingResource,
        user,
        workspaceId: user.workspaceId,
      });

      // The parked inference audience is not a resource at all.
      const inference = await refresh(
        `${trainingResource}/inference`,
        next.refresh_token!,
      );
      expect(inference.status).toBe(400);
      expect(await inference.json()).toMatchObject({ error: "invalid_target" });
    });

    it("redeems a released code: a failed issuance does not burn it", async () => {
      const user = await harness.signInNewUser("released@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const consumed = await harness.oauthDevice.pollDeviceCode({
        deviceCode,
        clientId: "grad-cli",
        resources: [trainingResource],
      });
      expect(consumed.outcome).toBe("approved");

      await harness.oauthDevice.releaseDeviceCode({
        codeId: (consumed as { codeId: string }).codeId,
      });
      const issued = await token([
        ["grant_type", DEVICE_GRANT],
        ["device_code", deviceCode],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(issued.status).toBe(200);

      // Once issued, it stays consumed.
      const again = await token([
        ["grant_type", DEVICE_GRANT],
        ["device_code", deviceCode],
        ["client_id", "grad-cli"],
      ]);
      expect(again.status).toBe(400);
      expect(await again.json()).toMatchObject({ error: "invalid_grant" });
    });

    it("answers polls with the RFC 8628 errors and consumes a code once", async () => {
      const user = await harness.signInNewUser("poll@example.test");
      const started = await startDevice([
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(started.status).toBe(200);
      const { device_code, user_code } = (await started.json()) as {
        device_code: string;
        user_code: string;
      };
      const poll = () =>
        token([
          ["grant_type", DEVICE_GRANT],
          ["device_code", device_code],
          ["client_id", "grad-cli"],
        ]);

      const pending = await poll();
      expect(pending.status).toBe(400);
      expect(await pending.json()).toMatchObject({
        error: "authorization_pending",
      });
      const tooSoon = await poll();
      expect(await tooSoon.json()).toMatchObject({ error: "slow_down" });

      const lookup = await harness.request(
        `/api/v1/me/oauth-device?user_code=${encodeURIComponent(user_code)}`,
        { headers: { Cookie: user.cookie } },
      );
      expect(await lookup.json()).toMatchObject({
        client_name: "grad CLI",
        resources: [trainingResource],
      });

      expect(
        (await approveDevice(user, user_code, user.workspaceId)).status,
      ).toBe(200);
      const [first, second] = await Promise.all([poll(), poll()]);
      expect([first.status, second.status].sort()).toEqual([200, 400]);
    });

    // docs/AUTH_TOKENS.md §7: migration 0050 is additive, so the previous image
    // keeps running the device flow during the canary and after a rollback.
    const deviceCodeIds = async () =>
      new Set(
        (
          await harness.pool.query<{ id: string }>(
            "select id from oauth_device_codes",
          )
        ).rows.map(({ id }) => id),
      );
    const startedRow = async (fields: [string, string][]) => {
      const before = await deviceCodeIds();
      const started = await startDevice(fields);
      expect(started.status).toBe(200);
      const id = [...(await deviceCodeIds())].find((id) => !before.has(id))!;

      return {
        id,
        ...((await started.json()) as {
          device_code: string;
          user_code: string;
        }),
      };
    };

    it("writes the first resource to the old resource column too", async () => {
      const { id } = await startedRow([
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      const { rows } = await harness.pool.query<{
        resource: string | null;
        resources: string[];
      }>("select resource, resources from oauth_device_codes where id = $1", [
        id,
      ]);

      expect(rows).toEqual([
        {
          resource: trainingResource,
          resources: [trainingResource],
        },
      ]);
    });

    it("completes a device code the previous image wrote", async () => {
      const user = await harness.signInNewUser("old-image@example.test");
      const { id, device_code, user_code } = await startedRow([
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      // What an image from before `resources` stores.
      await harness.pool.query(
        "update oauth_device_codes set resources = '{}', resource = $2 where id = $1",
        [id, trainingResource],
      );

      const lookup = await harness.request(
        `/api/v1/me/oauth-device?user_code=${encodeURIComponent(user_code)}`,
        { headers: { Cookie: user.cookie } },
      );
      expect(await lookup.json()).toMatchObject({
        resources: [trainingResource],
      });
      expect(
        (await approveDevice(user, user_code, user.workspaceId)).status,
      ).toBe(200);
      const issued = await token([
        ["grant_type", DEVICE_GRANT],
        ["device_code", device_code],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(issued.status).toBe(200);
      await expectAccessToken((await issued.json()) as TokenBody, {
        audience: trainingResource,
        user,
        workspaceId: user.workspaceId,
      });
    });

    it("needs one approved resource named, and keeps the code for a corrected retry", async () => {
      const user = await harness.signInNewUser("several@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const poll = (resources: string[]) =>
        token([
          ["grant_type", DEVICE_GRANT],
          ["device_code", deviceCode],
          ["client_id", "grad-cli"],
          ...resources.map((resource): [string, string] => [
            "resource",
            resource,
          ]),
        ]);

      for (const resources of [
        [trainingResource, mcpResource],
        [mcpResource],
      ]) {
        const refused = await poll(resources);
        expect(refused.status, resources.join(",")).toBe(400);
        expect(await refused.json(), resources.join(",")).toMatchObject({
          error: "invalid_target",
        });
      }

      const issued = await poll([trainingResource]);
      expect(issued.status).toBe(200);
      await expectAccessToken((await issued.json()) as TokenBody, {
        audience: trainingResource,
        user,
        workspaceId: user.workspaceId,
      });
    });

    it("reports a denied code", async () => {
      const user = await harness.signInNewUser("denied@example.test");
      const started = (await (
        await startDevice([["client_id", "grad-cli"]])
      ).json()) as { device_code: string; user_code: string };
      expect(
        (await approveDevice(user, started.user_code, user.workspaceId, false))
          .status,
      ).toBe(200);

      const response = await token([
        ["grant_type", DEVICE_GRANT],
        ["device_code", started.device_code],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);

      expect(await response.json()).toMatchObject({ error: "access_denied" });
    });

    it.each([
      [
        "the MCP resource",
        [
          ["client_id", "grad-cli"],
          ["resource", mcpResource],
        ],
        "invalid_target",
      ],
      [
        "an unknown resource",
        [
          ["client_id", "grad-cli"],
          ["resource", "https://elsewhere.example/api"],
        ],
        "invalid_target",
      ],
      [
        "the mcp scope",
        [
          ["client_id", "grad-cli"],
          ["scope", "mcp"],
        ],
        "invalid_scope",
      ],
      ["an unknown client", [["client_id", "nobody"]], "invalid_client"],
    ] as [string, [string, string][], string][])(
      "refuses a device code for %s",
      async (_name, fields, error) => {
        const response = await startDevice(fields);

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error });
      },
    );
  });

  describe("built-in clients", () => {
    const disabled = async (clientId: string) =>
      (
        await harness.pool.query<{ disabled: boolean | null }>(
          "select disabled from oauth_clients where client_id = $1",
          [clientId],
        )
      ).rows[0]?.disabled;

    // Disabling a built-in client revokes it (docs/AUTH_TOKENS.md §5); an API
    // restart re-seeds the built-in clients and must not enable it again.
    it("stay disabled across a restart's re-seed", async () => {
      await harness.pool.query(
        "update oauth_clients set disabled = true where client_id = 'grad-cli'",
      );
      try {
        await harness.oauthDevice.ensureBuiltInClients(
          builtInOAuthClients(harness.auth.resources),
        );

        expect(await disabled("grad-cli")).toBe(true);
        const started = await startDevice([
          ["client_id", "grad-cli"],
          ["resource", trainingResource],
        ]);
        expect(started.status).toBeGreaterThanOrEqual(400);
      } finally {
        await harness.pool.query(
          "update oauth_clients set disabled = false where client_id = 'grad-cli'",
        );
      }
    });
  });

  describe("prefixed tokens at the provider's own endpoints", () => {
    it("revokes a gradr_ refresh token", async () => {
      const user = await harness.signInNewUser("revoke@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const issued = (await (
        await token([
          ["grant_type", DEVICE_GRANT],
          ["device_code", deviceCode],
          ["client_id", "grad-cli"],
          ["resource", trainingResource],
        ])
      ).json()) as TokenBody;

      const revoked = await harness.request("/api/auth/oauth2/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form([
          ["token", issued.refresh_token!],
          ["token_type_hint", "refresh_token"],
          ["client_id", "grad-cli"],
        ]),
      });
      expect(revoked.status).toBe(200);

      const refreshed = await token([
        ["grant_type", "refresh_token"],
        ["refresh_token", issued.refresh_token!],
        ["client_id", "grad-cli"],
        ["resource", trainingResource],
      ]);
      expect(refreshed.status).toBe(400);
    });
  });

  it("accepts opaque MCP tokens before and after the issuance switch", async () => {
    const user = await harness.signInNewUser("staged-mcp@example.test");
    const clientId = await registerMcpClient();
    const { code, verifier } = await authorize({
      user,
      clientId,
      scope: "mcp offline_access",
      resources: [mcpResource],
      workspaceId: user.workspaceId,
    });

    const issued = await harness.legacyRequest("/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form([
        ["grant_type", "authorization_code"],
        ["code", code],
        ["redirect_uri", redirectUri],
        ["client_id", clientId],
        ["code_verifier", verifier],
        ["resource", mcpResource],
      ]),
    });
    expect(issued.status).toBe(200);
    const credentials = (await issued.json()) as TokenBody;
    expect(credentials.access_token).toMatch(/^grado_/);
    expect(credentials.refresh_token).toBeTruthy();
    expect(credentials.refresh_token).not.toMatch(/^gradr_/);

    const legacyAuthorization = {
      Authorization: `Bearer ${credentials.access_token}`,
    };
    for (const request of [harness.legacyRequest, harness.request]) {
      const current = await request("/api/v1/credentials/current", {
        headers: legacyAuthorization,
      });
      expect(current.status).toBe(200);
      expect(await current.json()).toMatchObject({
        type: "oauth_token",
        client_id: clientId,
        workspace_id: user.workspaceId,
      });
    }

    const refreshFields: [string, string][] = [
      ["grant_type", "refresh_token"],
      ["refresh_token", credentials.refresh_token!],
      ["client_id", clientId],
      ["resource", mcpResource],
    ];
    const switched = await token(refreshFields);
    expect(switched.status).toBe(200);
    const newCredentials = (await switched.json()) as TokenBody;
    expect(newCredentials.access_token).toMatch(/^grada_/);
    expect(newCredentials.refresh_token).toMatch(/^gradr_/);
    const newAuthorization = {
      Authorization: `Bearer ${newCredentials.access_token}`,
    };
    const acceptedByLegacy = await harness.legacyRequest(
      "/api/v1/credentials/current",
      { headers: newAuthorization },
    );
    expect(acceptedByLegacy.status).toBe(200);

    refreshFields[1] = ["refresh_token", newCredentials.refresh_token!];
    const acceptedByLegacyIssuer = await harness.legacyRequest(
      "/api/auth/oauth2/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form(refreshFields),
      },
    );
    expect(acceptedByLegacyIssuer.status).toBe(200);
  });

  describe("the API verifying its own access tokens", () => {
    const mcpToken = async (user: SignedInUser) => {
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: user.workspaceId,
      });

      return (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
        ])
      ).json()) as TokenBody;
    };

    const asBearer = (value: string) => ({
      headers: { Authorization: `Bearer ${value}` },
    });

    it("acts as the member in the token's workspace only", async () => {
      const user = await harness.signInNewUser("verify@example.test");
      const other = await harness.signInNewUser("other@example.test");
      const issued = await mcpToken(user);

      const current = await harness.request(
        "/api/v1/credentials/current",
        asBearer(issued.access_token),
      );
      expect(current.status).toBe(200);
      expect(await current.json()).toMatchObject({
        type: "oauth_token",
        id: null,
        workspace_id: user.workspaceId,
        organization_id: user.organizationId,
        user: { id: user.userId },
      });

      const elsewhere = await harness.request(
        `/api/v1/workspaces/${other.workspaceId}/api-keys`,
        asBearer(issued.access_token),
      );
      expect(elsewhere.status).toBe(401);
    });

    it.each([
      ["the refresh token", (body: TokenBody) => body.refresh_token!],
      ["the bare JWT", (body: TokenBody) => body.access_token.slice(6)],
      [
        "a tampered token",
        (body: TokenBody) => `${body.access_token.slice(0, -4)}AAAA`,
      ],
    ])("refuses %s", async (_name, pick) => {
      const user = await harness.signInNewUser(
        `refuse-${Math.random().toString(36).slice(2)}@example.test`,
      );
      const issued = await mcpToken(user);

      const response = await harness.request(
        "/api/v1/credentials/current",
        asBearer(pick(issued)),
      );

      expect(response.status).toBe(401);
    });

    it("refuses a grad token, whose audience is not the API's", async () => {
      const user = await harness.signInNewUser("aud@example.test");
      const deviceCode = await deviceLogin(user, user.workspaceId);
      const issued = (await (
        await token([
          ["grant_type", DEVICE_GRANT],
          ["device_code", deviceCode],
          ["client_id", "grad-cli"],
          ["resource", trainingResource],
        ])
      ).json()) as TokenBody;

      const response = await harness.request(
        "/api/v1/credentials/current",
        asBearer(issued.access_token),
      );

      expect(response.status).toBe(401);
    });

    it("stops accepting an unexpired token once its workspace is archived", async () => {
      const user = await harness.signInNewUser("revoked@example.test");
      const lab = await harness.workspaces.createWorkspace(
        user.userId,
        user.organizationId,
        { name: "Short-lived" },
      );
      const clientId = await registerMcpClient();
      const { code, verifier } = await authorize({
        user,
        clientId,
        scope: "mcp offline_access",
        resources: [mcpResource],
        workspaceId: lab.id,
      });
      const issued = (await (
        await token([
          ["grant_type", "authorization_code"],
          ["code", code],
          ["redirect_uri", redirectUri],
          ["client_id", clientId],
          ["code_verifier", verifier],
        ])
      ).json()) as TokenBody;
      expect(
        (
          await harness.request(
            "/api/v1/credentials/current",
            asBearer(issued.access_token),
          )
        ).status,
      ).toBe(200);

      await harness.workspaces.archiveWorkspace(user.userId, lab.id);

      expect(
        (
          await harness.request(
            "/api/v1/credentials/current",
            asBearer(issued.access_token),
          )
        ).status,
      ).toBe(401);
    });
  });

  describe("console access tokens", () => {
    it("signs the same claims as an OAuth token for the training audience", async () => {
      const user = await harness.signInNewUser("console@example.test");

      const response = await harness.request(
        `/api/v1/workspaces/${user.workspaceId}/training-tokens`,
        {
          method: "POST",
          headers: { Cookie: user.cookie, Origin: consoleUrl },
        },
      );
      expect(response.status).toBe(201);
      const { token: accessToken } = (await response.json()) as {
        token: string;
      };

      const { header, claims } = await verifiedAccessToken(accessToken);
      expect(header).toMatchObject({ alg: "ES256", typ: "at+jwt" });
      expect(claims).toMatchObject({
        iss: trainingResource,
        aud: trainingResource,
        sub: user.userId,
        ws: user.workspaceId,
        org: user.organizationId,
        client_id: "gradiated-console",
        scope: "training",
      });
      expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    });
  });
});
