import { z } from "zod";
import {
  TaskSchema,
  TaskVersionSchema,
  UuidSchema,
} from "@gradiated/contracts";

const timestamps = { createdAt: z.date(), updatedAt: z.date() };

export const TaskRecordSchema = z.object({
  id: TaskSchema.shape.id,
  organizationId: UuidSchema.nullable(),
  workspaceId: UuidSchema,
  name: TaskSchema.shape.name,
  baseModelId: TaskSchema.shape.base_model_id,
  comparisonModelId: TaskSchema.shape.comparison_model_id,
  productionVersionId: TaskSchema.shape.production_version_id,
  ...timestamps,
});

export const VersionRecordSchema = z.object({
  id: TaskVersionSchema.shape.id,
  workspaceId: UuidSchema,
  taskId: UuidSchema,
  trainingRunId: TaskVersionSchema.shape.training_run_id,
  name: TaskVersionSchema.shape.name,
  baseModelId: TaskVersionSchema.shape.base_model_id,
  adapter: TaskVersionSchema.shape.adapter,
  status: TaskVersionSchema.shape.status,
  ...timestamps,
});

export const VersionInsertSchema = VersionRecordSchema.omit({
  createdAt: true,
  updatedAt: true,
});
export const VersionUpdateSchema = VersionRecordSchema.pick({
  status: true,
  updatedAt: true,
});
export const TaskUpdateSchema = TaskRecordSchema.pick({
  baseModelId: true,
  comparisonModelId: true,
  productionVersionId: true,
  updatedAt: true,
}).partial();

export type TaskRecord = z.infer<typeof TaskRecordSchema>;
export type TaskVersionRecord = z.infer<typeof VersionRecordSchema>;
