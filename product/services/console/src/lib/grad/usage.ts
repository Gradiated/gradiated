import type { models } from "@gradiated/grad";

import type { Option } from "@/components/option-select";
import { RANGE_DAYS, type RangeKey } from "@/lib/usage-range";

export type UsageRangeKey = RangeKey;

export const USAGE_GROUP_OPTIONS = [
  { value: "day", label: "By day" },
  { value: "week", label: "By week" },
  { value: "model", label: "By model" },
  { value: "recipe", label: "By recipe" },
  { value: "kind", label: "By kind" },
] as const satisfies readonly Option<string>[];

export type UsageGroupBy = (typeof USAGE_GROUP_OPTIONS)[number]["value"];

export const isTimeGroup = (groupBy: models.UsageGroupBy) =>
  groupBy === "day" || groupBy === "week";

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

// `to` is a UTC date, which the API reads as covering that whole day.
// Training intentionally uses the same rolling 7d/30d/90d windows as Inference
// rather than a separate calendar month-to-date range.
export const usageRange = (key: UsageRangeKey, now: Date) => {
  const to = isoDay(now);

  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - (RANGE_DAYS[key] - 1));

  return { from: isoDay(from), to };
};

export type UsageKind = models.UsageKind;
export type UsageSummary = models.UsageSummary;

export interface TrainingUsagePoint {
  date: string;
  cost: number;
  tokens: number;
}

const MAX_SERIES_DAYS = 400;

// UsageSummary returns [from, to) ISO timestamps (exclusive `to`); date-only bounds are inclusive.
const parseDailyBounds = (bounds: {
  from: string;
  to: string;
}): { start: Date; end: Date } | null => {
  const isIsoWindow = bounds.from.includes("T") && bounds.to.includes("T");
  const start = new Date(
    isIsoWindow ? bounds.from : `${bounds.from}T00:00:00Z`,
  );
  const end = new Date(isIsoWindow ? bounds.to : `${bounds.to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;

  start.setUTCHours(0, 0, 0, 0);
  if (!isIsoWindow) {
    end.setUTCHours(0, 0, 0, 0);
    end.setUTCDate(end.getUTCDate() + 1);
  }
  if (start >= end) return null;

  return { start, end };
};

export const dailyTrainingUsageSeries = (
  groups: readonly Pick<
    UsageSummary["groups"][number],
    "key" | "costUsd" | "tokens"
  >[],
  bounds: { from: string; to: string },
  fallbackRange?: { from: string; to: string },
): TrainingUsagePoint[] => {
  const parsed =
    parseDailyBounds(bounds) ??
    (fallbackRange ? parseDailyBounds(fallbackRange) : null);
  if (!parsed) return [];

  const byDay = new Map<string, { cost: number; tokens: number }>();
  for (const group of groups) {
    if (!group.key) continue;

    const key = group.key.slice(0, 10);
    const existing = byDay.get(key);
    if (existing) {
      existing.cost += group.costUsd;
      existing.tokens += group.tokens;
    } else {
      byDay.set(key, { cost: group.costUsd, tokens: group.tokens });
    }
  }

  const series: TrainingUsagePoint[] = [];
  for (
    const day = new Date(parsed.start);
    day < parsed.end && series.length < MAX_SERIES_DAYS;
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const date = isoDay(day);
    const point = byDay.get(date);
    series.push({
      date,
      cost: point?.cost ?? 0,
      tokens: point?.tokens ?? 0,
    });
  }

  return series;
};

export const USAGE_KIND_LABEL: Record<UsageKind, string> = {
  training: "Training",
  trainer: "Interactive",
  eval: "Evals",
  scoring: "Scoring",
  labeling: "Labeling",
  teacher: "Teacher answers",
};

export const isTrainingUsageKind = (kind: string): boolean =>
  kind === "training" || kind === "trainer";

// Accepts camelCase SDK summaries and raw snake_case wire payloads.
export const sampledTokensOf = (summary: {
  tokens: number;
  sampledTokens?: number;
  sampled_tokens?: number;
}): number => {
  const value = summary.sampledTokens ?? summary.sampled_tokens;

  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
};
