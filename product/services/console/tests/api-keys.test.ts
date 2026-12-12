import { describe, expect, it } from "vitest";

import {
  CreateApiKeySchema,
  apiKeyExpiresAt,
  apiKeyExpiryChoiceExpiresAt,
  apiKeyPresetExpiry,
  apiKeyStatus,
  firstSelectableExpiry,
} from "@/pages/api-key-status";

const NOW = new Date("2026-09-23T12:00:00.000Z");
const PAST = "2026-09-22T12:00:00.000Z";
const FUTURE = "2026-09-24T12:00:00.000Z";

describe("apiKeyStatus", () => {
  it.each([
    [{ expires_at: null, revoked_at: null }, "active"],
    [{ expires_at: FUTURE, revoked_at: null }, "active"],
    [{ expires_at: PAST, revoked_at: null }, "expired"],
    [{ expires_at: null, revoked_at: PAST }, "revoked"],
    [{ expires_at: PAST, revoked_at: PAST }, "revoked"],
  ] as const)("classifies %o as %s", (apiKey, expected) => {
    expect(apiKeyStatus(apiKey, NOW)).toBe(expected);
  });

  it("treats a key at exactly its expiry as expired", () => {
    expect(
      apiKeyStatus({ expires_at: NOW.toISOString(), revoked_at: null }, NOW),
    ).toBe("expired");
  });
});

describe("apiKeyExpiresAt", () => {
  it("ends the selected local calendar day at the end of that UTC day", () => {
    expect(apiKeyExpiresAt(new Date(2026, 9, 1))).toBe(
      "2026-10-01T23:59:59.999Z",
    );
  });
});

describe("firstSelectableExpiry", () => {
  it("returns the next local midnight", () => {
    expect(firstSelectableExpiry(new Date(2026, 8, 30, 15, 45))).toEqual(
      new Date(2026, 9, 1),
    );
  });
});

describe("apiKeyPresetExpiry", () => {
  const now = new Date(2026, 7, 31, 15, 45);

  // Spans the autumn clock change in most time zones that have one.
  it.each([
    ["1d", "2026-10-25T12:00:00.000Z"],
    ["7d", "2026-10-31T12:00:00.000Z"],
    ["30d", "2026-11-23T12:00:00.000Z"],
    ["90d", "2027-01-22T12:00:00.000Z"],
  ] as const)("adds exact 24-hour days for %s", (choice, expected) => {
    const start = new Date("2026-10-24T12:00:00.000Z");

    expect(apiKeyPresetExpiry(choice, start)?.toISOString()).toBe(expected);
  });

  it.each([
    ["6m", new Date(2027, 1, 28, 15, 45)],
    ["1y", new Date(2027, 7, 31, 15, 45)],
  ] as const)("adds calendar time for %s", (choice, expected) => {
    expect(apiKeyPresetExpiry(choice, now)).toEqual(expected);
  });

  it.each(["never", "custom"] as const)("has no preset for %s", (choice) => {
    expect(apiKeyPresetExpiry(choice, now)).toBeUndefined();
  });
});

describe("apiKeyExpiryChoiceExpiresAt", () => {
  const now = new Date("2026-09-01T06:59:00.000Z");
  const custom = new Date(2027, 2, 14);

  it("keeps the full preset duration whatever the time of day", () => {
    expect(apiKeyExpiryChoiceExpiresAt("1d", custom, now)).toBe(
      "2026-09-02T06:59:00.000Z",
    );
  });

  it("sends no expiry for a key that never expires", () => {
    expect(apiKeyExpiryChoiceExpiresAt("never", custom, now)).toBeNull();
  });

  it("ends a custom expiry at the end of the picked day", () => {
    expect(apiKeyExpiryChoiceExpiresAt("custom", custom, now)).toBe(
      "2027-03-14T23:59:59.999Z",
    );
    expect(apiKeyExpiryChoiceExpiresAt("custom", undefined, now)).toBeNull();
  });
});

describe("CreateApiKeySchema", () => {
  const messages = (values: unknown) =>
    CreateApiKeySchema.safeParse(values).error?.issues.map(
      (issue) => issue.message,
    ) ?? [];

  it.each(["1d", "6m", "never"] as const)("accepts the %s choice", (expiry) => {
    expect(messages({ name: "Production", expiry })).toEqual([]);
  });

  it("reports a missing custom day together with a missing name", () => {
    expect(messages({ name: " ", expiry: "custom" })).toEqual([
      "Enter a name.",
      "Pick an expiry date.",
    ]);
  });

  it("rejects a custom day that is no longer in the future", () => {
    expect(
      messages({ name: "Production", expiry: "custom", customDay: new Date() }),
    ).toEqual(["Pick a date in the future."]);
  });

  it("accepts a custom day from tomorrow on", () => {
    expect(
      messages({
        name: "Production",
        expiry: "custom",
        customDay: firstSelectableExpiry(new Date()),
      }),
    ).toEqual([]);
  });

  it("ignores a stale custom day when a preset is chosen", () => {
    expect(
      messages({ name: "Production", expiry: "30d", customDay: new Date(0) }),
    ).toEqual([]);
  });
});
