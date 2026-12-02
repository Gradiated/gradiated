import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskVersions } from "../src/db/schema/index.js";
import { deleteOrphanedWeightSummaries } from "../src/training/adapter-weights-cleanup.js";
import { createMemoryContentStore } from "./support/content-store.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask, trainingAdapter } from "./support/training.js";

describe("orphaned weight summaries", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const seedVersion = async () => {
    const own = await seedTrainingTask(db.database);
    const id = randomUUID();
    await db.database.insert(taskVersions).values({
      id,
      workspaceId: own.workspaceId,
      taskId: own.task.id,
      name: `v-${id.slice(0, 8)}`,
      baseModelId: own.input.baseModelId,
      adapter: trainingAdapter,
      status: "available",
    });
    return id;
  };

  it("deletes the summaries of deleted Versions and keeps the rest", async () => {
    const live = await seedVersion();
    const deleted = await seedVersion();
    const gone = randomUUID();
    const summary = (id: string, sha: string) =>
      [`adapter-weights/${id}/${sha}.v1.json`, Buffer.from("{}")] as const;
    const objects = new Map<string, Buffer>([
      summary(live, "a".repeat(64)),
      summary(deleted, "b".repeat(64)),
      summary(deleted, "c".repeat(64)),
      summary(gone, "d".repeat(64)),
      ["adapter-weights/not-a-version/x.json", Buffer.from("{}")],
      [`runs/${gone}/output/adapter.tar.gz`, Buffer.from("adapter")],
    ]);
    await db.database.delete(taskVersions).where(eq(taskVersions.id, deleted));

    await deleteOrphanedWeightSummaries(
      db.database,
      createMemoryContentStore(objects),
    );

    expect([...objects.keys()].sort()).toEqual(
      [
        `adapter-weights/${live}/${"a".repeat(64)}.v1.json`,
        "adapter-weights/not-a-version/x.json",
        `runs/${gone}/output/adapter.tar.gz`,
      ].sort(),
    );
  });

  it("deletes legacy runs/ summaries of deleted Versions and keeps everything else", async () => {
    const live = await seedVersion();
    const deleted = await seedVersion();
    const legacy = (id: string) =>
      `runs/${id}/output/adapter-weights/${"e".repeat(64)}.v1.json`;
    const adapter = (id: string) =>
      `runs/${id}/output/${"f".repeat(64)}/adapter.tar.gz`;
    const objects = new Map<string, Buffer>(
      [legacy(live), legacy(deleted), adapter(deleted)].map((key) => [
        key,
        Buffer.from("{}"),
      ]),
    );
    await db.database.delete(taskVersions).where(eq(taskVersions.id, deleted));

    await deleteOrphanedWeightSummaries(
      db.database,
      createMemoryContentStore(objects),
    );

    expect([...objects.keys()].sort()).toEqual(
      [legacy(live), adapter(deleted)].sort(),
    );
  });

  it("does nothing without cached summaries", async () => {
    const objects = new Map<string, Buffer>();
    const store = createMemoryContentStore(objects);
    await deleteOrphanedWeightSummaries(db.database, store);
    expect(store.delete).not.toHaveBeenCalled();
  });
});
