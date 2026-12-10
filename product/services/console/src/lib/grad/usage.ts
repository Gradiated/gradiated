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
