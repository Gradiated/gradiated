import { Trash2 } from "@/components/pixel-icons";

import { Timestamp } from "@/components/timestamp";
import { SnapshotStatusBadge } from "@/components/training/status-badge";
import { SectionCard } from "@/components/training/training-ui";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount } from "@/lib/grad/format";
import { isEndedTrainer } from "@/lib/grad/trainers";
import type { Snapshot, Trainer } from "@/lib/grad/types";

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
