import { createCatalogService } from "../src/catalog/service.js";
import { createGlm53FlashModelConfiguration } from "../src/catalog/models/glm-5-3-flash.js";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  taskVersions,
  tasks,
  trainingRunEvents,
  trainingRuns,
  workspaces,
} from "../src/db/schema/index.js";
import {
  createTrainingArtifactCleanup,
  deleteRetiredTrainingSchedules,
} from "../src/training/artifact-cleanup.js";
import { deleteArchivedTasks } from "../src/training/archived-tasks.js";
import type { ContentStore } from "../src/traces/storage.js";
import { createMemoryContentStore } from "./support/content-store.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask, trainingAdapter } from "./support/training.js";

const HOUR = 60 * 60 * 1000;

describe("training artifact cleanup", () => {
  let db: TestDatabase;
  let objects: Map<string, Buffer>;
  let store: ContentStore;
  let clock: number;
  const now = () => new Date(clock);
  const engine = {
    updateSchedule: vi.fn(async (_taskId: string, _cron: string | null) => {}),
  };

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());
  beforeEach(() => {
    objects = new Map();
    store = createMemoryContentStore(objects);
    clock = Date.now();
    engine.updateSchedule.mockReset().mockResolvedValue(undefined);
  });

  const seedRun = async (finished = true) => {
    const seed = await seedTrainingTask(db.database);
    const runId = randomUUID();
    await db.database.insert(trainingRuns).values({
      id: runId,
      taskId: seed.task.id,
      stage: finished ? "succeeded" : "training",
      trigger: "manual",
      baseModelId: seed.input.baseModelId,
      inputCutoff: new Date(seed.input.inputCutoff),
      createdAt: now(),
      finishedAt: finished ? now() : null,
    });
    await db.database.insert(trainingRunEvents).values({
      runId,
      source: "worker",
      attempt: 1,
      at: now(),
      payload: { type: "stage_entered", stage: "training" },
    });
    if (finished)
      await db.database.insert(taskVersions).values({
        id: randomUUID(),
        workspaceId: seed.workspaceId,
        taskId: seed.task.id,
        trainingRunId: runId,
        name: `v-${runId}`,
        baseModelId: seed.input.baseModelId,
        adapter: trainingAdapter,
        status: "available",
      });
    for (const key of [
      "run-manifest.json",
      "dataset/v1/train.jsonl",
      "evaluation/pairs/abc.json",
      "output/1/adapter.tar.gz",
    ])
      objects.set(`runs/${runId}/${key}`, Buffer.from("synthetic"));
    return { ...seed, runId };
  };

  it("removes retired-base Temporal timers while retaining tasks and other bases", async () => {
    const retired = await seedTrainingTask(db.database);
    const other = await seedTrainingTask(db.database);
    const base = createGlm53FlashModelConfiguration();
    await createCatalogService(db.database).upsertModel(base);
    await db.database
      .update(tasks)
      .set({ baseModelId: base.id, trainingSchedule: "0 3 * * 1" })
      .where(eq(tasks.id, retired.task.id));

    await deleteRetiredTrainingSchedules(db.database, engine);

    expect(engine.updateSchedule).toHaveBeenCalledWith(retired.task.id, null);
    expect(engine.updateSchedule).not.toHaveBeenCalledWith(other.task.id, null);
    const [stored] = await db.database
      .select()
      .from(tasks)
      .where(eq(tasks.id, retired.task.id));
    expect(stored?.trainingSchedule).toBeNull();
    engine.updateSchedule.mockClear();
    await deleteRetiredTrainingSchedules(db.database, engine);
    expect(engine.updateSchedule).not.toHaveBeenCalledWith(
      retired.task.id,
      null,
    );
  });

  it("restores a valid timer when the task changes base during cleanup", async () => {
    const own = await seedTrainingTask(db.database);
    const base = createGlm53FlashModelConfiguration();
    await createCatalogService(db.database).upsertModel(base);
    await db.database
      .update(tasks)
      .set({ baseModelId: base.id })
      .where(eq(tasks.id, own.task.id));
    engine.updateSchedule.mockImplementation(async (id, cron) => {
      if (id === own.task.id && cron === null)
        await db.database
          .update(tasks)
          .set({ baseModelId: own.input.baseModelId })
          .where(eq(tasks.id, id));
    });

    await deleteRetiredTrainingSchedules(db.database, engine);

    expect(engine.updateSchedule).toHaveBeenCalledWith(
      own.task.id,
      "0 3 * * 1",
    );
  });

  it("removes a restored timer if the user disables it during restoration", async () => {
    const own = await seedTrainingTask(db.database);
    const base = createGlm53FlashModelConfiguration();
    await createCatalogService(db.database).upsertModel(base);
    await db.database
      .update(tasks)
      .set({ baseModelId: base.id })
      .where(eq(tasks.id, own.task.id));
    engine.updateSchedule.mockImplementation(async (id, cron) => {
      if (id !== own.task.id) return;
      await db.database
        .update(tasks)
        .set(
          cron === null
            ? { baseModelId: own.input.baseModelId }
            : { trainingSchedule: null },
        )
        .where(eq(tasks.id, id));
    });

    await deleteRetiredTrainingSchedules(db.database, engine);

    expect(engine.updateSchedule).toHaveBeenLastCalledWith(own.task.id, null);
    const [stored] = await db.database
      .select()
      .from(tasks)
      .where(eq(tasks.id, own.task.id));
    expect(stored?.trainingSchedule).toBeNull();
  });

  const archive = (workspaceId: string) =>
    db.database
      .update(workspaces)
      .set({ archivedAt: now() })
      .where(eq(workspaces.id, workspaceId));

  const drain = async (cleanup: () => Promise<void>) => {
    for (let pass = 0; pass < 20; pass++) await cleanup();
    await deleteArchivedTasks(db.database);
  };

  const rows = async (taskId: string, runId: string) => ({
    tasks: await db.database.select().from(tasks).where(eq(tasks.id, taskId)),
    runs: await db.database
      .select()
      .from(trainingRuns)
      .where(eq(trainingRuns.id, runId)),
    events: await db.database
      .select()
      .from(trainingRunEvents)
      .where(eq(trainingRunEvents.runId, runId)),
    versions: await db.database
      .select()
      .from(taskVersions)
      .where(eq(taskVersions.trainingRunId, runId)),
  });

  const runObjects = (runId: string) =>
    [...objects.keys()].filter((key) => key.startsWith(`runs/${runId}/`));

  it("deletes the artifacts and rows of a deleted workspace", async () => {
    const kept = await seedRun();
    const deleted = await seedRun();
    await archive(deleted.workspaceId);
    const cleanup = createTrainingArtifactCleanup(db.database, store, now);

    await drain(cleanup);
    expect(runObjects(deleted.runId)).toHaveLength(4);
    expect((await rows(deleted.task.id, deleted.runId)).tasks).toHaveLength(1);

    clock += 3 * HOUR + 1;
    await drain(cleanup);

    expect(runObjects(deleted.runId)).toEqual([]);
    expect(await rows(deleted.task.id, deleted.runId)).toEqual({
      tasks: [],
      runs: [],
      events: [],
      versions: [],
    });
    expect(engine.updateSchedule).not.toHaveBeenCalled();
    expect(runObjects(kept.runId)).toHaveLength(4);
    const live = await rows(kept.task.id, kept.runId);
    expect(live.tasks).toHaveLength(1);
    expect(live.runs).toHaveLength(1);
    expect(live.versions).toHaveLength(1);
  });

  it("keeps the run row until its objects are deleted, then retries", async () => {
    const deleted = await seedRun();
    await archive(deleted.workspaceId);
    clock += 4 * HOUR;
    vi.mocked(store.delete).mockRejectedValueOnce(new Error("S3 outage"));
    const cleanup = createTrainingArtifactCleanup(db.database, store, now);

    await expect(cleanup()).rejects.toThrow("S3 outage");
    expect((await rows(deleted.task.id, deleted.runId)).runs).toHaveLength(1);

    await drain(cleanup);
    expect(objects.size).toBe(0);
    expect((await rows(deleted.task.id, deleted.runId)).runs).toEqual([]);
  });

  it("waits for an unfinished run until it finishes or is abandoned", async () => {
    const running = await seedRun(false);
    const abandoned = await seedRun(false);
    await archive(running.workspaceId);
    await archive(abandoned.workspaceId);
    const cleanup = createTrainingArtifactCleanup(db.database, store, now);

    clock += 24 * HOUR;
    await drain(cleanup);
    expect(objects.size).toBe(8);

    await db.database
      .update(trainingRuns)
      .set({ stage: "cancelled", finishedAt: now() })
      .where(eq(trainingRuns.id, running.runId));
    clock += 3 * HOUR + 1;
    await drain(cleanup);
    expect(runObjects(running.runId)).toEqual([]);
    expect((await rows(running.task.id, running.runId)).tasks).toEqual([]);
    expect(runObjects(abandoned.runId)).toHaveLength(4);

    clock += 21 * HOUR;
    await drain(cleanup);
    expect(objects.size).toBe(0);
    expect((await rows(abandoned.task.id, abandoned.runId)).tasks).toEqual([]);
  });
});
