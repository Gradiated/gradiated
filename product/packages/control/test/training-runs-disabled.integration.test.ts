import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGlm53FlashModelConfiguration } from "../src/catalog/models/glm-5-3-flash.js";
import { createCatalogService } from "../src/catalog/service.js";
import { tasks, trainingRuns } from "../src/db/schema/index.js";
import { createTrainingRunStore } from "../src/training/run-store.js";
import { createTrainingService } from "../src/training/service.js";
import { TrainingRunsDisabledError } from "../src/training/types.js";
import { createMemoryContentStore } from "./support/content-store.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask } from "./support/training.js";

describe("old-stack training runs disabled", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const fixture = async () => {
    const own = await seedTrainingTask(db.database);
    const engine = {
      start: vi.fn(async () => "run"),
      cancel: vi.fn(async () => {}),
      status: async () => "running" as const,
      updateSchedule: vi.fn(async () => {}),
    };
    const service = createTrainingService(
      db.database,
      createMemoryContentStore(new Map()),
      undefined,
      engine,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { runsDisabled: true },
    );
    const stored = async () => {
      const [row] = await db.database
        .select()
        .from(tasks)
        .where(eq(tasks.id, own.task.id));
      return row!;
    };
    return { ...own, engine, service, stored };
  };

  it("refuses a new run without starting a workflow or writing a run", async () => {
    const own = await fixture();

    await expect(
      own.service.startRun(own.userId, own.workspaceId, own.task.id),
    ).rejects.toBeInstanceOf(TrainingRunsDisabledError);
    expect(own.engine.start).not.toHaveBeenCalled();
    expect(
      await db.database
        .select()
        .from(trainingRuns)
        .where(eq(trainingRuns.taskId, own.task.id)),
    ).toEqual([]);
  });

  it("checks workspace access before answering 410", async () => {
    const own = await fixture();
    const outsider = await seedTrainingTask(db.database);

    await expect(
      own.service.startRun(outsider.userId, own.workspaceId, own.task.id),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/^(forbidden|not_found)$/),
    });
  });

  it("refuses a new schedule and leaves the task and Temporal untouched", async () => {
    const own = await fixture();
    const before = await own.stored();

    await expect(
      own.service.updateTask(own.userId, own.workspaceId, own.task.name, {
        training_schedule: "30 0 1 * *",
        comparison_model_id: "openai/gpt-5-mini",
      }),
    ).rejects.toMatchObject({ code: "training_moved_to_grad" });
    expect(await own.stored()).toEqual(before);
    expect(own.engine.updateSchedule).not.toHaveBeenCalled();
  });

  it("clears a schedule and changes other settings without syncing Temporal", async () => {
    const own = await fixture();

    await own.service.updateTask(own.userId, own.workspaceId, own.task.name, {
      training_schedule: null,
    });
    await own.service.updateTask(own.userId, own.workspaceId, own.task.name, {
      comparison_model_id: "openai/gpt-5-mini",
    });

    expect(await own.stored()).toMatchObject({
      trainingSchedule: null,
      comparisonModelId: "openai/gpt-5-mini",
    });
    expect(own.engine.updateSchedule).not.toHaveBeenCalled();
  });

  it("moves a task to a serving-only base even with a saved schedule", async () => {
    const own = await fixture();
    const serving = createGlm53FlashModelConfiguration();
    await createCatalogService(db.database).upsertModel(serving);

    await expect(
      own.service.updateTask(own.userId, own.workspaceId, own.task.name, {
        base_model_id: serving.id,
      }),
    ).resolves.toMatchObject({ baseModelId: serving.id });
    expect(own.engine.updateSchedule).not.toHaveBeenCalled();
  });

  it("still cancels a run that is already open", async () => {
    const own = await fixture();
    const runId = "0198ae50-94d8-7d4d-a8be-9f9b44b8c774";
    await createTrainingRunStore(db.database).create(runId, own.input);

    await own.service.cancelRun(own.userId, own.workspaceId, runId);

    expect(own.engine.cancel).toHaveBeenCalledWith(
      own.task.id,
      runId,
      `training-${own.task.id}`,
    );
    const [run] = await db.database
      .select()
      .from(trainingRuns)
      .where(eq(trainingRuns.id, runId));
    expect(run?.cancelRequestedAt).toBeInstanceOf(Date);
  });

  it("still lists tasks and versions", async () => {
    const own = await fixture();

    await expect(
      own.service.listTasks(own.userId, own.workspaceId),
    ).resolves.toEqual([expect.objectContaining({ id: own.task.id })]);
    await expect(
      own.service.listVersions(own.userId, own.workspaceId, own.task.name),
    ).resolves.toMatchObject({ versions: [] });
  });
});
