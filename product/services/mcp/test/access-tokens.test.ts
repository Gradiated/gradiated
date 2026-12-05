import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { AuthError, staticJwks } from "@gradiated/auth";
import { describe, expect, it } from "vitest";

import { mcpAccessTokens } from "../src/access-tokens.js";
import { parseMcpEnvironment } from "../src/environment.js";

const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const jwks = staticJwks({
  keys: [
    {
      ...keys.publicKey.export({ format: "jwk" }),
      kid: "test-key",
      alg: "ES256",
      use: "sig",
    },
  ],
});

const segment = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const accessToken = (audience: string) => {
  const iat = Math.floor(Date.now() / 1000);
  const signed = `${segment({ alg: "ES256", typ: "at+jwt", kid: "test-key" })}.${segment(
    {
      iss: "https://api.gradiated.com",
      aud: audience,
      sub: randomUUID(),
      ws: randomUUID(),
      org: randomUUID(),
      client_id: "mcp-client",
      scope: "mcp offline_access",
      iat,
      exp: iat + 600,
      jti: randomUUID(),
    },
  )}`;
  const signature = sign("sha256", Buffer.from(signed), {
    key: keys.privateKey,
    dsaEncoding: "ieee-p1363",
  });

  return `grada_${signed}.${signature.toString("base64url")}`;
};

// main.ts builds its verifier this way from the production defaults.
describe("MCP's access-token verifier from the environment", () => {
  const { verifier } = mcpAccessTokens(
    parseMcpEnvironment({ MCP_PUBLIC_URL: "https://mcp.gradiated.com" }),
    jwks,
  );

  it("accepts a token for the MCP resource from the API's issuer", async () => {
    await expect(
      verifier.verify(accessToken("https://mcp.gradiated.com/mcp")),
    ).resolves.toMatchObject({ kind: "user", clientId: "mcp-client" });
  });

  it.each([
    ["the training audience", "https://api.gradiated.com"],
    ["MCP's origin without /mcp", "https://mcp.gradiated.com"],
  ])("refuses a token for %s", async (_name, audience) => {
    await expect(verifier.verify(accessToken(audience))).rejects.toMatchObject({
      constructor: AuthError,
      reason: "aud",
    });
  });
});
