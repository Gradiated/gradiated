import { addDays, addMonths, addYears } from "date-fns";

import type { ApiKey } from "@/api/queries";
import type { Option } from "@/components/option-select";

export type ApiKeyStatus = "active" | "expired" | "revoked";

export const apiKeyStatus = (
  apiKey: Pick<ApiKey, "expires_at" | "revoked_at">,
  now: Date,
): ApiKeyStatus => {
  if (apiKey.revoked_at) return "revoked";

  const expired =
    apiKey.expires_at !== null &&
    new Date(apiKey.expires_at).getTime() <= now.getTime();

  return expired ? "expired" : "active";
};

export const apiKeyExpiresAt = (day: Date): string =>
  new Date(
    Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999),
  ).toISOString();

export const firstSelectableExpiry = (now: Date): Date => {
  const tomorrow = new Date(now);
  tomorrow.setHours(0, 0, 0, 0);
  tomorrow.setDate(tomorrow.getDate() + 1);

  return tomorrow;
};

export type ApiKeyExpiryChoice =
  "1d" | "7d" | "30d" | "90d" | "6m" | "1y" | "never" | "custom";

export const API_KEY_EXPIRY_OPTIONS: readonly Option<ApiKeyExpiryChoice>[] = [
  { value: "1d", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "6m", label: "6 months" },
  { value: "1y", label: "1 year" },
  { value: "never", label: "Never expires" },
  { value: "custom", label: "Custom date" },
];

const PRESET_EXPIRY: Record<
  Exclude<ApiKeyExpiryChoice, "never" | "custom">,
  (now: Date) => Date
> = {
  "1d": (now) => addDays(now, 1),
  "7d": (now) => addDays(now, 7),
  "30d": (now) => addDays(now, 30),
  "90d": (now) => addDays(now, 90),
  "6m": (now) => addMonths(now, 6),
  "1y": (now) => addYears(now, 1),
};

// The local calendar day the key expires on, or undefined for no expiry.
export const apiKeyExpiryDay = (
  choice: ApiKeyExpiryChoice,
  customDay: Date | undefined,
  now: Date,
): Date | undefined => {
  if (choice === "never") return undefined;
  if (choice === "custom") return customDay;

  return PRESET_EXPIRY[choice](now);
};
