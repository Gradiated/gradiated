import { useNavigate } from "@tanstack/react-router";
import {
  Archive,
  LoaderCircle,
  MoreHorizontal,
  Play,
  Rocket,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Timestamp } from "@/components/timestamp";
import { DeployDialog } from "@/components/training/deploy-dialog";
import { SectionCard, SkeletonRows } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSaveCheckpoint } from "@/hooks/use-grad";
import { formatMetric } from "@/lib/grad/eval-report";
import { formatBytes, formatCount } from "@/lib/grad/format";
import { DEPLOYABLE_FORMATS, FORMAT_LABEL } from "@/lib/grad/labels";
import type { Artifact, Checkpoint } from "@/lib/grad/types";

type Intent = "save" | "run" | "deploy";

const INTENT_COPY: Record<Intent, { title: string; submit: string }> = {
  save: { title: "Save as artifact", submit: "Save" },
  run: {
    title: "Start a run from this checkpoint",
    submit: "Save and continue",
  },
  deploy: { title: "Deploy this checkpoint", submit: "Save and continue" },
};

const ARTIFACT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const defaultArtifactName = (runName: string) =>
  runName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 64) || "checkpoint";

export const CheckpointsTable = ({
  checkpoints,
  loading,
  runName,
  datasetName,
  canDeploy,
}: {
  checkpoints: readonly Checkpoint[];
  loading: boolean;
  runName: string;
  datasetName: string;
  canDeploy: boolean;
}) => {
  const navigate = useNavigate();
  const save = useSaveCheckpoint();
  const [pending, setPending] = useState<{
    checkpoint: Checkpoint;
    intent: Intent;
  } | null>(null);
  const [name, setName] = useState("");
  const [deploying, setDeploying] = useState<Artifact | null>(null);

  const showAttempt = new Set(checkpoints.map((c) => c.attempt)).size > 1;
  const showFormat = new Set(checkpoints.map((c) => c.format)).size > 1;
  const columns = 5 + (showAttempt ? 1 : 0) + (showFormat ? 1 : 0);
  const nameValid = ARTIFACT_NAME_PATTERN.test(name.trim());

  const open = (checkpoint: Checkpoint, intent: Intent) => {
    save.reset();
    setName(defaultArtifactName(runName));
    setPending({ checkpoint, intent });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending) return;

    const { checkpoint, intent } = pending;
    save.mutate(
      { id: checkpoint.id, name: name.trim() },
      {
        onSuccess: (artifact) => {
          setPending(null);

          if (intent === "deploy") {
            setDeploying(artifact);
            return;
          }

          if (intent === "run") {
            void navigate({
              to: "/training/runs/new",
              search: { dataset: datasetName, model: artifact.id },
            });
            return;
          }

          toast.success(`Saved as ${artifact.id}`, {
            action: {
              label: "View",
              onClick: () =>
                void navigate({
                  to: "/training/artifacts/$artifactId",
                  params: { artifactId: artifact.id },
                }),
            },
          });
        },
      },
    );
  };

  return (
    <SectionCard
      title="Checkpoints"
      description="Saved during training and at each eval step. Save one as an artifact to keep it, deploy it or start a new run from it."
      contentClassName="p-0"
    >
      {!loading && !checkpoints.length ? (
        <p className="p-5 text-sm text-muted-foreground">No checkpoints yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-5">Step</TableHead>
                {showAttempt ? <TableHead>Attempt</TableHead> : null}
                <TableHead>Eval score</TableHead>
                {showFormat ? <TableHead>Format</TableHead> : null}
                <TableHead>Size</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="w-12 pr-5">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? <SkeletonRows columns={columns} rows={3} /> : null}
              {[...checkpoints]
                .sort((a, b) => b.step - a.step)
                .map((checkpoint) => (
                  <TableRow
                    key={checkpoint.id}
                    className={checkpoint.best ? "bg-muted/30" : undefined}
                  >
                    <TableCell className="pl-5 font-medium tabular-nums">
                      <span className="flex items-center gap-2">
                        {formatCount(checkpoint.step)}
                        {checkpoint.best ? (
                          <Badge variant="secondary">Best</Badge>
                        ) : null}
                        {checkpoint.final ? (
                          <Badge variant="outline">Final</Badge>
                        ) : null}
                      </span>
                    </TableCell>
                    {showAttempt ? (
                      <TableCell className="tabular-nums">
                        {checkpoint.attempt}
                      </TableCell>
                    ) : null}
                    <TableCell className="tabular-nums">
                      {checkpoint.evalScore === null
                        ? "—"
                        : formatMetric(checkpoint.evalScore)}
                    </TableCell>
                    {showFormat ? (
                      <TableCell className="text-muted-foreground">
                        {checkpoint.format
                          ? (FORMAT_LABEL[checkpoint.format] ??
                            checkpoint.format)
                          : "Training state"}
                      </TableCell>
                    ) : null}
                    <TableCell className="tabular-nums text-muted-foreground">
                      {formatBytes(checkpoint.sizeBytes)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <Timestamp value={checkpoint.expiresAt} fallback="Kept" />
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      {checkpoint.format ? (
                        <CheckpointActions
                          checkpoint={checkpoint}
                          canDeploy={canDeploy}
                          onSelect={(intent) => open(checkpoint, intent)}
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog
        open={pending !== null}
        onOpenChange={(next) => {
          if (!next) setPending(null);
        }}
      >
        <DialogContent>
          <form onSubmit={submit} className="space-y-5">
            <DialogHeader>
              <DialogTitle>
                {pending ? INTENT_COPY[pending.intent].title : null}
              </DialogTitle>
              <DialogDescription>
                {pending
                  ? `Saves step ${formatCount(pending.checkpoint.step)} as a permanent artifact${
                      pending.intent === "run"
                        ? ", then sets up a new run that continues from it."
                        : pending.intent === "deploy"
                          ? ", then deploys it as a model version."
                          : "."
                    }`
                  : null}
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="checkpoint-artifact-name">
                Artifact name
              </FieldLabel>
              <Input
                id="checkpoint-artifact-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
              />
              <FieldDescription>
                Lowercase letters, digits, &apos;.&apos;, &apos;_&apos; and
                &apos;-&apos;. A dated version is added automatically.
              </FieldDescription>
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPending(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!nameValid || save.isPending}>
                {save.isPending ? (
                  <LoaderCircle className="animate-spin" />
                ) : null}
                {pending ? INTENT_COPY[pending.intent].submit : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {deploying ? (
        <DeployDialog
          artifact={deploying}
          open
          onOpenChange={(next) => {
            if (!next) setDeploying(null);
          }}
        />
      ) : null}
    </SectionCard>
  );
};

const CheckpointActions = ({
  checkpoint,
  canDeploy,
  onSelect,
}: {
  checkpoint: Checkpoint;
  canDeploy: boolean;
  onSelect: (intent: Intent) => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Actions for step ${formatCount(checkpoint.step)}`}
      >
        <MoreHorizontal />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={() => onSelect("save")}>
        <Archive />
        Save as artifact
      </DropdownMenuItem>
      {checkpoint.format === "peft_lora" ? (
        <DropdownMenuItem onSelect={() => onSelect("run")}>
          <Play />
          Start a run from here
        </DropdownMenuItem>
      ) : null}
      {checkpoint.format &&
      DEPLOYABLE_FORMATS.has(checkpoint.format) &&
      canDeploy ? (
        <DropdownMenuItem onSelect={() => onSelect("deploy")}>
          <Rocket />
          Deploy
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuContent>
  </DropdownMenu>
);
