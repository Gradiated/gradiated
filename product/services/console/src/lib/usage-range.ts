import type { Option } from "@/components/option-select";

// Both Inference and Training usage intentionally share rolling UTC day windows
// (no calendar month-to-date option).
export const RANGE_OPTIONS = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
] as const satisfies readonly Option<string>[];

export type RangeKey = (typeof RANGE_OPTIONS)[number]["value"];

export const RANGE_DAYS: Record<RangeKey, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};
