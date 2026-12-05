import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";

import { symmetricDecrypt } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  authSecret,
  consoleUrl,
  createOAuthHarness,
  type OAuthHarness,
} from "./support/oauth-harness.js";

// The issuer's own signing key, so claim checks run after a valid signature.
const issuerKey = async (harness: OAuthHarness) => {
  const { rows } = await harness.pool.query<{ private_key: string }>(
    "select private_key from jwks order by created_at desc limit 1",
  );
  const jwk = await symmetricDecrypt({
    key: authSecret,
    data: JSON.parse(rows[0]!.private_key),
  });

  return createPrivateKey({ key: JSON.parse(jwk), format: "jwk" });
};

const segment = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const parts = (jwt: string) => jwt.split(".") as [string, string, string];

const signWith = (
  key: KeyObject,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
) => {
  const signed = `${segment(header)}.${segment(payload)}`;
  const signature = sign("sha256", Buffer.from(signed), {
    key,
    dsaEncoding: "ieee-p1363",
  });

  return `${signed}.${signature.toString("base64url")}`;
};

describe("OAuth endpoints refuse invalid JWTs without a server error", () => {
  let harness: OAuthHarness;
  let valid = "";
  const invalid: [string, string][] = [];

  beforeAll(async () => {
    harness = await createOAuthHarness();
    const user = await harness.signInNewUser("endpoints@example.test");
    const { token: prefixed } = await harness.auth.signAccessToken({
      userId: user.userId,
      organizationId: user.organizationId,
      workspaceId: user.workspaceId,
      audience: harness.auth.resources.training,
      scopes: ["training"],
      clientId: "gradiated-console",
    });
    valid = prefixed;
    const token = prefixed.slice("grada_".length);
    const [header, payload, signature] = parts(token);
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const stranger = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const realHeader = JSON.parse(
      Buffer.from(header, "base64url").toString("utf8"),
    ) as Record<string, unknown>;

    invalid.push(
      [
        "a tampered payload",
        `${header}.${segment({ ...claims, ws: "00000000-0000-4000-8000-000000000000" })}.${signature}`,
      ],
      [
        "an unknown kid",
        signWith(
          stranger.privateKey,
          { ...realHeader, kid: "unknown-kid" },
          claims,
        ),
      ],
      [
        "another key under a known kid",
        signWith(stranger.privateKey, realHeader, claims),
      ],
      [
        "a wrong issuer",
        signWith(await issuerKey(harness), realHeader, {
          ...claims,
          iss: "https://attacker.example",
        }),
      ],
      ["alg none", `${segment({ alg: "none", typ: "JWT" })}.${payload}.`],
      ["a truncated token", `${header}.${payload}`],
    );
  });

  afterAll(() => harness.dispose());

  it("signs the wrong-issuer case with the issuer's own key", async () => {
    const wrongIssuer = invalid.find(([name]) => name === "a wrong issuer")![1];
    const [header, payload, signature] = parts(wrongIssuer);
    const { keys } = await harness.fetchJwks();
    const kid = (
      JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as {
        kid: string;
      }
    ).kid;
    const jwk = keys.find((key) => key.kid === kid)!;

    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        {
          key: createPublicKey({ key: jwk as never, format: "jwk" }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("answers userinfo with 401", async () => {
    for (const [name, token] of invalid) {
      const response = await harness.request("/api/auth/oauth2/userinfo", {
        headers: { Authorization: `Bearer ${token}` },
      });

      expect(response.status, name).toBeGreaterThanOrEqual(400);
      expect(response.status, name).toBeLessThan(500);
    }
  });

  // A confidential client, so introspection gets past client authentication.
  const resourceServer = async () => {
    const user = await harness.signInNewUser(
      `rs-${Math.random().toString(36).slice(2)}@example.test`,
    );
    const registered = await harness.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: user.cookie,
        Origin: consoleUrl,
      },
      body: JSON.stringify({
        client_name: "resource server",
        redirect_uris: ["https://rs.example/callback"],
        token_endpoint_auth_method: "client_secret_basic",
        grant_types: ["authorization_code"],
      }),
    });
    expect(registered.status).toBe(201);
    const { client_id, client_secret } = (await registered.json()) as {
      client_id: string;
      client_secret: string;
    };

    return `Basic ${Buffer.from(`${client_id}:${client_secret}`).toString("base64")}`;
  };

  const publicClient = async () => {
    const registered = await harness.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "public client",
        redirect_uris: ["http://127.0.0.1:43123/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    });
    expect(registered.status).toBe(201);

    return ((await registered.json()) as { client_id: string }).client_id;
  };

  it("answers introspection by an authenticated client with active: false", async () => {
    const authorization = await resourceServer();

    for (const [name, token] of invalid) {
      const response = await harness.request("/api/auth/oauth2/introspect", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: authorization,
        },
        body: new URLSearchParams({ token }),
      });

      expect(response.status, name).toBe(200);
      expect(await response.json(), name).toEqual({ active: false });
    }
  });

  // §3: an access token is grada_-prefixed everywhere; the bare JWT is not one.
  it("takes a valid token only with its grada_ prefix", async () => {
    const authorization = await resourceServer();
    const introspect = async (token: string) =>
      (
        await harness.request("/api/auth/oauth2/introspect", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: authorization,
          },
          body: new URLSearchParams({ token }),
        })
      ).json();
    const userinfo = async (token: string) =>
      harness.request("/api/auth/oauth2/userinfo", {
        headers: { Authorization: `Bearer ${token}` },
      });
    const bare = valid.slice("grada_".length);

    expect(await introspect(bare)).toEqual({ active: false });
    const refused = await userinfo(bare);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toMatchObject({
      error: "invalid_token",
      error_description: expect.stringMatching(/grada_/),
    });
    expect((await userinfo(valid)).status).not.toBe(500);
  });

  // The round-2 probes: a duplicated key or a body token must not get a bare
  // JWT past the prefix rule.
  it("refuses a duplicated token parameter at introspection and revocation", async () => {
    const authorization = await resourceServer();
    const bare = valid.slice("grada_".length);

    for (const path of [
      "/api/auth/oauth2/introspect",
      "/api/auth/oauth2/revoke",
    ]) {
      const response = await harness.request(path, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: authorization,
        },
        body: `token=junk&token=${bare}`,
      });

      expect(response.status, path).toBe(400);
      expect(await response.json(), path).toMatchObject({
        error: "invalid_request",
      });
    }
  });

  it.each([
    ["a bare JWT", () => valid.slice("grada_".length)],
    ["a grada_ token", () => valid],
  ])("refuses %s in a userinfo body", async (_name, token) => {
    const response = await harness.request("/api/auth/oauth2/userinfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: token() }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "invalid_token" });
  });

  it("answers revocation by a registered client without a server error", async () => {
    const clientId = await publicClient();

    for (const [name, token] of invalid) {
      const response = await harness.request("/api/auth/oauth2/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token,
          token_type_hint: "access_token",
          client_id: clientId,
        }),
      });

      expect(response.status, name).toBeLessThan(500);
      expect(await response.json(), name).not.toMatchObject({
        error: "invalid_client",
      });
    }
  });
});
