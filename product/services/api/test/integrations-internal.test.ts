import { randomBytes } from "node:crypto";

import {
  createCredentialsCipher,
  createWorkspaceIntegrationService,
  type ControlDatabase,
  type TrainingBillingService,
} from "@gradiated/control";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { seedMember } from "../../../packages/control/test/support/fixtures.js";
import {
  createTestDatabase,
  type TestDatabase,
} from "../../../packages/control/test/support/postgres.js";
import { createTrainingInternalApp } from "../src/training-internal.js";
import { captureServiceLogs, expectProblem } from "./support.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const token = "training-internal-test-token-with-32-characters";
const credentials = {
  public_key: "pk-lf-test",
  secret_key: "sk-lf-test-secret",
};

// grad's cloud/integrations.ts against the real routes and a migrated database.
describe("internal integration routes for grad", () => {
  let db: TestDatabase;
  let app: ReturnType<typeof createTrainingInternalApp>;
  let workspaceId: string;
  let base: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    const database = db.database as unknown as ControlDatabase;
    const service = createWorkspaceIntegrationService(database, {
      cipher: createCredentialsCipher({
        localKey: randomBytes(32).toString("base64"),
      }),
    });
    app = createTrainingInternalApp({
      tokens: [token],
      billing: {} as TrainingBillingService,
      integrations: service.internal,
    });
    ({ workspaceId } = await seedMember(db.database, { role: "admin" }));
    base = `/api/internal/v1/training/workspaces/${workspaceId}/integrations`;
  });
  afterAll(() => db.dispose());

  const call = (
    method: string,
    path: string,
    body?: unknown,
    bearer: string | null = token,
  ) =>
    app.request(path, {
      method,
      headers: {
        ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const createBody = (overrides: Record<string, unknown> = {}) => ({
    name: "langfuse",
    provider: "langfuse",
    host: "https://cloud.langfuse.com",
    credentials,
    ...overrides,
  });

  it("needs grad's service token", async () => {
    await expectProblem(await call("GET", base, undefined, null), {
      status: 401,
      code: "unauthenticated",
      type: "unauthenticated",
    });
    await expectProblem(await call("GET", base, undefined, "x".repeat(40)), {
      status: 401,
      code: "unauthenticated",
      type: "unauthenticated",
    });
  });

  it("creates, lists, gets, updates and deletes like grad's adapter expects", async () => {
    const created = await call("POST", base, createBody());
    expect(created.status).toBe(201);
    const record = await created.json();
    const { id } = record;
    expect(record).toEqual({
      id: expect.stringMatching(UUID),
      name: "langfuse",
      provider: "langfuse",
      host: "https://cloud.langfuse.com",
      status: "pending",
      last_error: null,
      last_checked_at: null,
      created_at: expect.any(String),
      updated_at: expect.any(String),
      version: expect.stringMatching(/^[0-9a-f]{24}$/),
    });
    expect(JSON.stringify(record)).not.toContain("sk-lf-test-secret");

    const taken = await call("POST", base, createBody());
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: "integration_exists" });

    const generated = await call(
      "POST",
      base,
      createBody({ name: "langfuse-2" }),
    );
    expect((await generated.json()).id).toMatch(UUID);

    const byName = await call("GET", `${base}?name=langfuse&limit=1`);
    expect(await byName.json()).toEqual({ data: [record], next_cursor: null });
    const page = await call("GET", `${base}?provider=langfuse&limit=1`);
    expect(await page.json()).toMatchObject({
      data: [{ name: "langfuse" }],
      next_cursor: "langfuse",
    });

    expect(await (await call("GET", `${base}/${id}`)).json()).toEqual(record);

    const tested = await call("PATCH", `${base}/${id}`, {
      version: record.version,
      status: "failing",
      last_error: "HTTP 401 from cloud.langfuse.com",
      last_checked_at: "2026-12-02T12:00:00.000Z",
    });
    // A PATCH without the version it is based on is refused.
    expect(
      (await call("PATCH", `${base}/${id}`, { status: "active" })).status,
    ).toBe(422);
    expect(await tested.json()).toMatchObject({
      status: "failing",
      last_error: "HTTP 401 from cloud.langfuse.com",
      last_checked_at: "2026-12-02T12:00:00.000Z",
    });

    expect((await call("DELETE", `${base}/${id}`)).status).toBe(204);
    await expectProblem(await call("GET", `${base}/${id}`), {
      status: 404,
      code: "not_found",
      type: "not-found",
    });
    expect((await call("DELETE", `${base}/${id}`)).status).toBe(404);
    expect(
      (
        await call("PATCH", `${base}/${id}`, {
          version: record.version,
          status: "active",
          last_checked_at: "2026-12-02T13:00:00.000Z",
        })
      ).status,
    ).toBe(404);
  });

  it("resolves credentials for one use and logs every resolve", async () => {
    const { id, version } = await (
      await call("POST", base, createBody({ name: "lf-resolve" }))
    ).json();
    const logs = captureServiceLogs();

    const resolved = await call("POST", `${base}/${id}/resolve`, {
      use: "langfuse source",
    });

    expect(resolved.status).toBe(200);
    expect(resolved.headers.get("cache-control")).toBe("no-store");
    expect(await resolved.json()).toMatchObject({
      id,
      provider: "langfuse",
      credentials,
    });

    const rotated = await call("PATCH", `${base}/${id}`, {
      version,
      credentials: { public_key: "pk-2", secret_key: "sk-2" },
    });
    expect(rotated.status).toBe(200);
    const stale = await call("PATCH", `${base}/${id}`, {
      version,
      credentials: { public_key: "pk-3", secret_key: "sk-3" },
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "integration_changed" });
    expect(
      await (
        await call("POST", `${base}/${id}/resolve`, { use: "connection test" })
      ).json(),
    ).toMatchObject({
      credentials: { public_key: "pk-2", secret_key: "sk-2" },
    });

    await call("DELETE", `${base}/${id}`);
    expect(
      (await call("POST", `${base}/${id}/resolve`, { use: "HF import" }))
        .status,
    ).toBe(404);

    const resolves = logs
      .events()
      .filter((event) => event.event === "integration_resolved");
    expect(resolves).toEqual([
      expect.objectContaining({
        workspace_id: workspaceId,
        integration_id: id,
        use: "langfuse source",
        status: 200,
      }),
      expect.objectContaining({ use: "connection test", status: 200 }),
      expect.objectContaining({ use: "HF import", status: 404 }),
    ]);
    expect(logs.lines().join("\n")).not.toMatch(/sk-lf-test-secret|sk-2/);
  });

  it("refuses foreign credential fields and unknown workspaces", async () => {
    const foreign = await call(
      "POST",
      base,
      createBody({ name: "lf-bad", credentials: { api_key: "x" } }),
    );
    expect(foreign.status).toBe(422);
    const plaintext = await call(
      "POST",
      base,
      createBody({ name: "lf-http", host: "http://langfuse.example.com" }),
    );
    expect(plaintext.status).toBe(422);
    expect(await foreign.json()).toMatchObject({
      code: "integration_credentials_invalid",
    });

    const missing = await call(
      "POST",
      "/api/internal/v1/training/workspaces/0198ae5a-2529-7c1a-801b-dc9d5f876a94/integrations",
      createBody(),
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "workspace_not_found" });

    expect(
      (
        await call(
          "GET",
          "/api/internal/v1/training/workspaces/not-a-uuid/integrations",
        )
      ).status,
    ).toBe(422);
  });

  it("audits a resolve that fails to decrypt", async () => {
    const { id } = await (
      await call("POST", base, createBody({ name: "lf-corrupt" }))
    ).json();
    await db.pool.query(
      "update integrations set credentials_ciphertext = $1 where id = $2",
      [Buffer.alloc(40, 1), id],
    );
    const logs = captureServiceLogs();

    const response = await call("POST", `${base}/${id}/resolve`, {
      use: "langfuse source",
    });

    expect(response.status).toBe(500);
    expect(
      logs.events().filter((event) => event.event === "integration_resolved"),
    ).toEqual([expect.objectContaining({ integration_id: id, status: 500 })]);
  });
});
