import { and, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import {
  GradArtifactIdSchema,
  UuidSchema,
  type TaskVersionAdapter,
} from "@gradiated/contracts";
import type { ControlDatabase } from "../db/client.js";
import { models, tasks, taskVersions, workspaces } from "../db/schema/index.js";
import { ControlServiceError } from "../errors.js";
import {
  TaskRecordSchema,
  VersionInsertSchema,
  VersionRecordSchema,
  VersionUpdateSchema,
} from "./records.js";
import { isTakenModelName, TAKEN_MODEL_NAME } from "./model-names.js";

const artifactIdOf = sql`${taskVersions.adapter}->'source'->>'artifact_id'`;

export const createPublishStore = (database: ControlDatabase) => ({
  async modelExists(id: string) {
    const [row] = await database
      .select({ id: models.id })
      .from(models)
      .where(eq(models.id, id));

    return row !== undefined;
  },

  async findArtifactVersion(taskId: string, artifactId: string) {
    const [row] = await database
      .select()
      .from(taskVersions)
      .where(
        and(
          eq(taskVersions.taskId, UuidSchema.parse(taskId)),
          eq(artifactIdOf, GradArtifactIdSchema.parse(artifactId)),
        ),
      );

    return row && VersionRecordSchema.parse(row);
  },

  // The task is created by the first publish into it.
  async insertVersion(input: {
    id: string;
    workspaceId: string;
    task: string;
    baseModelId: string;
    name: string;
    adapter: TaskVersionAdapter;
  }) {
    return database
      .transaction(async (tx) => {
        const [workspace] = await tx
          .select({ id: workspaces.id })
          .from(workspaces)
          .where(eq(workspaces.id, UuidSchema.parse(input.workspaceId)));
        if (!workspace)
          throw new ControlServiceError(
            "not_found",
            "The workspace was not found.",
          );

        await tx
          .insert(tasks)
          .values(
            TaskRecordSchema.omit({ createdAt: true, updatedAt: true }).parse({
              id: uuidv7(),
              organizationId: null,
              workspaceId: input.workspaceId,
              name: input.task,
              baseModelId: input.baseModelId,
              comparisonModelId: null,
              productionVersionId: null,
            }),
          )
          .onConflictDoNothing();
        const [rawTask] = await tx
          .select()
          .from(tasks)
          .where(
            and(
              eq(tasks.workspaceId, input.workspaceId),
              eq(tasks.name, input.task),
            ),
          )
          .for("update");
        const task = TaskRecordSchema.parse(rawTask);
        if (task.baseModelId !== input.baseModelId)
          return { outcome: "base_mismatch" as const, task };

        const artifactId = input.adapter.source?.artifact_id;
        if (artifactId) {
          const [existing] = await tx
            .select()
            .from(taskVersions)
            .where(
              and(
                eq(taskVersions.taskId, task.id),
                eq(artifactIdOf, artifactId),
              ),
            );
          if (existing)
            return {
              outcome: "existing" as const,
              task,
              version: VersionRecordSchema.parse(existing),
            };
        }

        const [version] = await tx
          .insert(taskVersions)
          .values(
            VersionInsertSchema.parse({
              id: input.id,
              workspaceId: input.workspaceId,
              taskId: task.id,
              trainingRunId: null,
              name: input.name,
              baseModelId: input.baseModelId,
              adapter: input.adapter,
              status: "unavailable",
            }),
          )
          .onConflictDoNothing()
          .returning();
        if (!version) return { outcome: "name_taken" as const, task };

        return {
          outcome: "created" as const,
          task,
          version: VersionRecordSchema.parse(version),
        };
      })
      .catch((error: unknown) => {
        if (isTakenModelName(error))
          throw new ControlServiceError("conflict", TAKEN_MODEL_NAME, error);
        throw error;
      });
  },

  async markAvailable(versionId: string) {
    const [row] = await database
      .update(taskVersions)
      .set(
        VersionUpdateSchema.parse({
          status: "available",
          updatedAt: new Date(),
        }),
      )
      .where(eq(taskVersions.id, UuidSchema.parse(versionId)))
      .returning();

    return row && VersionRecordSchema.parse(row);
  },

  // Deletes a version that is not in production.
  async deleteVersion(taskId: string, versionId: string) {
    const [deleted] = await database
      .delete(taskVersions)
      .where(
        and(
          eq(taskVersions.id, UuidSchema.parse(versionId)),
          eq(taskVersions.taskId, UuidSchema.parse(taskId)),
          sql`not exists (select 1 from ${tasks} where ${tasks.productionVersionId} = ${taskVersions.id})`,
        ),
      )
      .returning();

    return deleted && VersionRecordSchema.parse(deleted);
  },
});
