import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  TrainerActivityBar,
  TrainerMetricCharts,
} from "@/components/training/trainer-charts";
import { formatSci } from "@/lib/grad/format";
import {
  smoothValues,
  trainerActivity,
  trainerMetricSeries,
} from "@/lib/grad/trainers";
import {
  pausedTrainer,
  readyTrainer,
  sampleTrainer,
  trainerHistoryOps,
  trainerOps,
} from "@/stories/grad-fixtures";

const allOps = [...trainerOps, ...trainerHistoryOps];

describe("formatSci", () => {
  it.each([
    [0.0002, "2e-4"],
    [0.00005, "5e-5"],
    [0.00015, "1.5e-4"],
    [1e-6, "1e-6"],
    [0, "0"],
    [Number.NaN, "—"],
  ])("formats %d as %s", (value, expected) => {
    expect(formatSci(value)).toBe(expected);
  });
});

describe("trainerMetricSeries", () => {
  it("keys op metrics by optimizer step and puts logged metrics first", () => {
    const series = trainerMetricSeries(readyTrainer, allOps);
    const ids = series.map((s) => s.id);

    expect(ids.slice(0, 2)).toEqual([
      "logged:mean_reward",
      "logged:kl_policy_ref",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "loss",
        "grad_norm",
        "lr",
        "entropy",
        "clip_fraction",
        "kl_sample_train",
        "cost",
      ]),
    );

    const gradNorm = series.find((s) => s.id === "grad_norm")!;
    expect(gradNorm.points.map((p) => p.x)).toEqual(
      Array.from({ length: 47 }, (_, i) => i + 1),
    );

    const loss = series.find((s) => s.id === "loss")!;
    expect(loss.points[0]?.x).toBe(1);
    expect(loss.points.at(-1)?.x).toBe(48);
    expect(loss.points.at(-1)?.y).toBe(0.412);
  });

  it("formats the learning rate in scientific notation", () => {
    const lr = trainerMetricSeries(readyTrainer, allOps).find(
      (s) => s.id === "lr",
    )!;

    expect(lr.format(lr.points.at(-1)!.y)).toBe("5e-5");
    expect(lr.smooth).toBe(false);
  });

  it("titles logged metrics with acronyms kept upper case", () => {
    const titles = trainerMetricSeries(readyTrainer, []).map((s) => s.title);

    expect(titles).toEqual(["Mean reward", "KL policy ref"]);
  });

  it("accumulates cost and skips ops that are not done", () => {
    const queued = {
      ...trainerOps[1]!,
      id: "op_queued",
      status: "queued" as const,
    };
    const cost = trainerMetricSeries(pausedTrainer, [...allOps, queued]).find(
      (s) => s.id === "cost",
    )!;

    expect(cost.points.at(-1)?.y).toBeCloseTo(47 * 0.032 + 0.0013 + 0.032);
  });

  it("returns nothing without completed ops or logged metrics", () => {
    expect(trainerMetricSeries(pausedTrainer, [])).toEqual([]);
  });
});

describe("smoothValues", () => {
  it("is debiased so the first point keeps its value", () => {
    const smoothed = smoothValues([10, 10, 10]);

    expect(smoothed[0]).toBeCloseTo(10);
    expect(smoothed[2]).toBeCloseTo(10);
  });
});

describe("trainerActivity", () => {
  it("prefers sampling when the sample queue has work", () => {
    expect(trainerActivity(readyTrainer).label).toBe(
      "Sampling · 2 running, 3 queued",
    );
  });

  it("reports training with step progress when only train ops are pending", () => {
    const activity = trainerActivity({
      ...readyTrainer,
      sampleQueue: { queued: 0, running: 0 },
    });

    expect(activity.label).toBe("Training · step 48 / 200");
    expect(activity.detail).toBe("2 train ops queued");
  });

  it("marks paused and closed sessions as not live", () => {
    expect(trainerActivity(pausedTrainer)).toMatchObject({
      label: "Paused",
      live: false,
    });
    expect(trainerActivity(sampleTrainer)).toMatchObject({
      label: "Closed",
      live: false,
    });
  });
});

describe("trainer chart views", () => {
  it("renders the activity bar", () => {
    const html = renderToStaticMarkup(
      createElement(TrainerActivityBar, { trainer: readyTrainer, ops: allOps }),
    );

    expect(html).toContain("Sampling · 2 running, 3 queued");
  });

  it("renders a card per metric with its latest value", () => {
    const html = renderToStaticMarkup(
      createElement(TrainerMetricCharts, {
        trainer: readyTrainer,
        ops: allOps,
      }),
    );

    expect(html).toContain("Mean reward");
    expect(html).toContain("Learning rate");
    expect(html).toContain("5e-5");
    expect(html).toContain("logged");
  });

  it("renders an empty metrics state", () => {
    expect(
      renderToStaticMarkup(
        createElement(TrainerMetricCharts, { trainer: pausedTrainer, ops: [] }),
      ),
    ).toContain("No completed training ops yet.");
  });
});

describe("cumulative cost across lanes", () => {
  it("adds sample-lane spend at the step it happened, not after training", () => {
    const op = (
      id: string,
      createdAt: string,
      patch: Record<string, unknown>,
    ) =>
      ({
        id,
        status: "done",
        seq: null,
        createdAt,
        usage: { costUsd: 0 },
        result: null,
        ...patch,
      }) as unknown as (typeof allOps)[number];
    const ops = [
      op("t1", "2026-12-02T10:00:00Z", {
        seq: 1,
        result: { type: "optim_step", step: 1, skipped: false },
        usage: { costUsd: 1 },
      }),
      // Sampled between the two optimizer steps; sample-lane ops have no seq.
      op("s1", "2026-12-02T10:01:00Z", { usage: { costUsd: 0.5 } }),
      op("t2", "2026-12-02T10:02:00Z", {
        seq: 2,
        result: { type: "optim_step", step: 2, skipped: false },
        usage: { costUsd: 1 },
      }),
    ];
    const cost = trainerMetricSeries({ loggedMetrics: [] }, ops).find(
      (s) => s.id === "cost",
    )!;
    expect(cost.points).toEqual([
      { x: 1, y: 1 },
      { x: 2, y: 1.5 },
      { x: 3, y: 2.5 },
    ]);
  });
});
