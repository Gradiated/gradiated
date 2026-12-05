import { describe, expect, it } from "vitest";

import {
  createServiceAccountStrategy,
  ServiceAccountClientsSchema,
} from "../src/auth/service-accounts.js";
import { markInCluster } from "../src/auth/in-cluster.js";

const inClusterHeaders = () => {
  const headers = new Headers();
  markInCluster(headers);

  return headers;
};

describe("service-account clients", () => {
  it.each([
    "system:serviceaccount:training:grad-server",
    "system:serviceaccount:training:grad.server",
    "system:serviceaccount:kube-system:a.b-c.d",
    `system:serviceaccount:${"n".repeat(63)}:${["a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(61)].join(".")}`,
  ])("accepts %s", (account) => {
    expect(
      ServiceAccountClientsSchema.safeParse({ [account]: "service:grad" })
        .success,
    ).toBe(true);
  });

  it.each([
    "system:serviceaccount:training:",
    "system:serviceaccount:a.b:grad",
    "system:serviceaccount:training:-grad",
    "system:serviceaccount:Training:grad",
    "system:node:training:grad",
    `system:serviceaccount:training:${["a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(62)].join(".")}`,
  ])("refuses %s", (account) => {
    expect(
      ServiceAccountClientsSchema.safeParse({ [account]: "service:grad" })
        .success,
    ).toBe(false);
  });
});

describe("the cluster JWKS", () => {
  it("retries a failing JWKS at most every 30 s", async () => {
    let clock = 1_764_849_000_000;
    let fetches = 0;
    const strategy = createServiceAccountStrategy(
      {
        issuer: "https://oidc.example",
        jwksUrl: "https://oidc.example/keys",
        clients: {},
      },
      {
        now: () => clock,
        fetchImpl: (async () => {
          fetches += 1;
          return new Response("down", { status: 503 });
        }) as unknown as typeof fetch,
      },
    );
    const assertion = (kid: string) =>
      `${Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString("base64url")}.e30.c2ln`;
    const attempt = (kid: string) =>
      Promise.resolve(
        strategy.authenticate({
          ctx: { headers: inClusterHeaders() },
          assertion: assertion(kid),
          assertionType: "x",
          expectedAudience: "https://api.example/token",
        } as never),
      ).catch(() => undefined);

    for (let request = 0; request < 20; request += 1)
      await attempt(`kid-${request}`);
    expect(fetches).toBe(1);

    clock += 30_000;
    await attempt("kid-next");
    expect(fetches).toBe(2);
  });
});

describe("the in-cluster requirement", () => {
  it.each([
    ["no request", undefined],
    ["an unmarked request", { headers: new Headers() }],
    [
      "a forged mark",
      { headers: new Headers({ "x-gradiated-in-cluster": "forged" }) },
    ],
  ])("refuses %s before fetching keys", async (_name, ctx) => {
    let fetches = 0;
    const strategy = createServiceAccountStrategy(
      {
        issuer: "https://oidc.example",
        jwksUrl: "https://oidc.example/keys",
        clients: {},
      },
      {
        fetchImpl: (async () => {
          fetches += 1;
          return new Response("{}");
        }) as unknown as typeof fetch,
      },
    );

    await expect(
      Promise.resolve(
        strategy.authenticate({
          ctx,
          assertion: "e30.e30.c2ln",
          assertionType: "x",
          expectedAudience: "https://api.example/token",
        } as never),
      ),
    ).rejects.toMatchObject({ body: { error: "invalid_client" } });
    expect(fetches).toBe(0);
  });
});
