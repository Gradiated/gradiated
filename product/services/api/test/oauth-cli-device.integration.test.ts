import {
  createHash,
  createPublicKey,
  randomBytes,
  verify,
  type JsonWebKey,
} from "node:crypto";

import {
  createOAuthDeviceService,
  createOrganizationService,
  createWorkspaceApiKeyService,
  DEVICE_USER_CODE_ALPHABET,
  OAUTH_DEVICE_CODE_GRANT_TYPE,
  type ControlDatabase,
} from "@gradiated/control";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createTestDatabase,
  type TestDatabase,
} from "../../../packages/control/test/support/postgres.js";
import { createAuthService } from "../src/auth/service.js";
import { createTestApp } from "./support.js";

const baseUrl = "https://api.gradiated.test";
const consoleUrl = "https://console.gradiated.test";
const mcpResource = "https://mcp.gradiated.test/mcp";
const redirectUri = "http://127.0.0.1:43123/callback";

const decodeJwtPart = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

const verifyEs256Jwt = (
  jwt: string,
  jwks: { keys: Record<string, unknown>[] },
) => {
  const parts = jwt.split(".");
  expect(parts).toHaveLength(3);
  const [headerPart, payloadPart, signaturePart] = parts as [
    string,
    string,
    string,
  ];
  const header = decodeJwtPart(headerPart);
  const payload = decodeJwtPart(payloadPart);
  expect(header.alg).toBe("ES256");

  const jwk = jwks.keys.find((key) => key.kid === header.kid);
  expect(jwk).toBeDefined();

  const publicKey = createPublicKey({
    key: jwk as unknown as JsonWebKey,
    format: "jwk",
  });
  const ok = verify(
    "sha256",
    Buffer.from(`${headerPart}.${payloadPart}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signaturePart, "base64url"),
  );
  expect(ok).toBe(true);

  return { header, payload };
};

const sessionCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");

const redirectLocation = async (response: Response) => {
  const location =
    response.headers.get("location") ??
    ((await response.json()) as { url?: string; redirect_uri?: string }).url ??
    "";
  return new URL(location);
};

describe("OAuth 2.1 CLI PKCE and RFC 8628 Device Code on PostgreSQL", () => {
  let testDatabase: TestDatabase;
  let currentTime: Date;
  let otpCode = "";
  let app: ReturnType<typeof createTestApp>;
  let organizations: ReturnType<typeof createOrganizationService>;
  let workspaces: ReturnType<typeof createWorkspaceApiKeyService>;

  beforeAll(async () => {
    testDatabase = await createTestDatabase();
    currentTime = new Date();

    const db = testDatabase.database as unknown as ControlDatabase;
    organizations = createOrganizationService(db);
    workspaces = createWorkspaceApiKeyService(db);
    const oauthDevice = createOAuthDeviceService(db, {
      now: () => currentTime,
    });

    const auth = createAuthService(db, {
      baseUrl,
      oauth: {
        consoleUrl,
        mcpResource,
        trainingResource: baseUrl,
      },
      secret: "local-only-not-secret-change-in-production-0001",
      trustedOrigins: [baseUrl, consoleUrl],
      onUserCreated: async (created) => {
        await organizations.ensureForNewUser(created);
      },
      sendMagicLink: async () => undefined,
      sendOtp: async (message) => {
        otpCode = message.code;
      },
    });

    app = createTestApp({
      auth,
      consoleUrl,
      oauthResources: {
        mcpResource,
        trainingResource: baseUrl,
      },
      services: {
        organizations,
        workspaces,
        oauthDevice,
      },
    });
  });

  beforeEach(() => {
    currentTime = new Date();
  });

  afterAll(() => testDatabase.dispose());

  const signInNewUser = async (email: string) => {
    const send = await app.request(
      `${baseUrl}/api/auth/email-otp/send-verification-otp`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: consoleUrl },
        body: JSON.stringify({ email, type: "sign-in" }),
      },
    );
    expect(send.status).toBe(200);

    const signIn = await app.request(`${baseUrl}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: consoleUrl },
      body: JSON.stringify({ email, otp: otpCode, name: "CLI User" }),
    });
    expect(signIn.status).toBe(200);
    const cookie = sessionCookie(signIn);

    const meRes = await app.request(`${baseUrl}/api/v1/me`, {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as {
      id: string;
      organizations: {
        id: string;
        default_workspace_id: string;
        role: string;
      }[];
    };
    const org = me.organizations[0]!;
    return {
      cookie,
      userId: me.id,
      organizationId: org.id,
      workspaceId: org.default_workspace_id,
      role: org.role,
    };
  };

  const fetchJwks = async () => {
    const response = await app.request(`${baseUrl}/api/auth/jwks`);
    expect(response.status).toBe(200);
    return (await response.json()) as { keys: Record<string, unknown>[] };
  };

  it("advertises device_authorization_endpoint, grant types, and scopes on both well-known paths", async () => {
    for (const path of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-authorization-server/api/auth",
    ]) {
      const response = await app.request(`${baseUrl}${path}`);
      expect(response.status).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata).toMatchObject({
        issuer: `${baseUrl}/api/auth`,
        authorization_endpoint: `${baseUrl}/api/auth/oauth2/authorize`,
        token_endpoint: `${baseUrl}/api/auth/oauth2/token`,
        registration_endpoint: `${baseUrl}/api/auth/oauth2/register`,
        revocation_endpoint: `${baseUrl}/api/auth/oauth2/revoke`,
        device_authorization_endpoint: `${baseUrl}/api/auth/oauth2/device/code`,
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["mcp", "training", "offline_access"],
      });
      expect(metadata.grant_types_supported).toEqual(
        expect.arrayContaining([
          "authorization_code",
          "refresh_token",
          OAUTH_DEVICE_CODE_GRANT_TYPE,
        ]),
      );
    }
  });

  it("exchanges PKCE training OAuth for an ES256 JWT, rotates on refresh, deletes opaque rows, and blocks archived workspaces", async () => {
    const user = await signInNewUser("pkce-train@example.test");
    const extraWorkspace = await workspaces.createWorkspace(
      user.userId,
      user.organizationId,
      { name: "Training Lab" },
    );

    const registered = await app.request(
      `${baseUrl}/api/auth/oauth2/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "grad CLI",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          scope: "training offline_access",
        }),
      },
    );
    expect(registered.status).toBe(201);
    const { client_id: clientId } = (await registered.json()) as {
      client_id: string;
    };

    const verifier = randomBytes(32).toString("base64url");
    const authorize = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "training offline_access",
      state: "train-state",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: baseUrl,
    });

    const authResponse = await app.request(
      `${baseUrl}/api/auth/oauth2/authorize?${authorize}`,
      { headers: { Cookie: user.cookie } },
    );
    const consentPage = await redirectLocation(authResponse);
    expect(`${consentPage.origin}${consentPage.pathname}`).toBe(
      `${consoleUrl}/oauth/consent`,
    );

    const selectWs = await app.request(`${baseUrl}/api/v1/me/oauth-workspace`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({ workspace_id: extraWorkspace.id }),
    });
    expect(selectWs.status).toBe(204);

    const consentResponse = await app.request(
      `${baseUrl}/api/auth/oauth2/consent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: user.cookie,
          Origin: consoleUrl,
        },
        body: JSON.stringify({
          accept: true,
          oauth_query: consentPage.search.slice(1),
        }),
      },
    );
    const callback = await redirectLocation(consentResponse);
    expect(`${callback.origin}${callback.pathname}`).toBe(redirectUri);

    const tokenRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource: baseUrl,
      }),
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    expect(tokenRes.headers.get("pragma")).toBe("no-cache");

    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token: string;
      scope: string;
    };
    expect(tokenBody.token_type).toBe("Bearer");
    expect(tokenBody.expires_in).toBe(600);
    expect(tokenBody.scope).toBe("training offline_access");
    expect(tokenBody.refresh_token).toBeTruthy();

    const jwks = await fetchJwks();
    const { payload } = verifyEs256Jwt(tokenBody.access_token, jwks);
    expect(payload).toMatchObject({
      iss: baseUrl,
      aud: "training",
      sub: `user:${user.userId}`,
      org: user.organizationId,
      ws: extraWorkspace.id,
      role: user.role,
    });
    expect((payload.exp as number) - (payload.iat as number)).toBe(600);

    // Temporary opaque grado_ access token row must be deleted.
    const { rows: opaqueRows } = await testDatabase.pool.query(
      "select id from oauth_access_tokens where client_id = $1",
      [clientId],
    );
    expect(opaqueRows).toHaveLength(0);

    // Refresh via Better Auth refresh_token -> fresh ES256 JWT + rotated refresh token.
    const refreshRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokenBody.refresh_token,
        client_id: clientId,
        resource: baseUrl,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };
    expect(refreshed.expires_in).toBe(600);
    expect(refreshed.refresh_token).not.toBe(tokenBody.refresh_token);
    const { payload: refreshedPayload } = verifyEs256Jwt(
      refreshed.access_token,
      jwks,
    );
    expect(refreshedPayload.jti).not.toBe(payload.jti);
    expect(refreshedPayload.ws).toBe(extraWorkspace.id);

    const { rows: opaqueAfterRefresh } = await testDatabase.pool.query(
      "select id from oauth_access_tokens where client_id = $1",
      [clientId],
    );
    expect(opaqueAfterRefresh).toHaveLength(0);

    // grad deploy and model handles learn their workspace from the login token.
    const asLogin = (token: string, init: RequestInit = {}) => ({
      ...init,
      headers: { Authorization: `Bearer ${token}` },
    });
    const current = await app.request(
      `${baseUrl}/api/v1/credentials/current`,
      asLogin(refreshed.access_token),
    );
    expect(current.status).toBe(200);
    await expect(current.json()).resolves.toMatchObject({
      type: "oauth_token",
      id: refreshedPayload.jti,
      organization_id: user.organizationId,
      workspace_id: extraWorkspace.id,
      workspace_name: "Training Lab",
      organization_slug: expect.any(String),
      user: { id: user.userId },
    });
    // It acts only in its workspace and is not exchanged for an inference key.
    expect(
      (
        await app.request(
          `${baseUrl}/api/v1/workspaces/${user.workspaceId}/tasks`,
          asLogin(refreshed.access_token),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request(
          `${baseUrl}/api/v1/credentials/current/inference-keys`,
          asLogin(refreshed.access_token, { method: "POST" }),
        )
      ).status,
    ).toBe(403);
    const [header, claims, signature] = refreshed.access_token.split(".");
    const tampered = Buffer.from(
      JSON.stringify({ ...decodeJwtPart(claims!), ws: user.workspaceId }),
    ).toString("base64url");
    expect(
      (
        await app.request(
          `${baseUrl}/api/v1/credentials/current`,
          asLogin(`${header}.${tampered}.${signature}`),
        )
      ).status,
    ).toBe(401);

    // Archive workspace -> refresh fails with invalid_grant and revokes refresh token.
    await workspaces.archiveWorkspace(user.userId, extraWorkspace.id);
    // An unexpired login token loses the workspace with it.
    expect(
      (
        await app.request(
          `${baseUrl}/api/v1/credentials/current`,
          asLogin(refreshed.access_token),
        )
      ).status,
    ).toBe(401);
    const revokedRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshed.refresh_token,
        client_id: clientId,
        resource: baseUrl,
      }),
    });
    expect(revokedRes.status).toBe(400);
    expect(revokedRes.headers.get("cache-control")).toBe("no-store");
    await expect(revokedRes.json()).resolves.toMatchObject({
      error: "invalid_grant",
      error_description: "Workspace access is no longer active.",
    });

    const { rows: opaqueAfterRevoke } = await testDatabase.pool.query(
      "select id from oauth_access_tokens where client_id = $1",
      [clientId],
    );
    expect(opaqueAfterRevoke).toHaveLength(0);
  });

  it("keeps MCP OAuth 100% backwards-compatible with opaque grado_ tokens", async () => {
    const user = await signInNewUser("mcp-compat@example.test");

    const registered = await app.request(
      `${baseUrl}/api/auth/oauth2/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Desktop",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
        }),
      },
    );
    expect(registered.status).toBe(201);
    const { client_id: clientId } = (await registered.json()) as {
      client_id: string;
    };

    const verifier = randomBytes(32).toString("base64url");
    const authorize = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "mcp offline_access",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: mcpResource,
    });

    const consentPage = await redirectLocation(
      await app.request(`${baseUrl}/api/auth/oauth2/authorize?${authorize}`, {
        headers: { Cookie: user.cookie },
      }),
    );

    await app.request(`${baseUrl}/api/v1/me/oauth-workspace`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({ workspace_id: user.workspaceId }),
    });

    const callback = await redirectLocation(
      await app.request(`${baseUrl}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: user.cookie,
          Origin: consoleUrl,
        },
        body: JSON.stringify({
          accept: true,
          oauth_query: consentPage.search.slice(1),
        }),
      }),
    );

    const tokenRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code")!,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource: mcpResource,
      }),
    });
    expect(tokenRes.status).toBe(200);
    const body = (await tokenRes.json()) as {
      access_token: string;
      scope: string;
    };
    expect(body.access_token).toMatch(/^grado_[A-Za-z]{32}$/);
    expect(body.scope).toBe("mcp offline_access");

    const authenticated = await workspaces.authenticateCredential(
      body.access_token,
    );
    expect(authenticated).toMatchObject({
      credential: "oauth_token",
      workspaceId: user.workspaceId,
      oauthClientId: clientId,
    });
  });

  it("supports the full RFC 8628 Device Authorization Grant lifecycle, polling backoff, single-consume, refresh rotation, replay family revocation, and RFC 7009 revoke", async () => {
    const user = await signInNewUser("device-flow@example.test");
    const extraWorkspace = await workspaces.createWorkspace(
      user.userId,
      user.organizationId,
      { name: "Device Lab" },
    );

    // 1. Validation failures on /device/code
    const unknownClient = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: "unknown-client" }),
      },
    );
    expect(unknownClient.status).toBe(400);
    await expect(unknownClient.json()).resolves.toMatchObject({
      error: "invalid_client",
    });

    const mixedScope = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: "grad-cli",
          scope: "mcp training",
        }),
      },
    );
    expect(mixedScope.status).toBe(400);
    await expect(mixedScope.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });

    const mcpForBuiltIn = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: "grad-cli",
          resource: mcpResource,
          scope: "mcp offline_access",
        }),
      },
    );
    expect(mcpForBuiltIn.status).toBe(400);
    await expect(mcpForBuiltIn.json()).resolves.toMatchObject({
      error: "invalid_target",
    });

    // 2. Start device flow with built-in grad-cli
    const startRes = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: "grad-cli" }),
      },
    );
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get("cache-control")).toBe("no-store");
    const started = (await startRes.json()) as {
      device_code: string;
      user_code: string;
      verification_uri: string;
      verification_uri_complete: string;
      expires_in: number;
      interval: number;
    };
    expect(started.user_code).toMatch(
      new RegExp(
        `^[${DEVICE_USER_CODE_ALPHABET}]{4}-[${DEVICE_USER_CODE_ALPHABET}]{4}$`,
      ),
    );
    expect(started.verification_uri).toBe(`${consoleUrl}/oauth/device`);
    expect(started.verification_uri_complete).toBe(
      `${consoleUrl}/oauth/device?user_code=${started.user_code}`,
    );
    expect(started.expires_in).toBe(600);
    expect(started.interval).toBe(5);

    const poll = (overrides: Record<string, string> = {}) =>
      app.request(`${baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
          device_code: started.device_code,
          client_id: "grad-cli",
          ...overrides,
        }),
      });

    // 3. Pending + slow_down + mismatched client/resource checks
    const wrongClient = await poll({ client_id: "other-client" });
    expect(wrongClient.status).toBe(400);
    await expect(wrongClient.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    const wrongResource = await poll({ resource: mcpResource });
    expect(wrongResource.status).toBe(400);
    await expect(wrongResource.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    const pending1 = await poll();
    expect(pending1.status).toBe(400);
    await expect(pending1.json()).resolves.toMatchObject({
      error: "authorization_pending",
    });

    // Polling again after 2 seconds (<5s) triggers slow_down and bumps interval to 10s
    currentTime = new Date(currentTime.getTime() + 2_000);
    const slow1 = await poll();
    expect(slow1.status).toBe(400);
    await expect(slow1.json()).resolves.toMatchObject({ error: "slow_down" });

    // Polling again after 6 seconds (<10s) still triggers slow_down (bumps to 15s)
    currentTime = new Date(currentTime.getTime() + 6_000);
    const slow2 = await poll();
    expect(slow2.status).toBe(400);
    await expect(slow2.json()).resolves.toMatchObject({ error: "slow_down" });

    // Polling after 16 seconds (>=15s) returns authorization_pending
    currentTime = new Date(currentTime.getTime() + 16_000);
    const pending2 = await poll();
    expect(pending2.status).toBe(400);
    await expect(pending2.json()).resolves.toMatchObject({
      error: "authorization_pending",
    });

    // 4. Console lookup (case-insensitive, spaces instead of hyphen) & approve
    const lookupRes = await app.request(
      `${baseUrl}/api/v1/me/oauth-device?user_code=${encodeURIComponent(
        started.user_code.toLowerCase().replace("-", " "),
      )}`,
      { headers: { Cookie: user.cookie } },
    );
    expect(lookupRes.status).toBe(200);
    const lookedUp = (await lookupRes.json()) as Record<string, unknown>;
    expect(lookedUp).toMatchObject({
      client_name: "grad CLI",
      scopes: ["training", "offline_access"],
      resource: baseUrl,
    });
    expect(lookedUp).not.toHaveProperty("device_code");

    const approveRes = await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: started.user_code,
        accept: true,
        workspace_id: extraWorkspace.id,
      }),
    });
    expect(approveRes.status).toBe(200);
    await expect(approveRes.json()).resolves.toEqual({ status: "approved" });

    // Second approval attempt returns 409 conflict
    const duplicateApprove = await app.request(
      `${baseUrl}/api/v1/me/oauth-device`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: user.cookie,
          Origin: consoleUrl,
        },
        body: JSON.stringify({
          user_code: started.user_code,
          accept: true,
          workspace_id: extraWorkspace.id,
        }),
      },
    );
    expect(duplicateApprove.status).toBe(409);

    // 5. Concurrent poll race -> atomic single-consume: exactly one 200 and one 400 invalid_grant
    const [raceA, raceB] = await Promise.all([
      poll({ resource: baseUrl }),
      poll({ resource: baseUrl }),
    ]);
    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    const winner = raceA.status === 200 ? raceA : raceB;
    const loser = raceA.status === 200 ? raceB : raceA;
    await expect(loser.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    expect(winner.headers.get("cache-control")).toBe("no-store");
    expect(winner.headers.get("pragma")).toBe("no-cache");
    const issued = (await winner.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token: string;
      scope: string;
    };
    expect(issued.token_type).toBe("Bearer");
    expect(issued.expires_in).toBe(600);
    expect(issued.scope).toBe("training offline_access");
    expect(issued.refresh_token).toMatch(/^gradr_[A-Za-z0-9_-]{43}$/);

    const jwks = await fetchJwks();
    const { payload } = verifyEs256Jwt(issued.access_token, jwks);
    expect(payload).toMatchObject({
      iss: baseUrl,
      aud: "training",
      sub: `user:${user.userId}`,
      org: user.organizationId,
      ws: extraWorkspace.id,
      role: user.role,
    });

    // 6. Refresh token rotation
    const refresh1 = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
        client_id: "grad-cli",
      }),
    });
    expect(refresh1.status).toBe(200);
    const rotated = (await refresh1.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };
    expect(rotated.expires_in).toBe(600);
    expect(rotated.refresh_token).toMatch(/^gradr_[A-Za-z0-9_-]{43}$/);
    expect(rotated.refresh_token).not.toBe(issued.refresh_token);
    verifyEs256Jwt(rotated.access_token, jwks);

    // Mismatched client_id fails WITHOUT revoking rotated token
    const badClientRefresh = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: rotated.refresh_token,
          client_id: "wrong-client",
        }),
      },
    );
    expect(badClientRefresh.status).toBe(400);

    // 7. Replay detection: reusing old token revokes the ENTIRE family (including rotated.refresh_token!)
    const replay = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: issued.refresh_token,
        client_id: "grad-cli",
      }),
    });
    expect(replay.status).toBe(400);
    await expect(replay.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    const afterReplay = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: rotated.refresh_token,
        client_id: "grad-cli",
      }),
    });
    expect(afterReplay.status).toBe(400);
    await expect(afterReplay.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    // 8. Denied flow
    const deniedStart = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "grad-cli" }),
      })
    ).json()) as { device_code: string; user_code: string };

    const denyRes = await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({ user_code: deniedStart.user_code, accept: false }),
    });
    expect(denyRes.status).toBe(200);
    await expect(denyRes.json()).resolves.toEqual({ status: "denied" });

    const deniedPoll = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: deniedStart.device_code,
        client_id: "grad-cli",
      }),
    });
    expect(deniedPoll.status).toBe(400);
    await expect(deniedPoll.json()).resolves.toMatchObject({
      error: "access_denied",
    });

    // 9. Expired device code
    const expiringStart = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "grad-cli" }),
      })
    ).json()) as { device_code: string; user_code: string };

    currentTime = new Date(currentTime.getTime() + 601_000);
    const expiredLookup = await app.request(
      `${baseUrl}/api/v1/me/oauth-device?user_code=${expiringStart.user_code}`,
      { headers: { Cookie: user.cookie } },
    );
    expect(expiredLookup.status).toBe(404);

    const expiredPoll = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: expiringStart.device_code,
        client_id: "grad-cli",
      }),
    });
    expect(expiredPoll.status).toBe(400);
    await expect(expiredPoll.json()).resolves.toMatchObject({
      error: "expired_token",
    });

    // 10. RFC 7009 revocation for gradr_ refresh token (plus unknown token returning 200)
    const revokableStart = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "grad-cli" }),
      })
    ).json()) as { device_code: string; user_code: string };

    await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: revokableStart.user_code,
        accept: true,
        workspace_id: user.workspaceId,
      }),
    });
    const revokableTokens = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
          device_code: revokableStart.device_code,
          client_id: "grad-cli",
        }),
      })
    ).json()) as { refresh_token: string };

    const revokeRes = await app.request(`${baseUrl}/api/auth/oauth2/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: revokableTokens.refresh_token,
        client_id: "grad-cli",
      }),
    });
    expect(revokeRes.status).toBe(200);

    const refreshAfterRevoke = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: revokableTokens.refresh_token,
          client_id: "grad-cli",
        }),
      },
    );
    expect(refreshAfterRevoke.status).toBe(400);
    await expect(refreshAfterRevoke.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    const unknownRevoke = await app.request(
      `${baseUrl}/api/auth/oauth2/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: `gradr_${"x".repeat(43)}`,
        }),
      },
    );
    expect(unknownRevoke.status).toBe(200);

    // 11. Workspace archival revokes device refresh family on next refresh
    const archiveStart = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "grad-cli" }),
      })
    ).json()) as { device_code: string; user_code: string };

    await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: archiveStart.user_code,
        accept: true,
        workspace_id: extraWorkspace.id,
      }),
    });
    const archiveTokens = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
          device_code: archiveStart.device_code,
          client_id: "grad-cli",
        }),
      })
    ).json()) as { refresh_token: string };

    await workspaces.archiveWorkspace(user.userId, extraWorkspace.id);
    const archivedRefresh = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: archiveTokens.refresh_token,
          client_id: "grad-cli",
        }),
      },
    );
    expect(archivedRefresh.status).toBe(400);
    await expect(archivedRefresh.json()).resolves.toMatchObject({
      error: "invalid_grant",
      error_description: "Workspace access is no longer active.",
    });
  });

  it("issues an MCP opaque token via device code for a registered public client", async () => {
    const user = await signInNewUser("device-mcp@example.test");

    const registered = await app.request(
      `${baseUrl}/api/auth/oauth2/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Headless MCP CLI",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
        }),
      },
    );
    expect(registered.status).toBe(201);
    const { client_id: clientId } = (await registered.json()) as {
      client_id: string;
    };

    const startRes = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          resource: mcpResource,
          scope: "mcp offline_access",
        }),
      },
    );
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as {
      device_code: string;
      user_code: string;
    };

    const approve = await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: started.user_code,
        accept: true,
        workspace_id: user.workspaceId,
      }),
    });
    expect(approve.status).toBe(200);

    const tokenRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: started.device_code,
        client_id: clientId,
        resource: mcpResource,
      }),
    });
    expect(tokenRes.status).toBe(200);
    const body = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(body.access_token).toMatch(/^grado_[A-Za-z]{32}$/);
    expect(body.refresh_token).toMatch(/^gradr_[A-Za-z0-9_-]{43}$/);
    expect(body.scope).toBe("mcp offline_access");

    const owner = await workspaces.authenticateCredential(body.access_token);
    expect(owner).toMatchObject({
      credential: "oauth_token",
      workspaceId: user.workspaceId,
      oauthClientId: clientId,
    });

    // MCP-only client cannot request training resource (explicitly or by omitting resource/scope).
    const mcpAsTrainingExplicit = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          resource: baseUrl,
          scope: "training offline_access",
        }),
      },
    );
    expect(mcpAsTrainingExplicit.status).toBe(400);
    await expect(mcpAsTrainingExplicit.json()).resolves.toMatchObject({
      error: "invalid_target",
    });

    const mcpAsTrainingDefault = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId }),
      },
    );
    expect(mcpAsTrainingDefault.status).toBe(400);
    await expect(mcpAsTrainingDefault.json()).resolves.toMatchObject({
      error: "invalid_target",
    });

    // A client whose stored scopes omit offline_access and mcp cannot request them.
    const trainingOnlyReg = await app.request(
      `${baseUrl}/api/auth/oauth2/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Scoped Training CLI",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code"],
          scope: "training",
        }),
      },
    );
    expect(trainingOnlyReg.status).toBe(201);
    const { client_id: trainingOnlyClientId } =
      (await trainingOnlyReg.json()) as { client_id: string };

    await testDatabase.pool.query(
      "update oauth_clients set scopes = $2 where client_id = $1",
      [trainingOnlyClientId, ["training"]],
    );

    const trainingAsMcp = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: trainingOnlyClientId,
          resource: mcpResource,
          scope: "mcp",
        }),
      },
    );
    expect(trainingAsMcp.status).toBe(400);
    await expect(trainingAsMcp.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });

    const extraOfflineScope = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: trainingOnlyClientId,
          resource: baseUrl,
          scope: "training offline_access",
        }),
      },
    );
    expect(extraOfflineScope.status).toBe(400);
    await expect(extraOfflineScope.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });

    const allowedScopedStart = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: trainingOnlyClientId,
          resource: baseUrl,
        }),
      },
    );
    expect(allowedScopedStart.status).toBe(200);
  });

  it("rejects refreshes and device polls for disabled or deleted dynamic OAuth clients and revokes the token family", async () => {
    const user = await signInNewUser("disabled-client@example.test");

    const registered = await app.request(
      `${baseUrl}/api/auth/oauth2/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Dynamic Training CLI",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          scope: "training offline_access",
        }),
      },
    );
    expect(registered.status).toBe(201);
    const { client_id: clientId } = (await registered.json()) as {
      client_id: string;
    };

    const startRes = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          resource: baseUrl,
          scope: "training offline_access",
        }),
      },
    );
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as {
      device_code: string;
      user_code: string;
    };

    const approve = await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: started.user_code,
        accept: true,
        workspace_id: user.workspaceId,
      }),
    });
    expect(approve.status).toBe(200);

    const tokenRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: started.device_code,
        client_id: clientId,
        resource: baseUrl,
      }),
    });
    expect(tokenRes.status).toBe(200);
    const initial = (await tokenRes.json()) as { refresh_token: string };

    // Refresh works while client is enabled.
    const activeRefresh = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: initial.refresh_token,
          client_id: clientId,
          resource: baseUrl,
        }),
      },
    );
    expect(activeRefresh.status).toBe(200);
    const rotated = (await activeRefresh.json()) as { refresh_token: string };

    // Disable the dynamic client -> refresh fails and revokes the family.
    await testDatabase.pool.query(
      "update oauth_clients set disabled = true where client_id = $1",
      [clientId],
    );

    const disabledRefresh = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: rotated.refresh_token,
          client_id: clientId,
          resource: baseUrl,
        }),
      },
    );
    expect(disabledRefresh.status).toBe(400);
    await expect(disabledRefresh.json()).resolves.toMatchObject({
      error: "invalid_grant",
      error_description: "The OAuth client is disabled or no longer exists.",
    });

    // Re-enabling the client must not resurrect the revoked refresh family.
    await testDatabase.pool.query(
      "update oauth_clients set disabled = false where client_id = $1",
      [clientId],
    );

    const afterReenable = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: rotated.refresh_token,
          client_id: clientId,
          resource: baseUrl,
        }),
      },
    );
    expect(afterReenable.status).toBe(400);
    await expect(afterReenable.json()).resolves.toMatchObject({
      error: "invalid_grant",
    });

    // Deleting a dynamic client after approval rejects device polling.
    const secondStart = (await (
      await app.request(`${baseUrl}/api/auth/oauth2/device/code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          resource: baseUrl,
          scope: "training offline_access",
        }),
      })
    ).json()) as { device_code: string; user_code: string };

    await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: secondStart.user_code,
        accept: true,
        workspace_id: user.workspaceId,
      }),
    });

    await testDatabase.pool.query(
      "delete from oauth_clients where client_id = $1",
      [clientId],
    );

    const deletedPoll = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: secondStart.device_code,
        client_id: clientId,
        resource: baseUrl,
      }),
    });
    expect(deletedPoll.status).toBe(400);
    await expect(deletedPoll.json()).resolves.toMatchObject({
      error: "invalid_grant",
      error_description: "The OAuth client is disabled or no longer exists.",
    });
  });

  it("applies and persists requested scope reductions during device refresh rotation", async () => {
    const user = await signInNewUser("scope-reduce@example.test");

    const startRes = await app.request(
      `${baseUrl}/api/auth/oauth2/device/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: "grad-cli",
          resource: baseUrl,
          scope: "training offline_access",
        }),
      },
    );
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as {
      device_code: string;
      user_code: string;
    };

    const approve = await app.request(`${baseUrl}/api/v1/me/oauth-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        user_code: started.user_code,
        accept: true,
        workspace_id: user.workspaceId,
      }),
    });
    expect(approve.status).toBe(200);

    const tokenRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: OAUTH_DEVICE_CODE_GRANT_TYPE,
        device_code: started.device_code,
        client_id: "grad-cli",
      }),
    });
    expect(tokenRes.status).toBe(200);
    const initial = (await tokenRes.json()) as {
      refresh_token: string;
      scope: string;
    };
    expect(initial.scope).toBe("training offline_access");

    // Dropping the resource access scope fails without consuming the refresh token.
    const dropAccessScope = await app.request(
      `${baseUrl}/api/auth/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: initial.refresh_token,
          client_id: "grad-cli",
          scope: "offline_access",
        }),
      },
    );
    expect(dropAccessScope.status).toBe(400);
    await expect(dropAccessScope.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });

    // Narrowing to `training` persists and returns only `training`.
    const narrowedRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: initial.refresh_token,
        client_id: "grad-cli",
        scope: "training",
      }),
    });
    expect(narrowedRes.status).toBe(200);
    const narrowed = (await narrowedRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(narrowed.scope).toBe("training");
    expect(narrowed.refresh_token).not.toBe(initial.refresh_token);

    // Attempting to re-expand to `training offline_access` is rejected.
    const reexpand = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: narrowed.refresh_token,
        client_id: "grad-cli",
        scope: "training offline_access",
      }),
    });
    expect(reexpand.status).toBe(400);
    await expect(reexpand.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });

    // Subsequent default refresh retains the reduced `training` scope.
    const followUpRes = await app.request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: narrowed.refresh_token,
        client_id: "grad-cli",
      }),
    });
    expect(followUpRes.status).toBe(200);
    const followUp = (await followUpRes.json()) as { scope: string };
    expect(followUp.scope).toBe("training");
  });
});
