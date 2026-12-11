import { formatCount, formatSci } from "@/lib/grad/format";
import { INTERRUPTION_LABEL, PHASE_LABEL, type Tone } from "@/lib/grad/labels";
import type { TrainerMetricSeries } from "@/lib/grad/trainers";
import type { Run, RunEvent, RunPhase } from "@/lib/grad/types";

export const MAX_CHART_POINTS = 400;

export const MAX_STORED_METRICS = 4_000;

const hasEval = (event: RunEvent) =>
  event.type === "metric" &&
  (typeof event.metric?.evalLoss === "number" ||
    Object.keys(event.metric?.evalMetrics ?? {}).length > 0);

// A long run's stream would otherwise grow without bound in memory. Past the
// cap, every other training-loss point goes; eval points and the newest
// point stay. Charts draw at most MAX_CHART_POINTS anyway.
const thinMetrics = (events: RunEvent[], max: number) => {
  const metrics = events.filter((event) => event.type === "metric").length;
  if (metrics <= max) return events;

  let index = 0;

  return events.filter((event) => {
    if (event.type !== "metric") return true;
    index += 1;

    return index % 2 === 0 || index === metrics || hasEval(event);
  });
};

// `completed` repeats the last stored seq, so it is kept apart from the
// sequence. A resumed run continues the sequence past it, which drops it.
export const mergeRunEvents = (
  current: readonly RunEvent[],
  incoming: readonly RunEvent[],
  maxMetrics = MAX_STORED_METRICS,
): RunEvent[] => {
  const bySeq = new Map<number, RunEvent>();
  let completed: RunEvent | undefined;

  for (const event of [...current, ...incoming]) {
    if (event.type === "completed") completed = event;
    else bySeq.set(event.seq, event);
  }

  const ordered = thinMetrics(
    [...bySeq.values()].sort((a, b) => a.seq - b.seq),
    maxMetrics,
  );
  const last = ordered.at(-1)?.seq ?? 0;

  return completed && completed.seq >= last ? [...ordered, completed] : ordered;
};

export const lastEventSeq = (events: readonly RunEvent[]) =>
  events.reduce(
    (last, event) =>
      event.type === "completed" ? last : Math.max(last, event.seq),
    0,
  );

export const isRunFinished = (events: readonly RunEvent[]) =>
  events.at(-1)?.type === "completed";

export interface LossPoint {
  step: number;
  loss: number;
  evalLoss?: number;
}

export interface EvalPoint {
  step: number;
  values: Record<string, number>;
}

const metricPoints = (events: readonly RunEvent[]) => {
  const byStep = new Map<
    number,
    NonNullable<Extract<RunEvent, { type: "metric" }>["metric"]>
  >();

  // A resumed attempt restarts from its checkpoint: the earlier attempt's
  // steps after it were rolled back, so they go.
  const rollBack = (after: number) => {
    for (const step of byStep.keys()) {
      if (step > after) byStep.delete(step);
    }
  };

  let attempt = 0;
  for (const event of events) {
    if (event.type === "attempt" && event.event === "started") {
      if (event.attempt > attempt) {
        rollBack(event.resumeStep ?? 0);
        attempt = event.attempt;
      }
      continue;
    }
    if (event.type !== "metric" || !event.metric) continue;

    const metric = event.metric;
    if (metric.attempt > attempt) {
      rollBack(metric.step - 1);
      attempt = metric.attempt;
    }
    byStep.set(metric.step, metric);
  }

  return [...byStep.values()].sort((a, b) => a.step - b.step);
};

export const downsample = <T extends { step: number }>(
  points: readonly T[],
  keep: (point: T) => boolean,
  maxPoints = MAX_CHART_POINTS,
): T[] => {
  if (points.length <= maxPoints) return [...points];

  const stride = Math.ceil(points.length / maxPoints);

  return points.filter(
    (point, index) =>
      index % stride === 0 || index === points.length - 1 || keep(point),
  );
};

export const lossSeries = (
  events: readonly RunEvent[],
  maxPoints = MAX_CHART_POINTS,
): LossPoint[] =>
  downsample(
    metricPoints(events).map((metric) => ({
      step: metric.step,
      loss: metric.loss,
      ...(typeof metric.evalLoss === "number"
        ? { evalLoss: metric.evalLoss }
        : {}),
    })),
    (point) => point.evalLoss !== undefined,
    maxPoints,
  );

const metricNumber = (
  metric: ReturnType<typeof metricPoints>[number],
  ...keys: string[]
) => {
  for (const key of keys) {
    const value = metric[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }

  return null;
};

const formatShare = (value: number) =>
  `${(value * 100).toFixed(1).replace(/\.0$/, "")}%`;

const STEP_SERIES: {
  id: string;
  title: string;
  keys: string[];
  format: (value: number) => string;
  smooth: boolean;
}[] = [
  {
    id: "lr",
    title: "Learning rate",
    keys: ["lr"],
    format: formatSci,
    smooth: false,
  },
  {
    id: "grad_norm",
    title: "Grad norm",
    keys: ["gradNorm", "grad_norm"],
    format: (value) => Number(value.toFixed(3)).toString(),
    smooth: true,
  },
  {
    id: "token_accuracy",
    title: "Train token accuracy",
    keys: ["tokenAccuracy", "token_accuracy"],
    format: formatShare,
    smooth: true,
  },
  {
    id: "tokens_per_sec",
    title: "Throughput (tokens/s)",
    keys: ["tokensPerSec", "tokens_per_sec"],
    format: (value) => formatCount(Math.round(value)),
    smooth: true,
  },
];

export const stepMetricSeries = (
  events: readonly RunEvent[],
  maxPoints = MAX_CHART_POINTS,
): TrainerMetricSeries[] => {
  const metrics = metricPoints(events);

  return STEP_SERIES.flatMap((spec) => {
    const points = metrics.flatMap((metric) => {
      const y = metricNumber(metric, ...spec.keys);
      return y === null ? [] : [{ step: metric.step, y }];
    });
    if (points.length < 2) return [];

    return [
      {
        id: spec.id,
        title: spec.title,
        source: "op" as const,
        points: downsample(points, () => false, maxPoints).map((point) => ({
          x: point.step,
          y: point.y,
        })),
        format: spec.format,
        smooth: spec.smooth,
      },
    ];
  });
};

export const recordedLossSeries = (
  points: LossPoint[],
  latest: Run["latestMetric"],
): LossPoint[] => {
  if (points.length || !latest || !Number.isFinite(latest.loss)) return points;

  return [
    {
      step: latest.step,
      loss: latest.loss,
      ...(typeof latest.evalLoss === "number"
        ? { evalLoss: latest.evalLoss }
        : {}),
    },
  ];
};

export const evalSeries = (events: readonly RunEvent[]): EvalPoint[] =>
  metricPoints(events).flatMap((metric) => {
    const values = Object.fromEntries(
      Object.entries(metric.evalMetrics ?? {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );

    return Object.keys(values).length ? [{ step: metric.step, values }] : [];
  });

export const evalMetricNames = (points: readonly EvalPoint[]) => [
  ...new Set(points.flatMap((point) => Object.keys(point.values))),
];

export interface TimelineEntry {
  seq: number;
  at: string;
  attempt: number;
  title: string;
  detail?: string;
  tone: Tone;
}

// Phases that repeat during training are summarised by the step counter, not listed.
// Most GPU names already state their memory ("NVIDIA H100 80GB").
const gpuLabel = (gpu: { name: string; memoryGb: number }) =>
  gpu.name.replace(/\s+/g, "").includes(`${gpu.memoryGb}GB`)
    ? gpu.name
    : `${gpu.name} ${gpu.memoryGb} GB`;

const REPEATING_PHASES: ReadonlySet<RunPhase> = new Set([
  "evaluating",
  "checkpointing",
]);

const stepLabel = (step: number) => `step ${step.toLocaleString("en-US")}`;

export const runTimeline = (events: readonly RunEvent[]): TimelineEntry[] => {
  const entries: TimelineEntry[] = [];
  let lastPhase: { attempt: number; phase: RunPhase } | undefined;

  for (const event of events) {
    const base = {
      seq: event.seq,
      at: event.timestamp,
      attempt: event.attempt,
    };

    if (event.type === "phase") {
      if (REPEATING_PHASES.has(event.phase)) continue;
      if (
        lastPhase?.attempt === event.attempt &&
        lastPhase.phase === event.phase
      )
        continue;

      lastPhase = { attempt: event.attempt, phase: event.phase };
      const stopping = event.phase === "stopping";
      entries.push({
        ...base,
        title: PHASE_LABEL[event.phase],
        ...(event.gpu
          ? { detail: gpuLabel(event.gpu) }
          : stopping && event.message
            ? { detail: event.message }
            : event.phase === "training" && event.step > 0
              ? { detail: `From ${stepLabel(event.step)}` }
              : {}),
        tone:
          event.phase === "waiting_for_compute" || stopping
            ? "warning"
            : "neutral",
      });
    }

    if (event.type === "attempt") {
      lastPhase = undefined;

      if (event.event === "started") {
        entries.push({
          ...base,
          title: `Attempt ${event.attempt} started`,
          detail:
            event.resumeStep === null
              ? "From the beginning"
              : `Resumed from the checkpoint at ${stepLabel(event.resumeStep)}`,
          tone: "active",
        });
      } else if (event.event === "interrupted") {
        const reason = event.reason
          ? INTERRUPTION_LABEL[event.reason]
          : "Interrupted";
        const at = event.step === null ? "" : ` at ${stepLabel(event.step)}`;

        entries.push({
          ...base,
          title: `${reason}${at}`,
          detail:
            event.resumeStep === null
              ? "The next attempt starts from the beginning."
              : `The next attempt resumes from ${stepLabel(event.resumeStep)}.`,
          tone: "warning",
        });
      } else {
        entries.push({
          ...base,
          title: "No attempts left",
          detail: `Stopped after ${event.maxAttempts} attempts without a result.`,
          tone: "danger",
        });
      }
    }

    if (event.type === "warning") {
      entries.push({
        ...base,
        title: "Warning",
        detail: event.message,
        tone: "warning",
      });
    }

    if (event.type === "completed") {
      entries.push({
        ...base,
        title:
          event.status === "completed"
            ? "Run completed"
            : event.status === "failed"
              ? "Run failed"
              : event.status === "cancelled"
                ? "Run cancelled"
                : "Run stopped",
        tone:
          event.status === "completed"
            ? "success"
            : event.status === "failed"
              ? "danger"
              : "neutral",
      });
    }
  }

  return entries;
};
