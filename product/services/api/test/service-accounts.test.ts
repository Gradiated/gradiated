import { describe, expect, it } from "vitest";

import {
  createServiceAccountStrategy,
  ServiceAccountClientsSchema,
} from "../src/auth/service-accounts.js";

describe("service-account clients", () => {
  it.each([
    "system:serviceaccount:training:grad-server",
    "system:serviceaccount:training:grad.server",
    "system:serviceaccount:kube-system:a.b-c.d",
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
