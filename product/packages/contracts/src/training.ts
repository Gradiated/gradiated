import { WorkloadBenchmarkSchema } from "./workload-benchmark.js";
import { z } from "@hono/zod-openapi";

import { ModelIdSchema, TimestampSchema, UuidSchema } from "./common.js";
import { OrganizationRoleSchema } from "./me.js";
import { isEvaluationModelId } from "./model-catalog.js";
import { SystemOneQuestionSchema } from "./systemone.js";

export * from "./training-stages.js";

export const EvaluationJudgeSchema = ModelIdSchema.refine(
  isEvaluationModelId,
  "Choose a supported evaluation model.",
).openapi("EvaluationJudge");
export type EvaluationJudge = z.infer<typeof EvaluationJudgeSchema>;

export const TRAINING_TRIGGERS = ["automation", "manual"] as const;
export const TASK_VERSION_STATUSES = ["available", "unavailable"] as const;

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const CountSchema = z.number().int().nonnegative();
export const GRAD_ARTIFACT_BUNDLE = "grad.artifact/1";
export const DEPLOYABLE_ARTIFACT_FORMATS = ["peft_lora", "cartridge"] as const;
// Head bundles (a frozen shared backbone plus a small per-version head) are
// deployable only where their backbone is configured: GRAD_ROUTER_BACKBONES for
// routers (docs/ROUTER_SERVING.md), GRAD_DECISION_BACKBONES for decision models.
export const HEAD_ARTIFACT_FORMATS = [
  "router_bundle",
  "decision_bundle",
] as const;
export const PLANNED_ARTIFACT_FORMATS = [
  "encoder_safetensors",
  "reward_bundle",
] as const;
export const MAX_ROUTER_CANDIDATES = 64;
// Head bundles serve only as format_version 3: residual heads on a frozen linden-1
// (decision_bundle), MLP heads on a cut Qwen3.5 (router_bundle). Both carry the
// serving revision and a render hash their runtime checks.
export const HEAD_BUNDLE_FORMAT_VERSION = 3;
export const DECISION_BUNDLE_FORMAT_VERSION = HEAD_BUNDLE_FORMAT_VERSION;
export const MAX_DECISION_QUESTIONS = 64;
export const MAX_DECISION_OPTIONS = 255;
export const ARTIFACT_SOURCES = ["run", "trainer", "upload", "import"] as const;
export const GradArtifactIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}@[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
  .describe(
    "A grad artifact ID: `name@version`, such as fast-diff-merge@2026-11-26-1.",
  );
export const GradArtifactSourceSchema = z
  .object({
    kind: z.literal("grad"),
    artifact_id: GradArtifactIdSchema,
    artifact_source: z.enum(ARTIFACT_SOURCES),
    bundle: z.literal(GRAD_ARTIFACT_BUNDLE),
  })
  .describe(
    "The grad artifact this version serves. Its archive is the artifact's bundle, read in place.",
  )
  .openapi("GradArtifactSource");
export type GradArtifactSource = z.infer<typeof GradArtifactSourceSchema>;

const AdapterArtifactFields = {
  artifact_uri: z.string().startsWith("s3://"),
  source: GradArtifactSourceSchema.optional(),
  sha256: Sha256Schema,
  size_bytes: CountSchema,
  base_model_revision: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe(
      "Immutable training checkpoint declared in the adapter config, when known.",
    ),
  declared_base_model_revision: z.string().max(300).optional(),
  validated_base_model_revision: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional()
    .describe(
      "Supported base checkpoint used for deterministic tensor validation; this is not proof of training provenance.",
    ),
};
export const PeftLoraAdapterSchema = z
  .object({
    format: z.literal("peft_lora"),
    ...AdapterArtifactFields,
    rank: z.number().int().positive(),
  })
  .openapi("PeftLoraAdapter");
export const CARTRIDGE_FILE = "cartridge.safetensors";
export const CARTRIDGE_FORMAT = "gradiated.cartridge/1";
export const CartridgeAdapterSchema = z
  .object({
    format: z.literal("cartridge"),
    ...AdapterArtifactFields,
    num_tokens: z
      .number()
      .int()
      .positive()
      .describe("Prompt positions the cartridge occupies."),
    hidden_size: z.number().int().positive(),
    placement: z.literal("system_prompt_start"),
    separator: z
      .string()
      .max(64)
      .describe("Text placed between the cartridge and the system prompt."),
    has_slot_token_ids: z
      .boolean()
      .describe(
        "Whether the cartridge records the token IDs it was trained behind.",
      ),
  })
  .openapi("CartridgeAdapter");
export const RouterModelNameSchema = z.string().min(1).max(200);
export const RouterBundleAdapterSchema = z
  .object({
    format: z.literal("router_bundle"),
    ...AdapterArtifactFields,
    candidates: z
      .array(RouterModelNameSchema)
      .min(2)
      .max(MAX_ROUTER_CANDIDATES)
      .refine(
        (names) => new Set(names).size === names.length,
        "Candidates must be distinct.",
      )
      .describe(
        "The models the router chooses between: the options a SystemOne choice question may offer.",
      ),
    fallback_model: RouterModelNameSchema.describe(
      "The candidate the router's policy keeps when no other is worth routing to.",
    ),
  })
  .openapi("RouterBundleAdapter");
// SystemOne question names: 1..200 characters. Decision heads are stored under
// `<name>.<tensor>`, so a trained question's name has no '.'.
export const DecisionQuestionNameSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^.]+$/, "Question names cannot contain '.'.");
// The wording the version was trained on, as SystemOne takes it: the SDKs send it so
// production prompts match training. Absent on versions published before it was kept.
// Any JSON value; not z.json(), whose recursive type is too deep for route typing.
const TrainedJsonSchema = z
  .union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.unknown()),
    z.record(z.string(), z.unknown()),
  ])
  .openapi({
    type: ["string", "number", "boolean", "object", "array", "null"],
    additionalProperties: {},
    items: {},
  });
const TrainedWordingFields = {
  instructions: TrainedJsonSchema.optional().describe(
    "The trained question instructions.",
  ),
  criteria: TrainedJsonSchema.optional().describe(
    "The trained criteria: choice options to descriptions, noul true/false descriptions, or score level descriptions.",
  ),
};
export const DecisionQuestionSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("choice"),
      ...TrainedWordingFields,
      options: z
        .array(z.string().min(1).max(200))
        .min(1)
        .max(MAX_DECISION_OPTIONS)
        .refine(
          (options) => new Set(options).size === options.length,
          "Options must be distinct.",
        ),
    }),
    z.strictObject({
      type: z.literal("noul"),
      ...TrainedWordingFields,
      options: z
        .array(z.enum(["true", "false"]))
        .length(2)
        .refine(
          ([first, second]) => first === "true" && second === "false",
          'A yes/no question\'s options are ["true", "false"].',
        ),
    }),
    z
      .strictObject({
        type: z.literal("score"),
        ...TrainedWordingFields,
        levels: z
          .array(z.union([z.string(), z.number()]))
          .max(MAX_DECISION_OPTIONS)
          .optional()
          .describe(
            "A score trained from a schema (DecisionModelRecipe(schema=...)): each level's native value in level order, which labels were mapped to by value. The SDKs map answers back with it. Not part of the fingerprint.",
          ),
        options: z
          .array(z.string().regex(/^(0|[1-9]\d*)$/))
          .min(1)
          .max(MAX_DECISION_OPTIONS)
          .refine(
            (levels) => levels.every((level, index) => level === String(index)),
            "Score levels are 0..K-1 in order.",
          ),
      })
      .refine(
        (q) => q.levels === undefined || q.levels.length === q.options.length,
        {
          message: "A score question's levels give one value per option.",
          path: ["levels"],
        },
      ),
  ])
  .superRefine((q, ctx) => {
    // The SDKs send the trained wording back as a SystemOne question, so it must be one
    // SystemOne accepts (its type-specific criteria) and must name the trained options.
    if (q.criteria === undefined) return;
    const asked = SystemOneQuestionSchema.safeParse({
      type: q.type,
      criteria: q.criteria,
      ...(q.instructions === undefined ? {} : { instructions: q.instructions }),
    });
    if (!asked.success) {
      for (const issue of asked.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: issue.path,
          message: `The trained ${q.type} wording isn't a valid SystemOne question: ${issue.message}`,
        });
      }
      return;
    }
    const criteria = asked.data.criteria;
    if (q.type === "choice") {
      const names = Array.isArray(criteria)
        ? criteria
        : Object.keys(criteria ?? {});
      const trained = new Set(q.options);
      if (
        names.length !== q.options.length ||
        !names.every((name) => trained.has(String(name)))
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["criteria"],
          message: `A choice question's criteria name its trained options ${JSON.stringify(q.options)}; got ${JSON.stringify(names)}.`,
        });
      }
    } else if (
      q.type === "score" &&
      Array.isArray(criteria) &&
      criteria.length !== q.options.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["criteria"],
        message: `A score question's criteria describe its ${q.options.length} levels; got ${criteria.length}.`,
      });
    }
  })
  .describe(
    "A trained question: its type, options in trained order (choice: option names; noul: true and false; score: levels 0..K-1) and trained wording, which is a valid SystemOne question naming those options.",
  )
  .openapi("DecisionQuestion");
export type DecisionQuestion = z.infer<typeof DecisionQuestionSchema>;
export const DecisionBundleAdapterSchema = z
  .object({
    format: z.literal("decision_bundle"),
    ...AdapterArtifactFields,
    questions: z
      .record(DecisionQuestionNameSchema, DecisionQuestionSchema)
      .refine((questions) => {
        const count = Object.keys(questions).length;
        return count >= 1 && count <= MAX_DECISION_QUESTIONS;
      }, `Expected 1..${MAX_DECISION_QUESTIONS} questions`)
      .openapi({ minProperties: 1, maxProperties: MAX_DECISION_QUESTIONS })
      .describe(
        "The questions the version was trained on. A SystemOne request may ask any non-empty subset, each with its trained type and options.",
      ),
  })
  .openapi("DecisionBundleAdapter");
export const TaskVersionAdapterSchema = z
  .discriminatedUnion("format", [
    PeftLoraAdapterSchema,
    CartridgeAdapterSchema,
    RouterBundleAdapterSchema,
    DecisionBundleAdapterSchema,
  ])
  .openapi("TaskVersionAdapter");
export type TaskVersionAdapter = z.infer<typeof TaskVersionAdapterSchema>;
export type PeftLoraAdapter = z.infer<typeof PeftLoraAdapterSchema>;
export type CartridgeAdapter = z.infer<typeof CartridgeAdapterSchema>;
export type RouterBundleAdapter = z.infer<typeof RouterBundleAdapterSchema>;
export type DecisionBundleAdapter = z.infer<typeof DecisionBundleAdapterSchema>;

export const MODEL_KINDS = ["decision", "router", "chat"] as const;
export const ModelContractSchema = z
  .object({
    kind: z
      .enum(MODEL_KINDS)
      .describe(
        "The model's shape: decision (decision_bundle), router (router_bundle) or chat (an LLM fine-tune).",
      ),
    version: z.string(),
    version_id: UuidSchema,
    fingerprint: Sha256Schema.describe(
      "SHA-256 of the canonical JSON of the shape's structure (grad docs/MODEL_CONTRACTS.md): decision {name: {type, options}}, router {candidates: sorted, fallback}, chat {base_model}. The SDKs compare it with your local typing.",
    ),
    input: z
      .enum(["state", "messages"])
      .describe("What a call sends: a SystemOne state, or chat messages."),
    decision: z
      .object({
        questions: z.record(DecisionQuestionNameSchema, DecisionQuestionSchema),
      })
      .optional(),
    router: z
      .object({
        candidates: z.array(RouterModelNameSchema),
        fallback: RouterModelNameSchema.nullable(),
      })
      .optional(),
    chat: z.object({ base_model: ModelIdSchema.nullable() }).optional(),
  })
  .describe(
    "What the version takes and answers, for typed SDK handles (grad docs/MODEL_CONTRACTS.md). Derived from the version's adapter.",
  )
  .openapi("ModelContract");
export type ModelContract = z.infer<typeof ModelContractSchema>;

export const TaskVersionSchema = z
  .object({
    id: UuidSchema,
    name: z.string(),
    task: z.string(),
    training_run_id: UuidSchema.nullable(),
    base_model_id: ModelIdSchema,
    adapter: TaskVersionAdapterSchema,
    status: z
      .enum(TASK_VERSION_STATUSES)
      .describe(
        "Durable serving eligibility. Available versions may be called or promoted after serving validation; this does not indicate runtime health or adapter cache residency.",
      ),
    is_production: z.boolean(),
    created_at: TimestampSchema,
    // Sent on every version the API returns; optional so fixtures and other
    // producers of TaskVersion (MCP tools) needn't derive it.
    contract: ModelContractSchema.optional(),
  })
  .openapi("TaskVersion");
export type TaskVersion = z.infer<typeof TaskVersionSchema>;

export const PublishedTaskVersionSchema = TaskVersionSchema.extend({
  qualification: z
    .object({
      outcome: z
        .enum(["passed", "rejected", "pending"])
        .describe(
          "passed: the version loaded on serving capacity and is available. rejected: the runtime refused it. pending: no capacity could test it yet; promote retries.",
        ),
      detail: z.string().optional(),
    })
    .describe("The serving check run after publishing."),
}).openapi("PublishedTaskVersion");

export const TaskSchema = z
  .object({
    id: UuidSchema,
    name: z.string(),
    base_model_id: ModelIdSchema.nullable(),
    comparison_model_id: ModelIdSchema.nullable(),
    production_version_id: UuidSchema.nullable(),
  })
  .openapi("Task");
export type Task = z.infer<typeof TaskSchema>;

export const UpdateTaskSchema = z
  .strictObject({
    base_model_id: ModelIdSchema.describe(
      "The catalog model ID that new versions are trained from.",
    ),
    comparison_model_id: ModelIdSchema.refine(
      isEvaluationModelId,
      "Choose a supported comparison model.",
    ).describe(
      "The catalog model ID that evaluations compare trained versions against.",
    ),
  })
  .partial()
  .refine(
    (input) => Object.keys(input).length > 0,
    "Provide at least one task field.",
  )
  .openapi("UpdateTask");
export type UpdateTask = z.infer<typeof UpdateTaskSchema>;

// Versions are named uniquely within their task, so either the name or the ID finds one.
export const VersionReferenceSchema = z
  .string()
  .min(1)
  .max(256)
  .describe("The version's name or ID.");

export const PromoteVersionSchema = z
  .strictObject({ version_id: VersionReferenceSchema })
  .openapi("PromoteVersion");

export const VersionNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);

export const ArtifactReferenceSchema = GradArtifactIdSchema.describe(
  "The grad artifact to publish in this workspace: `name@version`, or `name@latest` for its newest version.",
);

export const PublishTaskVersionSchema = z
  .strictObject({
    artifact: ArtifactReferenceSchema,
    name: VersionNameSchema.optional().describe(
      "Version name. Defaults to the artifact's version.",
    ),
  })
  .openapi("PublishTaskVersion");
export type PublishTaskVersion = z.infer<typeof PublishTaskVersionSchema>;

const WorkspacePathSchema = z.object({ workspace_id: UuidSchema });

export const TaskNameSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (name) => name !== "." && name !== "..",
    "Task names cannot be URL dot segments.",
  );
// `<organization slug>/<task>/<version>` must fit the 300-character model ID.
export const MAX_MODEL_NAME_SEGMENT_LENGTH = 128;
export const ModelNameSegmentSchema = TaskNameSchema.max(
  MAX_MODEL_NAME_SEGMENT_LENGTH,
).refine((name) => !name.includes("/"), "Names cannot contain '/'.");

export const TaskPathSchema = WorkspacePathSchema.extend({
  task: TaskNameSchema.describe(
    "The task's name, as sent in the capture header and shown in the console.",
  ),
});
export const TaskListItemSchema = TaskSchema.extend({
  workload_benchmark: WorkloadBenchmarkSchema.nullable()
    .optional()
    .describe(
      "Manual workload benchmark for the latest version, if available.",
    ),
  latest_version: TaskVersionSchema.nullable()
    .optional()
    .describe("Latest model version, including externally uploaded adapters."),
}).openapi("TaskListItem");
export const TaskListSchema = z
  .object({ data: z.array(TaskListItemSchema) })
  .openapi("TaskList");
export const TaskVersionListSchema = z
  .object({ data: z.array(TaskVersionSchema) })
  .openapi("TaskVersionList");

export const TaskVersionPathSchema = TaskPathSchema.extend({
  version_id: VersionReferenceSchema,
});
export const AdapterDownloadSchema = z
  .object({
    url: z.url().describe("Short-lived signed URL for the adapter archive."),
    expires_at: TimestampSchema.describe(
      "Latest expiry of the download URL; temporary storage credentials may expire sooner.",
    ),
  })
  .openapi("AdapterDownload");
export const MAX_UPLOADED_ADAPTER_RANK = 32;
export const MAX_ADAPTER_BYTES = 512 * 1024 * 1024;
export const MAX_CARTRIDGE_BYTES = 4 * 1024 * 1024 * 1024;
const UploadTargetFields = {
  task: ModelNameSegmentSchema,
  create_task: z.boolean().default(false),
  name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_MODEL_NAME_SEGMENT_LENGTH)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  base_model_id: ModelIdSchema,
};
export const LoraModelUploadSchema = z.strictObject({
  format: z.literal("peft_lora").optional(),
  ...UploadTargetFields,
  base_model_revision: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional()
    .describe(
      "Legacy hint; the uploaded config determines declared training provenance.",
    ),
  config_size: z.number().int().min(2).max(65536),
  weights_size: z.number().int().positive().max(MAX_ADAPTER_BYTES),
});
const CartridgeUploadSchema = z.strictObject({
  format: z.literal("cartridge"),
  ...UploadTargetFields,
  cartridge_size: z
    .number()
    .int()
    .positive()
    .max(MAX_CARTRIDGE_BYTES)
    .describe(`Size of ${CARTRIDGE_FILE} in bytes.`),
});
export const CreateModelUploadSchema = z
  .union([CartridgeUploadSchema, LoraModelUploadSchema])
  .openapi("CreateModelUpload");
export const ModelUploadSchema = z
  .object({
    id: UuidSchema,
    config_url: z.url().optional().describe("LoRA uploads only."),
    weights_url: z.url().optional().describe("LoRA uploads only."),
    cartridge_url: z.url().optional().describe("Cartridge uploads only."),
    expires_at: TimestampSchema,
  })
  .openapi("ModelUpload");
export const ModelUploadPathSchema = WorkspacePathSchema.extend({
  upload_id: UuidSchema,
});
export type CreateModelUpload = z.infer<typeof CreateModelUploadSchema>;
export type CreateModelUploadInput = z.input<typeof CreateModelUploadSchema>;

export const MAX_VERSION_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_VERSION_FILE_CONTENT_BYTES = 2 * 1024 * 1024;
export const VERSION_REPORT_FILE = "report.md";

export const VersionFileNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
  .describe(
    "File name within the version, such as report.md or eval-samples.csv. Reports reference data files by this name.",
  );
export const TaskVersionFileSchema = z
  .object({
    id: UuidSchema,
    name: VersionFileNameSchema,
    content_type: z.string().min(1).max(200),
    size_bytes: CountSchema,
    created_at: TimestampSchema,
  })
  .openapi("TaskVersionFile");
export const TaskVersionFileListSchema = z
  .object({ data: z.array(TaskVersionFileSchema) })
  .openapi("TaskVersionFileList");
export const CreateTaskVersionFileSchema = z
  .object({
    name: VersionFileNameSchema,
    size_bytes: z.number().int().positive().max(MAX_VERSION_FILE_BYTES),
    content_type: z
      .string()
      .min(1)
      .max(200)
      .default("application/octet-stream"),
  })
  .openapi("CreateTaskVersionFile");
export const TaskVersionFileUploadSchema = z
  .object({
    id: UuidSchema,
    upload_url: z.url().describe("Signed URL to PUT the file's bytes to."),
    expires_at: TimestampSchema,
  })
  .openapi("TaskVersionFileUpload");
export const TaskVersionFilePathSchema = TaskVersionPathSchema.extend({
  file_id: z
    .string()
    .min(1)
    .max(256)
    .describe("The file's name, such as report.md, or its ID."),
});
export const TaskVersionFileContentSchema = z
  .object({
    name: VersionFileNameSchema,
    content_type: z.string(),
    content: z.string().describe("UTF-8 text of the file."),
  })
  .openapi("TaskVersionFileContent");
export const TaskVersionFileDownloadSchema = z
  .object({
    url: z.url().describe("Short-lived signed URL for the file."),
    expires_at: TimestampSchema,
  })
  .openapi("TaskVersionFileDownload");
export type CreateTaskVersionFile = z.infer<typeof CreateTaskVersionFileSchema>;

export const ReportShareSignatureSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .describe(
    "HMAC-SHA256 of the version ID under a server-side key, base64url-encoded.",
  );
export const TaskVersionShareSchema = z
  .object({
    version_id: UuidSchema,
    signature: ReportShareSignatureSchema,
  })
  .openapi("TaskVersionShare");
export const SharedReportPathSchema = z.object({
  version_id: UuidSchema,
  signature: ReportShareSignatureSchema,
});
export const SharedReportFilePathSchema = SharedReportPathSchema.extend({
  file_id: UuidSchema,
});
export const SharedReportSchema = z
  .object({
    task: z.string(),
    version: z.string().describe("Version name."),
    base_model_id: ModelIdSchema,
    created_at: TimestampSchema.describe("When the version was delivered."),
    adapter: z.object({
      format: z.enum([
        "peft_lora",
        "cartridge",
        "router_bundle",
        "decision_bundle",
      ]),
      rank: z
        .number()
        .int()
        .positive()
        .nullable()
        .describe("LoRA rank; null for other formats."),
      num_tokens: z
        .number()
        .int()
        .positive()
        .nullable()
        .describe("Cartridge positions; null for other formats."),
      size_bytes: CountSchema,
      checkpoint: z
        .string()
        .nullable()
        .describe("Base model revision the adapter applies to, when known."),
    }),
    files: z
      .array(TaskVersionFileSchema)
      .describe("report.md and the files it references by name."),
  })
  .openapi("SharedReport");
export type SharedReport = z.infer<typeof SharedReportSchema>;

export const InternalTaskPathSchema = z.object({
  ws: UuidSchema,
  task: TaskNameSchema.describe("The model's name."),
});

export const InternalTaskVersionPathSchema = InternalTaskPathSchema.extend({
  version_id: VersionReferenceSchema,
});

export const InternalMemberWorkspaceSchema = z
  .object({
    user_id: UuidSchema.describe("The acting user."),
    role: OrganizationRoleSchema,
    workspace_id: UuidSchema,
    workspace_name: z.string(),
    organization_id: UuidSchema,
    organization_name: z.string(),
    organization_slug: z
      .string()
      .describe("Prefixes the organization's served model IDs."),
  })
  .openapi("InternalMemberWorkspace");
