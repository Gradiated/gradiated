import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  evalReportRows,
  extractRouterDiagnostics,
  extractRouterPlanSummary,
  formatMetric,
  selectionMetric,
} from "@/lib/grad/eval-report";
import {
  GRAD_ERROR_GUIDANCE,
  gradErrorCode,
  gradErrorMessage,
  isCheckpointExpiredError,
  isIntegrationsUnavailableError,
  isSeqConflictError,
} from "@/lib/grad/errors";
import {
  bestModel,
  deltaTone,
  formatDelta,
  formatInterval,
  passAtK,
} from "@/lib/grad/evals";
import {
  formatBytes,
  formatCost,
  formatDuration,
  shortId,
} from "@/lib/grad/format";
import {
  BENCHMARK_LABEL,
  EVAL_STATUS,
  INTERRUPTION_LABEL,
  PHASE_LABEL,
  RUN_STATUS,
  TRAINER_PAUSED_TOOLTIP,
  TRAINER_STATUS,
  VALIDATOR_LABEL,
  benchmarkLabel,
  canResumeRun,
  isTerminalRun,
  validatorLabel,
} from "@/lib/grad/labels";
import { recordPreview, recordScores } from "@/lib/grad/records";
import {
  DEFAULT_MODEL,
  defaultModelFor,
  defaultRunForm,
  modelsForRecipe,
  runFormSchema,
  runRequest,
} from "@/lib/grad/run-form";
import type {
  EvalModelSummary,
  EvalReport,
  PlanRunResponse,
  TrainableModel,
} from "@/lib/grad/types";
import {
  datasetNameFromFile,
  sha256Hex,
  uploadHeaders,
  uploadTarget,
} from "@/lib/grad/upload";
import {
  USAGE_KIND_LABEL,
  isTrainingUsageKind,
  sampledTokensOf,
  usageRange,
} from "@/lib/grad/usage";

const report = (patch: Partial<EvalReport>): EvalReport => ({
  metricName: "eval_loss",
  selectedStep: 400,
  bestStep: 400,
  finalStep: 600,
  trainRecords: 100,
  evalRecords: 10,
  warnings: [],
  ...patch,
});

describe("eval reports", () => {
  it("reads the recipe's selection metric and its direction", () => {
    expect(selectionMetric(report({ evalLoss: 0.41234 }))).toMatchObject({
      name: "Eval loss",
      mode: "min",
      value: 0.41234,
    });
    expect(
      selectionMetric(
        report({
          metricName: "preference_accuracy",
          metricMode: "max",
          preferenceAccuracy: 0.8,
        }),
      ),
    ).toMatchObject({ name: "Preference accuracy", mode: "max", value: 0.8 });
  });

  it("shows the fields each recipe writes and skips missing ones", () => {
    expect(
      evalReportRows(
        "dpo",
        report({
          preferenceAccuracy: 0.812,
          rewardMargin: 1.94,
          trainPairs: 3408,
        }),
      ),
    ).toEqual([
      { label: "Preference accuracy", value: "81.2%" },
      { label: "Reward margin", value: "1.94" },
      { label: "Train pairs", value: "3,408" },
    ]);
  });

  it("adds the router's quality and cost trade-off", () => {
    const rows = evalReportRows(
      "router",
      report({
        candidates: ["a", "b"],
        paretoSummary: {
          targetMaxDrop: 0.02,
          routedQuality: 0.8,
          qualityDrop: 0.012,
          qualityDropCi95: [0.004, 0.021],
          offloadRate: 0.64,
          costSavingsPct: 0.52,
          ece: 0.03,
          threshold: 0.7,
          temperature: 1,
        },
      }),
    );

    expect(rows).toEqual([
      { label: "Candidates", value: "a, b" },
      { label: "Offload rate", value: "64%" },
      { label: "Cost savings", value: "52%" },
      { label: "Quality drop", value: "1.2% (95% CI 0.4% to 2.1%)" },
    ]);
  });

  it("compares embeddings with the base encoder", () => {
    const rows = evalReportRows(
      "embedding",
      report({
        recallAt10: 0.91,
        baseline: {
          recallAt1: null,
          recallAt5: null,
          recallAt10: 0.79,
          mrr: null,
        },
      }),
    );

    expect(rows).toContainEqual({
      label: "Base model Recall@10",
      value: "79%",
    });
  });

  it("formats metrics with four significant digits", () => {
    expect(formatMetric(0.412345)).toBe("0.4123");
    expect(formatMetric(1.5)).toBe("1.5");
    expect(formatMetric(1234.56)).toBe("1,234.6");
  });
});

describe("eval summaries", () => {
  const summary = (model: string, overall: number): EvalModelSummary => ({
    model,
    overall,
    ciLow: overall - 0.02,
    ciHigh: overall + 0.02,
    passAtK: { "3": 0.9, "1": 0.7 },
    vsBaseline: null,
    tasks: 10,
    errors: 0,
    tokensPerTask: 100,
    costPer1kTasksUsd: null,
  });

  it("calls a difference only when its interval excludes zero", () => {
    expect(deltaTone({ delta: 0.05, ciLow: 0.02, ciHigh: 0.08 })).toBe(
      "success",
    );
    expect(deltaTone({ delta: -0.05, ciLow: -0.08, ciHigh: -0.01 })).toBe(
      "danger",
    );
    expect(deltaTone({ delta: 0.01, ciLow: -0.02, ciHigh: 0.04 })).toBe(
      "neutral",
    );
    expect(formatDelta(-0.0884)).toBe("−0.088");
    expect(formatInterval(-0.12, -0.057)).toBe("−0.120 to −0.057");
  });

  it("sorts pass@k and picks the best model", () => {
    expect(passAtK(summary("a", 0.5))).toEqual([
      { k: 1, value: 0.7 },
      { k: 3, value: 0.9 },
    ]);
    expect(bestModel([summary("a", 0.5), summary("b", 0.8)])?.model).toBe("b");
    expect(bestModel([])).toBeUndefined();
  });
});

describe("labels", () => {
  it("never mentions spot capacity", () => {
    const text = JSON.stringify([
      INTERRUPTION_LABEL,
      PHASE_LABEL,
      RUN_STATUS,
    ]).toLowerCase();

    expect(text).not.toContain("spot");
    expect(text).not.toContain("preempt");
  });

  it("resumes stopped, failed and cancelled runs only", () => {
    expect(canResumeRun("stopped_budget")).toBe(true);
    expect(canResumeRun("cancelled")).toBe(true);
    expect(canResumeRun("completed")).toBe(false);
    expect(canResumeRun("running")).toBe(false);
    expect(isTerminalRun("queued")).toBe(false);
  });
});

describe("formatting", () => {
  it("formats sizes, costs, durations and ids", () => {
    expect(formatBytes(167_772_160)).toBe("160 MB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatCost(0.004)).toBe("<$0.01");
    expect(formatCost(50.8)).toBe("$50.80");
    expect(formatDuration(6900)).toBe("1 h 55 min");
    expect(formatDuration(20)).toBe("1 min");
    expect(shortId("run_01jdx3k8q2support")).toBe("run_01jdx3k8");
  });
});

describe("records", () => {
  it("previews chat transcripts", () => {
    expect(
      recordPreview({
        messages: [
          { role: "system", content: "Be brief." },
          {
            role: "user",
            content: [{ type: "text", text: "Reset my password" }],
          },
          { role: "assistant", content: "Open Settings." },
        ],
      }),
    ).toEqual({ input: "Reset my password", output: "Open Settings." });
  });

  it("previews prompt, preference and retrieval records", () => {
    expect(recordPreview({ prompt: "2+2?", completion: "4" })).toEqual({
      input: "2+2?",
      output: "4",
    });
    expect(
      recordPreview({ prompt: "Pick", chosen: "A", rejected: "B" }),
    ).toEqual({ input: "Pick", output: "A" });
    expect(
      recordPreview({ query: "refunds", positive: "Refund policy" }),
    ).toEqual({
      input: "refunds",
      output: "Refund policy",
    });
  });

  it("clips long text and lists scores", () => {
    expect(recordPreview({ prompt: "x".repeat(400) }).input).toHaveLength(280);
    expect(recordScores({ scores: { resolved: 1, csat: 4.25 } })).toEqual([
      "resolved 1",
      "csat 4.25",
    ]);
  });
});

describe("the new-run form", () => {
  const models: TrainableModel[] = [
    {
      id: "qwen3-8b",
      hfRepo: null,
      family: "llm",
      modalities: ["text"],
      adapters: ["lora"],
      recipes: ["sft", "dpo"],
      defaultFor: ["sft"],
      pricePerMillionTokensUsd: 2,
      maxContextTokens: 32768,
      templateRevision: "r",
      calibratedLrs: {},
      minGpuMemoryGb: 38,
    },
    {
      id: "bge-base",
      hfRepo: null,
      family: "encoder",
      modalities: ["text"],
      adapters: ["encoder_full"],
      recipes: ["embedding"],
      defaultFor: ["embedding"],
      pricePerMillionTokensUsd: 0.1,
      maxContextTokens: 512,
      templateRevision: "r",
      calibratedLrs: {},
      minGpuMemoryGb: 4,
    },
  ];

  it("offers the models that train a recipe", () => {
    expect(modelsForRecipe(models, "dpo").map((model) => model.id)).toEqual([
      "qwen3-8b",
    ]);
    expect(defaultModelFor(models, "embedding")).toBe("bge-base");
  });

  it("builds a plan request with only the fields the recipe uses", () => {
    expect(
      runRequest({
        ...defaultRunForm("support"),
        kind: "router",
        candidates: "qwen3-8b, gpt-4.1-mini",
        rubric: "resolved",
        teacher: "ignored",
        maxCostUsd: "25",
      }),
    ).toEqual({
      dataset: "support",
      name: "support-sft",
      recipe: {
        kind: "router",
        models: ["qwen3-8b", "gpt-4.1-mini"],
        rubric: "resolved",
      },
      maxCostUsd: 25,
    });
    expect(
      runRequest({
        ...defaultRunForm("support"),
        kind: "distill",
        model: "qwen3-8b",
        teacher: "qwen3-32b",
      }).recipe,
    ).toEqual({ kind: "distill", model: "qwen3-8b", teacher: "qwen3-32b" });
    expect(runRequest(defaultRunForm("support")).recipe).toEqual({
      kind: "sft",
    });
    expect(defaultRunForm().model).toBe(DEFAULT_MODEL);
  });

  it("validates names and the cost cap", () => {
    const parsed = runFormSchema.safeParse({
      ...defaultRunForm("support"),
      name: "Bad Name",
      maxCostUsd: "-1",
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path[0])).toEqual([
      "name",
      "maxCostUsd",
    ]);
  });
});

describe("uploads", () => {
  it("hashes the file the way grad's upload ticket expects", async () => {
    await expect(sha256Hex(new Blob(["abc"]))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("streams a multi-chunk file through the hash", async () => {
    const bytes = new Uint8Array(3 * 1024 * 1024 + 7).map(
      (_, index) => index % 251,
    );

    await expect(sha256Hex(new Blob([bytes]))).resolves.toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
  });

  it("drops headers browsers set themselves and resolves relative URLs", () => {
    expect(
      uploadHeaders({ "Content-Length": "3", "x-amz-checksum-sha256": "abc" }),
    ).toEqual({
      "x-amz-checksum-sha256": "abc",
    });
    expect(uploadTarget("/v1/blobs/abc", "https://api.gradiated.com/")).toBe(
      "https://api.gradiated.com/v1/blobs/abc",
    );
    expect(
      uploadTarget(
        "https://bucket.s3.amazonaws.com/x?sig=1",
        "https://api.gradiated.com",
      ),
    ).toBe("https://bucket.s3.amazonaws.com/x?sig=1");
  });

  it("suggests a valid dataset name from the file name", () => {
    expect(datasetNameFromFile("Support Traces.jsonl.gz")).toBe(
      "support-traces",
    );
    expect(datasetNameFromFile("__export.parquet")).toBe("export");
  });
});

describe("usageRange", () => {
  const now = new Date("2026-11-27T15:30:00Z");

  it("covers this month or the last days, ending today", () => {
    expect(usageRange("month", now)).toEqual({
      from: "2026-11-01",
      to: "2026-11-27",
    });
    expect(usageRange("7d", now)).toEqual({
      from: "2026-11-21",
      to: "2026-11-27",
    });
    expect(usageRange("30d", now)).toEqual({
      from: "2026-10-29",
      to: "2026-11-27",
    });
  });
});

describe("alpha.11 labels, benchmarks, validators, and paused copy", () => {
  it("covers all 13 built-in benchmarks, 7 validators, and lifecycle labels", () => {
    expect(Object.keys(BENCHMARK_LABEL)).toHaveLength(13);
    expect(benchmarkLabel("gsm8k")).toBe("GSM8K");
    expect(benchmarkLabel("math500")).toBe("MATH-500");
    expect(benchmarkLabel("ifeval")).toBe("IFEval");
    expect(benchmarkLabel("commonsense_qa")).toBe("CommonsenseQA");
    expect(benchmarkLabel("truthfulqa_mc1")).toBe("TruthfulQA MC1");
    expect(benchmarkLabel("custom_bench")).toBe("custom_bench");

    expect(Object.keys(VALIDATOR_LABEL)).toHaveLength(7);
    expect(validatorLabel("math_equivalence")).toBe("Math equivalence");
    expect(validatorLabel("ifeval")).toBe("IFEval");
    expect(validatorLabel("custom_check")).toBe("custom check");

    expect(EVAL_STATUS.awaiting_outputs).toEqual({
      label: "Awaiting outputs",
      tone: "active",
    });
    expect(PHASE_LABEL.stopping).toBe("Stopping");
    expect(USAGE_KIND_LABEL.trainer).toBe("Interactive");
    expect(TRAINER_STATUS.parked).toEqual({
      label: "Paused ($0/hr)",
      tone: "neutral",
      title: TRAINER_PAUSED_TOOLTIP,
    });
  });
});

describe("usage sampled tokens and trainer kind", () => {
  const baseSummary = {
    from: "2026-11-01T00:00:00Z",
    to: "2026-11-27T00:00:00Z",
    costUsd: 10,
    tokens: 5_000_000,
    records: 12,
    byKind: [],
    topRuns: [],
    topEvals: [],
    groupBy: "day" as const,
    groups: [],
  };

  it("reads sampledTokens from camelCase, snake_case pass-through, or defaults to 0", () => {
    expect(sampledTokensOf({ ...baseSummary, sampledTokens: 420_000 })).toBe(
      420_000,
    );
    expect(sampledTokensOf({ ...baseSummary, sampled_tokens: 150_000 })).toBe(
      150_000,
    );
    expect(sampledTokensOf(baseSummary)).toBe(0);
    expect(sampledTokensOf({ ...baseSummary, sampledTokens: 0 })).toBe(0);
  });

  it("treats both training runs and trainers as training spend", () => {
    expect(isTrainingUsageKind("training")).toBe(true);
    expect(isTrainingUsageKind("trainer")).toBe(true);
    expect(isTrainingUsageKind("eval")).toBe(false);
  });
});

describe("gradErrorMessage", () => {
  const apiError = (status: number, code: string, message: string) =>
    Object.assign(new Error(message), { status, code });

  it("adds actionable guidance for known grad error codes without duplicating SDK hints", () => {
    const expired = apiError(410, "checkpoint_expired", "Checkpoint expired.");
    expect(gradErrorCode(expired)).toBe("checkpoint_expired");
    expect(isCheckpointExpiredError(expired)).toBe(true);
    expect(gradErrorMessage(expired, "fallback")).toContain(
      GRAD_ERROR_GUIDANCE.checkpoint_expired,
    );

    const sdkHintedExpired = apiError(
      410,
      "checkpoint_expired",
      "Checkpoint expired; pass a longer ttlS or call checkpoints.update(id, { ttlS: null }) to keep it permanent.",
    );
    expect(gradErrorMessage(sdkHintedExpired, "fallback")).toBe(
      sdkHintedExpired.message,
    );

    expect(
      gradErrorMessage(
        apiError(422, "uncalibrated_model", "Model has no calibrated default."),
        "fallback",
      ),
    ).toContain(GRAD_ERROR_GUIDANCE.uncalibrated_model);

    expect(
      gradErrorMessage(
        apiError(422, "unsupported_modality", "Images are not supported."),
        "fallback",
      ),
    ).toContain(GRAD_ERROR_GUIDANCE.unsupported_modality);

    expect(
      gradErrorMessage(
        apiError(422, "sample_only_trainer", "Session is sample-only."),
        "fallback",
      ),
    ).toContain(GRAD_ERROR_GUIDANCE.sample_only_trainer);

    expect(isSeqConflictError(apiError(409, "seq_conflict", "stale seq"))).toBe(
      true,
    );
    expect(
      isIntegrationsUnavailableError(
        apiError(501, "secrets_unavailable", "No credential store"),
      ),
    ).toBe(true);
    expect(
      isIntegrationsUnavailableError(
        apiError(503, "integrations_unavailable", "No encryption key"),
      ),
    ).toBe(true);
    expect(
      isIntegrationsUnavailableError(
        apiError(503, "training_unavailable", "grad is down"),
      ),
    ).toBe(false);
  });

  it("keeps inference_unavailable guidance Cloud-safe and strips self-hosted env hints", () => {
    const bare = apiError(501, "inference_unavailable", "");
    const bareMsg = gradErrorMessage(bare, "fallback");
    expect(bareMsg).toBe(GRAD_ERROR_GUIDANCE.inference_unavailable);
    expect(bareMsg).not.toMatch(
      /GRAD_INFERENCE_BASE_URL|GRAD_JUDGE_BASE_URL|grad local up/i,
    );

    const leaky = apiError(
      501,
      "inference_unavailable",
      "Set GRAD_INFERENCE_BASE_URL or run grad local up.",
    );
    const sanitized = gradErrorMessage(leaky, "fallback");
    expect(sanitized).toBe(GRAD_ERROR_GUIDANCE.inference_unavailable);
    expect(sanitized).not.toContain("GRAD_INFERENCE_BASE_URL");
    expect(sanitized).not.toContain("grad local up");

    const cloudSafeDetail = apiError(
      501,
      "inference_unavailable",
      "Server-side inference evals are not enabled for this workspace.",
    );
    expect(gradErrorMessage(cloudSafeDetail, "fallback")).toBe(
      cloudSafeDetail.message,
    );
  });

  it("falls back to generic error messages for other errors", () => {
    expect(gradErrorMessage(new Error("boom"), "fallback")).toBe("boom");
    expect(gradErrorMessage(null, "fallback")).toBe("fallback");
    expect(isCheckpointExpiredError(new Error("boom"))).toBe(false);
  });
});

describe("rich router eval_report diagnostics and plan router_summary", () => {
  it("extracts additive PR #29 router diagnostics from snake_case and remains backwards-compatible", () => {
    expect(extractRouterDiagnostics(report({ evalLoss: 0.3 }))).toBeNull();

    const rich = report({
      evalLoss: 0.3012,
      selection_eval_loss: 0.289,
      heldout_eval_loss: 0.3012,
      fallbackModel: "gpt-4.1-mini",
      paretoSummary: {
        targetMaxDrop: 0.02,
        routedQuality: 0.818,
        qualityDrop: 0.012,
        qualityDropCi95: [0.004, 0.021],
        offloadRate: 0.64,
        costSavingsPct: 0.52,
        ece: 0.031,
        threshold: null,
        temperature: 1,
        policy: "utility",
        lambda: 18.5,
      },
      candidate_breakdown: {
        "qwen3-8b": {
          routed_share: 0.64,
          routed_count: 192,
          mean_quality: 0.79,
          routed_quality: 0.81,
          mean_cost_usd: 0.0004,
          ece: 0.024,
        },
      },
      baselines: {
        fallback: { quality: 0.83, mean_cost_usd: 0.002 },
        router: {
          quality: 0.818,
          mean_cost_usd: 0.00096,
          quality_drop: 0.012,
          offload_rate: 0.64,
          cost_savings_pct: 0.52,
        },
        oracle: {
          quality: 0.86,
          mean_cost_usd: 0.00072,
          quality_drop: -0.03,
          offload_rate: 0.78,
          cost_savings_pct: 0.64,
        },
      },
      pareto_curve: [
        {
          policy: "utility",
          lambda: 18.5,
          threshold: null,
          routed_quality: 0.818,
          quality_drop: 0.012,
          offload_rate: 0.64,
          cost_savings_pct: 0.52,
        },
      ],
      truncation_stats: {
        max_seq_len: 2048,
        truncation_side: "left",
        total_prompts: 624,
        truncated_prompts: 18,
        truncated_pct: 0.0288,
        token_length_p50: 410,
        token_length_p95: 1620,
        token_length_max: 2490,
      },
    });

    const diag = extractRouterDiagnostics(rich);
    expect(diag).not.toBeNull();
    expect(diag?.policy).toBe("utility");
    expect(diag?.lambda).toBe(18.5);
    expect(diag?.selectionEvalLoss).toBe(0.289);
    expect(diag?.heldoutEvalLoss).toBe(0.3012);
    expect(diag?.candidateBreakdown).toHaveLength(1);
    expect(diag?.candidateBreakdown[0]?.routedShare).toBe(0.64);
    expect(diag?.baselines?.oracle?.costSavingsPct).toBe(0.64);
    expect(diag?.paretoCurve).toHaveLength(1);
    expect(diag?.truncationStats?.truncatedPrompts).toBe(18);

    const rows = evalReportRows("router", rich);
    expect(rows).toContainEqual({
      label: "Routing policy",
      value: "Utility (λ = 18.5)",
    });
    expect(rows).toContainEqual({
      label: "Selection eval loss",
      value: "0.289",
    });
    expect(rows).toContainEqual({
      label: "Held-out eval loss",
      value: "0.3012",
    });
  });

  it("extracts additive PR #31 router_summary from PlanRunResponse", () => {
    const basePlan = {
      datasetVersion: 1,
      usableRecords: 1000,
      totalRecords: 1000,
      estimatedSteps: 100,
      estimatedTokens: 1_000_000,
      estimatedCostUsd: 2,
      estimatedDurationS: 120,
      minGpuMemoryGb: 16,
      pricePerMillionTokens: 2,
      trainedTokenFraction: 0.5,
      labeling: null,
      teacher: null,
      costBreakdown: { trainUsd: 2, evalUsd: 0, teacherUsd: 0 },
      warnings: [],
      resolvedConfig: {} as PlanRunResponse["resolvedConfig"],
    } satisfies PlanRunResponse;

    expect(extractRouterPlanSummary(basePlan)).toBeNull();

    const withSummary = {
      ...basePlan,
      router_summary: {
        sampled: true,
        total_groups: 400,
        complete_groups: 360,
        partial_groups: 40,
        fallback_model: "gpt-4.1-mini",
        missing_fallback_groups: 5,
        missing_cost_records: 12,
        all_candidates_priced: true,
        per_model: {
          "qwen3-8b": {
            records: 390,
            groups: 390,
            mean_score: 0.78,
            missing_cost_records: 4,
          },
        },
        split_counts: {
          train_groups: 280,
          selection_groups: 60,
          heldout_groups: 60,
        },
        session_skew: {
          unique_sessions: 45,
          top_session_share: 0.14,
          max_session_records: 56,
        },
        estimated_prompt_tokens: {
          p50: 320,
          p95: 1450,
          max: 2400,
          estimated_truncated_groups: 9,
          max_seq_len: 2048,
          truncation_side: "left",
          estimation_method: "chars_div_4",
        },
      },
    } as unknown as PlanRunResponse;

    const summary = extractRouterPlanSummary(withSummary);
    expect(summary).not.toBeNull();
    expect(summary?.sampled).toBe(true);
    expect(summary?.completeGroups).toBe(360);
    expect(summary?.partialGroups).toBe(40);
    expect(summary?.missingFallbackGroups).toBe(5);
    expect(summary?.allCandidatesPriced).toBe(true);
    expect(summary?.splitCounts).toEqual({
      trainGroups: 280,
      selectionGroups: 60,
      heldoutGroups: 60,
    });
    expect(summary?.sessionSkew?.uniqueSessions).toBe(45);
    expect(summary?.estimatedPromptTokens?.estimatedTruncatedGroups).toBe(9);
  });
});
