import type { Run, Trainer } from "@/lib/grad/types";

export type RunsKindFilter = "all" | "managed" | "interactive";

export interface RunsSearch {
  kind?: "managed" | "interactive" | undefined;
  /** Also list sample-only sessions (`?samples=1`). */
  samples?: true | undefined;
}

export const parseRunsSearch = (
  search: Record<string, unknown>,
): RunsSearch => {
  const kind =
    search.kind === "managed" || search.kind === "interactive"
      ? search.kind
      : undefined;

  const samples =
    search.samples === true || search.samples === "1" || search.samples === 1;

  return {
    ...(kind ? { kind } : {}),
    ...(samples ? { samples: true as const } : {}),
  };
};

export type UnifiedRunItem =
  | { kind: "managed"; id: string; createdAt: string; run: Run }
  | { kind: "interactive"; id: string; createdAt: string; trainer: Trainer };

export interface PaginatedUnifiedRuns {
  items: UnifiedRunItem[];
  /** Number of already-loaded items held back because another paginated feed may still have newer rows. */
  heldBackCount: number;
  /** Newest boundary timestamp (ms) among paginated feeds with more pages, or null when unrestricted. */
  watermarkMs: number | null;
  /** Which paginated feeds should advance on the next "Load more" click to lower the watermark cleanly. */
  advanceFeeds: {
    runs: boolean;
    trainers: boolean;
  };
}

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

const oldestTimestampMs = (
  items: readonly { createdAt: string }[],
): number | null => {
  let oldest: number | null = null;
  for (const item of items) {
    const ts = Date.parse(item.createdAt);
    if (!Number.isFinite(ts)) continue;
    if (oldest === null || ts < oldest) oldest = ts;
  }
  return oldest;
};

/**
 * Merges managed recipe runs and interactive trainer sessions into a single
 * globally ordered chronological list (newest first), honoring `kind` and
 * `showSamples`.
 *
 * When `kind === "all"` and one or both feeds still have unfetched pages
 * (`runsHasNextPage` / `trainersHasNextPage`), computes a watermark across
 * paginated feeds (`max` of each paginated feed's oldest loaded timestamp) and
 * holds back items older than that watermark so older rows from one feed never
 * appear ahead of unfetched newer rows from the other feed.
 */
export const mergePaginatedUnifiedRuns = ({
  runs,
  trainers,
  kind,
  showSamples,
  runsHasNextPage = false,
  trainersHasNextPage = false,
}: {
  runs: readonly Run[];
  trainers: readonly Trainer[];
  kind: RunsKindFilter;
  showSamples: boolean;
  runsHasNextPage?: boolean;
  trainersHasNextPage?: boolean;
}): PaginatedUnifiedRuns => {
  const allItems: UnifiedRunItem[] = [];

  if (kind === "all" || kind === "managed") {
    for (const run of runs) {
      allItems.push({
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
      allItems.push({
        kind: "interactive",
        id: trainer.id,
        createdAt: trainer.createdAt,
        trainer,
      });
    }
  }

  allItems.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  if (kind !== "all") {
    return {
      items: allItems,
      heldBackCount: 0,
      watermarkMs: null,
      advanceFeeds: {
        runs: kind === "managed" && runsHasNextPage,
        trainers: kind === "interactive" && trainersHasNextPage,
      },
    };
  }

  const runsBoundary = runsHasNextPage ? oldestTimestampMs(runs) : null;
  const trainersBoundary = trainersHasNextPage
    ? oldestTimestampMs(trainers)
    : null;

  const boundaries = [runsBoundary, trainersBoundary].filter(
    (value): value is number => value !== null,
  );
  const watermarkMs = boundaries.length > 0 ? Math.max(...boundaries) : null;

  if (watermarkMs === null) {
    return {
      items: allItems,
      heldBackCount: 0,
      watermarkMs: null,
      advanceFeeds: {
        runs: runsHasNextPage,
        trainers: trainersHasNextPage,
      },
    };
  }

  const items: UnifiedRunItem[] = [];
  let heldBackCount = 0;
  for (const item of allItems) {
    const ts = Date.parse(item.createdAt);
    if (!Number.isFinite(ts) || ts >= watermarkMs) {
      items.push(item);
    } else {
      heldBackCount += 1;
    }
  }

  // Advance the feed(s) holding back the watermark (those with a next page whose
  // oldest loaded item sits at the watermark). If neither has a boundary (empty page),
  // advance whichever feed still reports a next page.
  const advanceRuns =
    runsHasNextPage && (runsBoundary === null || runsBoundary >= watermarkMs);
  const advanceTrainers =
    trainersHasNextPage &&
    (trainersBoundary === null || trainersBoundary >= watermarkMs);

  return {
    items,
    heldBackCount,
    watermarkMs,
    advanceFeeds: {
      runs: advanceRuns,
      trainers: advanceTrainers,
    },
  };
};

/** Convenience wrapper when merging complete (non-paginated) arrays. */
export const mergeUnifiedRuns = (args: {
  runs: readonly Run[];
  trainers: readonly Trainer[];
  kind: RunsKindFilter;
  showSamples: boolean;
}): UnifiedRunItem[] => mergePaginatedUnifiedRuns(args).items;
