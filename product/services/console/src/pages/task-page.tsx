import { UploadModelDialog } from "@/components/fine-tuning/upload-model-dialog";
import { Upload } from "@/components/pixel-icons";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, FlaskRound } from "@/components/pixel-icons";
import { useState } from "react";

import { TaskModelTab } from "@/components/fine-tuning/task-model-tab";
import {
  VersionActionDialog,
  type VersionAction,
} from "@/components/fine-tuning/version-actions";
import { ConsolePage } from "@/pages/console-page";
import { useTask, useTaskActions } from "@/hooks/use-tasks";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/fine-tuning/query-state";
import { useProductContext } from "@/hooks/use-product-context";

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

  return <TaskPageBody key={`${workspaceId}:${taskId}`} />;
};

const TaskPageBody = () => {
  const { taskId } = useParams({ from: "/tasks/$taskId" });
  const query = useTask(taskId);
  const task = query.data;
  const [uploadOpen, setUploadOpen] = useState(false);
  const { canEdit } = useTaskActions(taskId);
  const [versionAction, setVersionAction] = useState<VersionAction | null>(
    null,
  );

  if (query.isPending) return <TaskLoadingState name={taskId} />;

  if (query.error) {
    return (
      <ConsolePage page="tasks" title="Model">
        <QueryState query={query} />
      </ConsolePage>
    );
  }

  if (!task) {
    return (
      <ConsolePage page="tasks" title="Task not found">
        <Link to="/tasks" className="text-sm text-muted-foreground underline">
          Back to models
        </Link>
      </ConsolePage>
    );
  }

  return (
    <ConsolePage
      page="tasks"
      title={task.name}
      actions={
        TRAINING_AVAILABLE ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" asChild>
              <Link to="/training/runs/new">
                <FlaskRound className="size-4" />
                Train a model
              </Link>
            </Button>
            <Button
              variant="outline"
              disabled={!canEdit}
              onClick={() => setUploadOpen(true)}
            >
              <Upload className="size-4" />
              Upload version
            </Button>
          </div>
        ) : undefined
      }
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
      <TaskModelTab task={task} onVersionAction={setVersionAction} />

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
