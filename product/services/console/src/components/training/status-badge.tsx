import { Badge } from "@/components/ui/badge";
import {
  EVAL_STATUS,
  IMPORT_STATUS,
  RUN_STATUS,
  SNAPSHOT_STATUS,
  TRAINER_OP_STATUS,
  TRAINER_STATUS,
  type Tone,
} from "@/lib/grad/labels";
import type {
  EvalStatus,
  RunStatus,
  SnapshotStatus,
  TrainerOpStatus,
  TrainerStatus,
} from "@/lib/grad/types";
import { cn } from "@/lib/utils";

const DOT: Record<Tone, string> = {
  neutral: "bg-muted-foreground/50",
  active: "bg-success ring-2 ring-success/25",
  success: "bg-success",
  warning: "bg-[#c48a12]",
  danger: "bg-destructive",
};

export const StatusBadge = ({
  label,
  tone,
  title,
  className,
}: {
  label: string;
  tone: Tone;
  title?: string;
  className?: string;
}) => (
  <Badge
    variant="outline"
    title={title}
    className={cn(
      "gap-1.5 bg-card font-normal",
      tone === "danger" && "border-destructive/30 text-destructive",
      className,
    )}
  >
    <span className={cn("size-1.5 rounded-full", DOT[tone])} />
    {label}
  </Badge>
);

export const RunStatusBadge = ({ status }: { status: RunStatus }) => (
  <StatusBadge {...RUN_STATUS[status]} />
);

export const EvalStatusBadge = ({ status }: { status: EvalStatus }) => (
  <StatusBadge
    {...(EVAL_STATUS[status] ?? { label: status, tone: "neutral" })}
  />
);

export const ImportStatusBadge = ({
  status,
}: {
  status: keyof typeof IMPORT_STATUS;
}) => <StatusBadge {...IMPORT_STATUS[status]} />;

export const TrainerStatusBadge = ({ status }: { status: TrainerStatus }) => (
  <StatusBadge
    {...(TRAINER_STATUS[status] ?? { label: status, tone: "neutral" })}
  />
);

export const TrainerOpStatusBadge = ({
  status,
}: {
  status: TrainerOpStatus;
}) => (
  <StatusBadge
    {...(TRAINER_OP_STATUS[status] ?? { label: status, tone: "neutral" })}
  />
);

export const SnapshotStatusBadge = ({ status }: { status: SnapshotStatus }) => (
  <StatusBadge
    {...(SNAPSHOT_STATUS[status] ?? { label: status, tone: "neutral" })}
  />
);

export const toneText: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  active: "text-success",
  success: "text-success",
  warning: "text-[#9a6a00] dark:text-amber-300",
  danger: "text-destructive",
};
