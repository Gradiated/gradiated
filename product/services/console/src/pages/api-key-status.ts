import { addMonths, addYears } from "date-fns";
import { z } from "zod";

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

type ApiKeyExpiryPreset = Exclude<ApiKeyExpiryChoice, "never" | "custom">;

// Fixed 24-hour days, so a clock change does not shorten the key's life.
const addElapsedDays = (now: Date, days: number): Date =>
  new Date(now.getTime() + days * 86_400_000);

const PRESET_EXPIRY: Record<ApiKeyExpiryPreset, (now: Date) => Date> = {
  "1d": (now) => addElapsedDays(now, 1),
  "7d": (now) => addElapsedDays(now, 7),
  "30d": (now) => addElapsedDays(now, 30),
  "90d": (now) => addElapsedDays(now, 90),
  "6m": (now) => addMonths(now, 6),
  "1y": (now) => addYears(now, 1),
};

// The instant a preset expires: elapsed days, or calendar months and years.
export const apiKeyPresetExpiry = (
  choice: ApiKeyExpiryChoice,
  now: Date,
): Date | undefined =>
  choice === "never" || choice === "custom"
    ? undefined
    : PRESET_EXPIRY[choice](now);

export const apiKeyExpiryChoiceExpiresAt = (
  choice: ApiKeyExpiryChoice,
  customDay: Date | undefined,
  now: Date,
): string | null => {
  if (choice === "custom") return customDay ? apiKeyExpiresAt(customDay) : null;

  return apiKeyPresetExpiry(choice, now)?.toISOString() ?? null;
};

const CreateApiKeyFields = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(200),
  expiry: z.enum(API_KEY_EXPIRY_OPTIONS.map((option) => option.value)),
  customDay: z.date().optional(),
});

// Runs the custom-day checks even when the name is invalid.
const expiryFieldsValid = ({ value }: { value: unknown }): boolean =>
  CreateApiKeyFields.pick({ expiry: true, customDay: true }).safeParse(value)
    .success;

export const CreateApiKeySchema = CreateApiKeyFields.refine(
  (values) => values.expiry !== "custom" || values.customDay !== undefined,
  {
    path: ["customDay"],
    message: "Pick an expiry date.",
    when: expiryFieldsValid,
  },
).refine(
  (values) =>
    values.expiry !== "custom" ||
    values.customDay === undefined ||
    values.customDay >= firstSelectableExpiry(new Date()),
  {
    path: ["customDay"],
    message: "Pick a date in the future.",
    when: expiryFieldsValid,
  },
);
