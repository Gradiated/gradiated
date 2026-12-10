import type {
  EvalReport,
  PlanRunResponse,
  RecipeKind,
  RouterModelSummary,
  RouterPlanSummary,
  RouterPromptTokensSummary,
  RouterSessionSkew,
} from "@/lib/grad/types";

export interface ReportRow {
  label: string;
  value: string;
}

type Format = "number" | "percent" | "count" | "text" | "list" | "boolean";

const FIELDS: Partial<
  Record<RecipeKind, [keyof EvalReport, string, Format][]>
> = {
  sft: [
    ["evalLoss", "Eval loss", "number"],
    ["evalTokenAccuracy", "Token accuracy", "percent"],
    ["trainedTokenFraction", "Trained tokens", "percent"],
    ["trainExamples", "Train examples", "count"],
    ["evalExamples", "Eval examples", "count"],
    ["truncated", "Truncated", "count"],
  ],
  dpo: [
    ["preferenceAccuracy", "Preference accuracy", "percent"],
    ["rewardMargin", "Reward margin", "number"],
    ["evalLoss", "Eval loss", "number"],
    ["beta", "Beta", "number"],
    ["trainPairs", "Train pairs", "count"],
    ["evalPairs", "Eval pairs", "count"],
    ["droppedRecords", "Dropped records", "count"],
  ],
  reward: [
    ["preferenceAccuracy", "Preference accuracy", "percent"],
    ["rewardMargin", "Reward margin", "number"],
    ["pointwiseBrier", "Pointwise Brier", "number"],
    ["trainPairs", "Train pairs", "count"],
    ["evalPairs", "Eval pairs", "count"],
    ["trainPoints", "Train points", "count"],
    ["evalPoints", "Eval points", "count"],
  ],
  router: [
    ["evalLoss", "Eval loss", "number"],
    ["candidates", "Candidates", "list"],
    ["fallbackModel", "Fallback model", "text"],
    ["fallbackQuality", "Fallback quality", "percent"],
    ["routesAnyTraffic", "Routes any traffic", "boolean"],
    ["selectionExamples", "Selection examples", "count"],
  ],
  decision: [
    ["evalLoss", "Eval loss", "number"],
    ["ece", "Calibration error (ECE)", "number"],
    ["evalExamples", "Eval examples", "count"],
    ["selectionExamples", "Selection examples", "count"],
  ],
  cartridge: [
    ["evalKl", "Eval KL", "number"],
    ["noContextKl", "KL without context", "number"],
    ["klReduction", "KL reduction", "percent"],
    ["numTokens", "Cartridge tokens", "count"],
    ["teacher", "Teacher", "text"],
  ],
  distill: [
    ["evalKl", "Eval KL", "number"],
    ["baseKl", "Base KL", "number"],
    ["klReduction", "KL reduction", "percent"],
    ["evalLoss", "Eval loss", "number"],
    ["evalTokenAccuracy", "Token accuracy", "percent"],
    ["teacher", "Teacher", "text"],
    ["rollout", "Rollout", "text"],
  ],
  embedding: [
    ["recallAt1", "Recall@1", "percent"],
    ["recallAt5", "Recall@5", "percent"],
    ["recallAt10", "Recall@10", "percent"],
    ["mrr", "MRR", "number"],
    ["corpusSize", "Corpus size", "count"],
    ["trainPairs", "Train pairs", "count"],
    ["evalPairs", "Eval pairs", "count"],
  ],
};

export const formatMetric = (value: number) =>
  Math.abs(value) >= 100
    ? value.toLocaleString("en-US", { maximumFractionDigits: 1 })
    : value.toPrecision(4).replace(/\.?0+$/, "");

export const formatShare = (value: number) =>
  `${(value * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

const formatValue = (value: unknown, format: Format): string | null => {
  if (value === null || value === undefined) return null;
  if (format === "list" && Array.isArray(value))
    return value.length ? value.join(", ") : null;
  if (format === "boolean" && typeof value === "boolean")
    return value ? "Yes" : "No";
  if (format === "text" && typeof value === "string") return value || null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (format === "percent") return formatShare(value);
  if (format === "count") return value.toLocaleString("en-US");

  return formatMetric(value);
};

const camel = (name: string) =>
  name.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

export const METRIC_LABEL: Record<string, string> = {
  eval_loss: "Eval loss",
  eval_token_accuracy: "Token accuracy",
  preference_accuracy: "Preference accuracy",
  eval_kl: "Eval KL",
  recall_at_10: "Recall@10",
};

export const metricLabel = (name: string) =>
  METRIC_LABEL[name] ?? name.replaceAll("_", " ");

const SHARE_METRICS = /accuracy|recall/;

export const selectionMetric = (report: EvalReport) => {
  const value = report[camel(report.metricName)];

  return {
    name: metricLabel(report.metricName),
    share: SHARE_METRICS.test(report.metricName),
    mode:
      report.metricMode ??
      (/loss|kl/.test(report.metricName) ? ("min" as const) : ("max" as const)),
    value: typeof value === "number" ? value : null,
  };
};

// ------------------------------------------------ Additive router diagnostics

type Obj = Record<string, unknown>;

const asObj = (v: unknown): Obj | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;

const readKey = (obj: Obj, camelKey: string, snakeKey: string): unknown =>
  camelKey in obj ? obj[camelKey] : obj[snakeKey];

const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v ? v : null;

export interface RouterCandidateBreakdownRow {
  model: string;
  routedShare: number | null;
  routedCount: number | null;
  meanQuality: number | null;
  routedQuality: number | null;
  meanCostUsd: number | null;
  meanPredictedProb: number | null;
  temperature: number | null;
  ece: number | null;
}

export interface RouterBaselineEntry {
  quality: number | null;
  meanCostUsd: number | null;
  qualityDrop: number | null;
  offloadRate: number | null;
  costSavingsPct: number | null;
}

export interface RouterBaselines {
  fallback: RouterBaselineEntry | null;
  router: RouterBaselineEntry | null;
  oracle: RouterBaselineEntry | null;
}

export interface RouterParetoPoint {
  policy: string | null;
  lambda: number | null;
  threshold: number | null;
  routedQuality: number | null;
  qualityDrop: number | null;
  offloadRate: number | null;
  costSavingsPct: number | null;
  /** Each candidate's share of traffic at this point (grad `routed_shares`). */
  routedShares?: Record<string, number>;
}

export interface RouterTruncationStats {
  maxSeqLen: number;
  truncationSide: string;
  totalPrompts: number;
  truncatedPrompts: number;
  truncatedPct: number;
  tokenLengthP50: number | null;
  tokenLengthP95: number | null;
  tokenLengthMax: number | null;
}

export interface RouterDiagnostics {
  policy: "utility" | "threshold" | string | null;
  lambda: number | null;
  threshold: number | null;
  selectionEvalLoss: number | null;
  heldoutEvalLoss: number | null;
  candidateBreakdown: RouterCandidateBreakdownRow[];
  baselines: RouterBaselines | null;
  paretoCurve: RouterParetoPoint[];
  paretoSummary: RouterParetoPoint | null;
  truncationStats: RouterTruncationStats | null;
}

const parseBaselineEntry = (raw: unknown): RouterBaselineEntry | null => {
  const obj = asObj(raw);
  if (!obj) return null;

  return {
    quality: numOrNull(obj.quality),
    meanCostUsd: numOrNull(readKey(obj, "meanCostUsd", "mean_cost_usd")),
    qualityDrop: numOrNull(readKey(obj, "qualityDrop", "quality_drop")),
    offloadRate: numOrNull(readKey(obj, "offloadRate", "offload_rate")),
    costSavingsPct: numOrNull(
      readKey(obj, "costSavingsPct", "cost_savings_pct"),
    ),
  };
};

const parseParetoPoint = (raw: unknown): RouterParetoPoint | null => {
  const pt = asObj(raw);
  if (!pt) return null;

  return {
    policy: strOrNull(pt.policy),
    lambda: numOrNull(pt.lambda),
    threshold: numOrNull(pt.threshold),
    routedQuality: numOrNull(readKey(pt, "routedQuality", "routed_quality")),
    qualityDrop: numOrNull(readKey(pt, "qualityDrop", "quality_drop")),
    offloadRate: numOrNull(readKey(pt, "offloadRate", "offload_rate")),
    costSavingsPct: numOrNull(
      readKey(pt, "costSavingsPct", "cost_savings_pct"),
    ),
    routedShares: Object.fromEntries(
      Object.entries(
        asObj(readKey(pt, "routedShares", "routed_shares")) ?? {},
      ).flatMap(([m, v]) => {
        const share = numOrNull(v);
        return share === null ? [] : [[m, share]];
      }),
    ),
  };
};

/**
 * Extracts additive router diagnostics (PR #29) from an EvalReport, accepting
 * both camelCase and snake_case keys and returning null when none are present.
 */
export const extractRouterDiagnostics = (
  report: EvalReport,
): RouterDiagnostics | null => {
  const rec = report as unknown as Obj;
  const pareto = asObj(
    readKey(rec, "paretoSummary", "pareto_summary") ?? report.paretoSummary,
  );

  const policy =
    strOrNull(pareto?.policy) ?? strOrNull(readKey(rec, "policy", "policy"));
  const lambda =
    numOrNull(pareto?.lambda) ?? numOrNull(readKey(rec, "lambda", "lambda"));
  const threshold =
    numOrNull(pareto?.threshold) ??
    numOrNull(readKey(rec, "threshold", "threshold"));

  const selectionEvalLoss = numOrNull(
    readKey(rec, "selectionEvalLoss", "selection_eval_loss"),
  );
  const heldoutEvalLoss = numOrNull(
    readKey(rec, "heldoutEvalLoss", "heldout_eval_loss"),
  );

  const rawBreakdown = asObj(
    readKey(rec, "candidateBreakdown", "candidate_breakdown"),
  );
  const candidateBreakdown: RouterCandidateBreakdownRow[] = rawBreakdown
    ? Object.entries(rawBreakdown).flatMap(([model, value]) => {
        const row = asObj(value);
        if (!row) return [];
        return [
          {
            model,
            routedShare: numOrNull(readKey(row, "routedShare", "routed_share")),
            routedCount: numOrNull(readKey(row, "routedCount", "routed_count")),
            meanQuality: numOrNull(readKey(row, "meanQuality", "mean_quality")),
            routedQuality: numOrNull(
              readKey(row, "routedQuality", "routed_quality"),
            ),
            meanCostUsd: numOrNull(
              readKey(row, "meanCostUsd", "mean_cost_usd"),
            ),
            meanPredictedProb: numOrNull(
              readKey(row, "meanPredictedProb", "mean_predicted_prob"),
            ),
            temperature: numOrNull(row.temperature),
            ece: numOrNull(row.ece),
          },
        ];
      })
    : [];

  const rawBaselines = asObj(readKey(rec, "baselines", "baselines"));
  const parsedBaselines: RouterBaselines | null = rawBaselines
    ? {
        fallback: parseBaselineEntry(rawBaselines.fallback),
        router: parseBaselineEntry(rawBaselines.router),
        oracle: parseBaselineEntry(rawBaselines.oracle),
      }
    : null;
  const baselines =
    parsedBaselines &&
    (parsedBaselines.fallback ||
      parsedBaselines.router ||
      parsedBaselines.oracle)
      ? parsedBaselines
      : null;

  const rawCurve = readKey(rec, "paretoCurve", "pareto_curve");
  const paretoCurve: RouterParetoPoint[] = Array.isArray(rawCurve)
    ? rawCurve.flatMap((item) => parseParetoPoint(item) ?? [])
    : [];
  const paretoSummary = parseParetoPoint(pareto);

  const rawTrunc = asObj(readKey(rec, "truncationStats", "truncation_stats"));
  const truncationStats: RouterTruncationStats | null =
    rawTrunc &&
    numOrNull(readKey(rawTrunc, "maxSeqLen", "max_seq_len")) !== null &&
    numOrNull(readKey(rawTrunc, "totalPrompts", "total_prompts")) !== null
      ? {
          maxSeqLen: numOrNull(readKey(rawTrunc, "maxSeqLen", "max_seq_len"))!,
          truncationSide:
            strOrNull(readKey(rawTrunc, "truncationSide", "truncation_side")) ??
            "left",
          totalPrompts: numOrNull(
            readKey(rawTrunc, "totalPrompts", "total_prompts"),
          )!,
          truncatedPrompts:
            numOrNull(
              readKey(rawTrunc, "truncatedPrompts", "truncated_prompts"),
            ) ?? 0,
          truncatedPct:
            numOrNull(readKey(rawTrunc, "truncatedPct", "truncated_pct")) ?? 0,
          tokenLengthP50: numOrNull(
            readKey(rawTrunc, "tokenLengthP50", "token_length_p50"),
          ),
          tokenLengthP95: numOrNull(
            readKey(rawTrunc, "tokenLengthP95", "token_length_p95"),
          ),
          tokenLengthMax: numOrNull(
            readKey(rawTrunc, "tokenLengthMax", "token_length_max"),
          ),
        }
      : null;

  const hasAny =
    policy !== null ||
    lambda !== null ||
    selectionEvalLoss !== null ||
    heldoutEvalLoss !== null ||
    candidateBreakdown.length > 0 ||
    baselines !== null ||
    paretoCurve.length > 0 ||
    truncationStats !== null;

  if (!hasAny) return null;

  return {
    policy,
    lambda,
    threshold,
    selectionEvalLoss,
    heldoutEvalLoss,
    candidateBreakdown,
    baselines,
    paretoCurve,
    paretoSummary,
    truncationStats,
  };
};

/**
 * Extracts additive `router_summary` / `routerSummary` (PR #31) from a
 * `PlanRunResponse`, accepting both camelCase and snake_case wire shapes.
 */
export const extractRouterPlanSummary = (
  plan: PlanRunResponse,
): RouterPlanSummary | null => {
  const rec = plan as unknown as Obj;
  const raw = asObj(readKey(rec, "routerSummary", "router_summary"));
  if (!raw) return null;

  const totalGroups = numOrNull(readKey(raw, "totalGroups", "total_groups"));
  const completeGroups = numOrNull(
    readKey(raw, "completeGroups", "complete_groups"),
  );
  if (totalGroups === null || completeGroups === null) return null;

  const partialGroups =
    numOrNull(readKey(raw, "partialGroups", "partial_groups")) ??
    Math.max(0, totalGroups - completeGroups);
  const fallbackModel =
    strOrNull(readKey(raw, "fallbackModel", "fallback_model")) ?? "";
  const missingFallbackGroups =
    numOrNull(
      readKey(raw, "missingFallbackGroups", "missing_fallback_groups"),
    ) ?? 0;
  const missingCostRecords =
    numOrNull(readKey(raw, "missingCostRecords", "missing_cost_records")) ?? 0;
  const allCandidatesPriced = Boolean(
    readKey(raw, "allCandidatesPriced", "all_candidates_priced"),
  );
  const sampled = Boolean(raw.sampled);

  const rawPerModel = asObj(readKey(raw, "perModel", "per_model")) ?? {};
  const perModel: Record<string, RouterModelSummary> = {};
  for (const [model, val] of Object.entries(rawPerModel)) {
    const entry = asObj(val);
    if (!entry) continue;
    perModel[model] = {
      records: numOrNull(entry.records) ?? 0,
      groups: numOrNull(entry.groups) ?? 0,
      meanScore: numOrNull(readKey(entry, "meanScore", "mean_score")),
      missingCostRecords:
        numOrNull(
          readKey(entry, "missingCostRecords", "missing_cost_records"),
        ) ?? 0,
    };
  }

  const rawSplit = asObj(readKey(raw, "splitCounts", "split_counts")) ?? {};
  const splitCounts = {
    trainGroups:
      numOrNull(readKey(rawSplit, "trainGroups", "train_groups")) ?? 0,
    selectionGroups:
      numOrNull(readKey(rawSplit, "selectionGroups", "selection_groups")) ?? 0,
    heldoutGroups:
      numOrNull(readKey(rawSplit, "heldoutGroups", "heldout_groups")) ?? 0,
  };

  const rawSkew = asObj(readKey(raw, "sessionSkew", "session_skew"));
  const sessionSkew: RouterSessionSkew | null = rawSkew
    ? {
        uniqueSessions:
          numOrNull(readKey(rawSkew, "uniqueSessions", "unique_sessions")) ?? 0,
        topSessionShare:
          numOrNull(readKey(rawSkew, "topSessionShare", "top_session_share")) ??
          0,
        maxSessionRecords:
          numOrNull(
            readKey(rawSkew, "maxSessionRecords", "max_session_records"),
          ) ?? 0,
      }
    : null;

  const rawTokens = asObj(
    readKey(raw, "estimatedPromptTokens", "estimated_prompt_tokens"),
  );
  const estimatedPromptTokens: RouterPromptTokensSummary | null = rawTokens
    ? {
        p50: numOrNull(rawTokens.p50) ?? 0,
        p95: numOrNull(rawTokens.p95) ?? 0,
        max: numOrNull(rawTokens.max) ?? 0,
        estimatedTruncatedGroups:
          numOrNull(
            readKey(
              rawTokens,
              "estimatedTruncatedGroups",
              "estimated_truncated_groups",
            ),
          ) ?? 0,
        maxSeqLen:
          numOrNull(readKey(rawTokens, "maxSeqLen", "max_seq_len")) ?? 0,
        truncationSide:
          strOrNull(readKey(rawTokens, "truncationSide", "truncation_side")) ??
          "left",
        estimationMethod:
          strOrNull(
            readKey(rawTokens, "estimationMethod", "estimation_method"),
          ) ?? "chars_div_4",
      }
    : null;

  return {
    sampled,
    totalGroups,
    completeGroups,
    partialGroups,
    fallbackModel,
    missingFallbackGroups,
    missingCostRecords,
    allCandidatesPriced,
    perModel,
    splitCounts,
    sessionSkew,
    estimatedPromptTokens,
  };
};

export const evalReportRows = (
  kind: RecipeKind,
  report: EvalReport,
): ReportRow[] => {
  const rows: ReportRow[] = [];

  for (const [field, label, format] of FIELDS[kind] ?? []) {
    const value = formatValue(report[field], format);
    if (value !== null) rows.push({ label, value });
  }

  const pareto = report.paretoSummary;

  if (kind === "router") {
    const diag = extractRouterDiagnostics(report);
    if (diag?.policy) {
      const param =
        diag.policy === "utility"
          ? diag.lambda === null
            ? "never offload"
            : `λ = ${formatMetric(diag.lambda)}`
          : diag.threshold === null
            ? "never offload"
            : `threshold ${formatMetric(diag.threshold)}`;
      rows.push({
        label: "Routing policy",
        value: `${diag.policy === "utility" ? "Utility" : diag.policy === "threshold" ? "Threshold" : diag.policy} (${param})`,
      });
    }
    if (
      diag?.selectionEvalLoss !== null &&
      diag?.selectionEvalLoss !== undefined
    ) {
      rows.push({
        label: "Selection eval loss",
        value: formatMetric(diag.selectionEvalLoss),
      });
    }
    if (diag?.heldoutEvalLoss !== null && diag?.heldoutEvalLoss !== undefined) {
      rows.push({
        label: "Held-out eval loss",
        value: formatMetric(diag.heldoutEvalLoss),
      });
    }
  }

  if (kind === "router" && pareto) {
    const drop = formatValue(pareto.qualityDrop, "percent");
    const ci = pareto.qualityDropCi95;

    for (const [label, value] of [
      ["Offload rate", formatValue(pareto.offloadRate, "percent")],
      ["Cost savings", formatValue(pareto.costSavingsPct, "percent")],
      [
        "Quality drop",
        drop && ci?.length === 2
          ? `${drop} (95% CI ${formatShare(ci[0] ?? 0)} to ${formatShare(ci[1] ?? 0)})`
          : drop,
      ],
    ] as const) {
      if (value !== null) rows.push({ label, value });
    }
  }

  if (kind === "embedding" && report.baseline?.recallAt10 != null) {
    rows.push({
      label: "Base model Recall@10",
      value: formatShare(report.baseline.recallAt10),
    });
  }

  return rows;
};
