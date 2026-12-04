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
  const invalid: [string, string][] = [];

  beforeAll(async () => {
    harness = await createOAuthHarness();
    const user = await harness.signInNewUser("endpoints@example.test");
    const { token } = await harness.auth.signTrainingToken({
      userId: user.userId,
      organizationId: user.organizationId,
      workspaceId: user.workspaceId,
      role: "admin",
    });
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

  it("answers introspection without a server error", async () => {
    for (const [name, token] of invalid) {
      const response = await harness.request("/api/auth/oauth2/introspect", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, client_id: "grad-cli" }),
      });

      expect(response.status, name).toBeLessThan(500);
      if (response.status === 200)
        expect(await response.json(), name).toMatchObject({ active: false });
    }
  });

  it("answers revocation without a server error", async () => {
    for (const [name, token] of invalid) {
      const response = await harness.request("/api/auth/oauth2/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token,
          token_type_hint: "access_token",
          client_id: "grad-cli",
        }),
      });

      expect(response.status, name).toBeLessThan(500);
    }
  });
});
