import {
  ControlServiceError,
  WorkspaceIntegrationError,
  type PublicIntegrationRecord,
} from "@gradiated/control";
import { describe, expect, it, vi } from "vitest";

import {
  authenticated,
  createTestApp,
  expectProblem,
  failWith,
  unauthenticatedProblem,
  user,
  validationProblem,
  workspaceId,
} from "./support.js";

const base = `/api/v1/workspaces/${workspaceId}/integrations`;
const createdAt = new Date("2026-12-02T10:00:00.000Z");
const usedBy = {
  count: 2,
  sources: [{ id: "src_0123456789abcdef01234567", dataset: "support-chats" }],
  imports: [],
  runs: [{ id: "run_0123456789abcdef01234567", name: "sft-v2" }],
};

const record: PublicIntegrationRecord = {
  id: "int_0123456789abcdef01234567",
  workspaceId,
  name: "langfuse",
  provider: "langfuse",
  host: "https://cloud.langfuse.com",
  allowedHosts: ["cloud.langfuse.com"],
  status: "ok",
  lastError: null,
  lastCheckedAt: createdAt,
  createdAt,
  updatedAt: createdAt,
  version: "0123456789abcdef01234567",
  usedBy,
};

// grad's public Integration, field for field.
const wire = {
  id: "int_0123456789abcdef01234567",
  workspace_id: workspaceId,
  name: "langfuse",
  provider: "langfuse",
  host: "https://cloud.langfuse.com",
  status: "ok",
  last_error: null,
  last_checked_at: createdAt.toISOString(),
  used_by: usedBy,
  created_at: createdAt.toISOString(),
  updated_at: createdAt.toISOString(),
};

const send = (
  app: ReturnType<typeof createTestApp>,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  app.request(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const testApp = (
  overrides: Partial<{
    list: () => Promise<unknown>;
    get: () => Promise<unknown>;
    create: () => Promise<unknown>;
    update: () => Promise<unknown>;
    delete: () => Promise<unknown>;
  }> = {},
) => {
  const service = {
    list: vi.fn(async () => ({ data: [record], nextCursor: "langfuse" })),
    get: vi.fn(async () => record),
    create: vi.fn(async () => record),
    update: vi.fn(async () => record),
    delete: vi.fn(async () => undefined),
    ...overrides,
  };
  const app = createTestApp({
    auth: authenticated,
    services: {
      workspaceIntegrations: service as never,
    },
  });

  return { app, service };
};

describe("workspace integration routes", () => {
  it("lists integrations in grad's shape, without credentials", async () => {
    const { app, service } = testApp();

    const response = await app.request(`${base}?provider=langfuse&limit=500`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [wire],
      next_cursor: "langfuse",
    });
    expect(service.list).toHaveBeenCalledWith(user.id, workspaceId, {
      provider: "langfuse",
      limit: 200,
    });
  });

  it("creates, reads and updates an integration by name", async () => {
    const { app, service } = testApp();
    const credentials = { public_key: "pk-lf-test", secret_key: "sk-lf-test" };

    const created = await send(app, "POST", base, {
      provider: "langfuse",
      credentials,
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual(wire);
    expect(service.create).toHaveBeenCalledWith(user.id, workspaceId, {
      provider: "langfuse",
      credentials,
    });

    const read = await app.request(`${base}/langfuse`);
    expect(await read.json()).toEqual(wire);
    expect(service.get).toHaveBeenCalledWith(user.id, workspaceId, "langfuse");

    const updated = await send(app, "PATCH", `${base}/langfuse`, {
      host: null,
      credentials: { secret_key: "sk-lf-rotated" },
    });
    expect(updated.status).toBe(200);
    expect(service.update).toHaveBeenCalledWith(
      user.id,
      workspaceId,
      "langfuse",
      { host: null, credentials: { secret_key: "sk-lf-rotated" } },
    );
  });

  it("refuses unknown fields, bad names and oversized credentials", async () => {
    const { app, service } = testApp();

    await expectProblem(
      await send(app, "POST", base, {
        provider: "langfuse",
        allowed_hosts: ["evil.example.com"],
      }),
      validationProblem,
    );
    await expectProblem(
      await send(app, "POST", base, { provider: "github" }),
      validationProblem,
    );
    await expectProblem(
      await send(app, "POST", base, {
        provider: "wandb",
        credentials: { api_key: "x".repeat(8 * 1024 + 1) },
      }),
      validationProblem,
    );
    await expectProblem(
      await send(app, "PATCH", `${base}/Not_A_Slug`, {}),
      validationProblem,
    );
    expect(service.create).not.toHaveBeenCalled();
  });

  it("deletes an unused integration", async () => {
    const { app, service } = testApp();

    const response = await send(app, "DELETE", `${base}/langfuse`);

    expect(response.status).toBe(204);
    expect(service.delete).toHaveBeenCalledWith(
      user.id,
      workspaceId,
      "langfuse",
    );
  });

  it("answers 409 with used_by while the integration is in use", async () => {
    const { app } = testApp({
      delete: failWith(
        new WorkspaceIntegrationError(
          409,
          "integration_in_use",
          "Integration 'langfuse' is used by sources src_1 (dataset support-chats).",
          usedBy,
        ),
      ),
    });

    const response = await send(app, "DELETE", `${base}/langfuse`);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      status: 409,
      code: "integration_in_use",
      type: "https://gradiated.com/problems/integration-in-use",
      used_by: usedBy,
    });
  });

  it("passes grad's problem codes through", async () => {
    const cases = [
      new WorkspaceIntegrationError(
        404,
        "integration_not_found",
        "Integration 'x' was not found.",
      ),
      new WorkspaceIntegrationError(
        422,
        "integration_credentials_required",
        "Moving it needs its credentials again.",
      ),
      new WorkspaceIntegrationError(
        503,
        "training_unavailable",
        "The new credentials are saved, but the training service could not be told.",
      ),
      new WorkspaceIntegrationError(
        503,
        "integrations_unavailable",
        "No encryption key.",
      ),
    ];

    for (const error of cases) {
      const { app } = testApp({ update: failWith(error) });
      await expectProblem(
        await send(app, "PATCH", `${base}/langfuse`, {
          credentials: { secret_key: "sk" },
        }),
        {
          status: error.status,
          code: error.code,
          type: error.code.replaceAll("_", "-"),
        },
      );
    }
  });

  it("maps access failures like other workspace routes", async () => {
    const { app } = testApp({
      create: failWith(
        new ControlServiceError(
          "forbidden",
          "Only organization admins can manage this workspace.",
        ),
      ),
    });

    await expectProblem(await send(app, "POST", base, { provider: "wandb" }), {
      status: 403,
      code: "forbidden",
      type: "forbidden",
    });
  });

  it("needs a session", async () => {
    const app = createTestApp();

    await expectProblem(await app.request(base), unauthenticatedProblem);
  });
});
