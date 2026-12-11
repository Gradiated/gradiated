import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  CircleCheck,
  CircleStop,
  Download,
  LoaderCircle,
  Play,
  RefreshCw,
  Rocket,
} from "@/components/pixel-icons";
import { useId, useMemo, useState, type ReactNode } from "react";

import { ModelLabel } from "@/components/model-label";
import { Timestamp } from "@/components/timestamp";
import { CheckpointsTable } from "@/components/training/checkpoints-table";
import { CopyIdChip } from "@/components/training/cli-command-dialogs";
import { DeployDialog } from "@/components/training/deploy-dialog";
import { EvalReportCard } from "@/components/training/eval-report-card";
import { ModelRunView } from "@/components/training/model-run-view";
import {
  EvalChart,
  LossChart,
  StepCharts,
} from "@/components/training/run-charts";
import {
  DeployRunDialog,
  DownloadRunArtifactDialog,
} from "@/components/training/run-model-dialogs";
import { RunProgress } from "@/components/training/run-progress";
import { RunTimeline } from "@/components/training/run-timeline";
import { RunStatusBadge } from "@/components/training/status-badge";
import {
  BackLink,
  DetailList,
  HeaderMeta,
  HeaderMetaItem,
  SectionCard,
  Stat,
  StatGrid,
} from "@/components/training/training-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  gradKeys,
  gradSessionFor,
  useArtifact,
  useCheckpoints,
  useDownloadArtifact,
  useRun,
  useRunActions,
} from "@/hooks/use-grad";
import { useArtifactDeployments } from "@/hooks/use-tasks";
import { useProductContext } from "@/hooks/use-product-context";
import { useSwitchToResourceWorkspace } from "@/hooks/use-resource-workspace";
import { useRunEvents, type RunEventsState } from "@/hooks/use-run-events";
import { formatMetric } from "@/lib/grad/eval-report";
import { formatCost, formatSci, formatTokens } from "@/lib/grad/format";
import {
  canResumeRun,
  DEPLOYABLE_FORMATS,
  isTerminalRun,
  RECIPE_LABEL,
} from "@/lib/grad/labels";
import { lossSeries } from "@/lib/grad/run-events";
import { isRunStopping } from "@/lib/grad/run-lifecycle";
import { modelShapeOf, runModelId } from "@/lib/grad/run-report";
import type { Run } from "@/lib/grad/types";
import { isMissingGradResourceError } from "@/lib/resource-workspace";
import { canManageOrganization } from "@/lib/roles";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

const back = <BackLink to="/training/runs">Runs</BackLink>;

export const RunPage = () => {
  const { workspaceId } = useProductContext();
  const { runId } = useParams({ from: "/_training/training/runs/$runId" });
  const queryClient = useQueryClient();
  const run = useRun(runId);
  const { resolving, retry } = useSwitchToResourceWorkspace({
    resourceKey: `run:${runId}`,
    missing: isMissingGradResourceError(run.error),
    found: Boolean(run.data),
    probe: async (candidateId, signal) => {
      const session = gradSessionFor(queryClient, candidateId);
      if (!session) return null;

      return session.grad.api.getRun(runId, { signal });
    },
    onFound: (workspace, found) => {
      queryClient.setQueryData(gradKeys.run(workspace.id, runId), found);
    },
  });

  if (run.isPending || resolving) {
    return (
      <ConsolePage page="training" title="Training run" back={back}>
        <div role="status" aria-label="Loading run" className="space-y-5">
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  if (run.isError) {
    return (
      <ConsolePage page="training" title="Training run" back={back}>
        <LoadFailed
          subject="this run"
          retrying={run.isFetching}
          onRetry={() => {
            retry();
            void run.refetch();
          }}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return <RunDetail key={`${workspaceId}:${runId}`} run={run.data} />;
};

const LiveIndicator = ({
  state,
  onRetry,
}: {
  state: RunEventsState;
  onRetry: () => void;
}) =>
  state === "failed" ? (
    <Button variant="outline" size="sm" onClick={onRetry}>
      <RefreshCw />
      Reconnect
    </Button>
  ) : state === "live" || state === "connecting" ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-1.5 rounded-full bg-success ring-2 ring-success/25" />
      {state === "live" ? "Live" : "Connecting"}
    </span>
  ) : null;

const RunDetail = ({ run }: { run: Run }) => {
  const { selectedOrganization } = useProductContext();
  const stream = useRunEvents(run.id);
  const checkpoints = useCheckpoints(run.id);
  const artifact = useArtifact(run.artifactId);
  const download = useDownloadArtifact();
  const { cancel, resume } = useRunActions(run.id);
  const stopping = isRunStopping(run);
  const resumable = canResumeRun(run.status);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [dialog, setDialog] = useState<"download" | "deploy" | null>(null);
  const deployments = useArtifactDeployments(
    modelShapeOf(run.recipeKind) && run.status === "completed" && artifact.data
      ? `${artifact.data.name}@${artifact.data.version}`
      : null,
    runModelId(run),
  );
  const canDeploy = canManageOrganization(selectedOrganization);
  const series = useMemo(() => lossSeries(stream.events), [stream.events]);
  const metric = run.latestMetric;
  const trainLoss = series.at(-1)?.loss ?? metric?.loss;
  const evalLoss =
    series.findLast((point) => point.evalLoss !== undefined)?.evalLoss ??
    metric?.evalLoss;

  const adapterSummary =
    run.resolvedConfig.adapter.kind === "lora"
      ? `LoRA r${run.resolvedConfig.adapter.rank} α${run.resolvedConfig.adapter.alpha}`
      : run.resolvedConfig.adapter.kind;

  const shape = modelShapeOf(run.recipeKind);
  const generalSettings = [
    {
      label: "Learning rate",
      value: (
        <span className="tabular-nums">{formatSci(run.resolvedConfig.lr)}</span>
      ),
    },
    {
      label: "Batch size",
      value: (
        <span className="tabular-nums">{run.resolvedConfig.batchSize}</span>
      ),
    },
    {
      label: "Epochs",
      value: <span className="tabular-nums">{run.resolvedConfig.epochs}</span>,
    },
  ];
  const configuration = (
    <SectionCard title="Configuration">
      <DetailList
        items={[
          { label: "Recipe", value: RECIPE_LABEL[run.recipeKind] },
          {
            label: "Base model",
            value: <ModelLabel id={runModelId(run)} />,
          },
          { label: "Adapter", value: adapterSummary },
          ...generalSettings,
        ]}
      />
    </SectionCard>
  );

  return (
    <ConsolePage
      page="training"
      title={run.name}
      badge={<RunStatusBadge status={run.status} />}
      back={back}
      description={
        <HeaderMeta>
          <HeaderMetaItem label="Base model">
            <ModelLabel
              id={runModelId(run)}
              className="text-foreground"
              iconClassName="size-3.5"
            />
          </HeaderMetaItem>
          <HeaderMetaItem label="Dataset">
            <Link
              to="/training/datasets/$datasetName"
              params={{ datasetName: run.datasetName }}
              className="text-foreground underline-offset-4 hover:underline"
            >
              {run.datasetName} v{run.datasetVersion}
            </Link>
          </HeaderMetaItem>
          <HeaderMetaItem label="Created">
            <span className="text-foreground">
              <Timestamp value={run.createdAt} relative="always" />
            </span>
          </HeaderMetaItem>
        </HeaderMeta>
      }
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <CopyIdChip id={run.id} label="Copy run ID" />
          {artifact.data && (!shape || run.status === "completed") ? (
            shape ? (
              <>
                <Button variant="outline" onClick={() => setDialog("download")}>
                  <Download />
                  Download
                </Button>
                {deployments.length ? (
                  <Button variant="outline" onClick={() => setDialog("deploy")}>
                    <CircleCheck className="text-success" />
                    Deployed
                  </Button>
                ) : canDeploy ? (
                  <Button onClick={() => setDialog("deploy")}>
                    <Rocket />
                    Deploy
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  disabled={download.isPending}
                  onClick={() => {
                    if (artifact.data) download.mutate(artifact.data.id);
                  }}
                >
                  {download.isPending ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Download />
                  )}
                  Download
                </Button>
                {canDeploy &&
                artifact.data.format &&
                DEPLOYABLE_FORMATS.has(artifact.data.format) ? (
                  <Button onClick={() => setDialog("deploy")}>
                    <Rocket />
                    Deploy
                  </Button>
                ) : null}
              </>
            )
          ) : null}
          {!isTerminalRun(run.status) && !stopping ? (
            <Button
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              {cancel.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <CircleStop />
              )}
              Cancel run
            </Button>
          ) : null}
          {resumable ? (
            <Button
              variant="outline"
              disabled={stopping || resume.isPending}
              onClick={() =>
                run.status === "stopped_budget"
                  ? setResumeOpen(true)
                  : resume.mutate(undefined, {
                      onSuccess: ({ resumed }) => {
                        if (resumed) stream.retry();
                      },
                    })
              }
            >
              {resume.isPending ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Play />
              )}
              Resume
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-5">
        {shape && run.status === "completed" ? null : <RunProgress run={run} />}
        {run.artifactId && artifact.isError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground"
          >
            <span>
              Could not load this run&apos;s artifact, so Download and Deploy
              are unavailable.
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={artifact.isFetching}
              onClick={() => void artifact.refetch()}
            >
              <RefreshCw
                className={artifact.isFetching ? "animate-spin" : ""}
              />
              Retry
            </Button>
          </div>
        ) : null}
        {resume.data?.resumed === false &&
        resume.data.run.attempt === run.attempt &&
        run.status === "cancelled" &&
        !stopping ? (
          <p role="status" className="text-sm text-muted-foreground">
            The worker has stopped. Choose Resume to continue this run.
          </p>
        ) : null}

        {shape ? (
          <ModelRunView
            run={run}
            shape={shape}
            stepLoss={series}
            details={
              checkpoints.data?.length || stream.events.length ? (
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)]">
                  <div className="min-w-0 space-y-5">
                    {checkpoints.data?.length ? (
                      <CheckpointsTable
                        checkpoints={checkpoints.data}
                        loading={false}
                        runName={run.name}
                        datasetName={run.datasetName}
                        canDeploy={canManageOrganization(selectedOrganization)}
                      />
                    ) : null}
                  </div>
                  {stream.events.length ? (
                    <RunTimeline
                      events={stream.events}
                      live={
                        <LiveIndicator
                          state={stream.state}
                          onRetry={stream.retry}
                        />
                      }
                    />
                  ) : null}
                </div>
              ) : null
            }
          />
        ) : (
          <>
            <StatGrid>
              <Stat
                label="Train loss"
                value={trainLoss === undefined ? "—" : formatMetric(trainLoss)}
              />
              <Stat
                label="Eval loss"
                value={evalLoss == null ? "—" : formatMetric(evalLoss)}
              />
              <Stat
                label="Tokens"
                value={formatTokens(run.tokensProcessed)}
                detail={`${formatCost(run.pricePerMillionTokens)} per million`}
              />
              <Stat
                label="Cost"
                value={formatCost(run.costUsd)}
                detail={
                  run.maxCostUsd === null
                    ? "No cost cap"
                    : `Cap ${formatCost(run.maxCostUsd)}`
                }
              />
            </StatGrid>

            <div className="grid gap-5 lg:grid-cols-2">
              <LossChart events={stream.events} />
              <EvalChart events={stream.events} />
            </div>
            <StepCharts events={stream.events} />

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)]">
              <div className="min-w-0 space-y-5">
                <EvalReportCard
                  kind={run.recipeKind}
                  report={run.evalReport}
                  checkpointEvals={run.checkpointEvals}
                />
                <CheckpointsTable
                  checkpoints={checkpoints.data ?? []}
                  loading={checkpoints.isPending}
                  runName={run.name}
                  datasetName={run.datasetName}
                  canDeploy={canManageOrganization(selectedOrganization)}
                />
                {configuration}
              </div>
              <RunTimeline
                events={stream.events}
                live={
                  <LiveIndicator state={stream.state} onRetry={stream.retry} />
                }
              />
            </div>
          </>
        )}
        {stream.state === "failed" ? (
          <p className="text-sm text-muted-foreground">
            Live updates stopped: {stream.error?.message}
          </p>
        ) : null}
      </div>

      {shape && artifact.data && dialog === "download" ? (
        <DownloadRunArtifactDialog
          run={run}
          shape={shape}
          artifact={artifact.data}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {shape && dialog === "deploy" ? (
        <DeployRunDialog
          run={run}
          deployment={deployments[0] ?? null}
          shape={shape}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {!shape && artifact.data && dialog === "deploy" ? (
        <DeployDialog
          artifact={artifact.data}
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
        />
      ) : null}
      {resumeOpen && run.status === "stopped_budget" && !stopping ? (
        <ResumeDialog
          run={run}
          pending={resume.isPending}
          onClose={() => setResumeOpen(false)}
          onResume={(maxCostUsd) =>
            resume.mutate(maxCostUsd, {
              onSuccess: ({ resumed }) => {
                if (!resumed) return;
                setResumeOpen(false);
                stream.retry();
              },
            })
          }
        />
      ) : null}
    </ConsolePage>
  );
};

const ResumeDialog = ({
  run,
  pending,
  onClose,
  onResume,
}: {
  run: Run;
  pending: boolean;
  onClose: () => void;
  onResume: (maxCostUsd: number) => void;
}) => {
  const id = useId();
  const [cap, setCap] = useState(String((run.maxCostUsd ?? run.costUsd) * 2));
  const value = Number(cap);
  const valid = Number.isFinite(value) && value > run.costUsd;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) onResume(value);
          }}
        >
          <DialogHeader>
            <DialogTitle>Resume with a higher cost cap</DialogTitle>
            <DialogDescription>
              The run stopped at its {formatCost(run.maxCostUsd ?? 0)} cap after
              spending {formatCost(run.costUsd)}. It resumes from its latest
              checkpoint.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={id}>New cost cap (USD)</FieldLabel>
            <Input
              id={id}
              inputMode="decimal"
              value={cap}
              onChange={(event) => setCap(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : null}
              Resume run
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
