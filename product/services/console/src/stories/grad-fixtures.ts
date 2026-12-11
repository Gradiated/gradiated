import type {
  Integration,
  Artifact,
  Checkpoint,
  Dataset,
  DatasetRecord,
  EvalRun,
  EvalTaskOutcome,
  ImportJob,
  PlanRunResponse,
  ResolvedRunConfig,
  Run,
  RunEvent,
  Snapshot,
  Source,
  TrainableModel,
  Trainer,
  TrainerOp,
} from "@/lib/grad/types";

const workspaceId = "00000000-0000-4000-8000-000000000002";
const day = (date: string, time = "12:00:00") => `2026-11-${date}T${time}Z`;
const minutes = (start: string, offset: number) =>
  new Date(Date.parse(start) + offset * 60_000).toISOString();

export const baseModels: TrainableModel[] = [
  {
    id: "qwen3-8b",
    hfRepo: "Qwen/Qwen3-8B",
    family: "llm",
    modalities: ["text"],
    adapters: ["lora"],
    recipes: ["sft", "dpo", "distill", "decision", "reward", "cartridge"],
    defaultFor: ["sft", "dpo", "distill"],
    pricePerMillionTokensUsd: 2,
    maxContextTokens: 32_768,
    templateRevision: "qwen3-2026-10",
    calibratedLrs: { sft: 0.0002 },
    minGpuMemoryGb: 38,
  },
  {
    id: "qwen3-1.7b",
    hfRepo: "Qwen/Qwen3-1.7B",
    family: "llm",
    modalities: ["text"],
    adapters: ["lora", "frozen_head"],
    recipes: [
      "sft",
      "dpo",
      "router",
      "decision",
      "reward",
      "cartridge",
      "distill",
    ],
    defaultFor: ["router", "decision", "reward", "cartridge"],
    pricePerMillionTokensUsd: 0.6,
    maxContextTokens: 32_768,
    templateRevision: "qwen3-2026-10",
    calibratedLrs: {},
    minGpuMemoryGb: 14,
  },
  {
    id: "bge-base-en-v1.5",
    hfRepo: "BAAI/bge-base-en-v1.5",
    family: "encoder",
    modalities: ["text"],
    adapters: ["encoder_full"],
    recipes: ["embedding"],
    defaultFor: ["embedding"],
    pricePerMillionTokensUsd: 0.1,
    maxContextTokens: 512,
    templateRevision: "bge-2026-09",
    calibratedLrs: {},
    minGpuMemoryGb: 4,
  },
];

const resolvedConfig = (
  name: string,
  dataset: string,
  kind: Run["recipeKind"],
  model: string,
): ResolvedRunConfig => ({
  ruleVersion: "2026-11",
  dataset,
  datasetVersion: 3,
  name,
  recipeKind: kind,
  model,
  templateRevision: "qwen3-2026-10",
  adapter: { kind: "lora", rank: 32, alpha: 64 },
  lr: 0.0002,
  lrSource: "calibrated",
  batchSize: 16,
  epochs: 2,
  schedule: "cosine",
  warmup: 0.05,
  trainOn: "all_assistant",
  thinking: "auto",
  preserveThinking: false,
  reduction: "per_example",
  select: "best",
  checkpointEverySteps: 100,
  evalEverySteps: 200,
  optimizer: { kind: "adamw" },
  checkpointTtlDays: 30,
  split: {
    strategy: "by_session",
    evalFraction: 0.05,
    seed: 0,
    trainRecords: 11_856,
    evalRecords: 624,
  },
  labelEvalId: null,
  baseArtifact: null,
  recipeParams: {},
});

const metric = (step: number, attempt: number, start: string) => {
  const loss = 0.42 + 1.1 * Math.exp(-step / 420) + 0.03 * Math.sin(step / 37);
  const evalStep = step % 200 === 0;

  return {
    seq: 0,
    attempt,
    step,
    loss: Number(loss.toFixed(4)),
    ...(evalStep
      ? {
          evalLoss: Number((loss + 0.06).toFixed(4)),
          evalMetrics: {
            eval_loss: Number((loss + 0.06).toFixed(4)),
            eval_token_accuracy: Number(
              (0.58 + 0.25 * (1 - Math.exp(-step / 500))).toFixed(4),
            ),
          },
        }
      : {}),
    gradNorm: Number(
      (0.35 + 0.9 * Math.exp(-step / 300) + 0.08 * Math.sin(step / 23)).toFixed(
        3,
      ),
    ),
    lr: Number(
      (step < 100
        ? (2e-4 * step) / 100
        : 1e-4 * (1 + Math.cos((Math.PI * (step - 100)) / 1900))
      ).toPrecision(3),
    ),
    tokensPerSec: Math.round(
      4_200 + 70 * Math.sin(step * 1.7) + 40 * Math.sin(step * 0.31),
    ),
    token_accuracy: Number(
      (
        0.6 +
        0.24 * (1 - Math.exp(-step / 450)) +
        0.01 * Math.sin(step / 29)
      ).toFixed(4),
    ),
    tokens: step * 4_096,
    costUsd: Number(((step * 4_096 * 2) / 1_000_000).toFixed(4)),
    timestamp: minutes(start, step / 8),
  };
};

const runBase = {
  workspaceId,
  datasetId: "ds_support",
  datasetVersion: 3,
  maxCostUsd: null,
  pricePerMillionTokens: 2,
  maxAttempts: 3,
  phaseSince: null,
  lastInterruption: null,
  workersOnline: null,
  autoscaling: null,
  queuePosition: null,
  queueMessage: null,
  minGpuMemoryGb: 38,
  latestMetric: null,
  evalReport: null,
  checkpointEvals: [],
  artifactId: null,
  error: null,
  finishedAt: null,
} satisfies Partial<Run>;

export const runningRun: Run = {
  ...runBase,
  id: "run_01jdx3k8q2support",
  name: "support-sft",
  datasetName: "support-traces",
  recipeKind: "sft",
  status: "running",
  resolvedConfig: resolvedConfig(
    "support-sft",
    "support-traces",
    "sft",
    "qwen3-8b",
  ),
  maxCostUsd: 20,
  tokensProcessed: 1240 * 4096,
  costUsd: 10.16,
  currentStep: 1240,
  totalSteps: 2000,
  attempt: 2,
  phase: "training",
  phaseSince: day("26", "10:54:00"),
  lastInterruption: {
    attempt: 1,
    reason: "compute_reclaimed",
    step: 860,
    resumeStep: 800,
    at: day("26", "10:48:00"),
    message:
      "The GPU was reclaimed; the worker saved a checkpoint and handed the run back.",
  },
  latestMetric: metric(1240, 2, day("26", "09:00:00")),
  createdAt: day("26", "08:58:00"),
  updatedAt: day("26", "10:35:00"),
};

export const completedRun: Run = {
  ...runBase,
  id: "run_01jdw9p0m4prefs",
  name: "support-dpo",
  datasetName: "support-prefs",
  datasetId: "ds_prefs",
  datasetVersion: 1,
  recipeKind: "dpo",
  status: "completed",
  resolvedConfig: resolvedConfig(
    "support-dpo",
    "support-prefs",
    "dpo",
    "qwen3-8b",
  ),
  tokensProcessed: 600 * 4096,
  costUsd: 4.92,
  currentStep: 600,
  totalSteps: 600,
  attempt: 1,
  phase: "completing",
  latestMetric: metric(600, 1, day("24", "14:00:00")),
  evalReport: {
    metricName: "preference_accuracy",
    metricMode: "max",
    selectedStep: 400,
    bestStep: 400,
    finalStep: 600,
    trainRecords: 3_420,
    evalRecords: 180,
    warnings: [
      "12 pairs had identical chosen and rejected answers and were dropped.",
    ],
    preferenceAccuracy: 0.812,
    rewardMargin: 1.94,
    evalLoss: 0.4113,
    beta: 0.1,
    trainPairs: 3_408,
    evalPairs: 180,
    droppedRecords: 12,
  },
  checkpointEvals: [
    {
      name: "support-holdout",
      step: 400,
      checkpointId: "ckpt_prefs_400",
      evalId: "ev_01jdwholdout",
      dataset: "support-holdout",
      datasetVersion: 1,
      status: "completed",
      score: 0.774,
      costUsd: 0.38,
      error: null,
    },
  ],
  artifactId: "support-dpo@2026-11-24-1",
  createdAt: day("24", "13:58:00"),
  updatedAt: day("24", "15:21:00"),
  finishedAt: day("24", "15:21:00"),
};

const SFT_ID = "run_01jdw2s9t7supportsft";
const sftBest = metric(1800, 1, day("24", "08:58:00"));
export const SFT_BEST_CHECKPOINT = `ckpt_${SFT_ID}_1800`;

export const completedSftRun: Run = {
  ...runBase,
  id: SFT_ID,
  name: "support-sft",
  datasetName: "support-traces",
  recipeKind: "sft",
  status: "completed",
  resolvedConfig: resolvedConfig(
    "support-sft",
    "support-traces",
    "sft",
    "qwen3-8b",
  ),
  maxCostUsd: 20,
  tokensProcessed: 2000 * 4096,
  costUsd: 16.38,
  currentStep: 2000,
  totalSteps: 2000,
  attempt: 1,
  phase: "completing",
  latestMetric: metric(2000, 1, day("24", "08:58:00")),
  evalReport: {
    metricName: "eval_loss",
    metricMode: "min",
    selectedStep: 1800,
    bestStep: 1800,
    finalStep: 2000,
    trainRecords: 11_856,
    evalRecords: 624,
    warnings: ["3 examples were longer than 8,192 tokens and were truncated."],
    evalLoss: sftBest.evalLoss ?? null,
    evalTokenAccuracy: sftBest.evalMetrics?.eval_token_accuracy ?? null,
    trainedTokenFraction: 0.41,
    trainExamples: 11_856,
    evalExamples: 624,
    truncated: 3,
  },
  checkpointEvals: [
    {
      name: "support-holdout",
      step: 1800,
      checkpointId: SFT_BEST_CHECKPOINT,
      evalId: "ev_01jdwsftholdout",
      dataset: "support-holdout",
      datasetVersion: 1,
      status: "completed",
      score: 0.812,
      costUsd: 0.41,
      error: null,
    },
  ],
  artifactId: "support-sft@2026-11-24-1",
  createdAt: day("24", "08:58:00"),
  updatedAt: day("24", "13:16:00"),
  finishedAt: day("24", "13:16:00"),
};

export const queuedRun: Run = {
  ...runBase,
  id: "run_01jdx5r7router",
  name: "router-v2",
  datasetName: "support-traces",
  recipeKind: "router",
  status: "queued",
  resolvedConfig: resolvedConfig(
    "router-v2",
    "support-traces",
    "router",
    "qwen3-1.7b",
  ),
  tokensProcessed: 0,
  costUsd: 0,
  currentStep: 0,
  totalSteps: 900,
  attempt: 0,
  phase: "waiting_for_compute",
  phaseSince: day("26", "10:30:00"),
  workersOnline: 2,
  autoscaling: false,
  queuePosition: 3,
  queueMessage: "Queued behind 3 runs",
  minGpuMemoryGb: 12,
  createdAt: day("26", "10:24:00"),
  updatedAt: day("26", "10:30:00"),
};

export const stoppedRun: Run = {
  ...runBase,
  id: "run_01jdv2cartridge",
  name: "faq-cartridge",
  datasetName: "faq-docs",
  recipeKind: "cartridge",
  status: "stopped_budget",
  resolvedConfig: resolvedConfig(
    "faq-cartridge",
    "faq-docs",
    "cartridge",
    "qwen3-1.7b",
  ),
  maxCostUsd: 5,
  tokensProcessed: 8_300_000,
  costUsd: 5,
  currentStep: 410,
  totalSteps: 700,
  attempt: 1,
  phase: "training",
  createdAt: day("22", "09:10:00"),
  updatedAt: day("22", "11:02:00"),
  finishedAt: day("22", "11:02:00"),
};

export const failedRun: Run = {
  ...runBase,
  id: "run_01jdu8decision",
  name: "triage-decision",
  datasetName: "support-traces",
  recipeKind: "decision",
  status: "failed",
  resolvedConfig: resolvedConfig(
    "triage-decision",
    "support-traces",
    "decision",
    "qwen3-1.7b",
  ),
  tokensProcessed: 1_200_000,
  costUsd: 0.72,
  currentStep: 140,
  totalSteps: 800,
  attempt: 3,
  phase: "training",
  error:
    "The run ran out of GPU memory on 3 attempts. Lower batch_size or use a smaller base model.",
  createdAt: day("21", "16:40:00"),
  updatedAt: day("21", "17:25:00"),
  finishedAt: day("21", "17:25:00"),
};

export const runs = [
  runningRun,
  queuedRun,
  completedRun,
  completedSftRun,
  stoppedRun,
  failedRun,
];

const buildEvents = (
  run: Run,
  start: string,
  finished: boolean,
): RunEvent[] => {
  const events: RunEvent[] = [];
  const push = (event: Record<string, unknown>) =>
    events.push({
      ...event,
      runId: run.id,
      seq: events.length + 1,
    } as RunEvent);
  const at = (offset: number) => minutes(start, offset);
  // Uploading starts five minutes after the last step (8 steps a minute).
  const last = finished ? run.totalSteps : run.currentStep;
  const done = (run.attempt > 1 ? 116 + (last - 800) / 8 : last / 8) + 5;

  push({
    type: "phase",
    attempt: 1,
    timestamp: at(0),
    phase: "queued",
    step: 0,
    workersOnline: null,
    autoscaling: null,
    queuePosition: null,
    message: null,
    gpu: null,
  });
  push({
    type: "attempt",
    attempt: 1,
    timestamp: at(1),
    event: "started",
    reason: null,
    step: null,
    resumeStep: null,
    maxAttempts: 3,
    message: "",
  });
  push({
    type: "phase",
    attempt: 1,
    timestamp: at(1),
    phase: "starting",
    step: 0,
    workersOnline: null,
    autoscaling: null,
    queuePosition: null,
    message: null,
    gpu: { name: "NVIDIA H100 80GB", memoryGb: 80 },
  });
  push({
    type: "phase",
    attempt: 1,
    timestamp: at(2),
    phase: "loading_model",
    step: 0,
    workersOnline: null,
    autoscaling: null,
    queuePosition: null,
    message: null,
    gpu: null,
  });
  push({
    type: "phase",
    attempt: 1,
    timestamp: at(4),
    phase: "training",
    step: 0,
    workersOnline: null,
    autoscaling: null,
    queuePosition: null,
    message: null,
    gpu: null,
  });

  const interruptedAt = run.attempt > 1 ? 860 : Infinity;
  const lastStep = finished ? run.totalSteps : run.currentStep;

  for (let step = 20; step <= Math.min(lastStep, interruptedAt); step += 20) {
    const point = metric(step, 1, start);
    push({
      type: "metric",
      attempt: 1,
      timestamp: point.timestamp,
      step,
      metric: { ...point, seq: events.length + 1 },
    });
    if (step % 200 === 0)
      push({
        type: "checkpoint",
        attempt: 1,
        timestamp: point.timestamp,
        step,
        checkpointId: `ckpt_${run.id}_${step}`,
        evalScore: point.evalLoss ?? null,
        format: "peft_lora",
      });
  }

  if (run.attempt > 1) {
    push({
      type: "attempt",
      attempt: 1,
      timestamp: at(110),
      event: "interrupted",
      reason: "compute_reclaimed",
      step: 860,
      resumeStep: 800,
      maxAttempts: 3,
      message: "",
    });
    push({
      type: "phase",
      attempt: 2,
      timestamp: at(112),
      phase: "queued",
      step: 800,
      workersOnline: null,
      autoscaling: true,
      queuePosition: null,
      message: null,
      gpu: null,
    });
    push({
      type: "attempt",
      attempt: 2,
      timestamp: at(114),
      event: "started",
      reason: null,
      step: null,
      resumeStep: 800,
      maxAttempts: 3,
      message: "",
    });
    push({
      type: "phase",
      attempt: 2,
      timestamp: at(114),
      phase: "starting",
      step: 800,
      workersOnline: null,
      autoscaling: null,
      queuePosition: null,
      message: null,
      gpu: { name: "NVIDIA H100 80GB", memoryGb: 80 },
    });
    push({
      type: "phase",
      attempt: 2,
      timestamp: at(116),
      phase: "training",
      step: 800,
      workersOnline: null,
      autoscaling: null,
      queuePosition: null,
      message: null,
      gpu: null,
    });

    for (let step = 820; step <= lastStep; step += 20) {
      const point = metric(step, 2, start);
      push({
        type: "metric",
        attempt: 2,
        timestamp: at(116 + (step - 800) / 8),
        step,
        metric: { ...point, attempt: 2, seq: events.length + 1 },
      });
      if (step % 200 === 0)
        push({
          type: "checkpoint",
          attempt: 2,
          timestamp: at(116 + (step - 800) / 8),
          step,
          checkpointId: `ckpt_${run.id}_${step}`,
          evalScore: point.evalLoss ?? null,
          format: "peft_lora",
        });
    }
  }

  if (finished) {
    push({
      type: "phase",
      attempt: run.attempt,
      timestamp: at(done),
      phase: "uploading",
      step: lastStep,
      workersOnline: null,
      autoscaling: null,
      queuePosition: null,
      message: null,
      gpu: null,
    });
    push({
      type: "phase",
      attempt: run.attempt,
      timestamp: at(done + 2),
      phase: "completing",
      step: lastStep,
      workersOnline: null,
      autoscaling: null,
      queuePosition: null,
      message: null,
      gpu: null,
    });
    events.push({
      type: "completed",
      runId: run.id,
      seq: events.length,
      attempt: run.attempt,
      timestamp: at(done + 3),
      status: run.status,
      run,
    } as RunEvent);
  }

  return events;
};

export const runEvents: Record<string, RunEvent[]> = {
  [runningRun.id]: buildEvents(runningRun, day("26", "08:58:00"), false),
  [completedRun.id]: buildEvents(completedRun, day("24", "13:58:00"), true),
  [completedSftRun.id]: buildEvents(
    completedSftRun,
    day("24", "08:58:00"),
    true,
  ),
  [queuedRun.id]: [
    {
      type: "phase",
      runId: queuedRun.id,
      seq: 1,
      attempt: 0,
      timestamp: day("26", "10:24:00"),
      phase: "queued",
      step: 0,
      workersOnline: 2,
      autoscaling: false,
      queuePosition: null,
      message: null,
      gpu: null,
    },
    {
      type: "phase",
      runId: queuedRun.id,
      seq: 2,
      attempt: 0,
      timestamp: day("26", "10:30:00"),
      phase: "waiting_for_compute",
      step: 0,
      workersOnline: 2,
      autoscaling: false,
      queuePosition: null,
      message: null,
      gpu: null,
    },
  ],
};

const bestStep = (run: Run) => (run.evalReport ? run.evalReport.bestStep : 400);

export const checkpoints = (run: Run): Checkpoint[] =>
  (runEvents[run.id] ?? []).flatMap((event) =>
    event.type === "checkpoint"
      ? [
          {
            id: event.checkpointId,
            workspaceId,
            runId: run.id,
            trainerId: null,
            attempt: event.attempt,
            step: event.step,
            evalScore: event.evalScore,
            format: event.format,
            sha256: "9f2c".padEnd(64, "0"),
            sizeBytes: 167_772_160,
            metadata: {},
            best: run.status === "completed" && event.step === bestStep(run),
            final: run.status === "completed" && event.step === run.totalSteps,
            expiresAt:
              run.status === "completed" &&
              (event.step === bestStep(run) || event.step === run.totalSteps)
                ? null
                : day("30"),
            createdAt: event.timestamp,
          },
        ]
      : [],
  );

export const artifact: Artifact = {
  id: "support-dpo@2026-11-24-1",
  workspaceId,
  name: "support-dpo",
  version: "2026-11-24-1",
  runId: completedRun.id,
  checkpointId: "ckpt_prefs_400",
  baseModel: "qwen3-8b",
  recipeKind: "dpo",
  format: "peft_lora",
  sha256: "4be1d0c3a99f02e6b7c51d8a3f0e6c2b9d8a7f6e5d4c3b2a1908f7e6d5c4b3a2",
  sizeBytes: 167_772_160,
  manifest: {},
  evalReport: completedRun.evalReport,
  provenance: {
    source: "run",
    runId: completedRun.id,
    trainerId: null,
    uploader: null,
    uri: null,
  },
  createdAt: day("24", "15:20:00"),
};

export const sftArtifact: Artifact = {
  ...artifact,
  id: "support-sft@2026-11-24-1",
  name: "support-sft",
  runId: completedSftRun.id,
  checkpointId: SFT_BEST_CHECKPOINT,
  recipeKind: "sft",
  sha256: "9c4e2a7b1d0f8e3c6a5b4d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a",
  evalReport: completedSftRun.evalReport,
  provenance: { ...artifact.provenance, runId: completedSftRun.id },
  createdAt: day("24", "13:14:00"),
};

export const datasets: Dataset[] = [
  {
    id: "ds_support",
    workspaceId,
    name: "support-traces",
    version: 3,
    readyVersion: 3,
    recordCount: 12_480,
    metadata: {},
    createdAt: day("10"),
    updatedAt: day("26", "06:00:00"),
  },
  {
    id: "ds_prefs",
    workspaceId,
    name: "support-prefs",
    version: 1,
    readyVersion: 1,
    recordCount: 3_600,
    metadata: {},
    createdAt: day("18"),
    updatedAt: day("18"),
  },
  {
    id: "ds_faq",
    workspaceId,
    name: "faq-docs",
    version: 2,
    readyVersion: 2,
    recordCount: 840,
    metadata: {},
    createdAt: day("12"),
    updatedAt: day("20"),
  },
];

export const agenticTrajectoryRecord: DatasetRecord = {
  id: "rec_0001",
  sessionId: "sess_billing_4821",
  messages: [
    {
      role: "system",
      content:
        "You are Acme's support agent. Verify billing state with tools before issuing refunds.",
    },
    {
      role: "user",
      content:
        "I was charged twice for our Pro workspace this month (inv_9041 and inv_9042). Can you refund the duplicate charge?",
    },
    {
      role: "assistant",
      content: null,
      reasoning:
        "Look up the customer's active subscription and recent invoices first to confirm whether both charges settled or one is a pending authorization.",
      tool_calls: [
        {
          id: "call_sub_1",
          type: "function",
          function: {
            name: "lookup_subscription",
            arguments: JSON.stringify({ workspace_id: "ws_acme_prod" }),
          },
        },
        {
          id: "call_inv_2",
          type: "function",
          function: {
            name: "list_invoices",
            arguments: JSON.stringify({
              workspace_id: "ws_acme_prod",
              limit: 3,
            }),
          },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: "call_sub_1",
      name: "lookup_subscription",
      content: JSON.stringify({
        plan: "pro_monthly",
        seats: 12,
        amount_usd: 240,
        status: "active",
      }),
    },
    {
      role: "tool",
      tool_call_id: "call_inv_2",
      name: "list_invoices",
      content: JSON.stringify([
        {
          id: "inv_9042",
          status: "paid",
          amount_usd: 240,
          created_at: "2026-11-24T10:02:14Z",
          duplicate_of: "inv_9041",
        },
        {
          id: "inv_9041",
          status: "paid",
          amount_usd: 240,
          created_at: "2026-11-24T10:01:58Z",
        },
      ]),
    },
    {
      role: "assistant",
      content: null,
      reasoning:
        "Both inv_9041 and inv_9042 are marked paid for $240 within 16 seconds, and inv_9042 is flagged as a duplicate. Issue a full refund for inv_9042 now.",
      tool_calls: [
        {
          id: "call_ref_3",
          type: "function",
          function: {
            name: "issue_refund",
            arguments: JSON.stringify({
              invoice_id: "inv_9042",
              amount_usd: 240,
              reason: "duplicate_charge",
            }),
          },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: "call_ref_3",
      name: "issue_refund",
      content: JSON.stringify({
        refund_id: "re_01jdx9042",
        status: "succeeded",
        amount_usd: 240,
        eta_business_days: 5,
      }),
    },
    {
      role: "assistant",
      content:
        "Confirmed — **inv_9042** was a duplicate `$240.00` charge alongside **inv_9041**. I have issued a full refund (`re_01jdx9042`); it will return to your card within **3–5 business days**.",
    },
  ] as unknown as DatasetRecord["messages"],
  scores: { resolved: 1, csat: 5, tool_accuracy: 1 },
  metadata: { model: "qwen3-8b" },
  timestamp: day("25", "00:15:00"),
};

export const preferencePairRecord: DatasetRecord = {
  id: "rec_0002",
  sessionId: "sess_pref_9102",
  prompt: "The export to CSV times out for our 250k-row workspace.",
  chosen:
    "Exports over 100k rows run asynchronously in the background. Start it from **Reports → Export → Background CSV**, and we will email a signed download link as soon as the job finishes (usually ~2 minutes for 250k rows).",
  rejected:
    "Try refreshing the browser page and clicking Export again, or split your date filter into smaller ranges manually.",
  scores: { preference: 1, helpfulness: 4.8 },
  metadata: { model: "qwen3-8b" },
  timestamp: day("25", "01:15:00"),
};

export const records: DatasetRecord[] = [
  agenticTrajectoryRecord,
  preferencePairRecord,
  ...(
    [
      [
        "How do I reset my password?",
        "Open Settings → Security and choose Reset password. We email you a link that works for 30 minutes.",
        { resolved: 1, csat: 5 },
      ],
      [
        "Can I change the billing email on my invoices?",
        "Yes. An admin can change it under Billing → Invoices and billing details.",
        { resolved: 1 },
      ],
      [
        "Is there an API rate limit?",
        "Yes: 600 requests per minute per key. Responses include X-RateLimit-Remaining.",
        { resolved: 1 },
      ],
      [
        "How do I invite a teammate?",
        "Go to Settings → Members and choose Invite. They join with the Member role by default.",
        { resolved: 1, csat: 5 },
      ],
    ] as const
  ).map(([question, answer, scores], index) => ({
    id: `rec_${String(index + 3).padStart(4, "0")}`,
    sessionId: `sess_${index + 3}`,
    messages: [
      { role: "system" as const, content: "You are Acme's support assistant." },
      { role: "user" as const, content: question },
      { role: "assistant" as const, content: answer },
    ],
    scores: { ...scores },
    metadata: { model: "qwen3-8b" },
    timestamp: day("25", `0${index + 2}:15:00`),
  })),
];

const sourceLimits = {
  sampleRate: 1,
  maxRecordsPerSync: null,
  maxRecordsPerDay: null,
  recordsToday: 0,
  versionInterval: 900,
  pendingRecords: 0,
} satisfies Partial<Source>;

export const sources: Source[] = [
  {
    id: "src_langfuse",
    workspaceId,
    dataset: "support-traces",
    provider: {
      kind: "langfuse",
      integration: "langfuse",
      project: "support-bot",
      filters: {},
    },
    schedule: "0 */6 * * *",
    ...sourceLimits,
    nextSyncAt: day("26", "12:00:00"),
    status: "active",
    pausedReason: null,
    lastError: null,
    lastErrorAt: null,
    consecutiveFailures: 0,
    pendingFull: false,
    lastSyncedAt: day("26", "06:00:40"),
    lastSync: {
      importId: "imp_sync_3",
      status: "completed",
      full: false,
      datasetVersion: 3,
      error: null,
      createdAt: day("26", "06:00:00"),
      finishedAt: day("26", "06:00:40"),
    },
    createdAt: day("10"),
    updatedAt: day("26", "06:00:40"),
  },
  {
    id: "src_posthog",
    workspaceId,
    dataset: "support-traces",
    provider: {
      kind: "posthog",
      integration: "posthog",
      project: "48213",
      filters: {},
    },
    schedule: "*/30 * * * *",
    ...sourceLimits,
    nextSyncAt: null,
    status: "paused",
    pausedReason:
      "Paused after 10 failed syncs in a row. Sync now or update the posthog integration to resume.",
    lastError: "PostHog returned 401: the personal API key was revoked.",
    lastErrorAt: day("25", "23:30:00"),
    consecutiveFailures: 10,
    pendingFull: false,
    lastSyncedAt: day("24", "18:30:00"),
    lastSync: {
      importId: "imp_sync_ph",
      status: "failed",
      full: false,
      datasetVersion: null,
      error: "PostHog returned 401: the personal API key was revoked.",
      createdAt: day("25", "23:30:00"),
      finishedAt: day("25", "23:30:05"),
    },
    createdAt: day("15"),
    updatedAt: day("25", "23:30:05"),
  },
];

type SyncStats =
  import("@/api/grad-dataset-schema").components["schemas"]["SourceSyncStats"];
type StoryImport = ImportJob & { sync?: SyncStats };

const importJob = (
  patch: Partial<StoryImport> &
    Pick<ImportJob, "id" | "datasetVersion" | "importedCount" | "createdAt">,
): StoryImport => ({
  workspaceId,
  dataset: "support-traces",
  status: "completed",
  source: { kind: "upload", upload_id: "f00d" },
  connector: "openai_chat",
  attempt: 1,
  droppedCount: 0,
  detectedScores: [],
  dropReasons: [],
  error: null,
  updatedAt: patch.createdAt,
  ...patch,
});

const sourceStats = (newRows: number, updatedRows: number): SyncStats => ({
  fetched_traces: newRows,
  fetched_scores: updatedRows,
  new_rows: newRows,
  updated_rows: updatedRows,
  filtered_rows: 0,
  deferred_rows: 0,
  sampled_out_rows: 0,
  capped_rows: 0,
  error_count: 0,
  from: day("25"),
  to: day("26"),
  reconciled_from: null,
  has_more: false,
});

export const imports: StoryImport[] = [
  importJob({
    id: "imp_sync_3",
    datasetVersion: 3,
    importedCount: 0,
    createdAt: day("26", "06:00:00"),
    source: {
      kind: "provider",
      provider: "langfuse",
      source_id: "src_langfuse",
    },
    connector: "langfuse",
    sync: sourceStats(0, 1_380),
  }),
  importJob({
    id: "imp_sync_2",
    datasetVersion: 2,
    importedCount: 3_480,
    createdAt: day("20", "06:00:00"),
    source: {
      kind: "provider",
      provider: "langfuse",
      source_id: "src_langfuse",
    },
    connector: "langfuse",
    sync: sourceStats(3_480, 0),
  }),
  importJob({
    id: "imp_upload_1",
    datasetVersion: 1,
    importedCount: 9_000,
    droppedCount: 3,
    dropReasons: [
      "line 118: invalid JSON",
      "line 4410: no assistant turn",
      "line 8812: no assistant turn",
    ],
    createdAt: day("10", "09:00:00"),
  }),
];

export const evals: EvalRun[] = [
  {
    id: "ev_01jdx0support",
    workspaceId,
    name: "support-sft-vs-base",
    status: "completed",
    mode: "eval",
    models: ["support-sft@2026-11-24-1", "qwen3-8b", "gpt-4.1-mini"],
    baseline: "gpt-4.1-mini",
    baselineEval: null,
    env: null,
    gate: null,
    waitingReason: null,
    lastOutputAt: day("25", "09:41:00"),
    taskSource: { kind: "dataset", dataset: "support-holdout", version: 1 },
    rubric: [
      { name: "helpful", kind: "judge", weight: 2, model: "claude-sonnet-4-5" },
      { name: "non_empty", kind: "validator", validator: "non_empty" },
    ],
    samples: 3,
    temperature: 0.7,
    maxTokens: 1024,
    passThreshold: 0.5,
    judgeModels: ["claude-sonnet-4-5"],
    localScorers: [],
    progress: { totalOutputs: 1_800, generated: 1_800, pendingLocalScores: 0 },
    summary: [
      {
        model: "support-sft@2026-11-24-1",
        overall: 0.842,
        ciLow: 0.818,
        ciHigh: 0.864,
        passAtK: { "1": 0.79, "3": 0.91 },
        vsBaseline: { delta: 0.051, ciLow: 0.021, ciHigh: 0.08 },
        tasks: 600,
        errors: 0,
        tokensPerTask: 212,
        costPer1kTasksUsd: 0.41,
      },
      {
        model: "gpt-4.1-mini",
        overall: 0.791,
        ciLow: 0.765,
        ciHigh: 0.816,
        passAtK: { "1": 0.74, "3": 0.88 },
        vsBaseline: null,
        tasks: 600,
        errors: 2,
        tokensPerTask: 238,
        costPer1kTasksUsd: 1.9,
      },
      {
        model: "qwen3-8b",
        overall: 0.703,
        ciLow: 0.674,
        ciHigh: 0.731,
        passAtK: { "1": 0.63, "3": 0.81 },
        vsBaseline: { delta: -0.088, ciLow: -0.12, ciHigh: -0.057 },
        tasks: 600,
        errors: 0,
        tokensPerTask: 260,
        costPer1kTasksUsd: 0.38,
      },
    ],
    totalCostUsd: 6.84,
    scoredDatasetVersion: null,
    error: null,
    createdAt: day("25", "09:00:00"),
    updatedAt: day("25", "09:42:00"),
    completedAt: day("25", "09:42:00"),
  },
  {
    id: "ev_01jdx6gsm8k",
    workspaceId,
    name: "gsm8k-check",
    status: "running",
    mode: "eval",
    models: ["support-sft@2026-11-24-1"],
    baseline: null,
    baselineEval: null,
    env: null,
    gate: null,
    waitingReason: null,
    lastOutputAt: day("26", "10:30:00"),
    taskSource: { kind: "dataset", dataset: "gsm8k-200", version: 1 },
    rubric: [
      { name: "final_number", kind: "validator", validator: "final_number" },
    ],
    samples: 1,
    temperature: 0,
    maxTokens: 512,
    passThreshold: 1,
    judgeModels: [],
    localScorers: [],
    progress: { totalOutputs: 200, generated: 132, pendingLocalScores: 0 },
    summary: [],
    totalCostUsd: 0.06,
    scoredDatasetVersion: null,
    error: null,
    createdAt: day("26", "10:20:00"),
    updatedAt: day("26", "10:31:00"),
    completedAt: null,
  },
];

export const evalFailures: EvalTaskOutcome[] = [
  {
    taskId: "task_0042",
    model: "qwen3-8b",
    score: 0.25,
    passed: false,
    sampleScores: [0, 0.5, 0.25],
    judgeModel: "claude-sonnet-4-5",
    record: records[3] ?? {},
  },
  {
    taskId: "task_0108",
    model: "gpt-4.1-mini",
    score: 0.33,
    passed: false,
    sampleScores: [0.5, 0.5, 0],
    judgeModel: "claude-sonnet-4-5",
    record: records[2] ?? {},
  },
  {
    taskId: "task_0311",
    model: "support-sft@2026-11-24-1",
    score: 0.42,
    passed: false,
    sampleScores: [0.5, 0.25, 0.5],
    judgeModel: "claude-sonnet-4-5",
    record: records[1] ?? {},
  },
];

export const plan: PlanRunResponse = {
  resolvedConfig: resolvedConfig(
    "support-traces-sft",
    "support-traces",
    "sft",
    "qwen3-8b",
  ),
  datasetVersion: 3,
  usableRecords: 12_402,
  totalRecords: 12_480,
  estimatedSteps: 1_550,
  estimatedTokens: 25_400_000,
  estimatedCostUsd: 50.8,
  costBreakdown: { trainUsd: 50.8, teacherUsd: 0, evalUsd: 0 },
  estimatedDurationS: 6_900,
  minGpuMemoryGb: 38,
  pricePerMillionTokens: 2,
  trainedTokenFraction: 0.41,
  labeling: null,
  teacher: null,
  warnings: ["78 records have no assistant turn and are skipped."],
};

export const usageSummary = (groupBy: string) => {
  const daily = [3.2, 0, 12.4, 8.1, 0.9, 22.6, 14.3, 5.8, 0, 31.2, 18.7, 9.4];
  const groups =
    groupBy === "model"
      ? [
          { key: "qwen3-8b", cost_usd: 98.4, tokens: 49_200_000, records: 410 },
          {
            key: "qwen3-1.7b",
            cost_usd: 21.6,
            tokens: 36_000_000,
            records: 120,
          },
          {
            key: "gpt-4.1-mini",
            cost_usd: 6.6,
            tokens: 3_100_000,
            records: 18,
          },
        ]
      : groupBy === "recipe"
        ? [
            { key: "sft", cost_usd: 71.2, tokens: 35_600_000, records: 300 },
            { key: "dpo", cost_usd: 27.2, tokens: 13_600_000, records: 110 },
            {
              key: "cartridge",
              cost_usd: 21.6,
              tokens: 36_000_000,
              records: 120,
            },
            { key: null, cost_usd: 6.6, tokens: 3_100_000, records: 18 },
          ]
        : groupBy === "kind"
          ? [
              {
                key: "training",
                cost_usd: 118.8,
                tokens: 84_600_000,
                records: 520,
              },
              { key: "eval", cost_usd: 6.84, tokens: 3_000_000, records: 24 },
              { key: "labeling", cost_usd: 0.96, tokens: 700_000, records: 4 },
            ]
          : daily.map((cost, index) => {
              const bucket = new Date(Date.UTC(2026, 10, 1));
              bucket.setUTCDate(
                bucket.getUTCDate() + index * (groupBy === "week" ? 7 : 2),
              );

              return {
                key: bucket.toISOString().slice(0, 10),
                cost_usd: cost,
                tokens: Math.round(cost * 500_000),
                records: Math.round(cost * 4),
              };
            });

  return {
    from: "2026-11-01T00:00:00Z",
    to: "2026-11-27T00:00:00Z",
    cost_usd: 126.6,
    tokens: 88_300_000,
    sampled_tokens: 420_000,
    records: 548,
    by_kind: [
      { kind: "training", cost_usd: 118.8, tokens: 84_600_000, records: 520 },
      { kind: "eval", cost_usd: 6.84, tokens: 3_000_000, records: 24 },
      { kind: "labeling", cost_usd: 0.96, tokens: 700_000, records: 4 },
    ],
    top_runs: [
      {
        id: runningRun.id,
        name: runningRun.name,
        kind: "training",
        cost_usd: 61.4,
        tokens: 30_700_000,
      },
      {
        id: completedRun.id,
        name: completedRun.name,
        kind: "training",
        cost_usd: 27.2,
        tokens: 13_600_000,
      },
      {
        id: stoppedRun.id,
        name: stoppedRun.name,
        kind: "training",
        cost_usd: 21.6,
        tokens: 36_000_000,
      },
    ],
    top_evals: [
      {
        id: "ev_01jdx0support",
        name: "support-sft-vs-base",
        kind: "eval",
        cost_usd: 6.84,
        tokens: 3_000_000,
      },
      {
        id: "ev_label_router",
        name: "router-v2-labels",
        kind: "labeling",
        cost_usd: 0.96,
        tokens: 700_000,
      },
    ],
    group_by: groupBy,
    groups,
  };
};

const RL_STEPS = 48;

const rlLoggedMetrics = Array.from({ length: RL_STEPS }, (_, i) => ({
  step: i + 1,
  metrics: {
    mean_reward:
      0.18 + 0.5 * (1 - Math.exp(-i / 18)) + 0.04 * Math.sin(i * 1.7),
    kl_policy_ref: 0.002 + 0.0004 * i + 0.001 * Math.abs(Math.sin(i)),
  },
  timestamp: `2026-11-26T10:${String(15 + Math.floor(i / 2)).padStart(2, "0")}:00Z`,
}));

export const readyTrainer: Trainer = {
  id: "trn_0123456789abcdef01234567",
  name: "rl-math-grpo",
  model: "qwen3-8b",
  modalities: ["text"],
  mode: "train",
  adapter: { kind: "lora", rank: 32, alpha: 64 },
  status: "ready",
  step: 48,
  totalSteps: 200,
  nextSeq: 121,
  pendingOps: 2,
  closing: false,
  maxSnapshots: 4,
  snapshotTtlS: 900,
  checkpointTtlS: 86_400,
  sampleQueue: { queued: 3, running: 2 },
  utilization: { trainS: 412.5, sampleS: 228.0, readyS: 780.0 },
  usage: {
    tokens: 3_420_000,
    costUsd: 6.84,
    promptTokens: 2_100_000,
    sampledTokens: 610_000,
  },
  maxCostUsd: 25,
  reservedCostUsd: 0.42,
  pricePerMillionTokens: 2,
  calibratedLrs: { sft: 0.0002, rl: 0.00005 },
  idleTimeoutS: 300,
  maxSeqLen: 16_384,
  tokenizer: { repo: "Qwen/Qwen3-8B", revision: "main" },
  templateRevision: "qwen3-2026-10",
  stopTokenIds: [151645],
  queueMessage: null,
  fromArtifact: null,
  fromCheckpoint: null,
  lastCheckpoint: "ckpt_0123456789abcdef01234567",
  error: null,
  createdAt: day("26", "10:15:00"),
  closedAt: null,
  loggedMetrics: rlLoggedMetrics,
};

export const pausedTrainer: Trainer = {
  ...readyTrainer,
  loggedMetrics: [],
  id: "trn_abcdef0123456789abcdef01",
  name: "coding-agent-loop",
  status: "parked",
  step: 12,
  totalSteps: null,
  nextSeq: 30,
  pendingOps: 0,
  sampleQueue: { queued: 0, running: 0 },
  reservedCostUsd: 0,
  usage: { tokens: 850_000, costUsd: 1.7, sampledTokens: 120_000 },
  lastCheckpoint: "ckpt_abcdef0123456789abcdef01",
  createdAt: day("25", "18:40:00"),
};

export const sampleTrainer: Trainer = {
  ...readyTrainer,
  id: "trn_555555555555555555555555",
  name: "playground-a",
  mode: "sample",
  status: "closed",
  step: 0,
  totalSteps: null,
  nextSeq: 6,
  pendingOps: 0,
  sampleQueue: { queued: 0, running: 0 },
  reservedCostUsd: 0,
  usage: { tokens: 14_200, costUsd: 0.03, sampledTokens: 2_400 },
  maxCostUsd: 1,
  lastCheckpoint: null,
  createdAt: day("26", "11:05:00"),
  closedAt: day("26", "11:18:00"),
};

export const trainers: Trainer[] = [readyTrainer, pausedTrainer, sampleTrainer];

export const trainerSnapshots: Snapshot[] = [
  {
    trainerId: readyTrainer.id,
    seq: 118,
    step: 48,
    status: "live",
    createdAt: day("26", "10:42:00"),
    lastSampleAt: day("26", "10:49:00"),
    releasedAt: null,
  },
  {
    trainerId: readyTrainer.id,
    seq: 90,
    step: 36,
    status: "released",
    createdAt: day("26", "10:25:00"),
    lastSampleAt: day("26", "10:35:00"),
    releasedAt: day("26", "10:43:00"),
  },
];

export const trainerOps: TrainerOp[] = [
  {
    id: "op_0123456789abcdef01234567",
    trainerId: readyTrainer.id,
    seq: 120,
    lane: "train",
    snapshotSeq: null,
    requestKey: null,
    type: "save_state",
    status: "done",
    result: {
      type: "save_state",
      checkpoint: {
        id: "ckpt_0123456789abcdef01234567",
        step: 48,
        expiresAt: day("27", "10:45:00"),
        metadata: { tag: "eval-best" },
      },
    },
    resultUrl: null,
    error: null,
    usage: { tokens: 0, costUsd: 0 },
    computeMs: 840,
    createdAt: day("26", "10:45:00"),
    startedAt: day("26", "10:45:00"),
    finishedAt: day("26", "10:45:01"),
  },
  {
    id: "op_0123456789abcdef01234568",
    trainerId: readyTrainer.id,
    seq: 119,
    lane: "train",
    snapshotSeq: null,
    requestKey: null,
    type: "forward_backward",
    status: "done",
    result: {
      type: "forward_backward",
      loss: 0.412,
      lossSum: 3375.1,
      weightSum: 8192,
      metrics: {
        tokens: 16_384,
        trainedTokens: 8_192,
        tokenAccuracy: 0.81,
        klSampleTrain: 0.012,
        entropy: 0.64,
        clipFraction: 0.08,
      },
    },
    resultUrl: null,
    error: null,
    usage: { tokens: 16_384, costUsd: 0.032 },
    computeMs: 1_240,
    createdAt: day("26", "10:44:00"),
    startedAt: day("26", "10:44:00"),
    finishedAt: day("26", "10:44:02"),
  },
];

const int32Tensor = (count: number) => ({
  dtype: "int32" as const,
  b64: "A".repeat(4 * Math.ceil((count * 4) / 3)),
});

const historyOp = (seq: number, minute: number) => ({
  id: `op_history_${String(seq).padStart(4, "0")}`,
  trainerId: readyTrainer.id,
  seq,
  lane: "train" as const,
  snapshotSeq: null,
  requestKey: null,
  status: "done" as const,
  resultUrl: null,
  error: null,
  createdAt: `2026-11-26T10:${String(15 + Math.floor(minute)).padStart(2, "0")}:00Z`,
  startedAt: `2026-11-26T10:${String(15 + Math.floor(minute)).padStart(2, "0")}:00Z`,
  finishedAt: `2026-11-26T10:${String(15 + Math.floor(minute)).padStart(2, "0")}:01Z`,
});

const rlTrainOps: TrainerOp[] = Array.from(
  { length: RL_STEPS - 1 },
  (_, i): TrainerOp[] => {
    const step = i + 1;
    const wobble = Math.sin(step * 1.3);

    return [
      {
        ...historyOp(step * 2 - 1, step / 2),
        type: "forward_backward",
        result: {
          type: "forward_backward",
          loss: 0.95 * Math.exp(-step / 30) + 0.35 + 0.05 * wobble,
          lossSum: 0,
          weightSum: 8192,
          metrics: {
            tokens: 16_384,
            trainedTokens: 8_192,
            tokenAccuracy: 0.6 + step / 240,
            klSampleTrain: 0.004 + 0.0002 * step + 0.002 * Math.abs(wobble),
            entropy: 0.92 - step / 160 + 0.03 * wobble,
            clipFraction: 0.03 + 0.05 * Math.abs(Math.sin(step / 5)),
          },
        },
        usage: { tokens: 16_384, costUsd: 0.032 },
        computeMs: 1_100 + 60 * Math.abs(wobble),
      },
      {
        ...historyOp(step * 2, step / 2),
        type: "optim_step",
        result: {
          type: "optim_step",
          step,
          gradNorm: 1.4 * Math.exp(-step / 25) + 0.3 + 0.1 * Math.abs(wobble),
          skipped: false,
          lr: step < 10 ? (5e-5 * step) / 10 : 5e-5,
        },
        usage: { tokens: 0, costUsd: 0 },
        computeMs: 180,
      },
    ];
  },
).flat();

const rlSampleOps: TrainerOp[] = [
  {
    ...historyOp(95, 47),
    lane: "sample",
    snapshotSeq: 90,
    type: "sample",
    result: {
      type: "sample",
      results: [
        {
          promptTokens: int32Tensor(96),
          reset: false,
          samples: [
            {
              tokens: int32Tensor(42),
              logprobs: { dtype: "float32", b64: "" },
              text: "The sum of the first 10 odd numbers is 10^2 = 100.",
              finishReason: "stop",
              message: {
                role: "assistant",
                content: "The sum of the first 10 odd numbers is 10^2 = 100.",
                reasoningContent:
                  "The first n odd numbers sum to n^2, so for n = 10 the answer is 100.",
              },
              parsed: true,
            },
            {
              tokens: int32Tensor(512),
              logprobs: { dtype: "float32", b64: "" },
              text: "Let's add them one at a time: 1 + 3 = 4, 4 + 5 = 9, 9 + 7 = 16, 16 + 9 = 25, ...",
              finishReason: "length",
              message: {
                role: "assistant",
                content:
                  "Let's add them one at a time: 1 + 3 = 4, 4 + 5 = 9, 9 + 7 = 16, 16 + 9 = 25, ...",
              },
              parsed: true,
            },
          ],
        },
      ],
    },
    usage: { tokens: 650, costUsd: 0.0013, sampledTokens: 554 },
    computeMs: 2_300,
  },
];

export const trainerHistoryOps: TrainerOp[] = [
  ...rlSampleOps,
  ...rlTrainOps,
].sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));

export const integrations: Integration[] = [
  {
    id: "int_000000000000000000000001",
    workspaceId,
    name: "langfuse",
    provider: "langfuse",
    host: "https://cloud.langfuse.com",
    status: "active",
    lastError: null,
    lastCheckedAt: day("26", "06:00:00"),
    usedBy: {
      count: 1,
      sources: [{ id: "src_langfuse", dataset: "support-traces" }],
      imports: [],
      runs: [],
    },
    createdAt: day("15", "08:00:00"),
    updatedAt: day("24", "14:20:00"),
  },
  {
    id: "int_000000000000000000000002",
    workspaceId,
    name: "posthog",
    provider: "posthog",
    host: "https://us.posthog.com",
    status: "failing",
    lastError: "PostHog returned 401: the personal API key was revoked.",
    lastCheckedAt: day("25", "23:30:05"),
    usedBy: {
      count: 1,
      sources: [{ id: "src_posthog", dataset: "support-traces" }],
      imports: [],
      runs: [],
    },
    createdAt: day("15", "09:00:00"),
    updatedAt: day("15", "09:00:00"),
  },
  {
    id: "int_000000000000000000000003",
    workspaceId,
    name: "hf",
    provider: "huggingface",
    host: "https://huggingface.co",
    status: "pending",
    lastError: null,
    lastCheckedAt: null,
    usedBy: { count: 0, sources: [], imports: [], runs: [] },
    createdAt: day("18", "10:00:00"),
    updatedAt: day("18", "10:00:00"),
  },
];
