import { describe, expect, it } from "vitest";

import {
  AccessTokenKeysUnavailable,
  createAccessTokenVerifier,
  delegatedPrincipal,
  readBearer,
  servicePrincipal,
  userPrincipal,
  type AccessTokenClaims,
} from "../src/auth/credentials.js";
import bearerVectors from "@gradiated/auth/vectors/auth/bearer.json" with { type: "json" };
import keySets from "@gradiated/auth/vectors/auth/jwks.json" with { type: "json" };
import vectors from "@gradiated/auth/vectors/auth/tokens.json" with { type: "json" };

// The shared vectors from Gradiated/grad spec/fixtures/auth/, as the pinned
// @gradiated/auth ships them, through this API's adapter.
type Audience = keyof typeof vectors.audiences;
type Vector = (typeof vectors.cases)[number];

const vector = (name: string) =>
  vectors.cases.find((candidate) => candidate.name === name)!;
const NOW = vector("user_training").now;
const member = vector("user_training").expect.principal!;

const verifier = (now = NOW) =>
  createAccessTokenVerifier({
    issuer: vectors.issuer,
    jwks: async () => keySets.trusted,
    now: () => now * 1000,
  });

// The vectors' principal, from the adapter's claims.
const principalOf = (claims: AccessTokenClaims) => ({
  kind: claims.workspaceId === undefined ? "service" : "user",
  sub: claims.subject,
  ws: claims.workspaceId ?? null,
  org: claims.organizationId ?? null,
  scopes: claims.scopes,
  client_id: claims.clientId,
  act: claims.actor ?? null,
  jti: claims.tokenId ?? null,
  iat: claims.issuedAt,
  exp: claims.expiresAt,
});

const headers = (entries: Record<string, string>) => new Headers(entries);

describe("the shared access-token vectors", () => {
  it.each(vectors.cases)("$name: $description", async (vector: Vector) => {
    const verify = verifier(vector.now);
    const claims = await verify(
      vector.token,
      vectors.audiences[vector.audience as Audience],
    );

    if (vector.expect.valid)
      expect(claims && principalOf(claims)).toEqual(vector.expect.principal);
    else expect(claims, vector.expect.reason).toBeUndefined();
  });

  it.each(["client_id_missing", "client_id_empty", "client_id_null"])(
    "refuses %s: every token names its client",
    async (name) => {
      const { token, now, audience } = vector(name);

      expect(
        await verifier(now)(token, vectors.audiences[audience as Audience]),
      ).toBeUndefined();
    },
  );

  it("returns the member of a user token", async () => {
    const claims = await verifier()(
      vector("user_training").token,
      vectors.audiences.training,
    );

    expect(userPrincipal(claims!, "training")).toEqual({
      userId: member.sub,
      workspaceId: member.ws,
      organizationId: member.org,
      clientId: "grad-cli",
      scopes: ["training", "offline_access"],
    });
  });

  it("gives each route only its own kind of principal", async () => {
    const verify = verifier();
    const user = await verify(
      vector("user_training").token,
      vectors.audiences.training,
    );
    const service = await verify(
      vector("service_internal").token,
      vectors.audiences.internal,
    );
    const delegated = await verify(
      vector("delegated_internal").token,
      vectors.audiences.internal,
    );

    expect(userPrincipal(user!, "training")).toBeDefined();
    expect(servicePrincipal(user!)).toBeUndefined();
    expect(delegatedPrincipal(user!, "service:grad")).toBeUndefined();

    expect(servicePrincipal(service!)).toBeDefined();
    expect(userPrincipal(service!, "billing:prices")).toBeUndefined();
    expect(delegatedPrincipal(service!, "service:grad")).toBeUndefined();

    expect(
      delegatedPrincipal(delegated!, "service:grad", "models:deploy"),
    ).toMatchObject({ userId: member.sub, actor: "service:grad" });
    expect(delegatedPrincipal(delegated!, "service:other")).toBeUndefined();
    expect(
      delegatedPrincipal(delegated!, "service:grad", "models:read"),
    ).toBeUndefined();
    expect(userPrincipal(delegated!, "models:deploy")).toBeUndefined();
    expect(servicePrincipal(delegated!)).toBeUndefined();
  });
});

describe("service principals", () => {
  it("refuses a service token that names a workspace or organization", async () => {
    const claims = await verifier()(
      vector("service_internal").token,
      vectors.audiences.internal,
    );

    expect(servicePrincipal(claims!)).toBeDefined();
    expect(
      servicePrincipal({ ...claims!, workspaceId: member.ws! }),
    ).toBeUndefined();
    expect(
      servicePrincipal({ ...claims!, organizationId: member.org! }),
    ).toBeUndefined();
  });
});

// The key cache is the library's, with its own tests; the adapter maps an
// outage to its own error, which the routes answer 503.
describe("the key cache through the adapter", () => {
  it("fails as unavailable when no key set was ever fetched", async () => {
    const verify = createAccessTokenVerifier({
      issuer: vectors.issuer,
      jwks: async () => {
        throw new Error("down");
      },
      now: () => NOW * 1000,
    });

    await expect(
      verify(vector("user_training").token, vectors.audiences.training),
    ).rejects.toBeInstanceOf(AccessTokenKeysUnavailable);
  });
});

type BearerVector = (typeof bearerVectors.cases)[number];

// The library's result for a request, as the API sees it.
const adapted = (expected: BearerVector["expect"]) => {
  switch (expected.kind) {
    case "none":
      return undefined;
    case "access":
      return { kind: "access_token", value: `grada_${expected.secret}` };
    case "api_key":
      return { kind: "api_key", value: expected.secret };
    case "refresh":
      return { kind: "refresh_token" };
    default:
      return { kind: "unknown" };
  }
};

describe("readBearer", () => {
  it.each(bearerVectors.cases)(
    "reads the shared vector $name",
    (vector: BearerVector) => {
      const headers = new Headers();
      try {
        for (const [name, value] of Object.entries(vector.headers))
          for (const entry of Array.isArray(value) ? value : [value])
            headers.append(name, entry);
      } catch (error) {
        // A value Headers cannot hold (a BOM) never reaches the API; the
        // vector refuses it too.
        expect(error).toBeInstanceOf(TypeError);
        expect(vector.expect.kind).toBe("invalid");
        return;
      }

      expect(readBearer(headers)).toEqual(adapted(vector.expect));
    },
  );

  it.each([
    [
      { authorization: "Bearer grad_abc" },
      { kind: "api_key", value: "grad_abc" },
    ],
    [
      { authorization: "bearer grada_x.y.z" },
      { kind: "access_token", value: "grada_x.y.z" },
    ],
    [{ authorization: "Bearer gradr_abc" }, { kind: "refresh_token" }],
    [{ authorization: "Bearer grado_abc" }, { kind: "unknown" }],
    [{ authorization: "Basic Z3JhZF9hYmM=" }, { kind: "unknown" }],
    [{ "x-api-key": "grad_abc" }, { kind: "api_key", value: "grad_abc" }],
    [{ "x-api-key": "gradr_abc" }, { kind: "refresh_token" }],
  ])("reads %j as %j", (entries, expected) => {
    expect(readBearer(headers(entries))).toEqual(expected);
  });

  it("lets the Authorization header decide over x-api-key", () => {
    expect(
      readBearer(
        headers({
          authorization: "Bearer grada_x.y.z",
          "x-api-key": "grad_abc",
        }),
      ),
    ).toEqual({ kind: "access_token", value: "grada_x.y.z" });
    expect(
      readBearer(
        headers({ authorization: "Bearer opaque", "x-api-key": "grad_abc" }),
      ),
    ).toEqual({ kind: "unknown" });
  });

  it("reads nothing without either header", () => {
    expect(readBearer(headers({}))).toBeUndefined();
  });
});
