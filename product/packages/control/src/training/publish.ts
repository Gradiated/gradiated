import { z } from "zod";
import { v7 as uuidv7 } from "uuid";
import {
  HEAD_BUNDLE_FORMAT_VERSION,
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
import { OWNED_MODEL_NAME, TAKEN_MODEL_NAME } from "./model-names.js";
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
  | "model_name_taken"
  | "version_name_taken"
  | "version_in_production";

export class PublishError extends Error {
  constructor(
    readonly code: PublishErrorCode,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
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
// Head bundles (router_bundle, decision_bundle) serve only as version 3; earlier
// versions carried a LoRA or a linear head that no runtime serves.
const formatVersionSupported = (format: string, version: number) =>
  heads.has(format)
    ? version === HEAD_BUNDLE_FORMAT_VERSION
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
    // A head on a cut backbone (routers): the decoder layer whose residual it reads.
    layer: z.number().int().positive().optional(),
    placement: z.string().optional(),
    separator: z.string().max(64).optional(),
    slot_token_id: z.number().int().nonnegative().optional(),
    has_slot_token_ids: z.boolean().optional(),
  })
  .passthrough();
export type GradManifest = z.infer<typeof GradManifestSchema>;

export const checkArtifactFormat = (
  artifact: GradArtifact,
  headBackbones: HeadBackbonesByFormat = {},
) => {
  if (heads.has(artifact.format)) {
    const configured = headBackbones[artifact.format as HeadFormat] ?? {};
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
 * Head backbones by grad base model ID, one map per head-bundle format
 * (GRAD_ROUTER_BACKBONES for router_bundle, GRAD_DECISION_BACKBONES for
 * decision_bundle). A head bundle is a small head trained on a frozen backbone:
 * - it is trained on `repository` at `revision`;
 * - it is served by the catalog model `model_id`, whose runtime runs
 *   `serving_revision` (its deployments' release model_revision; it defaults to
 *   `revision` when the runtime serves the training weights, as the router's
 *   bf16 Qwen3.5 does, while linden-1 serves FP8 of a BF16 training revision);
 * - for a backbone cut after a decoder layer (routers), `layer` is that layer.
 */
export const HeadBackboneSchema = ServingBaseSchema.extend({
  serving_revision: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  layer: z.number().int().positive().optional(),
});
export const HeadBackbonesSchema = z.record(z.string(), HeadBackboneSchema);
// Each format's variable requires what its runtime checks: a router's cut layer
// (GRAD_ROUTER_BACKBONES), and the serving revision linden-1 runs, which differs
// from the training one (GRAD_DECISION_BACKBONES).
export const RouterBackbonesSchema = z.record(
  z.string(),
  HeadBackboneSchema.required({ layer: true }),
);
export const DecisionBackbonesSchema = z.record(
  z.string(),
  HeadBackboneSchema.required({ serving_revision: true }),
);
export type HeadBackbones = z.infer<typeof HeadBackbonesSchema>;
export type HeadFormat = "router_bundle" | "decision_bundle";
export type HeadBackbonesByFormat = Partial<Record<HeadFormat, HeadBackbones>>;
export type HeadBase = ServingBase & { servingRevision: string };

const HEAD_NOUNS: Record<HeadFormat, string> = {
  router_bundle: "router",
  decision_bundle: "decision model",
};

// grad names bases by catalog ID and Hugging Face repo; serving names them by
// its own catalog ID. Configured bases win, then catalog models that have both
// a training profile and "serving" in supportedUses.
const servableAdapterBaseIds = (
  configured: ServingBases,
  exclude?: { baseModel: string; repo: string | null | undefined },
): string[] => [
  ...new Set([
    ...Object.entries(configured)
      .filter(
        ([key, item]) =>
          !exclude ||
          key !== exclude.baseModel ||
          item.repository === exclude.repo,
      )
      .map(([, item]) => item.model_id),
    ...(MODEL_CATALOG as readonly CatalogEntry[])
      // Deliberately includes bases that aren't launched yet: a version
      // published on one stays pending until a pool can qualify it.
      .filter(
        (model) => model.training && model.supportedUses.includes("serving"),
      )
      .map((model) => model.id),
  ]),
];

const baseNotServableError = (
  baseLabel: string,
  format: string | undefined,
  servable: readonly string[],
) => {
  const supported =
    format === "cartridge" || !servable.length
      ? ""
      : ` Hosted LoRA base models: ${servable.join(", ")}.`;
  return new PublishError(
    "base_model_not_servable",
    `No Gradiated Cloud serving pool hosts adapters for ${baseLabel}.${supported}`,
  );
};

const resolveServingBase = (
  manifest: Pick<
    GradManifest,
    "base_model" | "base_model_repo" | "base_model_revision" | "format"
  > & { base_model: string },
  configured: ServingBases = {},
): ServingBase => {
  const override = configured[manifest.base_model];
  const entry = override
    ? undefined
    : (MODEL_CATALOG as readonly CatalogEntry[]).find(
        (model) =>
          model.training &&
          model.supportedUses.includes("serving") &&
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
  if (!base || (override && override.repository !== manifest.base_model_repo)) {
    const servable = servableAdapterBaseIds(configured, {
      baseModel: manifest.base_model,
      repo: manifest.base_model_repo,
    });
    throw baseNotServableError(
      manifest.base_model_repo ?? manifest.base_model,
      manifest.format,
      servable,
    );
  }
  return base;
};

export const servingBase = (
  manifest: Pick<
    GradManifest,
    "base_model" | "base_model_repo" | "base_model_revision" | "format"
  > & { base_model: string },
  configured: ServingBases = {},
): ServingBase => {
  const base = resolveServingBase(manifest, configured);
  if (manifest.base_model_revision !== base.revision)
    throw new PublishError(
      "base_revision_mismatch",
      `The artifact was trained on ${manifest.base_model_repo} revision ${manifest.base_model_revision ?? "(unknown)"}, but serving pins revision ${base.revision}. Retrain on the pinned revision.`,
    );

  return base;
};

/**
 * The serving base for a head bundle (router_bundle, decision_bundle): one rule for
 * both. The bundle must be a frozen-backbone head (adapter kind frozen_head) on
 * exactly the configured repository and training revision, for the configured
 * serving revision, and at the configured layer when one is pinned.
 */
export const headBackbone = (
  format: HeadFormat,
  manifest: GradManifest,
  backbones: HeadBackbones,
): HeadBase => {
  const noun = HEAD_NOUNS[format];
  const kind = manifest.adapter?.["kind"];
  const supported = Object.values(backbones)
    .map((base) => `${base.repository}@${base.revision}`)
    .join(", ");
  if (kind !== "frozen_head")
    throw new PublishError(
      "format_not_servable",
      `Gradiated Cloud serves ${noun}s trained as heads on a frozen ${supported} (adapter kind frozen_head). This ${noun}'s adapter kind is ${typeof kind === "string" ? kind : "missing"}; retrain it with the current recipe.`,
    );
  const configured = Object.values(backbones).find(
    (base) => base.repository === manifest.base_model_repo,
  );
  if (!configured)
    throw new PublishError(
      "base_model_not_servable",
      `Gradiated Cloud serves ${noun}s on ${supported}; this one was trained on ${manifest.base_model_repo ?? manifest.base_model ?? "an unknown backbone"}.`,
    );
  // Every v3 head bundle names the revision it was validated to be served at:
  // linden-1's FP8 commit, or the router backbone's training commit itself.
  const servingRevision = configured.serving_revision ?? configured.revision;
  const serving = manifest["serving_revision"];
  if (
    manifest.base_model_revision !== configured.revision ||
    serving !== servingRevision
  )
    throw new PublishError(
      "base_revision_mismatch",
      `The ${noun} was trained on ${configured.repository} revision ${manifest.base_model_revision ?? "(unknown)"} for serving revision ${typeof serving === "string" ? serving : "(unknown)"}, but serving pins revision ${configured.revision}${servingRevision !== configured.revision ? ` served as ${servingRevision}` : ""}. Retrain it on the pinned revision with the current recipe.`,
    );
  if (configured.layer !== undefined && manifest.layer !== configured.layer)
    throw new PublishError(
      "base_revision_mismatch",
      `The ${noun} reads ${configured.repository} ${manifest.layer === undefined ? "at full depth" : `after layer ${manifest.layer}`}, but serving reads it after layer ${configured.layer}. Retrain it with the current recipe.`,
    );

  return {
    modelId: configured.model_id,
    repository: configured.repository,
    revision: configured.revision,
    servingRevision,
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
  headBackbones = {},
}: {
  database: ControlDatabase;
  grad?: GradArtifacts;
  bundles?: Pick<ObjectStorage, "head" | "uri">;
  qualifyAdapter?: AdapterQualifier;
  lockQualification?: QualificationLock;
  servingBases?: ServingBases;
  headBackbones?: HeadBackbonesByFormat;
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

  // A head bundle's version attaches to its backbone's catalog model (the router
  // runtime's gradiated/router-1, or linden-1) as LoRA versions attach to their
  // base (task_versions.base_model_id references models): configuring a backbone
  // before that model exists leaves publishing off rather than failing the insert.
  const servedHeadBackbone = async (
    format: HeadFormat,
    manifest: GradManifest,
  ) => {
    const base = headBackbone(format, manifest, headBackbones[format] ?? {});
    if (!(await store.modelExists(base.modelId)))
      throw new PublishError(
        "format_not_servable_yet",
        `Gradiated Cloud does not serve ${format} artifacts yet: the model ${base.modelId} is not in the catalog.`,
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
    const base: ServingBase & { servingRevision?: string } =
      router || decision
        ? await servedHeadBackbone(artifact.format as HeadFormat, manifest)
        : servingBase(
            {
              base_model: manifest.base_model ?? artifact.base_model,
              base_model_repo: manifest.base_model_repo ?? null,
              base_model_revision: manifest.base_model_revision ?? null,
              format: artifact.format,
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
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const at = issue?.path.length ? `${issue.path.join(".")}: ` : "";
        throw invalid(
          `Invalid decision metadata in artifact manifest: questions must name 1 to 64 questions (names of 1 to 200 characters without '.'), each with its type and trained options (choice: 1 to 255 distinct names; noul: true and false; score: levels 0..K-1) and wording SystemOne accepts. ${at}${issue?.message ?? ""}`.trimEnd(),
        );
      }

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

    checkArtifactFormat(artifact, headBackbones);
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
        // Re-check serving-base eligibility against the saved version's target
        // before retrying a pending version so versions whose serving pool was
        // removed or re-pointed fail fast without doing an S3 HEAD or rejecting
        // a valid base-revision rollout.
        if (existing.status !== "available") {
          const isHead =
            artifact.format === "router_bundle" ||
            artifact.format === "decision_bundle";
          const savedBaseModelId = existing.baseModelId;
          if (isHead) {
            const parsedManifest = GradManifestSchema.safeParse(
              artifact.manifest,
            );
            if (!parsedManifest.success)
              throw invalid("The artifact's manifest is missing or invalid.");
            const manifest = parsedManifest.data;
            const backbones = headBackbones[artifact.format as HeadFormat];
            const configured = backbones
              ? Object.values(backbones).find(
                  (base) =>
                    base.model_id === savedBaseModelId &&
                    base.repository === manifest.base_model_repo &&
                    (base.layer === undefined || manifest.layer === base.layer),
                )
              : undefined;
            if (!configured) {
              const noun = HEAD_NOUNS[artifact.format as HeadFormat];
              throw new PublishError(
                "base_model_not_servable",
                `No Gradiated Cloud serving pool hosts ${noun}s for ${savedBaseModelId ?? artifact.base_model}.`,
              );
            }
            if (!(await store.modelExists(configured.model_id))) {
              throw new PublishError(
                "format_not_servable_yet",
                `Gradiated Cloud does not serve ${artifact.format} artifacts yet: the model ${configured.model_id} is not in the catalog.`,
              );
            }
          } else {
            const parsedManifest = GradManifestSchema.safeParse(
              artifact.manifest,
            );
            if (!parsedManifest.success)
              throw invalid("The artifact's manifest is missing or invalid.");
            const manifest = parsedManifest.data;
            const configuredForSaved = savedBaseModelId
              ? Object.values(servingBases).filter(
                  (item) => item.model_id === savedBaseModelId,
                )
              : [];
            const matchesSavedBase =
              !!savedBaseModelId &&
              (configuredForSaved.length > 0
                ? configuredForSaved.some(
                    (item) => item.repository === manifest.base_model_repo,
                  )
                : (MODEL_CATALOG as readonly CatalogEntry[]).some(
                    (model) =>
                      model.training &&
                      model.supportedUses.includes("serving") &&
                      model.id === savedBaseModelId &&
                      (model.training.model ?? model.id) ===
                        manifest.base_model_repo,
                  ));
            if (!matchesSavedBase) {
              throw baseNotServableError(
                manifest.base_model_repo ??
                  savedBaseModelId ??
                  artifact.base_model,
                artifact.format,
                servableAdapterBaseIds(servingBases, {
                  baseModel: manifest.base_model ?? artifact.base_model,
                  repo: manifest.base_model_repo,
                }),
              );
            }
          }
        }
        const { version, ...qualification } = await qualify(existing);
        return { task: existingTask, version, created: false, qualification };
      }
    } else {
      const problem = await records.modelNameProblem(
        workspaceId,
        taskName.data,
      );
      if (problem) {
        if (problem === TAKEN_MODEL_NAME || problem === OWNED_MODEL_NAME)
          throw new PublishError("model_name_taken", problem);
        throw new ControlServiceError("conflict", problem);
      }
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
    if (inserted.outcome === "model_name_taken")
      throw new PublishError(
        "model_name_taken",
        TAKEN_MODEL_NAME,
        inserted.cause,
      );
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
