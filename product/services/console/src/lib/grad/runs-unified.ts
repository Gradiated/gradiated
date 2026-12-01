import type { Run, Trainer } from "@/lib/grad/types";

export type RunsKindFilter = "all" | "managed" | "interactive";

export interface RunsSearch {
  kind?: "managed" | "interactive" | undefined;
  samples?: "1" | undefined;
}

export const parseRunsSearch = (
  search: Record<string, unknown>,
): RunsSearch => {
  const kind =
    search.kind === "managed" || search.kind === "interactive"
      ? search.kind
      : undefined;
  const samples =
    search.samples === "1" || search.samples === 1 || search.samples === true
      ? "1"
      : undefined;

  return {
    ...(kind ? { kind } : {}),
    ...(samples ? { samples } : {}),
  };
};

export type UnifiedRunItem =
  | { kind: "managed"; id: string; createdAt: string; run: Run }
  | { kind: "interactive"; id: string; createdAt: string; trainer: Trainer };

export const isSampleTrainer = (trainer: Pick<Trainer, "mode">): boolean =>
  trainer.mode === "sample";

export const countHiddenSampleSessions = (
  trainers: readonly Trainer[],
  kind: RunsKindFilter,
  showSamples: boolean,
): number => {
  if (kind === "managed" || showSamples) return 0;
  return trainers.filter(isSampleTrainer).length;
};

/**
 * Merges managed recipe runs and interactive trainer sessions into a single
 * chronological list (newest first), honoring `kind` and `showSamples`.
 */
export const mergeUnifiedRuns = ({
  runs,
  trainers,
  kind,
  showSamples,
}: {
  runs: readonly Run[];
  trainers: readonly Trainer[];
  kind: RunsKindFilter;
  showSamples: boolean;
}): UnifiedRunItem[] => {
  const items: UnifiedRunItem[] = [];

  if (kind === "all" || kind === "managed") {
    for (const run of runs) {
      items.push({
        kind: "managed",
        id: run.id,
        createdAt: run.createdAt,
        run,
      });
    }
  }

  if (kind === "all" || kind === "interactive") {
    for (const trainer of trainers) {
      if (!showSamples && isSampleTrainer(trainer)) continue;
      items.push({
        kind: "interactive",
        id: trainer.id,
        createdAt: trainer.createdAt,
        trainer,
      });
    }
  }

  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return items;
};
