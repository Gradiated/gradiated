import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tasks, trainingRuns, workspaces } from "../src/db/schema/index.js";
import { deleteArchivedTasks } from "../src/training/archived-tasks.js";
import { createTrainingStore } from "../src/training/store.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask } from "./support/training.js";

describe("archived task cleanup", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const archive = (workspaceId: string) =>
    db.database
      .update(workspaces)
      .set({ archivedAt: new Date() })
      .where(eq(workspaces.id, workspaceId));
  const task = async (id: string) =>
    db.database.select().from(tasks).where(eq(tasks.id, id));
  const run = (seed: Awaited<ReturnType<typeof seedTrainingTask>>) =>
    db.database.insert(trainingRuns).values({
      id: randomUUID(),
      taskId: seed.task.id,
      stage: "queued",
      trigger: "automation",
      baseModelId: seed.input.baseModelId,
      inputCutoff: new Date(seed.input.inputCutoff),
    });

  it("deletes the tasks of deleted workspaces only", async () => {
    const live = await seedTrainingTask(db.database);
    const deleted = await seedTrainingTask(db.database);
    await archive(deleted.workspaceId);

    await deleteArchivedTasks(db.database);

    expect(await task(deleted.task.id)).toEqual([]);
    expect(await task(live.task.id)).toHaveLength(1);
  });

  it("keeps an archived task until its runs are deleted", async () => {
    const seed = await seedTrainingTask(db.database);
    await run(seed);
    await archive(seed.workspaceId);

    await deleteArchivedTasks(db.database);

    expect(await task(seed.task.id)).toHaveLength(1);
  });

  it("keeps a task whose run is created after it was listed", async () => {
    const seed = await seedTrainingTask(db.database);
    await archive(seed.workspaceId);
    const store = createTrainingStore(db.database);
    expect(await store.archivedTasksWithoutRuns(1_000)).toContain(seed.task.id);
    await run(seed);

    expect(await store.deleteTaskWithoutRuns(seed.task.id)).toBe(false);
    expect(await task(seed.task.id)).toHaveLength(1);
  });
});
