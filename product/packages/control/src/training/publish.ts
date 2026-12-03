import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import {
  DECISION_BUNDLE_FORMAT_VERSION,
  DecisionBundleAdapterSchema,
  DEPLOYABLE_ARTIFACT_FORMATS,
  GRAD_ARTIFACT_BUNDLE,
  HEAD_ARTIFACT_FORMATS,
  MAX_UPLOADED_ADAPTER_RANK,
  ModelNameSegmentSchema,
  PLANNED_ARTIFACT_FORMATS,
  RouterBundleAdapterSchema,
  VersionNameSchema,
  type GradArtifactSource,
  type TaskVersionAdapter,
} from "@gradiated/contracts";
import {
  MODEL_CATALOG,
  type CatalogEntry,
} from "@gradiated/contracts/model-catalog";
import { requireWorkspaceEditor } from "../access.js";
import type { ControlDatabase } from "../db/client.js";
import { ControlServiceError } from "../errors.js";
import type { ObjectStorage } from "../storage/object-storage.js";
import {
  GradArtifactError,
  isWorkspaceObjectKey,
  type GradArtifact,
  type GradArtifacts,
} from "./grad.js";
import { createPublishStore } from "./publish-store.js";
import type { AdapterQualifier, QualificationLock } from "./qualification.js";
import type { TaskRecord, TaskVersionRecord } from "./records.js";
import { createTrainingStore } from "./store.js";

// Largest LoRA (Qwen3 32B, rank 32, all seven projections, F32) is ~1.1 GB.
export const MAX_ARTIFACT_BUNDLE_BYTES = 4 * 1024 * 1024 * 1024;

export type PublishErrorCode =
  | "artifact_not_servable"
  | "artifact_checksum_mismatch"
  | "format_not_servable"
  | "format_not_servable_yet"
  | "base_model_not_servable"
  | "base_revision_mismatch"
  | "invalid_artifact"
  | "model_base_mismatch"
  | "version_name_taken"
  | "version_in_production";

export class PublishError extends Error {
  constructor(
    readonly code: PublishErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PublishError";
  }
}

export type QualificationOutcome = "passed" | "rejected" | "pending";

export type PublishResult = {
  task: TaskRecord;
  version: TaskVersionRecord;
  created: boolean;
  qualification: { outcome: QualificationOutcome; detail?: string };
};

const deployable = new Set<string>(DEPLOYABLE_ARTIFACT_FORMATS);
// Version 2 only adds provenance to the manifest (ARTIFACT_FORMATS, "Opening a bundle").
const SUPPORTED_FORMAT_VERSIONS = new Set([1, 2]);
// A decision bundle serves only as version 3: residual heads on a frozen linden-1.
// Versions 1 and 2 carried a LoRA or a linear head that no runtime serves.
const formatVersionSupported = (format: string, version: number) =>
  format === "decision_bundle"
    ? version === DECISION_BUNDLE_FORMAT_VERSION
    : SUPPORTED_FORMAT_VERSIONS.has(version);
const planned = new Set<string>(PLANNED_ARTIFACT_FORMATS);
const heads = new Set<string>(HEAD_ARTIFACT_FORMATS);

export const GradManifestSchema = z
  .object({
    schema: z.literal(GRAD_ARTIFACT_BUNDLE),
    format: z.string().min(1).optional(),
    format_version: z.number().int().positive().optional(),
    base_model: z.string().min(1).optional(),
    base_model_repo: z.string().min(1).nullable().optional(),
    base_model_revision: z.string().min(1).nullable().optional(),
    deployable: z.boolean().optional(),
    adapter: z
      .object({
        rank: z.number().int().positive().optional(),
      })
      .passthrough()
      .optional(),
    num_tokens: z.number().int().positive().optional(),
    hidden_size: z.number().int().positive().optional(),
    placement: z.string().optional(),
    separator: z.string().max(64).optional(),
    slot_token_id: z.number().int().nonnegative().optional(),
    has_slot_token_ids: z.boolean().optional(),
  })
  .passthrough();
export type GradManifest = z.infer<typeof GradManifestSchema>;

export const checkArtifactFormat = (
  artifact: GradArtifact,
  routerBackbones: ServingBases = {},
  decisionBackbones: DecisionBackbones = {},
) => {
  if (heads.has(artifact.format)) {
    const configured =
      artifact.format === "decision_bundle"
        ? decisionBackbones
        : routerBackbones;
    if (Object.keys(configured).length > 0) return;
    throw new PublishError(
      "format_not_servable_yet",
      `Gradiated Cloud does not serve ${artifact.format} artifacts yet. Supported formats: ${DEPLOYABLE_ARTIFACT_FORMATS.join(", ")}.`,
    );
  }
  if (planned.has(artifact.format))
    throw new PublishError(
      "format_not_servable_yet",
      `Gradiated Cloud does not serve ${artifact.format} artifacts yet. Supported formats: ${DEPLOYABLE_ARTIFACT_FORMATS.join(", ")}.`,
    );
  if (!deployable.has(artifact.format))
    throw new PublishError(
      "format_not_servable",
      `${artifact.format} artifacts cannot be served. Supported formats: ${DEPLOYABLE_ARTIFACT_FORMATS.join(", ")}.`,
    );
};

/** A serving base for grad's base model ID, such as qwen/qwen3-8b. */
export const ServingBaseSchema = z.strictObject({
  model_id: z.string().min(1),
  repository: z.string().min(1),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
});
export const ServingBasesSchema = z.record(z.string(), ServingBaseSchema);
export type ServingBases = z.infer<typeof ServingBasesSchema>;

export type ServingBase = {
  modelId: string;
  repository: string;
  revision: string;
};

/**
 * Decision backbones by grad base model ID, such as gradiated/linden-1. A decision
 * head is trained on `revision` (linden-1's BF16 Hub commit) and served by the
 * catalog model `model_id` at `serving_revision`: the commit its runtime runs, which
 * is its deployments' release model_revision.
 */
export const DecisionBackboneSchema = ServingBaseSchema.extend({
  serving_revision: z.string().regex(/^[0-9a-f]{40}$/),
});
export const DecisionBackbonesSchema = z.record(
  z.string(),
  DecisionBackboneSchema,
);
export type DecisionBackbones = z.infer<typeof DecisionBackbonesSchema>;
export type DecisionBase = ServingBase & { servingRevision: string };

// grad names bases by catalog ID and Hugging Face repo; serving names them by
// its own catalog ID. Configured bases win, then the catalog's training profiles.
export const servingBase = (
  manifest: Pick<
    GradManifest,
    "base_model" | "base_model_repo" | "base_model_revision"
  > & { base_model: string },
  configured: ServingBases = {},
): ServingBase => {
  const override = configured[manifest.base_model];
  const entry = override
    ? undefined
    : (MODEL_CATALOG as readonly CatalogEntry[]).find(
        (model) =>
          model.training &&
          (model.training.model ?? model.id) === manifest.base_model_repo,
      );
  const base: ServingBase | undefined = override
    ? {
        modelId: override.model_id,
        repository: override.repository,
        revision: override.revision,
      }
    : entry?.training && {
        modelId: entry.id,
        repository: entry.training.model ?? entry.id,
        revision: entry.training.revision,
      };
  if (!base || (override && override.repository !== manifest.base_model_repo))
    throw new PublishError(
      "base_model_not_servable",
      `No Gradiated serving pool hosts adapters for ${manifest.base_model_repo ?? manifest.base_model}.`,
    );
  if (manifest.base_model_revision !== base.revision)
    throw new PublishError(
      "base_revision_mismatch",
      `The artifact was trained on ${manifest.base_model_repo} revision ${manifest.base_model_revision ?? "(unknown)"}, but serving pins revision ${base.revision}. Retrain on the pinned revision.`,
    );

  return base;
};

/**
 * The router runtime's backbone for a router bundle. Routers share one frozen
 * backbone and add only a head, so the bundle must name exactly the configured
 * repository and revision, and must not carry its own adapter.
 */
export const routerBackbone = (
  manifest: GradManifest,
  routerBackbones: ServingBases,
): ServingBase => {
  const kind = manifest.adapter?.["kind"];
  const supported = Object.values(routerBackbones)
    .map((base) => `${base.repository}@${base.revision}`)
    .join(", ");
  if (kind !== "frozen_head")
    throw new PublishError(
      "format_not_servable",
      `Gradiated Cloud serves routers trained with a frozen backbone and a linear head (adapter kind frozen_head) on ${supported}. This router's adapter kind is ${typeof kind === "string" ? kind : "missing"}; retrain it with the router recipe's supported configuration.`,
    );
  const configured = Object.values(routerBackbones).find(
    (base) => base.repository === manifest.base_model_repo,
  );
  if (!configured)
    throw new PublishError(
      "base_model_not_servable",
      `Gradiated Cloud serves routers on ${supported}; this router was trained on ${manifest.base_model_repo ?? manifest.base_model ?? "an unknown backbone"}.`,
    );
  if (manifest.base_model_revision !== configured.revision)
    throw new PublishError(
      "base_revision_mismatch",
      `The router was trained on ${configured.repository} revision ${manifest.base_model_revision ?? "(unknown)"}, but serving pins revision ${configured.revision}. Retrain on the pinned revision.`,
    );

  return {
    modelId: configured.model_id,
    repository: configured.repository,
    revision: configured.revision,
  };
};

/**
 * The serving base for a decision bundle. A decision model is residual heads on a
 * frozen backbone, so the bundle must name exactly the configured repository, the
 * training revision and the serving revision.
 */
export const decisionBackbone = (
  manifest: GradManifest,
  decisionBackbones: DecisionBackbones,
): DecisionBase => {
  const kind = manifest.adapter?.["kind"];
  const supported = Object.values(decisionBackbones)
    .map((base) => base.repository)
    .join(", ");
  if (kind !== "frozen_head")
    throw new PublishError(
      "format_not_servable",
      `Gradiated Cloud serves decision models trained as heads on a frozen ${supported} (adapter kind frozen_head). This model's adapter kind is ${typeof kind === "string" ? kind : "missing"}; retrain it with the current decision recipe.`,
    );
  const configured = Object.values(decisionBackbones).find(
    (base) => base.repository === manifest.base_model_repo,
  );
  if (!configured)
    throw new PublishError(
      "base_model_not_servable",
      `Gradiated Cloud serves decision models on ${supported}; this one was trained on ${manifest.base_model_repo ?? manifest.base_model ?? "an unknown base model"}.`,
    );
  const serving = manifest["serving_revision"];
  if (
    manifest.base_model_revision !== configured.revision ||
    serving !== configured.serving_revision
  )
    throw new PublishError(
      "base_revision_mismatch",
      `The decision model was trained on ${configured.repository} revision ${manifest.base_model_revision ?? "(unknown)"} for serving revision ${typeof serving === "string" ? serving : "(unknown)"}, but serving pins revision ${configured.revision} served as ${configured.serving_revision}. Retrain it with the current decision recipe.`,
    );

  return {
    modelId: configured.model_id,
    repository: configured.repository,
    revision: configured.revision,
    servingRevision: configured.serving_revision,
  };
};

// Older manifests carry the wording as canonical JSON strings; SystemOne takes JSON values.
const jsonValue = (value: unknown) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

// A version records each question's type, options and trained wording (instructions,
// criteria): dispatch checks the first two, and the SDKs send the wording.
const trainedQuestions = (questions: unknown) => {
  if (!questions || typeof questions !== "object" || Array.isArray(questions))
    return questions;

  return Object.fromEntries(
    Object.entries(questions).map(([name, question]) => {
      if (!question || typeof question !== "object") return [name, question];
      const q = question as Record<string, unknown>;
      // Older manifests encode both fields as canonical JSON strings (criteria then is a
      // string: SystemOne criteria never are); newer ones store the values. Decode only the
      // former, so an instruction that is itself a quoted string keeps its quotes.
      const encoded = typeof q["criteria"] === "string";
      const criteria = encoded ? jsonValue(q["criteria"]) : q["criteria"];
      const instructions = encoded
        ? jsonValue(q["instructions"])
        : q["instructions"];
      const levels = q["type"] === "score" ? q["levels"] : undefined;

      return [
        name,
        {
          type: q["type"],
          options: q["options"],
          ...(instructions === undefined ? {} : { instructions }),
          ...(criteria === undefined ? {} : { criteria }),
          ...(levels === undefined ? {} : { levels }),
        },
      ];
    }),
  );
};

const invalid = (message: string) =>
  new PublishError("invalid_artifact", message);

export const createArtifactPublisher = ({
  database,
  grad,
  bundles,
  qualifyAdapter,
  lockQualification,
  servingBases = {},
  routerBackbones = {},
  decisionBackbones = {},
}: {
  database: ControlDatabase;
  grad?: GradArtifacts;
  bundles?: Pick<ObjectStorage, "head" | "uri">;
  qualifyAdapter?: AdapterQualifier;
  lockQualification?: QualificationLock;
  servingBases?: ServingBases;
  routerBackbones?: ServingBases;
  decisionBackbones?: DecisionBackbones;
}) => {
  const store = createPublishStore(database);
  const records = createTrainingStore(database);

  const requireGrad = () => {
    if (!grad || !bundles)
      throw new ControlServiceError(
        "unavailable",
        "Publishing from artifacts is not configured.",
      );

    return { grad, bundles };
  };

  // The router runtime's catalog model must exist before a version can point at it
  // (task_versions.base_model_id references models); configuring a backbone first
  // leaves router publishing off rather than failing the insert.
  const servedRouterBackbone = async (manifest: GradManifest) => {
    const base = routerBackbone(manifest, routerBackbones);
    if (!(await store.modelExists(base.modelId)))
      throw new PublishError(
        "format_not_servable_yet",
        `Gradiated Cloud does not serve router_bundle artifacts yet: the router model ${base.modelId} is not in the catalog.`,
      );

    return base;
  };

  // Decision versions attach to the backbone's catalog model (linden-1) as LoRA
  // versions attach to their base; publishing stays off until that model exists.
  const servedDecisionBackbone = async (manifest: GradManifest) => {
    const base = decisionBackbone(manifest, decisionBackbones);
    if (!(await store.modelExists(base.modelId)))
      throw new PublishError(
        "format_not_servable_yet",
        `Gradiated Cloud does not serve decision_bundle artifacts yet: the model ${base.modelId} is not in the catalog.`,
      );

    return base;
  };

  // Trusts grad's internal resolve metadata and verifies the stored S3 object
  // exists with matching size and full-object SHA-256 via HeadObject; the GPU
  // host loader performs full tar + manifest SHA-256 verification on load.
  const verifiedAdapter = async (
    workspaceId: string,
    artifact: GradArtifact,
    storage: Pick<ObjectStorage, "head" | "uri">,
  ): Promise<{
    adapter: TaskVersionAdapter;
    base: ServingBase;
  }> => {
    if (artifact.size_bytes > MAX_ARTIFACT_BUNDLE_BYTES)
      throw invalid("The artifact is larger than serving accepts.");

    const { key } = artifact;
    if (
      artifact.workspace_id !== workspaceId ||
      !isWorkspaceObjectKey(key, workspaceId) ||
      !/^[A-Za-z0-9._/-]+$/.test(key) ||
      key.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw invalid("The artifact key does not belong to this workspace.");

    const parsed = GradManifestSchema.safeParse(artifact.manifest);
    if (!parsed.success)
      throw invalid("The artifact's manifest is missing or invalid.");
    const manifest = parsed.data;
    if (
      manifest.format !== artifact.format ||
      manifest.format_version === undefined ||
      !formatVersionSupported(artifact.format, manifest.format_version) ||
      manifest.deployable !== true
    )
      throw invalid(
        "The artifact's manifest does not match its format, is not deployable, or its format version is not supported.",
      );

    const router = artifact.format === "router_bundle";
    const decision = artifact.format === "decision_bundle";
    const base: ServingBase & { servingRevision?: string } = router
      ? await servedRouterBackbone(manifest)
      : decision
        ? await servedDecisionBackbone(manifest)
        : servingBase(
            {
              base_model: manifest.base_model ?? artifact.base_model,
              base_model_repo: manifest.base_model_repo ?? null,
              base_model_revision: manifest.base_model_revision ?? null,
            },
            servingBases,
          );

    let object: Awaited<ReturnType<typeof storage.head>>;
    try {
      object = await storage.head(key, true);
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "NotFound")
        throw new PublishError(
          "artifact_checksum_mismatch",
          "The stored artifact bundle was not found in storage.",
        );
      throw new ControlServiceError(
        "unavailable",
        "The artifact could not be verified in storage. Try again shortly.",
        error,
      );
    }
    if (
      object.sizeBytes !== artifact.size_bytes ||
      object.sha256 !== artifact.sha256
    )
      throw new PublishError(
        "artifact_checksum_mismatch",
        "The stored bundle does not match the artifact's full-object SHA-256 and size.",
      );

    const source: GradArtifactSource = {
      kind: "grad",
      artifact_id: artifact.id,
      artifact_source: artifact.source,
      bundle: GRAD_ARTIFACT_BUNDLE,
    };
    const common = {
      artifact_uri: storage.uri(key),
      sha256: artifact.sha256,
      size_bytes: artifact.size_bytes,
      source,
      base_model_revision: base.revision,
      // A decision head is validated against the serving revision its runtime runs.
      validated_base_model_revision: base.servingRevision ?? base.revision,
    };

    if (decision) {
      // Temperatures are fit on the held-out selection fold at the end of a run, so a
      // checkpoint, or a final artifact from a run without held-out data, is uncalibrated.
      if (manifest["calibrated"] !== true)
        throw invalid(
          "This decision model is uncalibrated (a training checkpoint, or a run without held-out data to fit temperatures). Deploy the run's final artifact, trained with held-out data.",
        );
      const parsed = DecisionBundleAdapterSchema.safeParse({
        format: "decision_bundle",
        ...common,
        questions: trainedQuestions(manifest["questions"]),
      });
      if (!parsed.success)
        throw invalid(
          "Invalid decision metadata in artifact manifest: questions must name 1 to 64 questions (names of 1 to 200 characters without '.'), each with its type and trained options (choice: 1 to 255 distinct names; noul: true and false; score: levels 0..K-1).",
        );

      return { base, adapter: parsed.data };
    }

    if (router) {
      const parsed = RouterBundleAdapterSchema.safeParse({
        format: "router_bundle",
        ...common,
        candidates: manifest["candidates"],
        fallback_model: manifest["fallback_model"],
      });
      if (
        !parsed.success ||
        !parsed.data.candidates.includes(parsed.data.fallback_model)
      )
        throw invalid(
          "Invalid router metadata in artifact manifest: candidates must be 2 to 64 distinct model names of at most 200 characters, and fallback_model one of them.",
        );

      return { base, adapter: parsed.data };
    }

    if (artifact.format === "cartridge") {
      const placement = manifest.placement ?? "system_prompt_start";
      const separator = manifest.separator ?? "\n\n";
      const hasSlotTokenIds =
        manifest.has_slot_token_ids ?? manifest.slot_token_id !== undefined;
      if (
        !manifest.num_tokens ||
        !manifest.hidden_size ||
        placement !== "system_prompt_start" ||
        !hasSlotTokenIds
      )
        throw invalid(
          "Invalid cartridge metadata in artifact manifest: num_tokens, hidden_size, placement, and slot token IDs are required.",
        );

      return {
        base,
        adapter: {
          format: "cartridge",
          ...common,
          num_tokens: manifest.num_tokens,
          hidden_size: manifest.hidden_size,
          placement: "system_prompt_start",
          separator,
          has_slot_token_ids: true,
        },
      };
    }

    const rank = manifest.adapter?.rank;
    if (!rank || rank > MAX_UPLOADED_ADAPTER_RANK)
      throw invalid(
        `Invalid LoRA adapter (maximum rank ${MAX_UPLOADED_ADAPTER_RANK}): manifest must declare a valid rank within the cap.`,
      );

    return {
      base,
      adapter: { format: "peft_lora", ...common, rank },
    };
  };

  const qualify = async (
    version: TaskVersionRecord,
  ): Promise<
    PublishResult["qualification"] & { version: TaskVersionRecord }
  > => {
    if (version.status === "available") return { outcome: "passed", version };
    if (!qualifyAdapter) return { outcome: "pending", version };

    const release = lockQualification
      ? await lockQualification(version.id)
      : async () => undefined;
    if (!release)
      return {
        outcome: "pending",
        detail: "This version is already being tested for serving.",
        version,
      };

    try {
      await qualifyAdapter(version);
      return {
        outcome: "passed",
        version: (await store.markAvailable(version.id)) ?? version,
      };
    } catch (error) {
      if (!(error instanceof ControlServiceError)) throw error;

      return {
        outcome: error.code === "conflict" ? "rejected" : "pending",
        detail: error.message,
        version,
      };
    } finally {
      await release().catch(() => undefined);
    }
  };

  const publish = async (
    workspaceId: string,
    input: { artifact: string; task?: string; name?: string },
  ): Promise<PublishResult> => {
    const { grad, bundles } = requireGrad();
    const artifact = await grad
      .resolve(workspaceId, input.artifact)
      .catch((error: unknown) => {
        if (error instanceof GradArtifactError)
          throw new PublishError(
            error.code === "artifact_checksum_mismatch"
              ? "artifact_checksum_mismatch"
              : "artifact_not_servable",
            error.message,
          );
        throw error;
      });
    if (!artifact)
      throw new ControlServiceError("not_found", "The artifact was not found.");

    checkArtifactFormat(artifact, routerBackbones, decisionBackbones);
    const taskName = ModelNameSegmentSchema.safeParse(
      input.task ?? artifact.name,
    );
    const versionName = VersionNameSchema.safeParse(
      input.name ?? artifact.version,
    );
    if (!taskName.success || !versionName.success)
      throw invalid(
        "The model or version name is invalid. Pass a name made of letters, digits, '.', '_' and '-'.",
      );

    const existingTask = await records.getTask(workspaceId, taskName.data);
    if (existingTask) {
      const existing = await store.findArtifactVersion(
        existingTask.id,
        artifact.id,
      );
      if (existing) {
        const { version, ...qualification } = await qualify(existing);
        return { task: existingTask, version, created: false, qualification };
      }
    } else {
      const problem = await records.modelNameProblem(
        workspaceId,
        taskName.data,
      );
      if (problem) throw new ControlServiceError("conflict", problem);
    }

    const { adapter, base } = await verifiedAdapter(
      workspaceId,
      artifact,
      bundles,
    );
    if (existingTask && existingTask.baseModelId !== base.modelId)
      throw new PublishError(
        "model_base_mismatch",
        `The model ${existingTask.name} serves ${existingTask.baseModelId ?? "another base"}; this artifact adapts ${base.modelId}.`,
      );

    const inserted = await store.insertVersion({
      id: uuidv7(),
      workspaceId,
      task: taskName.data,
      baseModelId: base.modelId,
      name: versionName.data,
      adapter,
    });
    if (inserted.outcome === "base_mismatch")
      throw new PublishError(
        "model_base_mismatch",
        `The model ${inserted.task.name} serves another base model.`,
      );
    if (inserted.outcome === "name_taken")
      throw new PublishError(
        "version_name_taken",
        `The model ${inserted.task.name} already has a version named ${versionName.data}. Pass another name.`,
      );

    const { version, ...qualification } = await qualify(inserted.version);
    return {
      task: inserted.task,
      version,
      created: inserted.outcome === "created",
      qualification,
    };
  };

  return {
    async publish(
      userId: string,
      workspaceId: string,
      input: { artifact: string; task?: string; name?: string },
    ) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      return publish(workspaceId, input);
    },

    publishAsService: publish,

    async deleteVersion(
      userId: string,
      workspaceId: string,
      taskName: string,
      reference: string,
    ) {
      await requireWorkspaceEditor(database, { userId, workspaceId });
      const task = await records.getTask(workspaceId, taskName);
      if (!task)
        throw new ControlServiceError("not_found", "The task was not found.");

      const version = await records.findVersion(task.id, reference);
      if (!version)
        throw new ControlServiceError(
          "not_found",
          "The version was not found.",
        );

      const deleted = await store.deleteVersion(task.id, version.id);
      if (!deleted)
        throw new PublishError(
          "version_in_production",
          "This version serves production. Promote another version first.",
        );
    },
  };
};

export type ArtifactPublisher = ReturnType<typeof createArtifactPublisher>;
