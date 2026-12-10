import { describe, expect, it } from "vitest";

import { dailyTrainingUsageSeries, usageRange } from "@/lib/grad/usage";
import {
  RANGE_OPTIONS,
  dailyUsageSeries,
  usageDateRange,
} from "@/pages/usage-series";

describe("usageDateRange", () => {
  it("ends at the next UTC midnight and spans whole days", () => {
    expect(usageDateRange("7d", new Date("2026-09-23T15:30:00.000Z"))).toEqual({
      from: "2026-09-17T00:00:00.000Z",
      to: "2026-09-24T00:00:00.000Z",
    });
  });

  it("matches training usageRange UTC day bounds for every shared option", () => {
    const asOf = new Date("2026-11-27T23:59:59.000Z");

    for (const option of RANGE_OPTIONS) {
      const inference = usageDateRange(option.value, asOf);
      const training = usageRange(option.value, asOf);
      const lastDay = new Date(inference.to);
      lastDay.setUTCDate(lastDay.getUTCDate() - 1);

      expect(training).toEqual({
        from: inference.from.slice(0, 10),
        to: lastDay.toISOString().slice(0, 10),
      });
    }
  });
});

describe("dailyUsageSeries", () => {
  it("fills every day of the range and converts nano-USD to USD", () => {
    const series = dailyUsageSeries(
      [
        {
          date: "2026-09-22",
          charge: "2500000000",
          generation_count: "4",
          input_tokens: "100",
          output_tokens: "50",
        },
      ],
      { from: "2026-09-21T00:00:00.000Z", to: "2026-09-24T00:00:00.000Z" },
    );

    expect(series).toEqual([
      { date: "2026-09-21", cost: 0, requests: 0, tokens: 0 },
      { date: "2026-09-22", cost: 2.5, requests: 4, tokens: 150 },
      { date: "2026-09-23", cost: 0, requests: 0, tokens: 0 },
    ]);
  });
});

describe("dailyTrainingUsageSeries", () => {
  it("zero-fills missing days across an ISO [from, to) summary window", () => {
    const series = dailyTrainingUsageSeries(
      [{ key: "2026-09-22", costUsd: 1.5, tokens: 3_000_000 }],
      { from: "2026-09-21T00:00:00.000Z", to: "2026-09-24T00:00:00.000Z" },
    );

    expect(series).toEqual([
      { date: "2026-09-21", cost: 0, tokens: 0 },
      { date: "2026-09-22", cost: 1.5, tokens: 3_000_000 },
      { date: "2026-09-23", cost: 0, tokens: 0 },
    ]);
  });

  it("falls back to an inclusive date range when summary bounds are invalid", () => {
    const series = dailyTrainingUsageSeries(
      [],
      { from: "", to: "" },
      { from: "2026-09-21", to: "2026-09-23" },
    );

    expect(series).toEqual([
      { date: "2026-09-21", cost: 0, tokens: 0 },
      { date: "2026-09-22", cost: 0, tokens: 0 },
      { date: "2026-09-23", cost: 0, tokens: 0 },
    ]);
  });
});
