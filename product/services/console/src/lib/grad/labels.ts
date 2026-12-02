import type {
  EnvironmentFormat,
  EvalStatus,
  InterruptionReason,
  RecipeKind,
  RunPhase,
  RunStatus,
  SnapshotStatus,
  TrainerOpStatus,
  TrainerStatus,
} from "@/lib/grad/types";

export type Tone = "neutral" | "active" | "success" | "warning" | "danger";

export const RUN_STATUS: Record<RunStatus, { label: string; tone: Tone }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "active" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  stopped_budget: { label: "Stopped at cost cap", tone: "warning" },
  stopped_balance: { label: "Stopped: balance", tone: "warning" },
};

export const EVAL_STATUS: Record<EvalStatus, { label: string; tone: Tone }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "active" },
  awaiting_outputs: { label: "Awaiting outputs", tone: "active" },
  awaiting_scores: { label: "Awaiting scores", tone: "active" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const IMPORT_STATUS = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Importing", tone: "active" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
} as const satisfies Record<string, { label: string; tone: Tone }>;

export const TRAINER_PAUSED_TOOLTIP =
  "Idle — state saved, no GPU held; resumes automatically on next step";

export const TRAINER_STATUS: Record<
  TrainerStatus,
  { label: string; tone: Tone; title?: string }
> = {
  queued: { label: "Queued", tone: "neutral" },
  loading: { label: "Loading", tone: "active" },
  ready: { label: "Ready", tone: "active" },
  parked: {
    label: "Paused ($0/hr)",
    tone: "neutral",
    title: TRAINER_PAUSED_TOOLTIP,
  },
  closed: { label: "Closed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

export const TRAINER_OP_STATUS: Record<
  TrainerOpStatus,
  { label: string; tone: Tone }
> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "active" },
  done: { label: "Done", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

export const SNAPSHOT_STATUS: Record<
  SnapshotStatus,
  { label: string; tone: Tone }
> = {
  pending: { label: "Pending", tone: "neutral" },
  live: { label: "Live", tone: "active" },
  released: { label: "Released", tone: "neutral" },
};

export const PHASE_LABEL: Record<RunPhase, string> = {
  queued: "Queued",
  waiting_for_compute: "Waiting for compute",
  starting: "Starting",
  loading_model: "Loading model",
  training: "Training",
  evaluating: "Evaluating",
  checkpointing: "Saving checkpoint",
  uploading: "Uploading artifact",
  completing: "Finishing",
  stopping: "Stopping",
};

export const BENCHMARK_LABEL = {
  gsm8k: "GSM8K",
  mmlu: "MMLU",
  mmlu_pro: "MMLU-Pro",
  arc_challenge: "ARC-Challenge",
  arc_easy: "ARC-Easy",
  hellaswag: "HellaSwag",
  winogrande: "WinoGrande",
  truthfulqa_mc1: "TruthfulQA MC1",
  boolq: "BoolQ",
  openbookqa: "OpenBookQA",
  commonsense_qa: "CommonsenseQA",
  math500: "MATH-500",
  ifeval: "IFEval",
} as const satisfies Record<string, string>;

export type BenchmarkName = keyof typeof BENCHMARK_LABEL;

export const benchmarkLabel = (name: string): string =>
  (BENCHMARK_LABEL as Record<string, string>)[name] ?? name;

export const VALIDATOR_LABEL = {
  json: "JSON",
  non_empty: "Non-empty",
  exact_match: "Exact match",
  final_number: "Final number",
  choice: "Multiple choice",
  math_equivalence: "Math equivalence",
  ifeval: "IFEval",
} as const satisfies Record<string, string>;

export const validatorLabel = (name: string): string =>
  (VALIDATOR_LABEL as Record<string, string>)[name] ??
  name.replaceAll("_", " ");

export const INTERRUPTION_LABEL: Record<InterruptionReason, string> = {
  lease_lost: "Worker lost",
  compute_reclaimed: "Compute reclaimed",
  worker_error: "Worker error",
  oom: "Out of GPU memory",
};

export const RECIPE_LABEL: Record<RecipeKind, string> = {
  sft: "SFT",
  dpo: "DPO",
  router: "Router",
  decision: "Decision",
  cartridge: "Cartridge",
  embedding: "Embedding",
  distill: "Distillation",
  reward: "Reward model",
  grpo: "GRPO",
  rl: "RL",
  trainer: "Interactive trainer",
};

export const FORMAT_LABEL: Record<string, string> = {
  peft_lora: "LoRA adapter",
  merged_safetensors: "Merged weights",
  prefix_kv: "Prefix KV",
  cartridge: "Cartridge",
  encoder_safetensors: "Encoder",
  router_bundle: "Router bundle",
  decision_bundle: "Decision bundle",
  reward_bundle: "Reward bundle",
  reference: "Reference",
};

export const ENVIRONMENT_FORMAT_LABEL: Record<EnvironmentFormat, string> = {
  harbor: "Harbor",
  sandbox: "Container bundle",
};

export const DEPLOYABLE_FORMATS: ReadonlySet<string> = new Set([
  "peft_lora",
  "cartridge",
]);

const TERMINAL_RUN: ReadonlySet<RunStatus> = new Set([
  "completed",
  "failed",
  "cancelled",
  "stopped_budget",
  "stopped_balance",
]);

export const isTerminalRun = (status: RunStatus) => TERMINAL_RUN.has(status);

export const canResumeRun = (status: RunStatus) =>
  status !== "completed" && isTerminalRun(status);

export const isTerminalEval = (status: EvalStatus) =>
  status === "completed" || status === "failed" || status === "cancelled";
