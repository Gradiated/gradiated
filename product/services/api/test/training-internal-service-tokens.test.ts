import type {
  TrainingBillingService,
  WorkspaceIntegrationService,
} from "@gradiated/control";
import { describe, expect, it, vi } from "vitest";

import {
  AccessTokenKeysUnavailable,
  type AccessTokenClaims,
  type VerifyAccessToken,
} from "../src/auth/credentials.js";
import type { ServiceChannel } from "../src/auth/oauth.js";
import { createTrainingInternalApp } from "../src/training-internal.js";

const staticToken = "training-internal-test-token-with-32-characters";
const previousToken = "training-internal-previous-token-with-32-characters";
const internal = "https://api.gradiated.com/internal";
const workspaceId = "0198ae5a-2529-7c1a-801b-dc9d5f876a94";

const claims = (
  overrides: Partial<AccessTokenClaims> = {},
): AccessTokenClaims => ({
  subject: "service:grad",
  clientId: "service:grad",
  workspaceId: undefined,
  organizationId: undefined,
  scopes: ["billing:prices"],
  actor: undefined,
  tokenId: "jti",
  issuedAt: Math.floor(Date.now() / 1000),
  expiresAt: Math.floor(Date.now() / 1000) + 600,
  ...overrides,
});

const expectedScopes = {
  "billing-check": "billing:check",
  "usage-events": "billing:usage",
  prices: "billing:prices",
  integrations: "integrations:resolve",
  actions: "actions:record",
} satisfies Record<ServiceChannel, string>;
const channels = Object.keys(expectedScopes) as ServiceChannel[];

const tokens: Record<string, AccessTokenClaims> = {
  ...Object.fromEntries(
    Object.entries(expectedScopes).map(([channel, scope]) => [
      `grada_${channel}`,
      claims({ scopes: [scope] }),
    ]),
  ),
  grada_other_service: claims({
    subject: "service:inference",
    clientId: "service:inference",
  }),
  grada_user: claims({
    subject: "0198ae5a-2529-7c1a-801b-dc9d5f876a95",
    workspaceId,
    organizationId: "0198ae5a-2529-7c1a-801b-dc9d5f876a93",
    scopes: ["training"],
  }),
  grada_delegated: claims({
    subject: "0198ae5a-2529-7c1a-801b-dc9d5f876a95",
    workspaceId,
    organizationId: "0198ae5a-2529-7c1a-801b-dc9d5f876a93",
    actor: { sub: "service:grad" },
  }),
  grada_with_workspace: claims({ workspaceId }),
};

const verifier: VerifyAccessToken = async (token, audience) =>
  audience === internal ? tokens[token] : undefined;

const priceList = {
  id: "pv_training",
  product: "training",
  effectiveAt: new Date("2026-11-27T00:00:00.000Z"),
  placeholder: true,
  items: [],
};

const testApp = (
  staticChannels: ServiceChannel[] = channels,
  verify: VerifyAccessToken = verifier,
) => {
  const billing = {
    priceList: vi.fn(async () => priceList),
    checkBalance: vi.fn(async () => ({ allowed: true })),
    ingestUsageEvents: vi.fn(async () => ({ accepted: 0, duplicates: 0 })),
  };
  const integrations = {
    list: vi.fn(async () => ({ data: [], nextCursor: null })),
  };
  const organizations = {
    recordActionForWorkspace: vi.fn(async () => undefined),
    recordActionForWorkspaces: vi.fn(async () => undefined),
  };

  return {
    app: createTrainingInternalApp({
      tokens: [staticToken, previousToken],
      billing: billing as unknown as TrainingBillingService,
      integrations:
        integrations as unknown as WorkspaceIntegrationService["internal"],
      organizations,
      serviceTokens: {
        verifyAccessToken: verify,
        audience: internal,
        staticChannels: new Set(staticChannels),
      },
    }),
    billing,
    integrations,
    organizations,
  };
};

const requests: Record<ServiceChannel, [string, string, unknown?]> = {
  prices: ["GET", "/api/internal/v1/billing/prices?product=training"],
  "billing-check": [
    "POST",
    "/api/internal/v1/billing/check",
    { workspace_id: workspaceId, estimated_amount_nano_usd: 0 },
  ],
  "usage-events": [
    "POST",
    "/api/internal/v1/billing/usage-events",
    {
      events: [
        {
          event_id: "training:run-usage:run_1:1:1048576",
          workspace_id: workspaceId,
          product: "training",
          sku: "train:qwen/qwen3-8b",
          quantity: 1_048_576,
          amount_nano_usd: 419_430_400,
          price_version: "pv_training",
          occurred_at: "2026-11-27T12:00:00.000Z",
          subject_id: "run_1",
          tags: { attempt: "1" },
        },
      ],
    },
  ],
  integrations: [
    "GET",
    `/api/internal/v1/training/workspaces/${workspaceId}/integrations`,
  ],
  actions: [
    "POST",
    "/api/internal/v1/organization-actions",
    { workspace_id: workspaceId, action: "cli_datasets_import" },
  ],
};

const send = (
  app: ReturnType<typeof testApp>["app"],
  channel: ServiceChannel,
  bearer: string,
) => {
  const [method, path, body] = requests[channel];

  return app.request(path, {
    method,
    headers: {
      authorization: `Bearer ${bearer}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

describe("grad's service tokens on the training listener", () => {
  it.each(channels)(
    "%s takes the static token and the service token",
    async (channel) => {
      const { app } = testApp();

      expect((await send(app, channel, staticToken)).status).toBeLessThan(300);
      expect((await send(app, channel, `grada_${channel}`)).ok).toBe(true);
    },
  );

  it.each(channels)("%s needs its own scope", async (channel) => {
    const { app } = testApp();
    for (const other of channels) {
      if (other === channel) continue;
      const response = await send(app, channel, `grada_${other}`);
      expect(response.status, other).toBe(403);
    }
  });

  it.each([
    ["another service", "grada_other_service"],
    ["a user token", "grada_user"],
    ["a delegated token", "grada_delegated"],
    ["a service token that names a workspace", "grada_with_workspace"],
    ["an unverifiable token", "grada_unknown"],
    ["a refresh token", `gradr_${"r".repeat(43)}`],
    ["an API key", `grad_${"k".repeat(43)}`],
  ])("refuses %s on every channel", async (_name, bearer) => {
    const { app, billing, integrations, organizations } = testApp();

    for (const channel of channels)
      expect((await send(app, channel, bearer)).status, channel).toBe(401);
    for (const fn of [
      billing.priceList,
      billing.checkBalance,
      billing.ingestUsageEvents,
      integrations.list,
      organizations.recordActionForWorkspace,
      organizations.recordActionForWorkspaces,
    ])
      expect(fn).not.toHaveBeenCalled();
  });

  it.each(channels)(
    "retires both static tokens for %s alone",
    async (retired) => {
      const remaining = channels.filter((channel) => channel !== retired);
      const { app, billing, integrations, organizations } = testApp(remaining);
      const handler = {
        prices: billing.priceList,
        "billing-check": billing.checkBalance,
        "usage-events": billing.ingestUsageEvents,
        integrations: integrations.list,
        actions: organizations.recordActionForWorkspace,
      }[retired];

      for (const bearer of [staticToken, previousToken]) {
        const denied = await send(app, retired, bearer);
        expect(denied.status).toBe(401);
        expect((await denied.json()).detail).toMatch(/service access token/);

        for (const channel of remaining)
          expect((await send(app, channel, bearer)).ok, channel).toBe(true);
      }

      expect(handler).not.toHaveBeenCalled();
      if (retired === "usage-events")
        expect(organizations.recordActionForWorkspaces).not.toHaveBeenCalled();

      expect((await send(app, retired, `grada_${retired}`)).ok).toBe(true);
      expect(handler).toHaveBeenCalledOnce();
      if (retired === "usage-events")
        expect(
          organizations.recordActionForWorkspaces,
        ).toHaveBeenCalledExactlyOnceWith([workspaceId], "cli_train");
    },
  );

  it("compares a static token that looks like an access token as a static token", async () => {
    const prefixed = `grada_${"s".repeat(58)}`;
    const app = createTrainingInternalApp({
      tokens: [prefixed],
      billing: {
        priceList: vi.fn(async () => priceList),
      } as unknown as TrainingBillingService,
      serviceTokens: {
        verifyAccessToken: verifier,
        audience: internal,
        staticChannels: new Set(channels),
      },
    });

    expect((await send(app, "prices", prefixed)).status).toBe(200);
  });

  it("answers 503 while the signing keys are unavailable", async () => {
    const { app } = testApp(undefined, async () => {
      throw new AccessTokenKeysUnavailable("down");
    });

    expect((await send(app, "prices", "grada_prices")).status).toBe(503);
    expect((await send(app, "prices", staticToken)).status).toBe(200);
  });

  // The listener starts when either credential is configured, so removing
  // TRAINING_INTERNAL_TOKEN leaves the service tokens working (§7 step 4).
  it("serves service tokens with no static token configured", async () => {
    const app = createTrainingInternalApp({
      tokens: [],
      billing: {
        priceList: vi.fn(async () => priceList),
      } as unknown as TrainingBillingService,
      serviceTokens: {
        verifyAccessToken: verifier,
        audience: internal,
        staticChannels: new Set(),
      },
    });

    expect((await send(app, "prices", "grada_prices")).status).toBe(200);
    expect((await send(app, "prices", staticToken)).status).toBe(401);
    expect((await send(app, "prices", "")).status).toBe(401);
  });

  it("keeps the static token everywhere without service-token support", async () => {
    const app = createTrainingInternalApp({
      tokens: [staticToken],
      billing: {
        priceList: vi.fn(async () => priceList),
      } as unknown as TrainingBillingService,
    });

    expect((await send(app, "prices", staticToken)).status).toBe(200);
    expect((await send(app, "prices", "grada_prices")).status).toBe(401);
  });
});
