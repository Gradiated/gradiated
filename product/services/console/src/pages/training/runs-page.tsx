import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { AlertTriangle, FlaskConical, Plus, RefreshCw } from "lucide-react";
import { useMemo } from "react";

import {
  RunStatusBadge,
  TrainerStatusBadge,
} from "@/components/training/status-badge";
import {
  EmptyState,
  LoadMore,
  SkeletonRows,
  TableCard,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRuns, useTrainers } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { formatCost, formatCount, formatDateTime } from "@/lib/grad/format";
import { isTerminalRun, PHASE_LABEL, RECIPE_LABEL } from "@/lib/grad/labels";
import {
  countHiddenSampleSessions,
  mergePaginatedUnifiedRuns,
  type RunsKindFilter,
  type UnifiedRunItem,
} from "@/lib/grad/runs-unified";
import { adapterLabel, trainerStatusNote } from "@/lib/grad/trainers";
import { ConsolePage, LoadFailed } from "@/pages/console-page";
import { cn } from "@/lib/utils";

const KIND_OPTIONS: readonly { value: RunsKindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "managed", label: "Managed" },
  { value: "interactive", label: "Interactive" },
];

const NewRunButton = () => (
  <Button asChild>
    <Link to="/training/runs/new">
      <Plus />
      New run
    </Link>
  </Button>
);

export const RunsPage = () => {
  const { workspaceId } = useProductContext();

  return <RunsPageBody key={workspaceId} />;
};

const RunsPageBody = () => {
  const navigate = useNavigate();
  const search = useSearch({ from: "/_training/training/runs" });
  const kind: RunsKindFilter = search.kind ?? "all";
  const showSamples = search.samples === "1";

  const runs = useRuns();
  const trainers = useTrainers();

  const managedRows = useMemo(
    () => runs.data?.pages.flatMap((page) => page.data) ?? [],
    [runs.data],
  );
  const trainerRows = useMemo(
    () => trainers.data?.pages.flatMap((page) => page.data) ?? [],
    [trainers.data],
  );

  const hiddenSamples = useMemo(
    () => countHiddenSampleSessions(trainerRows, kind, showSamples),
    [trainerRows, kind, showSamples],
  );
  const merged = useMemo(
    () =>
      mergePaginatedUnifiedRuns({
        runs: managedRows,
        trainers: trainerRows,
        kind,
        showSamples,
        runsHasNextPage: Boolean(runs.hasNextPage),
        trainersHasNextPage: Boolean(trainers.hasNextPage),
      }),
    [
      managedRows,
      trainerRows,
      kind,
      showSamples,
      runs.hasNextPage,
      trainers.hasNextPage,
    ],
  );
  const { items, heldBackCount, advanceFeeds } = merged;

  const loading =
    (kind !== "interactive" && runs.isPending) ||
    (kind !== "managed" && trainers.isPending);
  const managedFailed = kind !== "interactive" && runs.isError;
  const interactiveFailed = kind !== "managed" && trainers.isError;
  const hasMore =
    advanceFeeds.runs || advanceFeeds.trainers || heldBackCount > 0;
  const loadingMore = runs.isFetchingNextPage || trainers.isFetchingNextPage;

  const setKind = (next: RunsKindFilter) => {
    void navigate({
      to: "/training/runs",
      search: {
        ...(next === "all" ? {} : { kind: next }),
        ...(showSamples ? { samples: "1" as const } : {}),
      },
      replace: true,
    });
  };

  const setShowSamples = (checked: boolean) => {
    void navigate({
      to: "/training/runs",
      search: {
        ...(kind === "all" ? {} : { kind }),
        ...(checked ? { samples: "1" as const } : {}),
      },
      replace: true,
    });
  };

  const loadMore = () => {
    if (advanceFeeds.runs && runs.hasNextPage) {
      void runs.fetchNextPage();
    }
    if (advanceFeeds.trainers && trainers.hasNextPage) {
      void trainers.fetchNextPage();
    }
  };

  return (
    <ConsolePage
      page="training"
      title="Runs"
      description="Managed recipe runs and interactive training sessions in this workspace, newest first."
      width="wide"
      actions={<NewRunButton />}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="radiogroup"
            aria-label="Run kind filter"
            className="inline-flex rounded-lg border bg-muted/40 p-0.5"
          >
            {KIND_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={kind === option.value}
                onClick={() => setKind(option.value)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  kind === option.value
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          {kind !== "managed" ? (
            <label
              className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
              title="Include ephemeral Playground and mode=sample sessions"
            >
              <Checkbox
                checked={showSamples}
                onCheckedChange={(checked) => setShowSamples(checked === true)}
              />
              <span>
                Sample sessions
                {!showSamples && hiddenSamples > 0
                  ? ` (${formatCount(hiddenSamples)})`
                  : ""}
              </span>
            </label>
          ) : null}
        </div>

        <RunsFeedContent
          kind={kind}
          items={items}
          loading={loading}
          managedFailed={managedFailed}
          interactiveFailed={interactiveFailed}
          retrying={runs.isFetching || trainers.isFetching}
          onRetryManaged={() => {
            void runs.refetch();
          }}
          onRetryInteractive={() => {
            void trainers.refetch();
          }}
          hiddenSamples={hiddenSamples}
          showSamples={showSamples}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={loadMore}
        />
      </div>
    </ConsolePage>
  );
};

export interface RunsFeedContentProps {
  kind: RunsKindFilter;
  items: readonly UnifiedRunItem[];
  loading: boolean;
  managedFailed: boolean;
  interactiveFailed: boolean;
  retrying: boolean;
  onRetryManaged: () => void;
  onRetryInteractive: () => void;
  hiddenSamples: number;
  showSamples: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

export const RunsPartialFailureBanner = ({
  failedFeed,
  retrying,
  onRetry,
}: {
  failedFeed: "managed" | "interactive";
  retrying: boolean;
  onRetry: () => void;
}) => (
  <div
    role="alert"
    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
  >
    <div className="flex items-center gap-2">
      <AlertTriangle className="size-4 shrink-0" />
      <span>
        Failed to load{" "}
        {failedFeed === "managed" ? "managed runs" : "interactive runs"}.
        Showing {failedFeed === "managed" ? "interactive" : "managed"} runs
        only.
      </span>
    </div>
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={retrying}
      onClick={onRetry}
    >
      <RefreshCw className={cn("size-3", retrying && "animate-spin")} />
      {retrying ? "Retrying…" : "Retry"}
    </Button>
  </div>
);

export const RunsFeedContent = ({
  kind,
  items,
  loading,
  managedFailed,
  interactiveFailed,
  retrying,
  onRetryManaged,
  onRetryInteractive,
  hiddenSamples,
  showSamples,
  hasMore,
  loadingMore,
  onLoadMore,
}: RunsFeedContentProps) => {
  const allFailed =
    (kind === "all" && managedFailed && interactiveFailed) ||
    (kind === "managed" && managedFailed) ||
    (kind === "interactive" && interactiveFailed);
  const partialFailed = !allFailed && (managedFailed || interactiveFailed);

  const retryFailed = () => {
    if (managedFailed) onRetryManaged();
    if (interactiveFailed) onRetryInteractive();
  };

  if (allFailed) {
    return (
      <LoadFailed
        subject={
          kind === "managed"
            ? "managed runs"
            : kind === "interactive"
              ? "interactive runs"
              : "training runs"
        }
        retrying={retrying}
        onRetry={retryFailed}
        className="rounded-xl border bg-card"
      />
    );
  }

  if (partialFailed && !loading && items.length === 0) {
    return (
      <LoadFailed
        subject={managedFailed ? "managed runs" : "interactive runs"}
        retrying={retrying}
        onRetry={retryFailed}
        className="rounded-xl border bg-card"
      />
    );
  }

  if (!loading && items.length === 0) {
    return (
      <EmptyState
        icon={<FlaskConical />}
        title={
          kind === "interactive"
            ? "No interactive runs yet"
            : kind === "managed"
              ? "No managed runs yet"
              : "No runs yet"
        }
        description={
          kind === "interactive"
            ? hiddenSamples > 0 && !showSamples
              ? `${formatCount(hiddenSamples)} ephemeral sample session${hiddenSamples === 1 ? " is" : "s are"} hidden. Toggle Sample sessions to view them.`
              : "Start an interactive training loop with client.trainers.create(...) or open the Playground."
            : "Pick a dataset and a recipe, review the cost estimate, then start a run."
        }
        action={kind === "interactive" ? undefined : <NewRunButton />}
      />
    );
  }

  return (
    <div className="space-y-3">
      {partialFailed ? (
        <RunsPartialFailureBanner
          failedFeed={managedFailed ? "managed" : "interactive"}
          retrying={retrying}
          onRetry={retryFailed}
        />
      ) : null}

      <TableCard
        label="Runs"
        busy={loading}
        footer={
          <LoadMore
            hasMore={hasMore}
            loading={loadingMore}
            onLoad={onLoadMore}
          />
        }
      >
        <UnifiedRunsTable items={items} loading={loading} />
      </TableCard>
    </div>
  );
};

export const UnifiedRunsTable = ({
  items,
  loading,
}: {
  items: readonly UnifiedRunItem[];
  loading: boolean;
}) => {
  const navigate = useNavigate();

  return (
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 pl-5">Run</TableHead>
          <TableHead className="h-11">Status</TableHead>
          <TableHead className="h-11">Type</TableHead>
          <TableHead className="h-11">Model</TableHead>
          <TableHead className="h-11">Dataset / Progress</TableHead>
          <TableHead className="h-11 text-right">Cost</TableHead>
          <TableHead className="h-11 pr-5">Created</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading ? <SkeletonRows columns={7} /> : null}
        {items.map((item) => {
          if (item.kind === "managed") {
            const { run } = item;
            return (
              <TableRow
                key={run.id}
                className="cursor-pointer"
                onClick={() =>
                  void navigate({
                    to: "/training/runs/$runId",
                    params: { runId: run.id },
                  })
                }
              >
                <TableCell className="h-14 pl-5">
                  <Link
                    to="/training/runs/$runId"
                    params={{ runId: run.id }}
                    onClick={(event) => event.stopPropagation()}
                    className="font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {run.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-1">
                    <RunStatusBadge status={run.status} />
                    {!isTerminalRun(run.status) && run.phase ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {PHASE_LABEL[run.phase]}
                        {run.totalSteps
                          ? ` · ${formatCount(run.currentStep)}/${formatCount(run.totalSteps)}`
                          : ""}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className="font-normal">
                    {RECIPE_LABEL[run.recipeKind]}
                  </Badge>
                </TableCell>
                <TableCell className="max-w-56 truncate font-mono text-xs text-muted-foreground">
                  {run.resolvedConfig.model}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {run.datasetName}{" "}
                  <span className="text-xs">v{run.datasetVersion}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCost(run.costUsd)}
                  {run.maxCostUsd !== null ? (
                    <span className="block text-xs text-muted-foreground">
                      of {formatCost(run.maxCostUsd)}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="pr-5 text-muted-foreground">
                  {formatDateTime(run.createdAt)}
                </TableCell>
              </TableRow>
            );
          }

          const { trainer } = item;
          const isSample = trainer.mode === "sample";
          const note = trainerStatusNote(trainer);

          return (
            <TableRow
              key={trainer.id}
              className="cursor-pointer"
              onClick={() =>
                void navigate({
                  to: "/training/trainers/$trainerId",
                  params: { trainerId: trainer.id },
                })
              }
            >
              <TableCell className="h-14 pl-5">
                <Link
                  to="/training/trainers/$trainerId"
                  params={{ trainerId: trainer.id }}
                  onClick={(event) => event.stopPropagation()}
                  className="font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {trainer.name}
                </Link>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <TrainerStatusBadge status={trainer.status} />
                  {note ? (
                    <span className="max-w-56 truncate text-xs text-muted-foreground">
                      {note}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <Badge
                  variant={isSample ? "secondary" : "outline"}
                  className={cn(
                    "font-normal",
                    !isSample &&
                      "border-[#7a9a1f]/40 bg-[#7a9a1f]/10 text-[#5b6f19]",
                  )}
                >
                  {isSample ? "Sample" : "Interactive"}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="min-w-0">
                  <span className="block max-w-56 truncate font-mono text-xs text-muted-foreground">
                    {trainer.model}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {adapterLabel(trainer)}
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-xs text-muted-foreground tabular-nums">
                {isSample
                  ? "Sample session"
                  : trainer.totalSteps
                    ? `Step ${formatCount(trainer.step)} / ${formatCount(trainer.totalSteps)}`
                    : `Step ${formatCount(trainer.step)}`}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatCost(trainer.usage.costUsd)}
                <span className="block text-xs text-muted-foreground">
                  of {formatCost(trainer.maxCostUsd)}
                </span>
              </TableCell>
              <TableCell className="pr-5 text-muted-foreground">
                {formatDateTime(trainer.createdAt)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
};
