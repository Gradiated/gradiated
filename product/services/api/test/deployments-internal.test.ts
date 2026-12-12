import {
  ControlServiceError,
  PublishError,
  type TrainingBillingService,
} from "@gradiated/control";
import { describe, expect, it, vi } from "vitest";

import {
  AccessTokenKeysUnavailable,
  createAccessTokenVerifier,
  type AccessTokenClaims,
  type VerifyAccessToken,
} from "../src/auth/credentials.js";
import type { DeploymentsInternalDependencies } from "../src/deployments-internal.js";
import { createTrainingInternalApp } from "../src/training-internal.js";
import keySets from "@gradiated/auth/vectors/auth/jwks.json" with { type: "json" };
import vectors from "@gradiated/auth/vectors/auth/tokens.json" with { type: "json" };

const staticToken = "training-internal-test-token-with-32-characters";
const vectorCase = (name: string) =>
  vectors.cases.find((entry) => entry.name === name)!;
const NOW = vectorCase("delegated_internal").now;
const member = vectorCase("delegated_internal").expect.principal!;
const userId = member.sub;
const workspaceId = member.ws!;
const organizationId = member.org!;
const otherWorkspaceId = "0198ae5a-2529-7c1a-801b-dc9d5f876a96";
const internal = vectors.audiences.internal;
const at = new Date("2026-12-04T10:00:00.000Z");
const vector = (name: string) => vectorCase(name).token;

const task = {
  id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c774",
  organizationId,
  workspaceId,
  name: "ticket-router",
  baseModelId: "qwen/qwen3.5-2b",
  comparisonModelId: null,
  productionVersionId: null,
  createdAt: at,
  updatedAt: at,
};
const version = {
  id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c775",
  taskId: task.id,
  workspaceId,
  name: "3",
  baseModelId: "qwen/qwen3.5-2b",
  status: "available" as const,
  adapter: {
    format: "peft_lora" as const,
    artifact_uri: "s3://bucket/key",
    sha256: "a".repeat(64),
    size_bytes: 1,
    rank: 16,
  },
  createdAt: at,
  updatedAt: at,
};

const vectorVerifier = createAccessTokenVerifier({
  issuer: vectors.issuer,
  jwks: async () => keySets.trusted,
  now: () => NOW * 1000,
});

const delegated = (overrides: Partial<AccessTokenClaims> = {}) => ({
  subject: userId,
  clientId: "service:grad",
  workspaceId,
  organizationId,
  scopes: ["models:read", "models:deploy"],
  actor: { sub: "service:grad" },
  tokenId: "jti",
  issuedAt: NOW,
  expiresAt: NOW + 300,
  ...overrides,
});

// Custom claims under these names; everything else goes to the vector verifier.
const custom: Record<string, AccessTokenClaims> = {
  grada_read: delegated({ scopes: ["models:read"] }),
  grada_both: delegated(),
  grada_other_workspace: delegated({ workspaceId: otherWorkspaceId }),
  grada_actions: delegated({
    subject: "service:grad",
    actor: undefined,
    workspaceId: undefined,
    organizationId: undefined,
    scopes: ["actions:record"],
  }),
  grada_other_actor: delegated({ actor: { sub: "service:other" } }),
};

const testApp = (verify?: VerifyAccessToken, enableServiceTokens = true) => {
  const publish = vi.fn(async () => ({
    task,
    version,
    created: true,
    qualification: { outcome: "passed" as const },
  }));
  const promote = vi.fn(async () => ({
    ...task,
    productionVersionId: version.id,
  }));
  const getTask = vi.fn(async () => task);
  const getVersion = vi.fn(async () => ({ task, version }));
  const describeMemberWorkspace = vi.fn(async () => ({
    organizationId,
    workspaceId,
    role: "admin" as const,
    workspaceName: "Production",
    organizationName: "Acme",
    organizationSlug: "acme",
  }));
  const verifyAccessToken = vi.fn(
    verify ??
      (async (token: string, audience: string) =>
        audience === internal && token in custom
          ? custom[token]
          : vectorVerifier(token, audience)),
  );
  const deployments = {
    training: { artifacts: { publish }, promote, getTask, getVersion },
    workspaces: { describeMemberWorkspace },
    verifyAccessToken,
    audience: internal,
  } as unknown as DeploymentsInternalDependencies;
  const checkBalance = vi.fn(async () => ({ allowed: true }));
  const priceList = vi.fn(async () => ({
    id: "pv_training",
    product: "training",
    effectiveAt: at,
    placeholder: true,
    items: [],
  }));

  return {
    app: createTrainingInternalApp({
      tokens: [staticToken],
      billing: { checkBalance, priceList } as unknown as TrainingBillingService,
      deployments,
      ...(enableServiceTokens && {
        serviceTokens: {
          verifyAccessToken,
          audience: internal,
          staticChannels: new Set([
            "actions",
            "billing-check",
            "usage-events",
            "integrations",
          ]),
        },
      }),
    }),
    publish,
    promote,
    getTask,
    getVersion,
    describeMemberWorkspace,
    checkBalance,
    priceList,
  };
};

const send = (
  app: ReturnType<typeof testApp>["app"],
  method: "GET" | "POST" | "PUT",
  path: string,
  bearer: string | null,
  body?: unknown,
) =>
  app.request(`/api/internal/v1/training/workspaces/${path}`, {
    method,
    headers: {
      ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const memberPath = `${workspaceId}/member`;
const taskPath = `${workspaceId}/tasks/ticket-router`;
const versionPath = `${workspaceId}/tasks/ticket-router/versions/3`;
const publishPath = `${workspaceId}/tasks/ticket-router/versions`;
const promotePath = `${workspaceId}/tasks/ticket-router/production`;
const publishBody = { artifact: "ticket-router@3" };
const routes = [
  ["GET", memberPath, undefined],
  ["GET", taskPath, undefined],
  ["GET", versionPath, undefined],
  ["POST", publishPath, publishBody],
  ["PUT", promotePath, { version_id: version.id }],
] as const;

describe("internal deployment routes on delegated tokens", () => {
  it("publishes and promotes as the member a vector's delegated token names", async () => {
    const { app, publish, promote } = testApp();

    const published = await send(
      app,
      "POST",
      publishPath,
      vector("delegated_internal"),
      { ...publishBody, name: "v3" },
    );
    expect(published.status).toBe(201);
    expect(await published.json()).toMatchObject({
      id: version.id,
      qualification: { outcome: "passed" },
    });
    expect(publish).toHaveBeenCalledWith(userId, workspaceId, {
      artifact: "ticket-router@3",
      task: "ticket-router",
      name: "v3",
    });

    const promoted = await send(
      app,
      "PUT",
      promotePath,
      vector("delegated_internal"),
      { version_id: version.id },
    );
    expect(promoted.status).toBe(200);
    expect(promote).toHaveBeenCalledWith(
      userId,
      workspaceId,
      "ticket-router",
      version.id,
    );
  });

  it("reads the member, a model and a version with models:read", async () => {
    const { app, getTask, getVersion, describeMemberWorkspace } = testApp();

    const member = await send(app, "GET", memberPath, "grada_read");
    expect(member.status).toBe(200);
    expect(await member.json()).toEqual({
      user_id: userId,
      role: "admin",
      workspace_id: workspaceId,
      workspace_name: "Production",
      organization_id: organizationId,
      organization_name: "Acme",
      organization_slug: "acme",
    });
    expect(describeMemberWorkspace).toHaveBeenCalledWith(userId, workspaceId);

    expect((await send(app, "GET", taskPath, "grada_read")).status).toBe(200);
    expect(getTask).toHaveBeenCalledWith(userId, workspaceId, "ticket-router");

    const found = await send(app, "GET", versionPath, "grada_read");
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: version.id, name: "3" });
    expect(getVersion).toHaveBeenCalledWith(
      userId,
      workspaceId,
      "ticket-router",
      "3",
    );
  });

  it("refuses to publish or promote with models:read alone", async () => {
    const { app, publish, promote } = testApp();

    for (const [method, path, body] of [
      ["POST", publishPath, publishBody],
      ["PUT", promotePath, { version_id: version.id }],
    ] as const) {
      const response = await send(app, method, path, "grada_read", body);

      expect(response.status).toBe(403);
      expect((await response.json()).detail).toContain("models:deploy");
    }
    expect(publish).not.toHaveBeenCalled();
    expect(promote).not.toHaveBeenCalled();
  });

  it("refuses to read with models:deploy alone", async () => {
    const { app } = testApp();

    expect(
      (await send(app, "GET", memberPath, vector("delegated_internal"))).status,
    ).toBe(403);
  });

  describe.each([false, true])(
    "delegated route refusals (service tokens: %s)",
    (enabled) => {
      it.each([
        ["no bearer", null],
        ["the static training token", staticToken],
        ["an API key", `grad_${"k".repeat(43)}`],
        ["a refresh token", `gradr_${"r".repeat(43)}`],
        ["a user's own token", vector("user_training")],
        ["a service token", vector("service_internal")],
        ["an organization action service token", "grada_actions"],
        ["a token for another audience", vector("wrong_aud")],
        ["another actor", "grada_other_actor"],
        ["nested delegation", vector("act_nested")],
        ["an expired token", vector("expired")],
        ["a tampered token", vector("tampered_payload")],
      ])("refuses %s on every route with 401", async (_name, bearer) => {
        const {
          app,
          publish,
          promote,
          getTask,
          getVersion,
          describeMemberWorkspace,
        } = testApp(undefined, enabled);

        for (const [method, path, body] of routes) {
          const response = await send(app, method, path, bearer, body);

          expect(response.status, `${method} ${path}`).toBe(401);
        }
        for (const fn of [
          publish,
          promote,
          getTask,
          getVersion,
          describeMemberWorkspace,
        ])
          expect(fn).not.toHaveBeenCalled();
      });

      it("refuses a token for another workspace on every delegated route", async () => {
        const {
          app,
          publish,
          promote,
          getTask,
          getVersion,
          describeMemberWorkspace,
        } = testApp(undefined, enabled);

        for (const [method, path, body] of routes) {
          const response = await send(
            app,
            method,
            path,
            "grada_other_workspace",
            body,
          );

          expect(response.status, `${method} ${path}`).toBe(403);
        }
        for (const fn of [
          publish,
          promote,
          getTask,
          getVersion,
          describeMemberWorkspace,
        ])
          expect(fn).not.toHaveBeenCalled();
      });
    },
  );

  it("answers 503 while the signing keys are unavailable", async () => {
    const { app } = testApp(async () => {
      throw new AccessTokenKeysUnavailable("down");
    });

    expect((await send(app, "GET", memberPath, "grada_both")).status).toBe(503);
  });

  it("passes the product's membership, role and publish errors through", async () => {
    const { app, publish, promote, describeMemberWorkspace } = testApp();
    describeMemberWorkspace.mockRejectedValueOnce(
      new ControlServiceError("not_found", "The workspace was not found."),
    );
    publish
      .mockRejectedValueOnce(
        new ControlServiceError(
          "forbidden",
          "Only organization admins can manage this workspace.",
        ),
      )
      .mockRejectedValueOnce(
        new PublishError("version_name_taken", "The name is taken."),
      );
    promote.mockRejectedValueOnce(
      new ControlServiceError("unavailable", "No allocation could test it."),
    );

    expect((await send(app, "GET", memberPath, "grada_both")).status).toBe(404);
    const forbidden = await send(
      app,
      "POST",
      publishPath,
      "grada_both",
      publishBody,
    );
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json()).detail).toContain("admins");
    const taken = await send(
      app,
      "POST",
      publishPath,
      "grada_both",
      publishBody,
    );
    expect(taken.status).toBe(409);
    expect((await taken.json()).code).toBe("version_name_taken");
    expect(
      (
        await send(app, "PUT", promotePath, "grada_both", {
          version_id: version.id,
        })
      ).status,
    ).toBe(503);
  });

  it.each([false, true])(
    "applies the billing and prices token policy with deployments enabled (service tokens: %s)",
    async (enabled) => {
      const { app, checkBalance, priceList } = testApp(undefined, enabled);
      const check = (bearer: string) =>
        app.request("/api/internal/v1/billing/check", {
          method: "POST",
          headers: {
            authorization: `Bearer ${bearer}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            workspace_id: workspaceId,
            estimated_amount_nano_usd: 0,
          }),
        });

      const prices = (bearer: string) =>
        app.request("/api/internal/v1/billing/prices?product=training", {
          headers: { authorization: `Bearer ${bearer}` },
        });

      expect((await check("grada_both")).status).toBe(401);
      expect((await prices("grada_both")).status).toBe(401);
      expect(checkBalance).not.toHaveBeenCalled();
      expect(priceList).not.toHaveBeenCalled();

      expect((await check(staticToken)).status).toBe(200);
      expect((await prices(staticToken)).status).toBe(enabled ? 401 : 200);
      expect(checkBalance).toHaveBeenCalledOnce();
      expect(priceList).toHaveBeenCalledTimes(enabled ? 0 : 1);
    },
  );

  it("serves no deployment routes without their dependencies", async () => {
    const app = createTrainingInternalApp({
      tokens: [staticToken],
      billing: {} as TrainingBillingService,
    });

    expect((await send(app, "GET", memberPath, staticToken)).status).toBe(404);
  });
});
