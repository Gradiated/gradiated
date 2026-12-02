import {
  formatBytes,
  formatCost,
  formatCount,
  formatDateTime,
  formatSci,
  formatTokens,
} from "@/lib/grad/format";
import { TRAINER_PAUSED_TOOLTIP } from "@/lib/grad/labels";
import type { Trainer, TrainerOp } from "@/lib/grad/types";

/** Bounds for checkpoint TTLs (5 min to 90 days) and user metadata size (16 KiB). */
export const MIN_CHECKPOINT_TTL_S = 300;
export const MAX_CHECKPOINT_TTL_S = 7_776_000;
export const MAX_CHECKPOINT_METADATA_BYTES = 16 * 1024;

export const TRAINER_STATUS_NOTE: Record<string, string> = {
  queued: "Waiting for a GPU",
  loading: "Loading the base",
  ready: "On a GPU",
  parked: TRAINER_PAUSED_TOOLTIP,
};

/** A closed or failed trainer never changes again. */
export const isEndedTrainer = (t: Pick<Trainer, "status">): boolean =>
  t.status === "closed" || t.status === "failed";

export const sampleQueueDepth = (t: Pick<Trainer, "sampleQueue">): number =>
  (t.sampleQueue?.queued ?? 0) + (t.sampleQueue?.running ?? 0);

/** Queued, loading, closing or ready with work: a GPU is (about to be) busy with it. */
export const isBusyTrainer = (
  t: Pick<Trainer, "status" | "pendingOps" | "sampleQueue" | "closing">,
): boolean =>
  t.status === "queued" ||
  t.status === "loading" ||
  Boolean(t.closing) ||
  (t.status === "ready" && (t.pendingOps > 0 || sampleQueueDepth(t) > 0));

/** Busy fraction `(train_s + sample_s) / ready_s`, or null when `ready_s <= 0`. */
export const busyFraction = (
  u: Trainer["utilization"] | null | undefined,
): number | null => {
  if (!u || !Number.isFinite(u.readyS) || u.readyS <= 0) return null;
  const train = Number.isFinite(u.trainS) ? Math.max(0, u.trainS) : 0;
  const sample = Number.isFinite(u.sampleS) ? Math.max(0, u.sampleS) : 0;
  return Math.min(1, (train + sample) / u.readyS);
};

export const formatDurationMs = (ms: number): string => {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 10_000) return `${(ms / 1000).toFixed(2)}s`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin ? `${hours}h ${remMin}m` : `${hours}h`;
};

/** Compact seconds formatter for utilization counters. */
export const formatSecs = (s: number | null | undefined): string => {
  if (s === null || s === undefined || !Number.isFinite(s) || s < 0) return "—";
  if (s === 0) return "0s";
  if (s < 10) return `${s.toFixed(1)}s`;
  return formatDurationMs(s * 1000);
};

export const formatTtl = (s: number): string =>
  s % 60 === 0 && s >= 60 ? `${s / 60} min` : `${formatCount(s)} s`;

/** Worker compute time: milliseconds below 1 s, seconds above. */
export const formatComputeMs = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0)
    return "—";
  return ms < 1000 ? `${formatCount(Math.round(ms))}ms` : formatDurationMs(ms);
};

export const adapterLabel = (t: Pick<Trainer, "adapter">): string =>
  `LoRA r${t.adapter.rank} α${t.adapter.alpha}`;

const formatNum = (value: number | null | undefined, digits = 4): string => {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  if (value !== 0 && Math.abs(value) < 1e-3) return value.toExponential(2);
  return Number(value.toFixed(digits)).toString();
};

const formatPct = (value: number): string =>
  `${(value * 100).toFixed(1).replace(/\.0$/, "")}%`;

/** One-line summary of a trainer op's outcome: its error or headline result. */
export const opOutcome = (op: TrainerOp): string => {
  if (op.error) return `${op.error.code}: ${op.error.message}`;
  const r = op.result;
  if (!r) {
    return op.status === "done" && op.resultUrl
      ? "Large result (fetch with SDK)"
      : "—";
  }

  switch (r.type) {
    case "forward_backward": {
      const parts = [
        `loss ${formatNum(r.loss)}`,
        `${formatTokens(r.metrics.trainedTokens)} trained tokens`,
      ];
      if (r.metrics.klSampleTrain !== undefined) {
        parts.push(`kl ${formatNum(r.metrics.klSampleTrain, 3)}`);
      }
      if (r.metrics.entropy !== undefined) {
        parts.push(`entropy ${formatNum(r.metrics.entropy, 3)}`);
      }
      if (r.metrics.clipFraction !== undefined) {
        parts.push(`clip ${formatPct(r.metrics.clipFraction)}`);
      }
      return parts.join(" · ");
    }
    case "forward":
      return r.loss === null
        ? `${formatCount(r.logprobs.length)} log-prob rows`
        : `loss ${formatNum(r.loss)} · ${formatCount(r.logprobs.length)} rows`;
    case "optim_step":
      return `step ${formatCount(r.step)} · grad norm ${formatNum(r.gradNorm, 3)}`;
    case "sample": {
      const samples = r.results.reduce((n, row) => n + row.samples.length, 0);
      const sampled = op.usage.sampledTokens;
      return sampled !== undefined && sampled > 0
        ? `${formatCount(samples)} sample${samples === 1 ? "" : "s"} · ${formatTokens(sampled)} sampled tokens`
        : `${formatCount(samples)} sample${samples === 1 ? "" : "s"}`;
    }
    case "save_state":
      return `checkpoint ${r.checkpoint.id} (step ${formatCount(r.checkpoint.step)})`;
    case "export":
      return `artifact ${r.artifact.id}`;
    case "render":
      return `${formatCount(r.data.length)} rendered datum${r.data.length === 1 ? "" : "s"}`;
    case "snapshot":
      return `snapshot @${formatCount(r.snapshot.seq)} (step ${formatCount(r.snapshot.step)})`;
  }
};

/** Subtitle beneath the trainer status badge in unified run lists. */
export const trainerStatusNote = (
  t: Pick<
    Trainer,
    | "status"
    | "closing"
    | "pendingOps"
    | "sampleQueue"
    | "closedAt"
    | "queueMessage"
  >,
): string => {
  if (t.closing && !isEndedTrainer(t)) return "Closing";
  if (t.status === "queued" && t.queueMessage) return t.queueMessage;
  if (t.status === "ready") {
    const sq = sampleQueueDepth(t);
    const parts: string[] = [];
    if (t.pendingOps > 0) parts.push(`${formatCount(t.pendingOps)} train`);
    if (sq > 0) parts.push(`${formatCount(sq)} sample`);
    return parts.length > 0 ? `${parts.join(", ")} in flight` : "On a GPU";
  }
  if (t.status === "closed" && t.closedAt) {
    return `Closed ${formatDateTime(t.closedAt)}`;
  }
  return TRAINER_STATUS_NOTE[t.status] ?? "";
};

const utf8ByteLength = (text: string): number =>
  new TextEncoder().encode(text).length;

export const validateMetadataJson = (
  raw: string,
):
  | { ok: true; value: Record<string, unknown>; sizeBytes: number }
  | { ok: false; error: string; sizeBytes: number } => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: {}, sizeBytes: 2 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Invalid JSON: ${error.message}`
          : "Invalid JSON.",
      sizeBytes: utf8ByteLength(trimmed),
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "Metadata must be a JSON object.",
      sizeBytes: utf8ByteLength(trimmed),
    };
  }
  const serialized = JSON.stringify(parsed);
  const sizeBytes = utf8ByteLength(serialized);
  if (sizeBytes > MAX_CHECKPOINT_METADATA_BYTES) {
    return {
      ok: false,
      error: `Metadata is ${formatBytes(sizeBytes)}; maximum is ${formatBytes(MAX_CHECKPOINT_METADATA_BYTES)}.`,
      sizeBytes,
    };
  }
  return { ok: true, value: parsed as Record<string, unknown>, sizeBytes };
};

export const parseCustomTtl = (
  raw: string,
): { ok: true; seconds: number } | { ok: false; error: string } => {
  const n = Number(raw.trim());
  if (
    !raw.trim() ||
    !Number.isInteger(n) ||
    n < MIN_CHECKPOINT_TTL_S ||
    n > MAX_CHECKPOINT_TTL_S
  ) {
    return {
      ok: false,
      error: `Custom TTL must be an integer between ${formatCount(MIN_CHECKPOINT_TTL_S)} and ${formatCount(MAX_CHECKPOINT_TTL_S)} seconds.`,
    };
  }
  return { ok: true, seconds: n };
};

export type TrainerActivityTone =
  "neutral" | "red" | "amber" | "blue" | "green";

export interface TrainerActivity {
  label: string;
  detail: string;
  tone: TrainerActivityTone;
  live: boolean;
}

export const trainerActivity = (
  t: Pick<
    Trainer,
    | "status"
    | "step"
    | "totalSteps"
    | "pendingOps"
    | "sampleQueue"
    | "closing"
    | "queueMessage"
    | "error"
    | "model"
  >,
  ops: readonly TrainerOp[] = [],
): TrainerActivity => {
  const stepLabel = t.totalSteps
    ? `step ${formatCount(t.step)} / ${formatCount(t.totalSteps)}`
    : `step ${formatCount(t.step)}`;

  if (t.status === "closed") {
    return {
      label: "Closed",
      detail: `Final state saved at ${stepLabel}; GPU released`,
      tone: "neutral",
      live: false,
    };
  }
  if (t.status === "failed") {
    return {
      label: "Failed",
      detail: t.error ?? `Failed at ${stepLabel}`,
      tone: "red",
      live: false,
    };
  }
  if (t.status === "parked") {
    return {
      label: "Paused",
      detail: `${TRAINER_PAUSED_TOOLTIP} · ${stepLabel}`,
      tone: "amber",
      live: false,
    };
  }
  if (t.status === "queued") {
    return {
      label: "Queued",
      detail: t.queueMessage ?? "Waiting for a GPU worker",
      tone: "amber",
      live: true,
    };
  }
  if (t.status === "loading") {
    return {
      label: "Loading model",
      detail: `Loading ${t.model} and the LoRA weights`,
      tone: "blue",
      live: true,
    };
  }
  if (t.closing) {
    return {
      label: "Closing",
      detail: "Draining submitted ops and saving the final state",
      tone: "amber",
      live: true,
    };
  }

  const countOps = (status: TrainerOp["status"]) =>
    ops.filter((o) => o.type === "sample" && o.status === status).length;
  const running = Math.max(t.sampleQueue?.running ?? 0, countOps("running"));
  const queued = Math.max(t.sampleQueue?.queued ?? 0, countOps("queued"));
  const pendingTrain =
    t.pendingOps > 0
      ? ` · ${formatCount(t.pendingOps)} train op${t.pendingOps === 1 ? "" : "s"} pending`
      : "";

  if (running > 0 || queued > 0) {
    return {
      label: `Sampling · ${formatCount(running)} running, ${formatCount(queued)} queued`,
      detail: `${stepLabel}${pendingTrain}`,
      tone: "blue",
      live: true,
    };
  }

  const activeTrainOp = ops.find(
    (o) =>
      o.status === "running" &&
      (o.type === "forward_backward" ||
        o.type === "optim_step" ||
        o.type === "forward"),
  );

  if (activeTrainOp || t.pendingOps > 0 || t.step > 0) {
    return {
      label: `Training · ${stepLabel}`,
      detail: activeTrainOp
        ? `Running ${activeTrainOp.type}${pendingTrain}`
        : t.pendingOps > 0
          ? `${formatCount(t.pendingOps)} train op${t.pendingOps === 1 ? "" : "s"} queued`
          : "On a GPU, ready for the next op",
      tone: "blue",
      live: true,
    };
  }

  return {
    label: "Ready",
    detail: "On a GPU, waiting for the first op",
    tone: "green",
    live: true,
  };
};

export interface TrainerMetricSeries {
  id: string;
  title: string;
  source: "op" | "logged";
  points: { x: number; y: number }[];
  format: (value: number) => string;
  smooth: boolean;
}

const metricNum = (value: number, digits = 4): string =>
  value !== 0 && Math.abs(value) < 1e-3
    ? formatSci(value)
    : Number(value.toFixed(digits)).toString();

const formatPctMetric = (value: number): string =>
  `${(value * 100).toFixed(1).replace(/\.0$/, "")}%`;

const LOGGED_KEY_ORDER = [
  "mean_reward",
  "mean_turns",
  "kl_policy_ref",
  "kl_policy_ref_v2",
  "groups_used",
  "groups_skipped",
];

const METRIC_ACRONYMS = new Set(["kl", "lr", "ppo", "grpo"]);

const metricTitle = (key: string): string =>
  key
    .split(/[._/]+/)
    .map((word, i) =>
      METRIC_ACRONYMS.has(word.toLowerCase())
        ? word.toUpperCase()
        : i === 0
          ? word.charAt(0).toUpperCase() + word.slice(1)
          : word,
    )
    .join(" ");

const pushPoint = (
  points: { x: number; y: number }[],
  x: number,
  y: number | null | undefined,
) => {
  if (y === null || y === undefined || !Number.isFinite(y)) return;

  const prev = points.at(-1)?.x;
  points.push({ x: prev !== undefined && x <= prev ? prev + 1 : x, y });
};

/** Op-derived series are keyed by optimizer step; ops before the first optim_step fall back to their order. */
export const trainerMetricSeries = (
  trainer: Pick<Trainer, "loggedMetrics">,
  ops: readonly TrainerOp[],
): TrainerMetricSeries[] => {
  const ordered = ops
    .filter((o) => o.status === "done")
    .sort(
      (a, b) =>
        (a.seq ?? Number.MAX_SAFE_INTEGER) -
          (b.seq ?? Number.MAX_SAFE_INTEGER) ||
        Date.parse(a.createdAt) - Date.parse(b.createdAt),
    );

  const series = {
    loss: [] as { x: number; y: number }[],
    gradNorm: [] as { x: number; y: number }[],
    lr: [] as { x: number; y: number }[],
    entropy: [] as { x: number; y: number }[],
    clipFraction: [] as { x: number; y: number }[],
    klSampleTrain: [] as { x: number; y: number }[],
    cost: [] as { x: number; y: number }[],
  };

  let step = 0;
  let cost = 0;

  ordered.forEach((op, index) => {
    const r = op.result;
    const x = step > 0 ? step : index + 1;

    if (r?.type === "optim_step") {
      step = r.step;
      if (!r.skipped) {
        pushPoint(series.gradNorm, step, r.gradNorm);
        pushPoint(series.lr, step, r.lr);
      }
    } else if (r?.type === "forward_backward") {
      pushPoint(series.loss, x, r.loss);
      pushPoint(series.entropy, x, r.metrics.entropy);
      pushPoint(series.clipFraction, x, r.metrics.clipFraction);
      pushPoint(series.klSampleTrain, x, r.metrics.klSampleTrain);
    }
  });

  // Spend accrues in time order across both lanes: sample-lane ops have no
  // seq, so ordering by seq would push all their spend to the end.
  let costStep = 0;
  ops
    .filter((o) => o.status === "done")
    .sort(
      (a, b) =>
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER),
    )
    .forEach((op, index) => {
      if (op.result?.type === "optim_step") costStep = op.result.step;
      if (Number.isFinite(op.usage.costUsd) && op.usage.costUsd > 0) {
        cost += op.usage.costUsd;
        pushPoint(series.cost, costStep > 0 ? costStep : index + 1, cost);
      }
    });

  const builtIn: TrainerMetricSeries[] = [
    {
      id: "loss",
      title: "Loss",
      source: "op",
      smooth: true,
      points: series.loss,
      format: (v) => metricNum(v),
    },
    {
      id: "grad_norm",
      title: "Grad norm",
      source: "op",
      smooth: true,
      points: series.gradNorm,
      format: (v) => metricNum(v, 3),
    },
    {
      id: "lr",
      title: "Learning rate",
      source: "op",
      smooth: false,
      points: series.lr,
      format: formatSci,
    },
    {
      id: "entropy",
      title: "Entropy",
      source: "op",
      smooth: true,
      points: series.entropy,
      format: (v) => metricNum(v, 3),
    },
    {
      id: "clip_fraction",
      title: "Clip fraction",
      source: "op",
      smooth: true,
      points: series.clipFraction,
      format: formatPctMetric,
    },
    {
      id: "kl_sample_train",
      title: "KL (sample → train)",
      source: "op",
      smooth: true,
      points: series.klSampleTrain,
      format: (v) => metricNum(v),
    },
    {
      id: "cost",
      title: "Cumulative cost",
      source: "op",
      smooth: false,
      points: series.cost,
      format: formatCost,
    },
  ];

  const logged = trainer.loggedMetrics ?? [];
  const keys = new Set<string>();

  for (const point of logged) {
    for (const [key, value] of Object.entries(point.metrics ?? {})) {
      if (typeof value === "number" && Number.isFinite(value)) keys.add(key);
    }
  }

  const rank = (key: string) => {
    const i = LOGGED_KEY_ORDER.indexOf(key);
    return i === -1 ? LOGGED_KEY_ORDER.length : i;
  };
  const loggedSeries = [...keys]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((key): TrainerMetricSeries => {
      const points: { x: number; y: number }[] = [];
      for (const point of logged) {
        pushPoint(points, point.step, point.metrics?.[key]);
      }
      return {
        id: `logged:${key}`,
        title: metricTitle(key),
        source: "logged",
        smooth: true,
        points,
        format: (v) => metricNum(v),
      };
    });

  return [...loggedSeries, ...builtIn].filter((s) => s.points.length > 0);
};

/** TensorBoard-style debiased exponential moving average. */
export const smoothValues = (values: readonly number[], weight = 0.7) => {
  let acc = 0;

  return values.map((value, i) => {
    acc = acc * weight + value * (1 - weight);
    return acc / (1 - weight ** (i + 1));
  });
};
