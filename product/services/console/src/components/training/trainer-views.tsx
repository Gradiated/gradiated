import { Trash2 } from "@/components/pixel-icons";

import { Timestamp } from "@/components/timestamp";
import {
  SnapshotStatusBadge,
  TrainerOpStatusBadge,
} from "@/components/training/status-badge";
import {
  LoadMore,
  SectionCard,
  SkeletonRows,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatTime, formatTokens } from "@/lib/grad/format";
import {
  formatComputeMs,
  formatDurationMs,
  isEndedTrainer,
  opOutcome,
} from "@/lib/grad/trainers";
import type { Snapshot, Trainer, TrainerOp } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

export const TrainerSnapshotsCard = ({
  trainer,
  snapshots,
  onRelease,
}: {
  trainer: Pick<Trainer, "status">;
  snapshots: readonly Snapshot[];
  onRelease?: (snapshot: Snapshot) => void;
}) => {
  const ended = isEndedTrainer(trainer);

  return (
    <SectionCard
      title="Snapshots"
      description="Frozen copies of the weights your code samples from while training continues."
      contentClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-5">Seq</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last sampled</TableHead>
              <TableHead className="pr-5 text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {snapshots.map((snapshot) => (
              <TableRow key={snapshot.seq}>
                <TableCell className="pl-5 font-mono text-xs">
                  @{formatCount(snapshot.seq)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {snapshot.step !== null ? formatCount(snapshot.step) : "—"}
                </TableCell>
                <TableCell>
                  <SnapshotStatusBadge status={snapshot.status} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <Timestamp value={snapshot.createdAt} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <Timestamp value={snapshot.lastSampleAt} fallback="Never" />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  {!ended && snapshot.status !== "released" && onRelease ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => onRelease(snapshot)}
                    >
                      <Trash2 />
                      Release
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </SectionCard>
  );
};

export const TrainerOpsTable = ({
  ops,
  loading,
  error,
  hasMore,
  loadingMore,
  onLoadMore,
  onRetry,
}: {
  ops: readonly TrainerOp[];
  loading: boolean;
  error?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
}) => (
  <SectionCard
    title="Ops"
    description="Each call your code made to this run, such as training steps, samples and saves, newest first."
    contentClassName="p-0"
  >
    {error ? (
      <div className="flex items-center justify-between gap-3 p-5 text-sm text-muted-foreground">
        <span>Could not load operations.</span>
        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        ) : null}
      </div>
    ) : !loading && !ops.length ? (
      <p className="p-5 text-sm text-muted-foreground">No ops submitted yet.</p>
    ) : (
      <>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-5">Seq</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Op</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead className="text-right">Tokens</TableHead>
                <TableHead className="text-right">Compute</TableHead>
                <TableHead className="pr-5">Timing</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? <SkeletonRows columns={8} rows={4} /> : null}
              {ops.map((op) => {
                const outcome = opOutcome(op);
                const timing =
                  op.finishedAt && op.createdAt
                    ? formatDurationMs(
                        Date.parse(op.finishedAt) - Date.parse(op.createdAt),
                      )
                    : formatTime(op.createdAt);

                return (
                  <TableRow key={op.id}>
                    <TableCell className="pl-5 font-mono text-xs tabular-nums">
                      {op.seq !== null ? formatCount(op.seq) : "—"}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        <Badge
                          variant={
                            op.lane === "sample" ? "secondary" : "outline"
                          }
                        >
                          {op.lane}
                        </Badge>
                        {op.snapshotSeq !== null ? (
                          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                            @{formatCount(op.snapshotSeq)}
                          </code>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {op.type}
                    </TableCell>
                    <TableCell>
                      <TrainerOpStatusBadge status={op.status} />
                    </TableCell>
                    <TableCell className="max-w-md">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "truncate text-xs",
                            op.error
                              ? "text-destructive"
                              : "text-muted-foreground",
                          )}
                          title={outcome}
                        >
                          {outcome}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span>
                        {op.usage.tokens > 0
                          ? formatTokens(op.usage.tokens)
                          : "—"}
                      </span>
                      {op.usage.sampledTokens !== undefined &&
                      op.usage.sampledTokens > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          {formatTokens(op.usage.sampledTokens)} sampled
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                      {formatComputeMs(op.computeMs)}
                    </TableCell>
                    <TableCell className="pr-5 text-xs text-muted-foreground tabular-nums">
                      {timing}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {onLoadMore ? (
          <LoadMore
            hasMore={Boolean(hasMore)}
            loading={Boolean(loadingMore)}
            onLoad={onLoadMore}
          />
        ) : null}
      </>
    )}
  </SectionCard>
);
