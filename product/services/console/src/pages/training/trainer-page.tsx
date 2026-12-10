import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  AlertCircle,
  CircleStop,
  Info,
  LoaderCircle,
} from "@/components/pixel-icons";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ModelLabel } from "@/components/model-label";
import { Timestamp } from "@/components/timestamp";
import { CopyIdChip } from "@/components/training/cli-command-dialogs";
import { TrainerStatusBadge } from "@/components/training/status-badge";
import {
  TrainerActivityBar,
  TrainerMetricCharts,
} from "@/components/training/trainer-charts";
import {
  TrainerOpsTable,
  TrainerSnapshotsCard,
} from "@/components/training/trainer-views";
import {
  BackLink,
  DetailList,
  HeaderMeta,
  HeaderMetaItem,
  SectionCard,
  Stat,
  StatGrid,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  gradKeys,
  gradSessionFor,
  useCheckpoint,
  useCloseTrainer,
  useRefreshTrainerDetail,
  useReleaseTrainerSnapshot,
  useTrainer,
  useTrainerOpHistory,
  useTrainerOps,
  useTrainerSnapshots,
  TRAINER_OP_HISTORY_MAX,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { useSwitchToResourceWorkspace } from "@/hooks/use-resource-workspace";
import { formatCost, formatCount, formatTokens } from "@/lib/grad/format";
import {
  adapterLabel,
  formatTtl,
  isEndedTrainer,
  trainerMetricSeries,
} from "@/lib/grad/trainers";
import type { Snapshot, Trainer } from "@/lib/grad/types";
import { isMissingGradResourceError } from "@/lib/resource-workspace";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

const back = <BackLink to="/training/runs">Runs</BackLink>;

export const TrainerPage = () => {
  const { workspaceId } = useProductContext();
  const { trainerId } = useParams({
    from: "/_training/training/trainers/$trainerId",
  });
  const queryClient = useQueryClient();
  const trainer = useTrainer(trainerId);
  const { resolving, retry } = useSwitchToResourceWorkspace({
    resourceKey: `trainer:${trainerId}`,
    missing: isMissingGradResourceError(trainer.error),
    found: Boolean(trainer.data),
    probe: async (candidateId, signal) => {
      const session = gradSessionFor(queryClient, candidateId);
      if (!session) return null;

      return session.grad.api.getTrainer(trainerId, { signal });
    },
    onFound: (workspace, found) => {
      queryClient.setQueryData(
        gradKeys.trainer(workspace.id, trainerId),
        found,
      );
    },
  });

  if (trainer.isPending || resolving) {
    return (
      <ConsolePage page="training" title="Interactive run" back={back}>
        <div
          role="status"
          aria-label="Loading interactive run"
          className="space-y-5"
        >
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  if (trainer.isError) {
    return (
      <ConsolePage page="training" title="Interactive run" back={back}>
        <LoadFailed
          subject="this interactive run"
          retrying={trainer.isFetching}
          onRetry={() => {
            retry();
            void trainer.refetch();
          }}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return (
    <TrainerDetail
      key={`${workspaceId}:${trainerId}`}
      trainer={trainer.data}
      onRefresh={() => void trainer.refetch()}
    />
  );
};

const TrainerDetail = ({
  trainer,
  onRefresh,
}: {
  trainer: Trainer;
  onRefresh: () => void;
}) => {
  const ops = useTrainerOps(trainer.id, trainer);
  const history = useTrainerOpHistory(trainer.id, trainer);
  useRefreshTrainerDetail(trainer);
  const snapshots = useTrainerSnapshots(trainer.id, trainer);
  const close = useCloseTrainer(trainer.id);
  const releaseSnapshot = useReleaseTrainerSnapshot(trainer.id);

  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [abortPending, setAbortPending] = useState(false);
  const [releasingSnapshot, setReleasingSnapshot] = useState<Snapshot | null>(
    null,
  );
  const [activityTab, setActivityTab] = useState("ops");

  const ended = isEndedTrainer(trainer);
  const mode = trainer.mode ?? "train";
  const committed = trainer.usage.costUsd + trainer.reservedCostUsd;
  const sq = trainer.sampleQueue ?? { queued: 0, running: 0 };
  const totalQueued = trainer.pendingOps + sq.queued;
  const opRows = useMemo(
    () => ops.data?.pages.flatMap((page) => page.data) ?? [],
    [ops.data],
  );
  // The loss summary and charts read the whole history; until it loads,
  // the loaded table pages stand in.
  const metricOps = history.data?.ops ?? opRows;
  const snapshotRows = snapshots.data ?? [];
  const showSnapshots = snapshotRows.length > 0 || snapshots.isError;
  const loss = useMemo(
    () =>
      trainerMetricSeries(trainer, metricOps).find(
        (series) => series.id === "loss",
      ) ?? { format: String, points: [] },
    [trainer, metricOps],
  );
  const lossFirst = loss.points.at(0);
  const lossLatest = loss.points.at(-1);
  const lastSaved = useCheckpoint(
    trainer.lastCheckpoint ?? "",
    Boolean(trainer.lastCheckpoint),
  );

  return (
    <ConsolePage
      page="training"
      title={trainer.name}
      badge={
        <>
          <TrainerStatusBadge status={trainer.status} />
          {trainer.closing && !ended ? (
            <Badge variant="outline" className="text-amber-700">
              Closing
            </Badge>
          ) : null}
        </>
      }
      back={back}
      description={
        <HeaderMeta>
          <HeaderMetaItem label="Base model">
            <ModelLabel
              id={trainer.model}
              className="text-foreground"
              iconClassName="size-3.5"
            />
          </HeaderMetaItem>
          <HeaderMetaItem label="Created">
            <span className="text-foreground">
              <Timestamp value={trainer.createdAt} relative="always" />
            </span>
          </HeaderMetaItem>
        </HeaderMeta>
      }
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <CopyIdChip id={trainer.id} label="Copy run ID" />
          {!ended ? (
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => {
                setAbortPending(false);
                setCloseDialogOpen(true);
              }}
            >
              <CircleStop />
              Stop run
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-5">
        {trainer.status === "failed" && trainer.error ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p>
              {trainer.error}
              {trainer.lastCheckpoint ? (
                <>
                  {" "}
                  Resume with{" "}
                  <code className="font-mono text-xs">
                    from_checkpoint=&quot;{trainer.lastCheckpoint}&quot;
                  </code>
                  .
                </>
              ) : null}
            </p>
          </div>
        ) : null}

        {trainer.closing && !ended ? (
          <div className="flex items-start gap-2.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              Closing: finishing submitted ops, saving the final checkpoint and
              releasing the GPU. New ops are refused.
            </p>
          </div>
        ) : null}

        {!ended &&
        trainer.maxCostUsd > 0 &&
        committed >= trainer.maxCostUsd * 0.85 ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <p>
              {formatCost(committed)} of the {formatCost(trainer.maxCostUsd)}{" "}
              cap is spent or reserved. At the cap, ops that process tokens are
              refused; optim_step, save_state, export, render and close still
              work.
            </p>
          </div>
        ) : null}

        <TrainerActivityBar trainer={trainer} ops={opRows} />

        <StatGrid>
          <Stat
            label="Step"
            value={
              trainer.totalSteps
                ? `${formatCount(trainer.step)} / ${formatCount(trainer.totalSteps)}`
                : formatCount(trainer.step)
            }
            detail={
              trainer.pendingOps > 0
                ? `${formatCount(trainer.pendingOps)} ops pending`
                : undefined
            }
          />
          <Stat
            label="Cost"
            value={formatCost(trainer.usage.costUsd)}
            detail={`${trainer.maxCostUsd > 0 ? `of ${formatCost(trainer.maxCostUsd)} cap · ` : ""}${formatTokens(trainer.usage.tokens)} tokens`}
          />
          <Stat
            label="Loss"
            value={lossLatest ? loss.format(lossLatest.y) : "—"}
            detail={
              lossFirst && lossLatest && lossFirst !== lossLatest
                ? `from ${loss.format(lossFirst.y)} at step ${formatCount(lossFirst.x)}`
                : lossLatest
                  ? `step ${formatCount(lossLatest.x)}`
                  : "After the first training step"
            }
          />
          <Stat
            label="Last saved"
            value={
              lastSaved.data ? `Step ${formatCount(lastSaved.data.step)}` : "—"
            }
            detail={
              lastSaved.data ? (
                <Timestamp value={lastSaved.data.createdAt} />
              ) : trainer.lastCheckpoint ? undefined : (
                "Nothing saved yet"
              )
            }
          />
        </StatGrid>

        <TrainerMetricCharts trainer={trainer} ops={metricOps} />
        {history.data?.capped ? (
          <p className="text-xs text-muted-foreground">
            Charts show the latest {formatCount(TRAINER_OP_HISTORY_MAX)} ops.
          </p>
        ) : null}

        <SectionCard title="Configuration">
          <DetailList
            items={[
              {
                label: "Base model",
                value: <ModelLabel id={trainer.model} />,
              },
              { label: "Adapter", value: adapterLabel(trainer) },
              {
                label: "Mode",
                value: mode === "sample" ? "Sample" : "Interactive",
              },
              {
                label: "Max sequence length",
                value: (
                  <span className="tabular-nums">
                    {formatCount(trainer.maxSeqLen)}
                  </span>
                ),
              },
              {
                label: "Idle pause",
                value: formatTtl(trainer.idleTimeoutS),
              },
              {
                label: "Snapshot TTL",
                value: formatTtl(trainer.snapshotTtlS),
              },
              ...(trainer.fromArtifact
                ? [
                    {
                      label: "Initialized from artifact",
                      value: (
                        <code className="font-mono text-xs">
                          {trainer.fromArtifact}
                        </code>
                      ),
                    },
                  ]
                : []),
              ...(trainer.fromCheckpoint
                ? [
                    {
                      label: "Resumed from checkpoint",
                      value: (
                        <code className="font-mono text-xs">
                          {trainer.fromCheckpoint}
                        </code>
                      ),
                    },
                  ]
                : []),
              ...(trainer.closedAt
                ? [
                    {
                      label: "Closed",
                      value: <Timestamp value={trainer.closedAt} />,
                    },
                  ]
                : []),
            ]}
          />
        </SectionCard>

        <Tabs
          value={
            activityTab === "snapshots" && !showSnapshots ? "ops" : activityTab
          }
          onValueChange={setActivityTab}
        >
          <TabsList>
            <TabsTrigger value="ops">
              Ops
              {opRows.length ? (
                <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                  {formatCount(opRows.length)}
                  {ops.hasNextPage ? "+" : ""}
                </span>
              ) : null}
            </TabsTrigger>
            {showSnapshots ? (
              <TabsTrigger value="snapshots">
                Snapshots
                {snapshotRows.length ? (
                  <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                    {formatCount(snapshotRows.length)}
                  </span>
                ) : null}
              </TabsTrigger>
            ) : null}
          </TabsList>
          <TabsContent value="ops" className="pt-4">
            <TrainerOpsTable
              ops={opRows}
              loading={ops.isPending}
              error={ops.isError}
              hasMore={ops.hasNextPage}
              loadingMore={ops.isFetchingNextPage}
              onLoadMore={() => void ops.fetchNextPage()}
              onRetry={() => void ops.refetch()}
            />
          </TabsContent>
          {showSnapshots ? (
            <TabsContent value="snapshots" className="pt-4">
              {snapshots.isError ? (
                <LoadFailed
                  subject="snapshots"
                  retrying={snapshots.isFetching}
                  onRetry={() => void snapshots.refetch()}
                  className="rounded-xl border bg-card"
                />
              ) : (
                <TrainerSnapshotsCard
                  trainer={trainer}
                  snapshots={snapshotRows}
                  onRelease={(snapshot) => setReleasingSnapshot(snapshot)}
                />
              )}
            </TabsContent>
          ) : null}
        </Tabs>
      </div>

      <Dialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop this interactive run?</DialogTitle>
            <DialogDescription>
              {abortPending
                ? "Fails ops the worker has not started (trainer_closed); the running op finishes. Saves the final state as a checkpoint and releases the GPU."
                : "Runs the ops already submitted, saves the final state as a checkpoint, and releases the GPU."}{" "}
              A stopped run takes no more ops.
            </DialogDescription>
          </DialogHeader>
          {totalQueued > 0 ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={abortPending}
                onCheckedChange={(checked) => setAbortPending(checked === true)}
              />
              <span>
                Abort {formatCount(totalQueued)} pending op
                {totalQueued === 1 ? "" : "s"} instead of running them
              </span>
            </label>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCloseDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={close.isPending}
              onClick={() =>
                close.mutate(abortPending ? { abort: true } : {}, {
                  onSuccess: () => {
                    setCloseDialogOpen(false);
                    toast.success("Interactive run closing");
                    onRefresh();
                  },
                })
              }
            >
              {close.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              {abortPending ? "Abort and stop" : "Stop run"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={releasingSnapshot !== null}
        onOpenChange={(open) => {
          if (!open) setReleasingSnapshot(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Release snapshot @
              {releasingSnapshot ? formatCount(releasingSnapshot.seq) : ""}?
            </DialogTitle>
            <DialogDescription>
              Frees the frozen adapter weights for this snapshot on the worker
              and fails any queued sample ops targeting it with{" "}
              <code className="font-mono text-xs">snapshot_released</code>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReleasingSnapshot(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={releaseSnapshot.isPending || !releasingSnapshot}
              onClick={() => {
                if (!releasingSnapshot) return;
                const seq = releasingSnapshot.seq;
                releaseSnapshot.mutate(seq, {
                  onSuccess: () => {
                    setReleasingSnapshot(null);
                    toast.success(`Released snapshot @${formatCount(seq)}`);
                    onRefresh();
                  },
                });
              }}
            >
              {releaseSnapshot.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              Release snapshot
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConsolePage>
  );
};
