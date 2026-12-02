import { ControlServiceError } from "@gradiated/control";
import type { AdapterWeights } from "@gradiated/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  authenticated,
  createTestApp,
  organizationId,
  workspaceId,
} from "./support.js";

const path = `/api/v1/workspaces/${workspaceId}`;
const runId = "0198ae50-94d8-7d4d-a8be-9f9b44b8c774";
const at = new Date("2026-09-29T10:00:00.000Z");

const task = {
  id: runId,
  organizationId,
  workspaceId,
  name: "Billing Questions",
  baseModelId: "gradiated/base",
  comparisonModelId: "openai/gpt-5",
  judgeModelId: "openai/gpt-5" as const,
  productionVersionId: runId,
  trainingSchedule: "0 3 * * MON",
  createdAt: at,
  updatedAt: at,
};

const request = (
  app: ReturnType<typeof createTestApp>,
  url: string,
  body?: unknown,
  method = "PATCH",
) =>
  app.request(
    url,
    body === undefined
      ? {}
      : {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );

describe("training routes", () => {
  it("returns uncached adapter links only to authenticated requests", async () => {
    const result = {
      url: "https://storage.example/adapter.tar.gz",
      expires_at: at.toISOString(),
    };
    const downloadAdapter = vi.fn(async () => result);
    const url = `${path}/tasks/Billing%20Questions/versions/${runId}/adapter`;
    const anonymous = createTestApp({
      services: { training: { downloadAdapter } },
    });
    expect((await anonymous.request(url)).status).toBe(401);
    expect(downloadAdapter).not.toHaveBeenCalled();
    const app = createTestApp({
      auth: authenticated,
      services: { training: { downloadAdapter } },
    });
    const response = await app.request(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(result);
    expect(downloadAdapter).toHaveBeenCalledWith(
      expect.any(String),
      workspaceId,
      "Billing Questions",
      runId,
    );
  });

  it("returns adapter weight summaries only to authenticated members", async () => {
    const result: AdapterWeights = {
      rank: 4,
      alpha: 8,
      scale: 2,
      parameters: 4 * (129_280 + 5_120),
      modules: [
        {
          module: "lm_head",
          layer: null,
          shape: [129_280, 5_120],
          experts: 1,
          rank: 4,
          norm: 3.5,
          singular_values: [3, 1.5, 1, 0.5],
          heatmap_shape: [1, 1],
          heatmap: "/w==",
          heatmap_max: 3.5,
        },
      ],
    };
    const adapterWeights = vi.fn(async () => result);
    const url = `${path}/tasks/Billing%20Questions/versions/${runId}/adapter/weights`;
    const anonymous = createTestApp({
      services: { training: { adapterWeights } },
    });
    expect((await anonymous.request(url)).status).toBe(401);
    expect(adapterWeights).not.toHaveBeenCalled();
    const app = createTestApp({
      auth: authenticated,
      services: { training: { adapterWeights } },
    });
    const response = await app.request(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=300");
    expect(await response.json()).toEqual(result);
    expect(adapterWeights).toHaveBeenCalledWith(
      expect.any(String),
      workspaceId,
      "Billing Questions",
      runId,
    );
  });

  it("serializes task collection summaries without additional history reads", async () => {
    const workloadBenchmark = {
      schema_version: 1 as const,
      comparison_model_id: null,
      workload: "Tool selection",
      notes: "",
      cost: null,
      speed: null,
      quality: null,
    };
    const listTasks = vi.fn(async () => [
      { ...task, latestVersion: null, workloadBenchmark },
      {
        ...task,
        id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c775",
        latestVersion: null,
        workloadBenchmark: null,
      },
    ]);
    const app = createTestApp({
      auth: authenticated,
      services: { training: { listTasks } },
    });
    const response = await app.request(`${path}/tasks`);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.data[0]).not.toHaveProperty("latest_run");
    expect(result.data[0]).not.toHaveProperty("training_schedule");
    expect(result.data[0].workload_benchmark).toEqual(workloadBenchmark);
    expect(result.data[1].workload_benchmark).toBeNull();
  });

  it("requires a session", async () => {
    const listTasks = vi.fn();
    const app = createTestApp({ services: { training: { listTasks } } });

    expect((await app.request(`${path}/tasks`)).status).toBe(401);
    expect(listTasks).not.toHaveBeenCalled();
  });

  it.each(["Billing Questions", "t".repeat(201), "t".repeat(256)])(
    "addresses captured task %s",
    async (name) => {
      const getTask = vi.fn(async () => ({ ...task, name }));
      const app = createTestApp({
        auth: authenticated,
        services: { training: { getTask } },
      });

      const response = await app.request(
        `${path}/tasks/${encodeURIComponent(name)}`,
      );

      expect(await response.json()).toEqual({
        id: task.id,
        name,
        base_model_id: "gradiated/base",
        comparison_model_id: "openai/gpt-5",
        production_version_id: runId,
      });
      expect(getTask).toHaveBeenCalledWith(
        expect.any(String),
        workspaceId,
        name,
      );
    },
  );

  it("updates the comparison model", async () => {
    const updateTask = vi.fn(async () => ({
      ...task,
      comparisonModelId: "openai/gpt-5-mini",
    }));
    const app = createTestApp({
      auth: authenticated,
      services: { training: { updateTask } },
    });
    const response = await request(app, `${path}/tasks/task`, {
      comparison_model_id: "openai/gpt-5-mini",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      comparison_model_id: "openai/gpt-5-mini",
    });
    expect(updateTask).toHaveBeenCalledWith(
      expect.any(String),
      workspaceId,
      "task",
      { comparison_model_id: "openai/gpt-5-mini" },
    );
  });

  it("maps a missing task to 404", async () => {
    const getTask = vi.fn(async () => {
      throw new ControlServiceError("not_found", "The task was not found.");
    });
    const app = createTestApp({
      auth: authenticated,
      services: { training: { getTask } },
    });

    expect((await app.request(`${path}/tasks/missing`)).status).toBe(404);
  });

  it.each([
    ["an empty task update", `${path}/tasks/t`, {}, "PATCH"],
    ["an unknown task field", `${path}/tasks/t`, { name: "x" }, "PATCH"],
    [
      "a retired schedule field",
      `${path}/tasks/t`,
      { training_schedule: "0 3 * * 1" },
      "PATCH",
    ],
    [
      "a retired judge field",
      `${path}/tasks/t`,
      { judge_model_id: "openai/gpt-5" },
      "PATCH",
    ],
    [
      "an empty version",
      `${path}/tasks/t/production`,
      { version_id: "" },
      "PUT",
    ],
  ])("rejects %s", async (_, url, body, method) => {
    const app = createTestApp({ auth: authenticated });

    expect((await request(app, url, body, method)).status).toBe(422);
  });

  it("reads and promotes a version by its name", async () => {
    const getVersion = vi.fn(async () => {
      throw new ControlServiceError("not_found", "The version was not found.");
    });
    const promote = vi.fn(async () => task);
    const app = createTestApp({
      auth: authenticated,
      services: { training: { getVersion, promote } },
    });

    expect((await app.request(`${path}/tasks/t/versions/t-v2`)).status).toBe(
      404,
    );
    expect(getVersion).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      "t",
      "t-v2",
    );
    expect(
      (
        await request(
          app,
          `${path}/tasks/t/production`,
          { version_id: "t-v2" },
          "PUT",
        )
      ).status,
    ).toBe(200);
    expect(promote).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      "t",
      "t-v2",
    );
  });

  it("marks the production version", async () => {
    const version = (id: string) => ({
      id,
      workspaceId,
      taskId: task.id,
      trainingRunId: runId,
      name: `billing-${id.slice(-4)}`,
      baseModelId: "gradiated/base",
      adapter: {
        format: "peft_lora" as const,
        artifact_uri: "s3://bucket/adapter",
        sha256: "a".repeat(64),
        size_bytes: 1,
        rank: 16,
      },
      status: "available" as const,
      createdAt: at,
      updatedAt: at,
    });
    const listVersions = vi.fn(async () => ({
      task,
      versions: [
        version(runId),
        version("0198ae50-94d8-7d4d-a8be-9f9b44b8c775"),
      ],
    }));
    const app = createTestApp({
      auth: authenticated,
      services: { training: { listVersions } },
    });

    const { data } = await (
      await app.request(`${path}/tasks/t/versions`)
    ).json();

    expect(
      data.map((v: { is_production: boolean }) => v.is_production),
    ).toEqual([true, false]);
  });
});

describe("retired training runs", () => {
  const gone = [
    ["POST", `${path}/training-runs`],
    ["GET", `${path}/training-runs`],
    ["GET", `${path}/training-runs/${runId}`],
    ["DELETE", `${path}/training-runs/${runId}`],
    ["GET", `${path}/training-runs/${runId}/events`],
    ["GET", `${path}/tasks/t/versions/${runId}/evaluation`],
  ] as const;

  it.each(gone)(
    "%s %s answers 410 training_moved_to_grad",
    async (method, url) => {
      const response = await createTestApp({ auth: authenticated }).request(
        url,
        { method },
      );
      expect(response.status).toBe(410);
      const problem = await response.json();
      expect(problem).toMatchObject({
        status: 410,
        code: "training_moved_to_grad",
      });
      expect(problem.detail).toContain("https://gradiated.com/docs/training");
    },
  );

  it.each(gone)("%s %s still requires a session", async (method, url) => {
    expect((await createTestApp().request(url, { method })).status).toBe(401);
  });

  it("still serves tasks, versions and promotion", async () => {
    const version = {
      id: runId,
      taskId: runId,
      workspaceId,
      name: "v1",
      baseModelId: "gradiated/base",
      status: "available" as const,
      adapter: {
        format: "peft_lora" as const,
        artifact_uri: "s3://bucket/key",
        sha256: "a".repeat(64),
        size_bytes: 1,
        rank: 16,
      },
      trainingRunId: null,
      createdAt: at,
      updatedAt: at,
    };
    const app = createTestApp({
      auth: authenticated,
      services: {
        training: {
          listVersions: vi.fn(async () => ({ task, versions: [version] })),
          promote: vi.fn(async () => ({ ...task, productionVersionId: runId })),
        },
      },
    });
    expect(
      (await app.request(`${path}/tasks/Billing%20Questions/versions`)).status,
    ).toBe(200);
    expect(
      (
        await request(
          app,
          `${path}/tasks/Billing%20Questions/production`,
          { version_id: "v1" },
          "PUT",
        )
      ).status,
    ).toBe(200);
  });
});
