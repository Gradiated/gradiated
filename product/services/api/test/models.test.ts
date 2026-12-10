import { describe, expect, it } from "vitest";
import { ModelPropertiesInputSchema, type Model } from "@gradiated/contracts";
import { catalogModels } from "@gradiated/control";
import { createOpenApiDocument } from "../src/openapi.js";

import {
  authenticated,
  createTestApp,
  modelRecord,
  organizationModelRecord,
  organizationSummary,
  postJson,
  sessionStoreDown,
  user,
} from "./support.js";

describe("model catalog route", () => {
  it("lists the advertised exact models without a session", async () => {
    const app = createTestApp({
      services: { catalogBilling: { listModels: async () => [modelRecord] } },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=15, s-maxage=15, stale-while-revalidate=15",
    );
    await expect(response.json()).resolves.toMatchObject({
      data: [
        {
          id: "moonshotai/kimi-k3",
          status: "available",
          properties: {
            type: "chat",
            input_modalities: [{ pricing: [{ cost: 2_800 }, { cost: 2_800 }] }],
            output_modalities: [{ pricing: [{ cost: 14_000 }] }],
          },
        },
      ],
      service_tiers: [
        {
          service_tier: "flex",
          price_multiplier_numerator: 7,
          price_multiplier_denominator: 10,
          price_change_percent: -30,
        },
        {
          service_tier: "default",
          price_multiplier_numerator: 1,
          price_multiplier_denominator: 1,
          price_change_percent: 0,
        },
        {
          service_tier: "fast",
          price_multiplier_numerator: 3,
          price_multiplier_denominator: 2,
          price_change_percent: 50,
        },
      ],
    });
  });

  it("lists each row's stored type without mutating its properties", async () => {
    const decisionRecord = {
      ...modelRecord,
      id: "jaredpalmer/kev-9b",
      type: "decision" as const,
    };
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [modelRecord, decisionRecord],
        },
      },
    });

    const response = await app.request("/api/v1/models");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(
      body.data.filter(
        (model: { properties: { type: string } }) =>
          model.properties.type === "chat",
      ),
    ).toMatchObject([{ id: modelRecord.id }]);
    expect(body.data[1].properties.type).toBe("decision");
    expect(decisionRecord.properties).not.toHaveProperty("type");
    expect(modelRecord.properties).not.toHaveProperty("type");
  });

  it("marks training-only bases as unavailable for serving", async () => {
    const trainingRecord = { ...modelRecord, id: "Qwen/Qwen3-8B" };
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [modelRecord, trainingRecord],
        },
      },
    });

    const response = await app.request("/api/v1/models");
    const body = await response.json();

    expect(body.data[0].properties.supported_uses).toEqual(["serving"]);
    expect(body.data[1].properties.supported_uses).toEqual(["training"]);
  });

  it("requires model type in the generated public response schema", () => {
    const document = createOpenApiDocument();

    expect(document.components?.schemas?.ModelProperties).toMatchObject({
      required: expect.arrayContaining(["type", "supported_uses"]),
    });
  });

  it("serves the catalog while the session store is unreachable", async () => {
    const app = createTestApp({
      auth: sessionStoreDown,
      services: { catalogBilling: { listModels: async () => [modelRecord] } },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
  });

  it("hides legacy Dealign IDs while they remain available for cutover", async () => {
    const renamed = "glm-5.3-flash-cyber";
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [
            { ...modelRecord, id: renamed },
            {
              ...modelRecord,
              id: "dealignai/glm-5.3-flash-uncensored",
              status: "available",
            },
            {
              ...modelRecord,
              id: "dealignai/glm-5.3-flash-uncensored-nvfp4",
              status: "available",
            },
          ],
        },
      },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: [{ id: renamed }],
    });
  });

  it("lists the router runtime's base for routing, priced, never for serving", async () => {
    const router = catalogModels.find(
      (model) => model.id === "gradiated/router-1",
    )!;
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [
            modelRecord,
            {
              ...modelRecord,
              id: router.id,
              name: router.name,
              type: router.type,
              status: router.status,
              properties: ModelPropertiesInputSchema.parse(router.properties),
            },
          ],
        },
      },
    });

    const response = await app.request("/api/v1/models");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Model[] };
    const listed = body.data.find((model) => model.id === "gradiated/router-1");

    expect(listed).toMatchObject({
      status: "available",
      properties: {
        type: "decision",
        supported_uses: ["routing"],
        input_modalities: [
          {
            pricing: [
              { type: "prompt", cost: 10 },
              { type: "cached_prompt", cost: 10 },
            ],
          },
        ],
        output_modalities: [{ pricing: [{ type: "completion", cost: 0 }] }],
      },
    });
    expect(listed?.properties.description).toContain("your-org/router-name");
  });

  it("leaves retired models out of the catalog", async () => {
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [
            modelRecord,
            { ...modelRecord, id: "retired/model", status: "retired" },
          ],
        },
      },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: [{ id: modelRecord.id }],
    });
  });

  it("never publishes an organization's own model", async () => {
    const app = createTestApp({
      services: {
        catalogBilling: {
          listModels: async () => [modelRecord, organizationModelRecord],
        },
      },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { id: string }[] };
    expect(body.data.map((model) => model.id)).toEqual([modelRecord.id]);
  });

  it("publishes requires_approval on cyber models", async () => {
    const cyberRecord = {
      ...modelRecord,
      id: "kimi-k3.1-pro-cyber",
      name: "Kimi K3.1 Pro Cyber",
      requiresCyberAccess: true,
    };
    const app = createTestApp({
      services: {
        catalogBilling: { listModels: async () => [modelRecord, cyberRecord] },
      },
    });

    const response = await app.request("/api/v1/models");

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { id: string; properties: { requires_approval?: boolean } }[];
    };
    expect(body.data[0]?.properties.requires_approval).toBe(false);
    expect(body.data[1]?.properties.requires_approval).toBe(true);
  });
});

describe("cyber access requests", () => {
  const cyberRecord = {
    ...modelRecord,
    id: "kimi-k3.1-pro-cyber",
    name: "Kimi K3.1 Pro Cyber",
    requiresCyberAccess: true,
  };

  const mockAnalytics = (delivered: unknown[], result = true) => ({
    track: () => undefined,
    deliver: async (...args: unknown[]) => {
      delivered.push(args);
      return result;
    },
    trackWorkspace: () => undefined,
    flush: async () => undefined,
  });

  it("confirms PostHog delivery for an anonymous request with email", async () => {
    const delivered: unknown[] = [];
    const app = createTestApp({
      analytics: mockAnalytics(delivered),
      services: {
        catalogBilling: { listModels: async () => [modelRecord, cyberRecord] },
      },
    });

    const response = await postJson(app, "/api/v1/cyber-access-requests", {
      model_id: cyberRecord.id,
      email: "sec@acme.com",
      organization_name: "Acme Security",
      use_case: "Authorized red-team testing",
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok" });
    expect(delivered).toEqual([
      [
        "sec@acme.com",
        "cyber_access_requested",
        {
          model_id: cyberRecord.id,
          organization_name: "Acme Security",
          email: "sec@acme.com",
          use_case: "Authorized red-team testing",
        },
        { email: "sec@acme.com" },
      ],
    ]);
  });

  it("keeps signed-in person email unchanged when form supplies a different contact email", async () => {
    const delivered: unknown[] = [];
    const app = createTestApp({
      auth: authenticated,
      analytics: mockAnalytics(delivered),
      services: {
        catalogBilling: { listModels: async () => [cyberRecord] },
        organizations: {
          listForUser: async () => [organizationSummary],
        },
      },
    });

    const response = await postJson(app, "/api/v1/cyber-access-requests", {
      model_id: cyberRecord.id,
      organization_id: organizationSummary.id,
      email: "alternate@acme.com",
      use_case: "Internal vulnerability triage",
    });

    expect(response.status).toBe(200);
    expect(delivered).toEqual([
      [
        user.id,
        "cyber_access_requested",
        {
          model_id: cyberRecord.id,
          organization_id: organizationSummary.id,
          organization_name: organizationSummary.name,
          email: "alternate@acme.com",
          use_case: "Internal vulnerability triage",
        },
        { email: user.email, name: user.name },
      ],
    ]);
  });

  it("does not guess an organization when organization_id is omitted and rejects unknown organization_id", async () => {
    const delivered: unknown[] = [];
    const app = createTestApp({
      auth: authenticated,
      analytics: mockAnalytics(delivered),
      services: {
        catalogBilling: { listModels: async () => [cyberRecord] },
        organizations: {
          listForUser: async () => [],
        },
      },
    });

    const withoutOrg = await postJson(app, "/api/v1/cyber-access-requests", {
      model_id: cyberRecord.id,
      use_case: "Security audit",
    });
    expect(withoutOrg.status).toBe(200);
    expect(delivered[0]).toEqual([
      user.id,
      "cyber_access_requested",
      {
        model_id: cyberRecord.id,
        email: user.email,
        use_case: "Security audit",
      },
      { email: user.email, name: user.name },
    ]);

    const unknownOrg = await postJson(app, "/api/v1/cyber-access-requests", {
      model_id: cyberRecord.id,
      organization_id: organizationSummary.id,
      use_case: "Security audit",
    });
    expect(unknownOrg.status).toBe(404);
  });

  it("returns 503 when analytics is unconfigured, delivery fails, or the session store is down", async () => {
    const noAnalytics = createTestApp({
      services: {
        catalogBilling: { listModels: async () => [cyberRecord] },
      },
    });
    expect(
      (
        await postJson(noAnalytics, "/api/v1/cyber-access-requests", {
          model_id: cyberRecord.id,
          email: "sec@acme.com",
          use_case: "Testing",
        })
      ).status,
    ).toBe(503);

    const failedDelivery = createTestApp({
      analytics: mockAnalytics([], false),
      services: {
        catalogBilling: { listModels: async () => [cyberRecord] },
      },
    });
    expect(
      (
        await postJson(failedDelivery, "/api/v1/cyber-access-requests", {
          model_id: cyberRecord.id,
          email: "sec@acme.com",
          use_case: "Testing",
        })
      ).status,
    ).toBe(503);

    const downSession = createTestApp({
      auth: sessionStoreDown,
      analytics: mockAnalytics([]),
      services: {
        catalogBilling: { listModels: async () => [cyberRecord] },
      },
    });
    expect(
      (
        await postJson(downSession, "/api/v1/cyber-access-requests", {
          model_id: cyberRecord.id,
          email: "sec@acme.com",
          use_case: "Testing",
        })
      ).status,
    ).toBe(503);
  });

  it("rejects non-cyber models, anonymous organization_id, and anonymous requests without email", async () => {
    const app = createTestApp({
      analytics: mockAnalytics([]),
      services: {
        catalogBilling: { listModels: async () => [modelRecord, cyberRecord] },
      },
    });

    expect(
      (
        await postJson(app, "/api/v1/cyber-access-requests", {
          model_id: modelRecord.id,
          email: "sec@acme.com",
          use_case: "Testing",
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await postJson(app, "/api/v1/cyber-access-requests", {
          model_id: cyberRecord.id,
          organization_id: organizationSummary.id,
          email: "sec@acme.com",
          use_case: "Testing",
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await postJson(app, "/api/v1/cyber-access-requests", {
          model_id: cyberRecord.id,
          use_case: "Testing",
        })
      ).status,
    ).toBe(422);
  });
});
