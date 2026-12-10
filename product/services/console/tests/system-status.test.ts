import { describe, expect, it } from "vitest";

import { parseSystemStatus } from "@/lib/system-status";

describe("system status", () => {
  it("reads the status page's overall indicator", () => {
    expect(
      parseSystemStatus({
        status: { indicator: "none", description: "All Systems Operational" },
      }),
    ).toEqual({ level: "ok", description: "All systems normal." });
    expect(
      parseSystemStatus({
        status: { indicator: "critical", description: "Major System Outage" },
      }),
    ).toEqual({ level: "major", description: "Major System Outage" });
    expect(
      parseSystemStatus({ status: { indicator: "minor" } })?.description,
    ).toBe("Some systems are affected.");
  });

  it("shows nothing it cannot read", () => {
    expect(parseSystemStatus({})).toBeUndefined();
    expect(parseSystemStatus(null)).toBeUndefined();
    expect(parseSystemStatus({ status: { indicator: "odd" } })).toBeUndefined();
  });
});
