import { Link, useParams } from "@tanstack/react-router";
import {
  AlertCircle,
  Check,
  CircleStop,
  Copy,
  Info,
  LoaderCircle,
  MessagesSquare,
  Pencil,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { CheckpointEditorDialog } from "@/components/training/checkpoint-editor-dialog";
import { TrainerStatusBadge } from "@/components/training/status-badge";
import {
  TrainerOpsTable,
  TrainerSnapshotsCard,
} from "@/components/training/trainer-views";
import { BackLink, Stat, StatGrid } from "@/components/training/training-ui";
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
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import {
  useCloseTrainer,
  useReleaseTrainerSnapshot,
  useTrainer,
  useTrainerOps,
  useTrainerSnapshots,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import {
  formatCost,
  formatCount,
  formatDateTime,
  formatTokens,
} from "@/lib/grad/format";
import { TRAINER_PAUSED_TOOLTIP } from "@/lib/grad/labels";
import {
  adapterLabel,
  busyFraction,
  formatSecs,
  formatTtl,
  isEndedTrainer,
} from "@/lib/grad/trainers";
import type { Snapshot, Trainer } from "@/lib/grad/types";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const TrainerPage = () => {
  const { workspaceId } = useProductContext();
  const { trainerId } = useParams({
    from: "/_training/training/trainers/$trainerId",
  });

  return <TrainerPageBody key={`${workspaceId}:${trainerId}`} id={trainerId} />;
};

const back = <BackLink to="/training/runs">Runs</BackLink>;

const TrainerPageBody = ({ id }: { id: string }) => {
  const trainer = useTrainer(id);

  if (trainer.isPending) {
    return (
      <ConsolePage
        page="training"
        title="Interactive run"
        width="wide"
        back={back}
      >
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
      <ConsolePage
        page="training"
        title="Interactive run"
        width="wide"
        back={back}
      >
        <LoadFailed
          subject="this interactive run"
          retrying={trainer.isFetching}
          onRetry={() => void trainer.refetch()}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return (
    <TrainerDetail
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
  const snapshots = useTrainerSnapshots(trainer.id, trainer);
  const close = useCloseTrainer(trainer.id);
  const releaseSnapshot = useReleaseTrainerSnapshot(trainer.id);
  const { state: idCopyState, copy: copyId } = useCopyToClipboard();
  const { state: ckptCopyState, copy: copyCkpt } = useCopyToClipboard();
  const copiedId = idCopyState === "copied";
  const copiedCkpt = ckptCopyState === "copied";

  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [abortPending, setAbortPending] = useState(false);
  const [releasingSnapshot, setReleasingSnapshot] = useState<Snapshot | null>(
    null,
  );
  const [editingCheckpoint, setEditingCheckpoint] = useState<{
    id: string;
    expiresAt?: string | null | undefined;
    metadata?: Record<string, unknown> | undefined;
  } | null>(null);

  const ended = isEndedTrainer(trainer);
  const mode = trainer.mode ?? "train";
  const committed = trainer.usage.costUsd + trainer.reservedCostUsd;
  const util = trainer.utilization ?? { trainS: 0, sampleS: 0, readyS: 0 };
  const busy = busyFraction(util);
  const sq = trainer.sampleQueue ?? { queued: 0, running: 0 };
  const sqTotal = sq.queued + sq.running;
  const totalQueued = trainer.pendingOps + sq.queued;
  const opRows = ops.data?.pages.flatMap((page) => page.data) ?? [];
  const showSampled =
    mode === "sample" ||
    (trainer.usage.sampledTokens !== undefined &&
      trainer.usage.sampledTokens > 0);
  const spendRatio =
    trainer.maxCostUsd > 0 ? Math.min(1, committed / trainer.maxCostUsd) : 0;

  return (
    <ConsolePage
      page="training"
      title={trainer.name}
      width="wide"
      back={back}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <TrainerStatusBadge status={trainer.status} />
          <Badge variant={mode === "sample" ? "secondary" : "outline"}>
            {mode === "sample" ? "Sample" : "Interactive"}
          </Badge>
          {trainer.closing && !ended ? (
            <Badge variant="outline" className="text-amber-700">
              Closing
            </Badge>
          ) : null}
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => void copyId(trainer.id)}
            className="inline-flex items-center gap-1 font-mono text-xs hover:text-foreground"
            title="Copy session id"
          >
            {trainer.id}
            {copiedId ? (
              <Check className="size-3 text-[#5b6f19]" />
            ) : (
              <Copy className="size-3" />
            )}
          </button>
          <span aria-hidden="true">·</span>
          <span>{adapterLabel(trainer)}</span>
          <code className="font-mono text-xs">{trainer.model}</code>
          {trainer.fromArtifact ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                from{" "}
                <code className="font-mono text-xs">
                  {trainer.fromArtifact}
                </code>
              </span>
            </>
          ) : null}
          {trainer.fromCheckpoint ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                resumed from{" "}
                <code className="font-mono text-xs">
                  {trainer.fromCheckpoint}
                </code>
              </span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>Created {formatDateTime(trainer.createdAt)}</span>
          {trainer.closedAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>Closed {formatDateTime(trainer.closedAt)}</span>
            </>
          ) : null}
        </span>
      }
      actions={
        <>
          {trainer.lastCheckpoint ? (
            <Button asChild variant="outline">
              <Link
                to="/training/playground"
                search={{ checkpoint: trainer.lastCheckpoint }}
              >
                <MessagesSquare />
                Chat in Playground
              </Link>
            </Button>
          ) : null}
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
              Stop session
            </Button>
          ) : null}
        </>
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

        {trainer.status === "queued" && trainer.queueMessage ? (
          <div className="flex items-start gap-2.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>{trainer.queueMessage}</p>
          </div>
        ) : null}

        {trainer.status === "parked" ? (
          <div className="flex items-start gap-2.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              Paused ($0/hr) after {formatTtl(trainer.idleTimeoutS)} without an
              op. {TRAINER_PAUSED_TOOLTIP}.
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

        <StatGrid>
          <Stat
            label="Step"
            value={
              trainer.totalSteps
                ? `${formatCount(trainer.step)} / ${formatCount(trainer.totalSteps)}`
                : formatCount(trainer.step)
            }
            detail={`Next seq ${formatCount(trainer.nextSeq)} · ${formatCount(trainer.pendingOps)} pending`}
          />
          <Stat
            label="Sample queue"
            value={formatCount(sqTotal)}
            detail={`${formatCount(sq.running)} running · ${formatCount(sq.queued)} queued`}
          />
          <Stat
            label="GPU busy"
            value={busy !== null ? `${Math.round(busy * 100)}%` : "—"}
            detail={`train ${formatSecs(util.trainS)} · sample ${formatSecs(util.sampleS)} · ready ${formatSecs(util.readyS)}`}
          />
          <Stat
            label="Tokens"
            value={formatTokens(trainer.usage.tokens)}
            detail={
              showSampled
                ? `${formatTokens(trainer.usage.sampledTokens ?? 0)} sampled · ${formatCost(trainer.pricePerMillionTokens)}/M`
                : `${formatCost(trainer.pricePerMillionTokens)} per million`
            }
          />
        </StatGrid>

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border bg-card p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Spend vs cap</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                {Math.round(spendRatio * 100)}% of{" "}
                {formatCost(trainer.maxCostUsd)}
              </span>
            </div>
            <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
              {formatCost(trainer.usage.costUsd)}
              {trainer.reservedCostUsd > 0 ? (
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  + {formatCost(trainer.reservedCostUsd)} reserved
                </span>
              ) : null}
            </p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-[#7a9a1f]"
                style={{ width: `${Math.round(spendRatio * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Max seq len {formatCount(trainer.maxSeqLen)} · Idle pause{" "}
              {formatTtl(trainer.idleTimeoutS)} · Snapshot TTL{" "}
              {formatTtl(trainer.snapshotTtlS)}
            </p>
          </div>

          <div className="rounded-xl border bg-card p-5 shadow-xs">
            <h2 className="text-sm font-semibold">Last checkpoint</h2>
            {trainer.lastCheckpoint ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-muted px-2 py-1 font-mono text-xs">
                    {trainer.lastCheckpoint}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => void copyCkpt(trainer.lastCheckpoint ?? "")}
                  >
                    {copiedCkpt ? (
                      <Check className="size-3 text-[#5b6f19]" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    {copiedCkpt ? "Copied" : "Copy"}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setEditingCheckpoint({
                        id: trainer.lastCheckpoint ?? "",
                      })
                    }
                  >
                    <Pencil />
                    Edit TTL / Metadata
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      to="/training/playground"
                      search={{ checkpoint: trainer.lastCheckpoint }}
                    >
                      <MessagesSquare />
                      Chat in Playground
                    </Link>
                  </Button>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                No checkpoint saved yet. Call{" "}
                <code className="font-mono text-xs">save_state</code> or wait
                for an autosave.
              </p>
            )}
          </div>
        </div>

        <TrainerSnapshotsCard
          trainer={trainer}
          snapshots={snapshots.data ?? []}
          loading={snapshots.isPending}
          error={snapshots.isError}
          onRetry={() => void snapshots.refetch()}
          onRelease={(snapshot) => setReleasingSnapshot(snapshot)}
        />

        <TrainerOpsTable
          ops={opRows}
          loading={ops.isPending}
          error={ops.isError}
          hasMore={ops.hasNextPage}
          loadingMore={ops.isFetchingNextPage}
          onLoadMore={() => void ops.fetchNextPage()}
          onRetry={() => void ops.refetch()}
          onEditCheckpoint={(ckpt) => setEditingCheckpoint(ckpt)}
          renderPlaygroundLink={(checkpointId) => (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs"
            >
              <Link
                to="/training/playground"
                search={{ checkpoint: checkpointId }}
              >
                <MessagesSquare className="size-3" />
                Chat in Playground
              </Link>
            </Button>
          )}
        />
      </div>

      <Dialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop this interactive run?</DialogTitle>
            <DialogDescription>
              {abortPending
                ? "Fails ops the worker has not started (trainer_closed); the running op finishes. Saves the final state as a checkpoint and releases the GPU."
                : "Runs the ops already submitted, saves the final state as a checkpoint, and releases the GPU."}{" "}
              A closed session takes no more ops.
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
              {abortPending ? "Abort and stop" : "Stop session"}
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

      {editingCheckpoint ? (
        <CheckpointEditorDialog
          open
          checkpointId={editingCheckpoint.id}
          expiresAt={editingCheckpoint.expiresAt}
          metadata={editingCheckpoint.metadata}
          onSaved={() => {
            void ops.refetch();
            onRefresh();
          }}
          onOpenChange={(open) => {
            if (!open) setEditingCheckpoint(null);
          }}
        />
      ) : null}
    </ConsolePage>
  );
};
