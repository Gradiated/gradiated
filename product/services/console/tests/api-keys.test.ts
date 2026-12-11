import { describe, expect, it } from "vitest";

import {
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

  it.each([
    ["1d", new Date(2026, 8, 1, 15, 45)],
    ["7d", new Date(2026, 8, 7, 15, 45)],
    ["30d", new Date(2026, 8, 30, 15, 45)],
    ["90d", new Date(2026, 10, 29, 15, 45)],
    ["6m", new Date(2027, 1, 28, 15, 45)],
    ["1y", new Date(2027, 7, 31, 15, 45)],
  ] as const)("adds the %s preset to now", (choice, expected) => {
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
