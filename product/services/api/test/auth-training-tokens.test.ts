import {
  createPublicKey,
  randomUUID,
  verify,
  type JsonWebKey,
} from "node:crypto";

import type { ControlDatabase } from "@gradiated/control";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import { createAuthService } from "../src/auth/service.js";
import { trainingJwt } from "../src/auth/training-tokens.js";

const records = vi.hoisted(() => ({
  user: [] as Record<string, unknown>[],
  session: [] as Record<string, unknown>[],
  account: [] as Record<string, unknown>[],
  verification: [] as Record<string, unknown>[],
  oauthClient: [] as Record<string, unknown>[],
  oauthResource: [] as Record<string, unknown>[],
  oauthClientResource: [] as Record<string, unknown>[],
  oauthRefreshToken: [] as Record<string, unknown>[],
  oauthAccessToken: [] as Record<string, unknown>[],
  oauthConsent: [] as Record<string, unknown>[],
  oauthClientAssertion: [] as Record<string, unknown>[],
  jwks: [] as Record<string, unknown>[],
}));

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");

  return { drizzleAdapter: () => memoryAdapter(records) };
});

beforeEach(() => {
  for (const rows of Object.values(records)) rows.length = 0;
});

const baseUrl = "https://api.gradiated.test";
const subject = {
  userId: "0198ae50-94d8-7d4d-a8be-9f9b44b8c774",
  organizationId: "0198ae5a-1c62-7b2b-9df2-29d8a5d7d3a4",
  workspaceId: "0198ae5a-2529-7c1a-801b-dc9d5f876a94",
  role: "admin" as const,
};

const secret = "local-only-not-secret-change-in-production-0001";

const createAuth = () =>
  createAuthService({} as ControlDatabase, {
    baseUrl,
    oauth: {
      consoleUrl: "https://console.gradiated.test",
      mcpResource: "https://mcp.gradiated.test/mcp",
    },
    secret,
    trustedOrigins: [baseUrl],
    onUserCreated: async () => undefined,
    sendMagicLink: async () => undefined,
    sendOtp: async () => undefined,
  });

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;

const jwks = async (auth: ReturnType<typeof createAuth>) => {
  const response = await auth.handler(new Request(`${baseUrl}/api/auth/jwks`));
  expect(response.status).toBe(200);

  return ((await response.json()) as { keys: (JsonWebKey & { kid: string })[] })
    .keys;
};

it("signs an ES256 training token that the published keys verify", async () => {
  const auth = createAuth();

  const { token, expiresAt } = await auth.signTrainingToken(subject);

  const [header = "", payload = "", signature = ""] = token.split(".");
  const claims = decode(payload);
  const keys = await jwks(auth);
  const key = keys.find((candidate) => candidate.kid === decode(header).kid);

  expect(decode(header)).toMatchObject({ alg: "ES256" });
  expect(key).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256" });
  expect(key).not.toHaveProperty("d");
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      {
        key: createPublicKey({ key: key!, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(signature, "base64url"),
    ),
  ).toBe(true);
  expect(claims).toEqual({
    iss: baseUrl,
    aud: "training",
    sub: `user:${subject.userId}`,
    org: subject.organizationId,
    ws: subject.workspaceId,
    role: "admin",
    jti: expect.any(String),
    iat: expect.any(Number),
    exp: (claims.iat as number) + 600,
  });
  expect(expiresAt.getTime()).toBe((claims.exp as number) * 1000);
});

it("signs every token with one key until it rotates", async () => {
  const auth = createAuth();

  const first = await auth.signTrainingToken(subject);
  const second = await auth.signTrainingToken(subject);

  const kid = (token: string) => decode(token.split(".")[0] ?? "").kid;
  expect(kid(second.token)).toBe(kid(first.token));
  expect(decode(first.token.split(".")[1] ?? "").jti).not.toBe(
    decode(second.token.split(".")[1] ?? "").jti,
  );
  expect(await jwks(auth)).toHaveLength(1);
});

it("does not serve the plugin's workspace-less session token", async () => {
  const response = await createAuth().handler(
    new Request(`${baseUrl}/api/auth/token`),
  );

  expect(response.status).toBe(404);
});

it.each([
  { service: "inference", scopes: ["artifacts:pin" as const] },
  { service: "control", scopes: ["workspaces:admin" as const] },
])(
  "signs a short-lived $service token for grad's internal listener",
  async ({ service, scopes }) => {
    const auth = createAuth();
    const consoleToken = await auth.signTrainingToken(subject);

    const { token, expiresAt } = await auth.signServiceToken({
      service,
      workspaceId: subject.workspaceId,
      scopes,
    });

    const [header = "", payload = ""] = token.split(".");
    const claims = decode(payload);
    expect(decode(header)).toMatchObject({
      alg: "ES256",
      kid: decode(consoleToken.token.split(".")[0] ?? "").kid,
    });
    expect(claims).toEqual({
      iss: baseUrl,
      aud: "training",
      sub: `service:${service}`,
      ws: subject.workspaceId,
      scopes,
      jti: expect.any(String),
      iat: expect.any(Number),
      exp: (claims.iat as number) + 300,
    });
    expect(claims).not.toHaveProperty("role");
    expect(expiresAt.getTime()).toBe((claims.exp as number) * 1000);
  },
);

it.each([
  { service: "Inference", scopes: ["artifacts:pin"] },
  { service: "inference", scopes: [] },
  // Scopes grad must never see on a service token.
  { service: "inference", scopes: ["admin"] },
  { service: "inference", scopes: ["artifacts:pin", "trainer:worker"] },
  { service: "inference", scopes: ["runs:write"] },
  {
    service: "inference",
    scopes: ["artifacts:pin"],
    workspaceId: "../other-workspace",
  },
])(
  "refuses a service token for $service with $scopes",
  async ({ workspaceId = subject.workspaceId, ...input }) => {
    await expect(
      createAuth().signServiceToken({
        ...input,
        workspaceId,
        scopes: input.scopes as ["artifacts:pin"],
      }),
    ).rejects.toThrow();
    expect(records.jwks).toHaveLength(0);
  },
);

describe("verifyTrainingToken", () => {
  // Signs any claims with the service's own key, as a forger holding it could not.
  const signClaims = async (payload: Record<string, unknown>) => {
    const signer = betterAuth({
      baseURL: baseUrl,
      secret,
      database: memoryAdapter(records),
      plugins: [trainingJwt(baseUrl)],
    });
    const { token } = await signer.api.signJWT({ body: { payload } });

    return token;
  };

  const memberClaims = () => {
    const iat = Math.floor(Date.now() / 1000);

    return {
      sub: `user:${subject.userId}`,
      org: subject.organizationId,
      ws: subject.workspaceId,
      role: subject.role,
      jti: randomUUID(),
      iat,
      exp: iat + 600,
    };
  };

  it("accepts the training token grad login holds", async () => {
    const auth = createAuth();
    const { token } = await auth.signTrainingToken(subject);

    await expect(auth.verifyTrainingToken(token)).resolves.toEqual({
      tokenId: decode(token.split(".")[1] ?? "").jti,
      userId: subject.userId,
      organizationId: subject.organizationId,
      workspaceId: subject.workspaceId,
    });
  });

  it("rejects a token whose claims were changed after signing", async () => {
    const auth = createAuth();
    const { token } = await auth.signTrainingToken(subject);
    const [header, payload, signature] = token.split(".") as [
      string,
      string,
      string,
    ];
    const tampered = Buffer.from(
      JSON.stringify({
        ...decode(payload),
        ws: "0198ae5a-2529-7c1a-801b-dc9d5f876a95",
      }),
    ).toString("base64url");

    await expect(
      auth.verifyTrainingToken(`${header}.${tampered}.${signature}`),
    ).resolves.toBeNull();
  });

  it("rejects a token signed by another service's key", async () => {
    const { token } = await createAuth().signTrainingToken(subject);
    for (const rows of Object.values(records)) rows.length = 0;
    const auth = createAuth();
    await auth.signTrainingToken(subject);

    await expect(auth.verifyTrainingToken(token)).resolves.toBeNull();
  });

  it.each([
    ["an expired token", { iat: -700, exp: -60 }],
    ["another audience", { aud: "https://mcp.gradiated.test/mcp" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["a lifetime beyond ten minutes", { exp: 7200 }],
    ["a service subject", { sub: "service:inference" }],
    ["a subject that is not a user ID", { sub: "user:../admin" }],
    ["no workspace", { ws: undefined }],
    ["no organization", { org: undefined }],
    ["no token ID", { jti: undefined }],
  ])("rejects %s", async (_name, overrides) => {
    const auth = createAuth();
    await auth.signTrainingToken(subject);
    const claims: Record<string, unknown> = memberClaims();
    const now = Math.floor(Date.now() / 1000);
    for (const [claim, value] of Object.entries(overrides))
      claims[claim] =
        typeof value === "number" && (claim === "iat" || claim === "exp")
          ? now + value
          : value;

    await expect(
      auth.verifyTrainingToken(await signClaims(claims)),
    ).resolves.toBeNull();
  });

  it("accepts claims signed the same way, so the rejections above are the overrides", async () => {
    const auth = createAuth();
    await auth.signTrainingToken(subject);

    await expect(
      auth.verifyTrainingToken(await signClaims(memberClaims())),
    ).resolves.toMatchObject({ userId: subject.userId });
  });

  it("rejects a service token", async () => {
    const auth = createAuth();
    const { token } = await auth.signServiceToken({
      service: "inference",
      workspaceId: subject.workspaceId,
      scopes: ["artifacts:pin"],
    });

    await expect(auth.verifyTrainingToken(token)).resolves.toBeNull();
  });

  it.each(["", "grad_abc", "eyJ.not-a-jwt", "a.b.c"])(
    "rejects %j without a key lookup",
    async (token) => {
      await expect(createAuth().verifyTrainingToken(token)).resolves.toBeNull();
      expect(records.jwks).toHaveLength(0);
    },
  );
});
