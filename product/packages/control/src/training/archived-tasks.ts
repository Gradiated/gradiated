import type { ControlDatabase } from "../db/client.js";
import { createTrainingStore } from "./store.js";

// Deletes up to 100 tasks of archived workspaces once their runs and Version
// files are gone (the worker's artifact cleanup deletes those first). Run by
// the worker's archived_task_cleanup loop; one failure does not stop the rest.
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
