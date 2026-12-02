import { createVersionFileStore } from "./version-file-store.js";
import { readWorkloadBenchmarks } from "./workload-benchmarks.js";
import { WORKLOAD_BENCHMARK_FILE } from "@gradiated/contracts";
import type { ObjectStorage } from "../storage/object-storage.js";
import { createReportShares } from "./report-shares.js";
import { createVersionFiles } from "./version-files.js";
import { createModelUploads } from "./uploads.js";
import { createAdapterConfigurations } from "./adapter-configuration.js";
import { TRAINING_BASE_MODELS, type UpdateTask } from "@gradiated/contracts";
import {
  requireWorkspaceEditor,
  requireWorkspaceMembership,
} from "../access.js";
import type { ControlDatabase } from "../db/client.js";
import { ControlServiceError } from "../errors.js";
import type { ContentStore } from "../traces/storage.js";
import type { AdapterDownloads } from "./downloads.js";
import { requireLoadableAdapter } from "./hosting.js";
import type { AdapterQualifier, QualificationLock } from "./qualification.js";
import { createTrainingStore } from "./store.js";
import type { TaskVersionRecord } from "./records.js";
import type { GradArtifacts } from "./grad.js";
import { createArtifactPublisher, type ServingBases } from "./publish.js";

export type { TaskRecord, TaskVersionRecord } from "./records.js";

export type TrainingService = ReturnType<typeof createTrainingService>;

const notFound = (thing: string) =>
  new ControlServiceError("not_found", `The ${thing} was not found.`);

export const createTrainingService = (
  database: ControlDatabase,
  store: ContentStore,
  downloads?: AdapterDownloads,
  validateEvaluationModel?: (id: string) => Promise<void>,
  uploadStorage?: ObjectStorage,
  qualifyAdapter?: AdapterQualifier,
  lockQualification?: QualificationLock,
  reportShareSecret?: string,
  artifacts: {
    grad?: GradArtifacts;
    bundles?: Pick<ObjectStorage, "head" | "uri">;
    uploadsClosed?: boolean;
    servingBases?: ServingBases;
  } = {},
) => {
  const records = createTrainingStore(database);
  const publisher = createArtifactPublisher({
    database,
    ...(artifacts.grad ? { grad: artifacts.grad } : {}),
    ...(artifacts.bundles ? { bundles: artifacts.bundles } : {}),
    ...(artifacts.servingBases ? { servingBases: artifacts.servingBases } : {}),
    ...(qualifyAdapter ? { qualifyAdapter } : {}),
    ...(lockQualification ? { lockQualification } : {}),
  });

  const member = async (userId: string, workspaceId: string) => {
    const result = await requireWorkspaceMembership(database, {
      userId,
      workspaceId,
    });
    if (result.workspace.archivedAt) throw notFound("workspace");
    return result;
  };

  const findTask = async (workspaceId: string, name: string) => {
    const task = await records.getTask(workspaceId, name);
    if (!task) throw notFound("task");

    return task;
  };

  const findVersion = async (taskId: string, reference: string) => {
    const row = await records.findVersion(taskId, reference);
    if (!row) throw notFound("version");

    return row;
  };

  const configurations = createAdapterConfigurations(database);
  const uploads = createModelUploads(database, uploadStorage, undefined, {
    closed: artifacts.uploadsClosed ?? false,
  });
  const { sharedVersion, ...shares } = createReportShares(
    database,
    uploadStorage,
    reportShareSecret,
  );
  const summarize = (version: TaskVersionRecord) => {
    if (version.adapter.format !== "peft_lora")
      throw new ControlServiceError(
        "not_found",
        "Only LoRA adapters have weights to explore.",
      );
    if (!downloads?.weights)
      throw new ControlServiceError(
        "unavailable",
        "Adapter storage is not configured.",
      );

    return downloads.weights(
      version.adapter.artifact_uri,
      version.trainingRunId ?? version.id,
      version.adapter.size_bytes,
      version.adapter.sha256,
      version.workspaceId,
      version.id,
    );
  };

  return {
    uploads,
    adapterConfiguration: configurations.configuration,
    artifacts: publisher,
    files: createVersionFiles(database, uploadStorage),
    shares,
    async listTasks(userId: string, workspaceId: string) {
      await member(userId, workspaceId);

      const current = await records.listTasks(workspaceId);
      const files = await createVersionFileStore(database).listReadyNamed(
        workspaceId,
        current.flatMap((task) =>
          task.latestVersion ? [task.latestVersion.id] : [],
        ),
        WORKLOAD_BENCHMARK_FILE,
      );
      const benchmarks = await readWorkloadBenchmarks(files, uploadStorage);

      return current.map((task) => ({
        ...task,
        workloadBenchmark: task.latestVersion
          ? (benchmarks.get(task.latestVersion.id) ?? null)
          : null,
      }));
    },

    async getTask(userId: string, workspaceId: string, name: string) {
      await member(userId, workspaceId);

      return findTask(workspaceId, name);
    },

    async updateTask(
      userId: string,
      workspaceId: string,
      name: string,
      input: UpdateTask,
    ) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const task = await findTask(workspaceId, name);

      if (input.comparison_model_id !== undefined)
        await validateEvaluationModel?.(input.comparison_model_id);

      if (input.base_model_id !== undefined) {
        const model = await records.getModel(input.base_model_id);
        if (!model) throw notFound("base model");
        if (
          model.status !== "available" &&
          !TRAINING_BASE_MODELS.some((base) => base.id === model.id)
        )
          throw new ControlServiceError(
            "unavailable",
            "The base model is unavailable.",
          );
      }

      return records.updateTask(task.id, input);
    },

    async listVersions(userId: string, workspaceId: string, name: string) {
      await member(userId, workspaceId);
      const task = await findTask(workspaceId, name);
      const versions = await records.listVersions(task.id);

      return { task, versions };
    },

    async downloadAdapter(
      userId: string,
      workspaceId: string,
      name: string,
      versionId: string,
    ) {
      await member(userId, workspaceId);
      const task = await findTask(workspaceId, name);
      const version = await findVersion(task.id, versionId);
      if (!downloads)
        throw new ControlServiceError(
          "unavailable",
          "Adapter storage is not configured.",
        );

      return downloads.sign(
        version.adapter.artifact_uri,
        version.trainingRunId ?? version.id,
        version.adapter.size_bytes,
        version.adapter.sha256,
        version.workspaceId,
      );
    },

    async adapterWeights(
      userId: string,
      workspaceId: string,
      name: string,
      versionId: string,
    ) {
      await member(userId, workspaceId);
      const task = await findTask(workspaceId, name);
      return summarize(await findVersion(task.id, versionId));
    },

    async sharedAdapterWeights(versionId: string, signature: string) {
      const { version } = await sharedVersion(versionId, signature);
      return summarize(version);
    },

    async sharedAdapterConfiguration(versionId: string, signature: string) {
      const { version } = await sharedVersion(versionId, signature);
      return configurations.structure(version.baseModelId);
    },

    async getVersion(
      userId: string,
      workspaceId: string,
      name: string,
      version: string,
    ) {
      await member(userId, workspaceId);
      const task = await findTask(workspaceId, name);

      return { task, version: await findVersion(task.id, version) };
    },

    async promote(
      userId: string,
      workspaceId: string,
      name: string,
      versionNameOrId: string,
    ) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const task = await findTask(workspaceId, name);
      const version = await findVersion(task.id, versionNameOrId);
      requireLoadableAdapter(version);
      // A cartridge is qualified on every promotion, so it never becomes production without capacity.
      if (
        version.status === "available" &&
        version.adapter.format !== "cartridge"
      )
        return records.setProductionVersion(task.id, version.id);

      if (!qualifyAdapter)
        throw new ControlServiceError(
          "unavailable",
          "Serving qualification is unavailable. The version was not promoted.",
        );

      const release = lockQualification
        ? await lockQualification(version.id)
        : async () => undefined;
      if (!release)
        throw new ControlServiceError(
          "conflict",
          "This version is already being tested for serving. Try again in a few minutes.",
        );

      let promoted: Awaited<ReturnType<typeof records.promoteQualifiedVersion>>;
      try {
        await qualifyAdapter(version);
        promoted = await records.promoteQualifiedVersion(task.id, version.id, {
          productionVersionId: task.productionVersionId,
          updatedAt: task.updatedAt,
        });
      } finally {
        await release().catch(() => undefined);
      }
      if (promoted === "not_found") throw notFound("version");
      if (promoted === "stale")
        throw new ControlServiceError(
          "conflict",
          "This model changed while the version was being tested. The version can now serve; promote it again to make it production.",
        );

      return promoted;
    },
  };
};
