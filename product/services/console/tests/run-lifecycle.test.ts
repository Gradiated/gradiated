import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ModelRunView } from "@/components/training/model-run-view";
import { RunProgress } from "@/components/training/run-progress";
import {
  isRunStopping,
  resumeTrainingRun,
  runRefetchInterval,
} from "@/lib/grad/run-lifecycle";
import type { Run } from "@/lib/grad/types";
import { completedRun } from "@/stories/grad-fixtures";

vi.mock("@/hooks/use-grad", () => ({ useRunExamples: vi.fn() }));

const cancelled: Run = { ...completedRun, status: "cancelled", phase: null };
const stopping: Run = { ...cancelled, phase: "stopping", finishedAt: null };

const conflict = (code: string) =>
  Object.assign(new Error(code), { code, status: 409 });

describe("cancelled training runs", () => {
  it("keeps polling and explains cleanup until a cancelled run has settled", () => {
    expect(isRunStopping(stopping)).toBe(true);
    expect(isRunStopping({ ...stopping, phase: null })).toBe(true);
    expect(runRefetchInterval(stopping)).toBe(2_000);
    expect(isRunStopping(cancelled)).toBe(false);
    expect(runRefetchInterval(cancelled)).toBe(false);
    expect(runRefetchInterval({ ...cancelled, status: "running" })).toBe(
      30_000,
    );

    const render = (run: Run) =>
      renderToStaticMarkup(createElement(RunProgress, { run }));
    expect(render(stopping)).toContain(
      "Waiting for the training worker to stop",
    );
    expect(render(cancelled)).toContain("Cancelled");
    expect(render(cancelled)).not.toContain("Waiting for the training worker");
  });

  it.each([stopping, cancelled])(
    "refreshes a resume conflict without posting again",
    async (current) => {
      const api = {
        resumeRun: vi.fn().mockRejectedValue(conflict("run_not_resumable")),
        getRun: vi.fn().mockResolvedValue(current),
      };

      await expect(resumeTrainingRun(api, current.id)).resolves.toEqual({
        run: current,
        resumed: false,
      });
      expect(api.resumeRun).toHaveBeenCalledExactlyOnceWith(current.id, {});
      expect(api.getRun).toHaveBeenCalledExactlyOnceWith(current.id);
    },
  );

  it("surfaces permanent failures and keeps the higher budget on a valid resume", async () => {
    const budget = conflict("budget_exhausted");
    const incompatible = conflict("run_not_resumable");
    const queued: Run = { ...cancelled, status: "queued", phase: "queued" };
    const api = {
      resumeRun: vi
        .fn()
        .mockRejectedValueOnce(budget)
        .mockRejectedValueOnce(incompatible)
        .mockResolvedValueOnce(queued),
      getRun: vi.fn().mockResolvedValue(completedRun),
    };

    await expect(resumeTrainingRun(api, cancelled.id)).rejects.toBe(budget);
    expect(api.getRun).not.toHaveBeenCalled();
    await expect(resumeTrainingRun(api, cancelled.id)).rejects.toBe(
      incompatible,
    );
    expect(api.getRun).toHaveBeenCalledOnce();
    await expect(resumeTrainingRun(api, cancelled.id, 12)).resolves.toEqual({
      run: queued,
      resumed: true,
    });
    expect(api.resumeRun).toHaveBeenLastCalledWith(cancelled.id, {
      maxCostUsd: 12,
    });
    expect(api.resumeRun).toHaveBeenCalledTimes(3);
  });
});

describe("router training chart", () => {
  it("distinguishes recorded step loss from a run with no loss history", () => {
    const render = (run: Run) =>
      renderToStaticMarkup(
        createElement(ModelRunView, { run, shape: "router" }),
      );
    const router: Run = {
      ...cancelled,
      recipeKind: "router",
      evalReport: null,
    };

    expect(render(router)).toContain("Recorded training steps");
    expect(render({ ...router, latestMetric: null })).toContain(
      "No training loss was recorded for this run.",
    );
  });
});
