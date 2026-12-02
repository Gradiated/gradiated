import { and, asc, desc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { TaskSchema, UuidSchema } from "@gradiated/contracts";
import type { ControlDatabase } from "../../src/db/client.js";
import {
  tasks,
  taskVersions,
  trainingRunEvents,
  trainingRuns,
} from "../../src/db/schema/index.js";
import {
  EventRecordSchema,
  RunRecordSchema,
} from "../../src/training/records.js";
import { createTrainingStore } from "../../src/training/store.js";

// Old-stack run reads, kept for the temporal worker's run-store tests until
// step 5 of the retirement plan removes the worker. The API no longer has them.
const RunViewSchema = RunRecordSchema.extend({
  task: TaskSchema.shape.name,
  versionId: UuidSchema.nullable(),
});
const EventsQuerySchema = z.object({
  after: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(1_000).default(500),
});

export const createRunReads = (database: ControlDatabase) => {
  const selectRuns = () =>
    database
      .select({
        run: trainingRuns,
        task: tasks.name,
        versionId: taskVersions.id,
      })
      .from(trainingRuns)
      .innerJoin(tasks, eq(tasks.id, trainingRuns.taskId))
      .leftJoin(taskVersions, eq(taskVersions.trainingRunId, trainingRuns.id));
  const flatten = (row: { run: unknown; task: unknown; versionId: unknown }) =>
    RunViewSchema.parse({
      ...RunRecordSchema.parse(row.run),
      task: row.task,
      versionId: row.versionId,
    });

  return {
    ...createTrainingStore(database),
    async listRuns(workspaceId: string, filters: { task_id?: string } = {}) {
      const rows = await selectRuns()
        .where(
          and(
            eq(tasks.workspaceId, UuidSchema.parse(workspaceId)),
            filters.task_id === undefined
              ? undefined
              : eq(trainingRuns.taskId, filters.task_id),
          ),
        )
        .orderBy(desc(trainingRuns.createdAt));
      return rows.map(flatten);
    },
    async getRun(workspaceId: string, runId: string) {
      const [row] = await selectRuns().where(
        and(
          eq(tasks.workspaceId, UuidSchema.parse(workspaceId)),
          eq(trainingRuns.id, UuidSchema.parse(runId)),
        ),
      );
      return row && flatten(row);
    },
    async listRunEvents(
      runId: string,
      value: z.input<typeof EventsQuerySchema>,
    ) {
      const page = EventsQuerySchema.parse(value);
      return EventRecordSchema.array().parse(
        await database
          .select()
          .from(trainingRunEvents)
          .where(
            and(
              eq(trainingRunEvents.runId, UuidSchema.parse(runId)),
              page.after === undefined
                ? undefined
                : gt(trainingRunEvents.id, page.after),
            ),
          )
          .orderBy(asc(trainingRunEvents.id))
          .limit(page.limit),
      );
    },
  };
};
