import { UploadModelDialog } from "@/components/fine-tuning/upload-model-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  CircleArrowUp,
  Download,
  FlaskConical,
  MessageSquare,
  RefreshCw,
  Upload,
} from "@/components/pixel-icons";
import { useState } from "react";

import { getTask, listTaskVersions } from "@/api/tasks";
import { TrafficChart } from "@/components/fine-tuning/traffic-chart";
import { UseModelCard } from "@/components/fine-tuning/use-model-card";
import { UntrainedTaskState } from "@/components/fine-tuning/untrained-task-state";
import {
  VersionActionDialog,
  type VersionAction,
} from "@/components/fine-tuning/version-actions";
import {
  VersionFiles,
  adapterSummary,
} from "@/components/report/version-files";
import {
  DecisionQuestions,
  Detail,
  RailSection,
  VersionFacts,
} from "@/components/report/version-rail";
import { ConsolePage } from "@/pages/console-page";
import {
  tasksKey,
  useTask,
  useTaskActions,
  useTaskVersions,
} from "@/hooks/use-tasks";
import { usePrivateModelName } from "@/hooks/use-private-model-name";
import { useSwitchToResourceWorkspace } from "@/hooks/use-resource-workspace";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { isMissingResourceError } from "@/lib/resource-workspace";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QueryState } from "@/components/fine-tuning/query-state";
import { useProductContext } from "@/hooks/use-product-context";
import type { TaskRow, VersionView } from "@/store/fine-tuning-types";
import {
  currentVersion,
  versionLabels,
  versionTabs,
} from "@/store/fine-tuning-views";

const TaskLoadingState = ({ name }: { name: string }) => (
  <ConsolePage page="tasks" title={name}>
    <div role="status" aria-label="Loading task" className="space-y-6">
      <div className="space-y-4 rounded-xl border bg-card p-5">
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-4 w-48" />
      </div>
      <Skeleton className="h-72 w-full" />
    </div>
  </ConsolePage>
);

export const TaskPage = () => {
  const { workspaceId } = useProductContext();
  const { taskId } = useParams({ from: "/tasks/$taskId" });
  const queryClient = useQueryClient();
  const { version: versionId } = useSearch({ from: "/tasks/$taskId" });
  const query = useTask(taskId);
  // A link to a version moves only to a workspace that holds that version:
  // two workspaces can share a model's name. One key covers the whole visit,
  // so a settled search stays settled through refetches and a workspace
  // picked by hand.
  const history = useTaskVersions(versionId ? (query.data?.name ?? "") : "");
  const taskMissing = isMissingResourceError(query.error);
  const hasVersion = history.data?.some(
    (candidate) => candidate.id === versionId,
  );
  const versionMissing = Boolean(
    versionId && query.data && history.data && !hasVersion,
  );
  const { resolving, retry } = useSwitchToResourceWorkspace({
    resourceKey: versionId
      ? `version:${taskId}:${versionId}`
      : `task:${taskId}`,
    missing: taskMissing || versionMissing,
    found: Boolean(query.data) && (!versionId || Boolean(hasVersion)),
    probe: async (candidateId, signal) => {
      const task = await getTask(candidateId, taskId, signal);
      if (!versionId) return { task, versions: null };
      const versions = (await listTaskVersions(candidateId, task.name, signal))
        .data;
      return versions.some((candidate) => candidate.id === versionId)
        ? { task, versions }
        : null;
    },
    onFound: (workspace, found) => {
      queryClient.setQueryData(
        [...tasksKey(workspace.id), "task", taskId],
        found.task,
      );
      if (found.versions)
        queryClient.setQueryData(
          [...tasksKey(workspace.id), "versions", found.task.name],
          found.versions,
        );
    },
  });

  // A linked version is checked before the page mounts, so a missing one
  // does not swap a loaded page for the loading state while others are
  // searched.
  if (
    query.isPending ||
    resolving ||
    (versionId && query.data && history.isPending)
  )
    return <TaskLoadingState name={taskId} />;

  // A linked version no workspace was found to hold, for a model not here
  // either. The search can fail as well as come up empty, so it can be run
  // again.
  if (taskMissing && versionId) {
    return (
      <ConsolePage page="tasks" title="Version not found">
        <p className="text-sm text-muted-foreground">
          This version of {taskId} wasn’t found in any workspace you can open.
          It may have been removed, or the search may have failed.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => {
              retry();
              void query.refetch();
            }}
          >
            <RefreshCw className={query.isFetching ? "animate-spin" : ""} />
            Try again
          </Button>
          <Link to="/tasks" className="text-sm text-muted-foreground underline">
            Back to models
          </Link>
        </div>
      </ConsolePage>
    );
  }

  if (query.error) {
    return (
      <ConsolePage page="tasks" title="Model">
        <QueryState
          query={{
            isPending: query.isPending,
            error: query.error,
            refetch: () => {
              retry();
              return query.refetch();
            },
          }}
        />
      </ConsolePage>
    );
  }

  if (!query.data) {
    return (
      <ConsolePage page="tasks" title="Task not found">
        <Link to="/tasks" className="text-sm text-muted-foreground underline">
          Back to models
        </Link>
      </ConsolePage>
    );
  }

  return <TaskPageBody key={`${workspaceId}:${taskId}`} task={query.data} />;
};

const versionStatus = (version: VersionView) =>
  version.is_production
    ? "Live"
    : version.status === "available"
      ? "Ready"
      : "Not yet served";

/* A trained version's checkpoint can differ from the one it was checked
   against; say so beside its status. */
const checkpointNote = (version: VersionView) =>
  version.adapter.validated_base_model_revision &&
  !version.adapter.base_model_revision
    ? "Training checkpoint unverified"
    : version.adapter.validated_base_model_revision &&
        version.adapter.base_model_revision !==
          version.adapter.validated_base_model_revision
      ? "Different training checkpoint"
      : null;

/* The selected version's actions and facts, beside the model's traffic. */
const VersionRail = ({
  task,
  version,
  onAction,
  onUpload,
}: {
  task: TaskRow;
  version: VersionView;
  onAction: (action: VersionAction) => void;
  onUpload: () => void;
}) => {
  const modelName = usePrivateModelName();
  const { canEdit } = useTaskActions(task.name);
  const servable = version.status === "available";
  const unservable = "This version is not servable yet.";
  // Promoting an unserved version loads and tests it first, so only
  // permission blocks it.
  const promoteBlocked = canEdit
    ? undefined
    : "Only organization admins can promote a version.";

  return (
    <aside
      aria-label="Version"
      className="flex w-full flex-col lg:sticky lg:top-6 lg:w-72 lg:flex-none"
    >
      <div className="flex flex-col gap-2 pb-5">
        {servable ? (
          <Button asChild>
            <Link
              to="/playground"
              search={{
                model: modelName(task.name, version.name),
                task: task.name,
              }}
            >
              <MessageSquare className="size-4" />
              Try in playground
            </Link>
          </Button>
        ) : (
          <Button disabled title={unservable}>
            <MessageSquare className="size-4" />
            Try in playground
          </Button>
        )}
        {version.is_production ? (
          <Button variant="outline" disabled>
            <Check className="size-4" />
            Promoted
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={Boolean(promoteBlocked)}
            title={promoteBlocked}
            onClick={() => onAction({ kind: "promote", versionId: version.id })}
          >
            <CircleArrowUp className="size-4" />
            Promote
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => onAction({ kind: "download", versionId: version.id })}
        >
          <Download className="size-4" />
          Get weights
        </Button>
        {TRAINING_AVAILABLE ? (
          <Button variant="outline" disabled={!canEdit} onClick={onUpload}>
            <Upload className="size-4" />
            Upload version
          </Button>
        ) : null}
      </div>

      <RailSection title="Version">
        <dl className="flex flex-col gap-2">
          <Detail label="Status">{versionStatus(version)}</Detail>
          <Detail label="Created">
            {new Date(version.created_at).toLocaleDateString(undefined, {
              dateStyle: "medium",
            })}
          </Detail>
          <Detail label="Source">
            {version.adapter.source
              ? version.adapter.source.artifact_id
              : "Uploaded"}
          </Detail>
          {checkpointNote(version) ? (
            <Detail label="Checkpoint">{checkpointNote(version)}</Detail>
          ) : null}
        </dl>
      </RailSection>

      <VersionFacts
        baseModelId={version.base_model_id}
        checkpoint={
          version.adapter.validated_base_model_revision ??
          version.adapter.base_model_revision
        }
        adapter={adapterSummary(version)}
        sizeBytes={version.adapter.size_bytes}
      />

      {version.adapter.format === "decision_bundle" ? (
        <DecisionQuestions questions={version.adapter.questions} />
      ) : null}

      <VersionFiles task={task.name} version={version} />
    </aside>
  );
};

const TaskPageBody = ({ task }: { task: TaskRow }) => {
  const [uploadOpen, setUploadOpen] = useState(false);
  const [versionAction, setVersionAction] = useState<VersionAction | null>(
    null,
  );
  const { canEdit } = useTaskActions(task.name);
  const search = useSearch({ from: "/tasks/$taskId" });
  const navigate = useNavigate({ from: "/tasks/$taskId" });
  const history = useTaskVersions(task.name);
  const versions = history.data ?? [];
  // A link to a version that is not here says so rather than showing another
  // version, whose actions would then act on weights nobody asked for.
  const version = search.version
    ? versions.find((candidate) => candidate.id === search.version)
    : currentVersion(versions);
  const labels = versionLabels(task.name, versions);
  const selectVersion = (next: string | undefined) =>
    void navigate({
      search: ({ version: _previous, ...rest }) =>
        next ? { ...rest, version: next } : rest,
      replace: true,
    });

  return (
    <ConsolePage
      page="tasks"
      title={task.name}
      back={
        <Link
          to="/tasks"
          className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Models
        </Link>
      }
    >
      {history.isPending || history.error ? (
        <QueryState query={history} />
      ) : versions.length ? (
        <Tabs value={version?.id ?? ""} onValueChange={selectVersion}>
          <TabsList
            aria-label="Versions"
            className="overflow-x-auto overflow-y-hidden"
          >
            {versionTabs(versions).map((candidate) => (
              <TabsTrigger
                key={candidate.id}
                value={candidate.id}
                className="shrink-0 gap-2"
              >
                {candidate.is_production ? (
                  <span
                    title="Live: the version your model name points at"
                    className="size-2 rounded-full bg-success ring-[3px] ring-success/25"
                  >
                    <span className="sr-only">Live:</span>
                  </span>
                ) : null}
                {labels.get(candidate.id)}
              </TabsTrigger>
            ))}
          </TabsList>

          {version ? (
            <TabsContent value={version.id}>
              <div className="flex flex-wrap items-start gap-10">
                <div className="flex min-w-0 flex-[999_1_32rem] flex-col gap-6">
                  <TrafficChart />
                  <UseModelCard
                    key={version.id}
                    task={task}
                    version={version}
                    production={versions.find(
                      (candidate) => candidate.is_production,
                    )}
                  />
                </div>
                <VersionRail
                  key={version.id}
                  task={task}
                  version={version}
                  onAction={setVersionAction}
                  onUpload={() => setUploadOpen(true)}
                />
              </div>
            </TabsContent>
          ) : (
            <div
              role="alert"
              className="mt-6 rounded-xl border bg-card px-6 py-10 text-center shadow-sm"
            >
              <p className="text-sm font-medium">Version not found</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {task.name} has no version with this link’s id. It may have been
                removed, or belong to another workspace.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={() => selectVersion(undefined)}
              >
                Show the current version
              </Button>
            </div>
          )}
        </Tabs>
      ) : (
        <div className="flex flex-col gap-5">
          <UntrainedTaskState
            title="No model yet"
            icon={<FlaskConical className="size-5 text-muted-foreground" />}
            action={
              TRAINING_AVAILABLE ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1"
                  disabled={!canEdit}
                  onClick={() => setUploadOpen(true)}
                >
                  <Upload className="size-4" />
                  Upload version
                </Button>
              ) : undefined
            }
          />
          <TrafficChart />
        </div>
      )}

      {uploadOpen ? (
        <UploadModelDialog task={task} onClose={() => setUploadOpen(false)} />
      ) : null}
      {versionAction ? (
        <VersionActionDialog
          task={task}
          action={versionAction}
          onClose={() => setVersionAction(null)}
        />
      ) : null}
    </ConsolePage>
  );
};
