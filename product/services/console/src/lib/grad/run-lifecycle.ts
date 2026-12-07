import type { GradSession } from "@/api/grad";
import { httpStatus } from "@/lib/errors";
import { gradErrorCode } from "@/lib/grad/errors";
import { isTerminalRun } from "@/lib/grad/labels";
import type { Run } from "@/lib/grad/types";

type RunState = Pick<Run, "status" | "phase" | "finishedAt">;

export const isRunStopping = (run: RunState) =>
  run.phase === "stopping" ||
  (run.status === "cancelled" && run.finishedAt === null);

export const runRefetchInterval = (run: RunState | undefined) => {
  if (!run) return false;
  if (isRunStopping(run)) return 2_000;

  return isTerminalRun(run.status) ? false : 30_000;
};

type ResumeApi = Pick<GradSession["grad"]["api"], "resumeRun" | "getRun">;

export const resumeTrainingRun = async (
  api: ResumeApi,
  id: string,
  maxCostUsd?: number,
) => {
  try {
    const run = await api.resumeRun(
      id,
      maxCostUsd === undefined ? {} : { maxCostUsd },
    );

    return { run, resumed: true };
  } catch (error) {
    if (
      httpStatus(error) !== 409 ||
      gradErrorCode(error) !== "run_not_resumable"
    ) {
      throw error;
    }

    // For a cancelled run, this conflict means its worker was still settling.
    const run = await api.getRun(id).catch(() => undefined);
    if (run?.status !== "cancelled") throw error;

    return { run, resumed: false };
  }
};
