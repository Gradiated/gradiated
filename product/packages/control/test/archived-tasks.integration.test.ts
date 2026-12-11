import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tasks, workspaces } from "../src/db/schema/index.js";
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

  it("deletes the tasks of deleted workspaces only", async () => {
    const live = await seedTrainingTask(db.database);
    const deleted = await seedTrainingTask(db.database);
    await archive(deleted.workspaceId);

    await deleteArchivedTasks(db.database);

    expect(await task(deleted.task.id)).toEqual([]);
    expect(await task(live.task.id)).toHaveLength(1);
  });
});
