import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskVersions } from "../src/db/schema/index.js";
import { createTrainingStore } from "../src/training/store.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask, trainingAdapter } from "./support/training.js";

describe("training record store", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  it("preserves omitted settings", async () => {
    const own = await seedTrainingTask(db.database);
    const store = createTrainingStore(db.database);
    await store.updateTask(own.task.id, {
      comparison_model_id: "openai/gpt-5",
    });
    expect(await store.getTask(own.workspaceId, own.task.name)).toMatchObject({
      baseModelId: own.input.baseModelId,
      comparisonModelId: "openai/gpt-5",
    });
  });

  it("lists versions and scopes version reads by task", async () => {
    const own = await seedTrainingTask(db.database);
    const other = await seedTrainingTask(db.database);
    const store = createTrainingStore(db.database);
    const versionId = randomUUID();
    await db.database.insert(taskVersions).values({
      id: versionId,
      workspaceId: own.workspaceId,
      taskId: own.task.id,
      name: "2026-09-30",
      baseModelId: own.input.baseModelId,
      adapter: trainingAdapter,
      status: "available",
    });

    expect(
      (await store.listTasks(own.workspaceId))[0]?.latestVersion,
    ).toMatchObject({ id: versionId, name: "2026-09-30" });
    expect(await store.getVersion(other.task.id, versionId)).toBeUndefined();
    expect(
      (await store.listVersions(own.task.id)).map((version) => version.id),
    ).toEqual([versionId]);
    expect(
      await store.setProductionVersion(own.task.id, versionId),
    ).toMatchObject({ productionVersionId: versionId });
  });
});
