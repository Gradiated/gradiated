import type { ControlDatabase } from "../db/client.js";
import { createTrainingStore } from "./store.js";

// Runs after artifact cleanup has removed the task's runs and Version files.
export const deleteArchivedTasks = async (database: ControlDatabase) => {
  const store = createTrainingStore(database);
  const errors: unknown[] = [];

  for (const taskId of await store.archivedTasksWithoutRuns(100)) {
    try {
      await store.deleteTaskWithoutRuns(taskId);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, "Task cleanup failed.");
};
