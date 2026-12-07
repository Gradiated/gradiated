import {
  isTerminalRun,
  PHASE_LABEL,
  INTERRUPTION_LABEL,
  RUN_STATUS,
} from "@/lib/grad/labels";
import { formatCount, formatTime } from "@/lib/grad/format";
import { isRunStopping } from "@/lib/grad/run-lifecycle";
import type { Run } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

const queueDetail = (run: Run) => {
  if (run.phase !== "queued" && run.phase !== "waiting_for_compute")
    return null;
  // grad words why the run waits ("Queued behind 3 runs", GPU size, limits).
  if (run.queueMessage) return run.queueMessage;
  if (run.autoscaling) return "A worker is starting.";
  if (run.workersOnline) {
    return `${run.workersOnline} worker${run.workersOnline === 1 ? " is" : "s are"} busy; this run starts when one is free.`;
  }

  return "Waiting for a worker to pick up this run.";
};

const interruptionNote = (run: Run) => {
  const interruption = run.lastInterruption;
  if (!interruption) return null;

  const reason = INTERRUPTION_LABEL[interruption.reason];

  return interruption.resumeStep === null
    ? `Restarted after: ${reason.toLowerCase()}`
    : `Resumed from step ${formatCount(interruption.resumeStep)} after: ${reason.toLowerCase()}`;
};

export const RunProgress = ({ run }: { run: Run }) => {
  const stopping = isRunStopping(run);
  const terminal = isTerminalRun(run.status);
  const percent = run.totalSteps
    ? Math.min(100, (run.currentStep / run.totalSteps) * 100)
    : 0;
  const waiting = stopping
    ? run.queueMessage ||
      "Waiting for the training worker to stop. You can resume once it has stopped."
    : terminal
      ? null
      : queueDetail(run);
  const meta = [
    run.phaseSince && (stopping || !terminal)
      ? `Since ${formatTime(run.phaseSince)} UTC`
      : null,
    run.attempt > 1 ? `Attempt ${run.attempt} of ${run.maxAttempts}` : null,
    terminal ? null : interruptionNote(run),
  ].filter(Boolean);

  return (
    <section
      aria-label="Run progress"
      className="rounded-xl border bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">
          {stopping
            ? PHASE_LABEL.stopping
            : terminal || !run.phase
              ? RUN_STATUS[run.status].label
              : PHASE_LABEL[run.phase]}
        </h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">
            {formatCount(run.currentStep)}
          </span>{" "}
          / {formatCount(run.totalSteps)} steps
        </p>
      </div>

      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Training steps"
        aria-valuemin={0}
        aria-valuemax={run.totalSteps}
        aria-valuenow={run.currentStep}
      >
        <span
          className={cn(
            "block h-full rounded-full transition-[width]",
            terminal && run.status !== "completed"
              ? "bg-destructive/70"
              : "bg-[#7a9a1f]",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>

      {waiting || meta.length ? (
        <p
          role={stopping ? "status" : undefined}
          className="mt-3 text-sm text-muted-foreground"
        >
          {[waiting, ...meta].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {run.error ? (
        <p className="mt-3 text-sm text-destructive">{run.error}</p>
      ) : null}
    </section>
  );
};
