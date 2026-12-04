import { describe, expect, it } from "vitest";

import {
  AccessTokenKeysUnavailable,
  createAccessTokenVerifier,
  delegatedPrincipal,
  readBearer,
  servicePrincipal,
  userPrincipal,
} from "../src/auth/credentials.js";
import vectors from "./fixtures/auth-tokens.json" with { type: "json" };

// Shared §4 vectors from Gradiated/grad (tests/fixtures/auth-tokens/tokens.json).
type Audience = keyof typeof vectors.audiences;

const SCOPE_OF: Record<Audience, string> = {
  training: "training",
  inference: "inference",
  api: "mcp",
  internal: "models:deploy",
};

const verifier = () =>
  createAccessTokenVerifier({
    issuer: vectors.issuer,
    jwks: async () => vectors.jwks,
    now: () => vectors.now * 1000,
  });

const headers = (entries: Record<string, string>) => new Headers(entries);

describe("the shared access-token vectors", () => {
  const verify = verifier();

  it.each(vectors.cases)("$name: $why", async (vector) => {
    const audience = vector.audience as Audience;
    const claims = await verify(vector.token, vectors.audiences[audience]);
    const verdict = (accepted: unknown) => (accepted ? "accept" : "reject");

    expect(verdict(claims), "verifier").toBe(vector.verifier);
    expect(
      verdict(claims && userPrincipal(claims, SCOPE_OF[audience])),
      "user route",
    ).toBe(vector.user_route);
    expect(verdict(claims && servicePrincipal(claims)), "service route").toBe(
      vector.service_route,
    );

    // Delegated routes are the product's internal routes.
    const internal = await verify(vector.token, vectors.audiences.internal);
    expect(
      verdict(internal && delegatedPrincipal(internal, "service:grad")),
      "delegated route",
    ).toBe(vector.delegated_route);
  });

  it("returns the member of a user token", async () => {
    const vector = vectors.cases.find(({ name }) => name === "user_training")!;
    const claims = await verifier()(vector.token, vectors.audiences.training);

    expect(userPrincipal(claims!, "training")).toEqual({
      userId: vectors.member.user_id,
      workspaceId: vectors.member.workspace_id,
      organizationId: vectors.member.organization_id,
      clientId: "grad-cli",
      scopes: ["training", "offline_access"],
    });
  });
});

describe("service principals", () => {
  it("refuses a service token that names a workspace or organization", async () => {
    const vector = vectors.cases.find(
      ({ name }) => name === "service_internal",
    )!;
    const claims = await verifier()(vector.token, vectors.audiences.internal);

    expect(servicePrincipal(claims!)).toBeDefined();
    expect(
      servicePrincipal({
        ...claims!,
        workspaceId: vectors.member.workspace_id,
      }),
    ).toBeUndefined();
    expect(
      servicePrincipal({
        ...claims!,
        organizationId: vectors.member.organization_id,
      }),
    ).toBeUndefined();
  });
});

describe("the JWKS cache", () => {
  const token = vectors.cases.find(
    ({ name }) => name === "user_training",
  )!.token;

  it("fails as unavailable only when no key set was ever fetched", async () => {
    const verify = createAccessTokenVerifier({
      issuer: vectors.issuer,
      jwks: async () => {
        throw new Error("down");
      },
      now: () => vectors.now * 1000,
    });

    await expect(
      verify(token, vectors.audiences.training),
    ).rejects.toBeInstanceOf(AccessTokenKeysUnavailable);
  });

  it("drops a key removed from the JWKS within ten minutes", async () => {
    let clock = vectors.now * 1000;
    let published = vectors.jwks;
    const verify = createAccessTokenVerifier({
      issuer: vectors.issuer,
      jwks: async () => published,
      now: () => clock,
    });

    expect(await verify(token, vectors.audiences.training)).toBeDefined();

    published = { keys: [] };
    clock += 9 * 60_000;
    expect(await verify(token, vectors.audiences.training)).toBeDefined();
    clock += 60_000;
    expect(await verify(token, vectors.audiences.training)).toBeUndefined();
  });

  it("retries a failing JWKS at most every 30 s, whatever the requests carry", async () => {
    let clock = vectors.now * 1000;
    let fetches = 0;
    let fail = false;
    const verify = createAccessTokenVerifier({
      issuer: vectors.issuer,
      jwks: async () => {
        fetches += 1;
        if (fail) throw new Error("down");

        return vectors.jwks;
      },
      now: () => clock,
    });
    const unknownKid = vectors.cases.find(
      ({ name }) => name === "unknown_kid",
    )!.token;
    await verify(token, vectors.audiences.training);

    fail = true;
    clock += 11 * 60_000;
    await verify(token, vectors.audiences.training);
    expect(fetches).toBe(2);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await verify(unknownKid, vectors.audiences.training);
      await verify(token, vectors.audiences.training);
    }
    expect(fetches).toBe(2);

    clock += 30_000;
    await verify(token, vectors.audiences.training);
    expect(fetches).toBe(3);
  });

  it("keeps the last good set and refetches an unknown kid at most every 30 s", async () => {
    let clock = vectors.now * 1000;
    let fetches = 0;
    let fail = false;
    const verify = createAccessTokenVerifier({
      issuer: vectors.issuer,
      jwks: async () => {
        fetches += 1;
        if (fail) throw new Error("down");

        return vectors.jwks;
      },
      now: () => clock,
    });
    const unknownKid = vectors.cases.find(
      ({ name }) => name === "unknown_kid",
    )!.token;

    expect(await verify(token, vectors.audiences.training)).toBeDefined();
    expect(fetches).toBe(1);

    fail = true;
    expect(
      await verify(unknownKid, vectors.audiences.training),
    ).toBeUndefined();
    expect(
      await verify(unknownKid, vectors.audiences.training),
    ).toBeUndefined();
    expect(fetches).toBe(1);

    clock += 30_000;
    expect(
      await verify(unknownKid, vectors.audiences.training),
    ).toBeUndefined();
    expect(fetches).toBe(2);
    expect(await verify(token, vectors.audiences.training)).toBeDefined();
  });
});

describe("readBearer", () => {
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
