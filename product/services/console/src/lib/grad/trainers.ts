import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatTokens,
} from "@/lib/grad/format";
import type {
  Trainer,
  TrainerOp,
  TrainerUtilization,
} from "@/lib/grad/trainer-types";

/** Bounds for checkpoint TTLs (5 min to 90 days) and user metadata size (16 KiB). */
export const MIN_CHECKPOINT_TTL_S = 300;
export const MAX_CHECKPOINT_TTL_S = 7_776_000;
export const MAX_CHECKPOINT_METADATA_BYTES = 16 * 1024;

export const TRAINER_STATUS_NOTE: Record<string, string> = {
  queued: "Waiting for a GPU",
  loading: "Loading the base",
  ready: "On a GPU",
  parked: "Idle, no GPU held",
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
  u: TrainerUtilization | null | undefined,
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
        : `loss ${formatNum(r.loss)}`;
    case "optim_step": {
      if (r.skipped)
        return `step ${formatCount(r.step)} · skipped (no gradients)`;
      const parts = [
        `step ${formatCount(r.step)}`,
        `grad_norm ${formatNum(r.gradNorm)}`,
      ];
      if (r.lr !== undefined) parts.push(`lr ${formatNum(r.lr)}`);
      return parts.join(" · ");
    }
    case "sample": {
      const count = r.results.reduce((n, p) => n + p.samples.length, 0);
      return `${formatCount(count)} sample${count === 1 ? "" : "s"}`;
    }
    case "save_state": {
      const parts = [`checkpoint ${r.checkpoint.id}`];
      if (r.checkpoint.expiresAt) {
        parts.push(`expires ${formatDateTime(r.checkpoint.expiresAt)}`);
      }
      const metaCount = r.checkpoint.metadata
        ? Object.keys(r.checkpoint.metadata).length
        : 0;
      if (metaCount > 0) {
        parts.push(
          `${formatCount(metaCount)} metadata key${metaCount === 1 ? "" : "s"}`,
        );
      }
      return parts.join(" · ");
    }
    case "export":
      return `artifact ${r.artifact.name}@${r.artifact.version}`;
    case "render":
      return `${formatCount(r.data.length)} rendered`;
    case "snapshot":
      return `snapshot @${formatCount(r.snapshot.seq)} · step ${formatCount(r.snapshot.step)}`;
    default:
      return "—";
  }
};

export const trainerStatusNote = (
  t: Pick<Trainer, "status" | "closing" | "pendingOps" | "sampleQueue">,
): string | null => {
  const samples = sampleQueueDepth(t);
  if (t.closing && !isEndedTrainer(t)) return "Closing";
  if (t.pendingOps > 0 && samples > 0) {
    return `${formatCount(t.pendingOps)} pending · ${formatCount(samples)} sample`;
  }
  if (t.pendingOps > 0) return `${formatCount(t.pendingOps)} pending`;
  if (samples > 0) return `${formatCount(samples)} sample`;
  return TRAINER_STATUS_NOTE[t.status] ?? null;
};

const utf8ByteLength = (text: string): number =>
  new TextEncoder().encode(text).length;

export const validateMetadataJson = (
  raw: string,
):
  | { ok: true; value: Record<string, unknown>; sizeBytes: number }
  | { ok: false; error: string; sizeBytes: number } => {
  const trimmed = raw.trim();
  const text = trimmed || "{}";
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      error: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      sizeBytes: utf8ByteLength(text),
    };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'Metadata must be a JSON object (e.g. {"tag": "best"}).',
      sizeBytes: utf8ByteLength(text),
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
