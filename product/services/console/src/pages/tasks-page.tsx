import {
  BenchmarkMetric,
  BenchmarkQuality,
} from "@/components/fine-tuning/workload-benchmark";
import { UploadModelDialog } from "@/components/fine-tuning/upload-model-dialog";
import { useTaskActions } from "@/hooks/use-tasks";
import { FlaskRound, Plus } from "@/components/pixel-icons";
import { ModelLabel } from "@/components/model-label";
import { Skeleton } from "@/components/ui/skeleton";
import type { components } from "@/api/schema";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { ConnectDialog } from "@/components/fine-tuning/connect-dialog";
import { TrainingEmptyState } from "@/components/fine-tuning/training-empty-state";
import { SettingsCard } from "@/components/fine-tuning/settings-card";
import { Button } from "@/components/ui/button";
import { TraceCaptureSettings } from "@/components/fine-tuning/trace-capture-settings";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TabsContent } from "@/components/ui/tabs";
import { ConsolePage } from "@/pages/console-page";
import { OptionTabs, type Option } from "@/components/option-select";
import { useProductContext } from "@/hooks/use-product-context";
import { useTasks } from "@/hooks/use-tasks";
import { QueryState } from "@/components/fine-tuning/query-state";

const TABS = [
  { value: "tasks", label: "Models" },
  { value: "settings", label: "Settings" },
] as const satisfies readonly Option<string>[];

export const TasksPage = () => {
  const { workspaceId } = useProductContext();

  return <TasksPageBody key={workspaceId} />;
};

const TasksPageBody = () => {
  const navigate = useNavigate();
  const query = useTasks();
  const tasks = query.data?.data ?? [];
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("tasks");
  const [connectOpen, setConnectOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const { canEdit } = useTaskActions("");

  return (
    <ConsolePage
      page="tasks"
      title="Deployed models"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {tasks.length ? (
            <Button variant="ghost" onClick={() => setConnectOpen(true)}>
              Capture traffic
            </Button>
          ) : null}
          {TRAINING_AVAILABLE ? (
            <>
              <Button variant="outline" asChild>
                <Link to="/training/runs/new">
                  <FlaskRound className="size-4" />
                  Train a model
                </Link>
              </Button>
              <Button disabled={!canEdit} onClick={() => setUploadOpen(true)}>
                <Plus className="size-4" />
                Add model
              </Button>
            </>
          ) : null}
        </div>
      }
    >
      <OptionTabs value={tab} options={TABS} onValueChange={setTab}>
        <TabsContent value="tasks">
          {query.error ? (
            <QueryState query={query} />
          ) : query.isPending || tasks.length ? (
            <TasksTable loading={query.isPending}>
              {tasks.map((task) => (
                <TaskRowView
                  key={task.name}
                  task={task}
                  onOpen={() =>
                    void navigate({
                      to: "/tasks/$taskId",
                      params: { taskId: task.name },
                    })
                  }
                />
              ))}
            </TasksTable>
          ) : (
            <TrainingEmptyState onConnect={() => setConnectOpen(true)} />
          )}
        </TabsContent>

        <TabsContent value="settings">
          <SettingsCard>
            <TraceCaptureSettings />
          </SettingsCard>
        </TabsContent>
      </OptionTabs>

      <ConnectDialog open={connectOpen} onOpenChange={setConnectOpen} />
      {uploadOpen ? (
        <UploadModelDialog onClose={() => setUploadOpen(false)} />
      ) : null}
    </ConsolePage>
  );
};

const TasksTable = ({
  loading = false,
  children,
}: {
  loading?: boolean;
  children?: ReactNode;
}) => (
  <section
    aria-label="Tasks"
    aria-busy={loading}
    className="overflow-hidden rounded-lg border bg-card"
  >
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 pl-5">Task</TableHead>
          <TableHead className="h-11 px-4">Model</TableHead>
          <TableHead className="h-11 px-4">Replaces</TableHead>
          <TableHead className="h-11 px-4">Cost</TableHead>
          <TableHead className="h-11 px-4">Speed</TableHead>
          <TableHead className="h-11 px-4">Quality</TableHead>
          <TableHead className="h-11 pr-5">Last updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading
          ? Array.from({ length: 5 }, (_, index) => (
              <TableRow key={index} aria-hidden="true">
                {["w-32", "w-40", "w-32", "w-16", "w-20", "w-40", "w-20"].map(
                  (width, column) => (
                    <TableCell
                      key={column}
                      className={
                        column === 0
                          ? "h-14 pl-5"
                          : column === 6
                            ? "pr-5"
                            : "px-4"
                      }
                    >
                      <Skeleton className={`h-4 ${width}`} />
                    </TableCell>
                  ),
                )}
              </TableRow>
            ))
          : null}
        {children}
      </TableBody>
    </Table>
  </section>
);

const trainedDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
});

const TaskRowView = ({
  task,
  onOpen,
}: {
  task: components["schemas"]["TaskListItem"];
  onOpen: () => void;
}) => {
  const benchmark = task.workload_benchmark;
  const version = task.latest_version?.name;

  return (
    <TableRow className="cursor-pointer" onClick={onOpen}>
      <TableCell className="h-14 pl-5 font-medium">
        <Link
          to="/tasks/$taskId"
          params={{ taskId: task.name }}
          onClick={(event) => event.stopPropagation()}
          className="rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {task.name}
        </Link>
      </TableCell>
      <TableCell className="px-4">
        {version ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              {version}
            </code>
          </span>
        ) : (
          <span className="text-muted-foreground">No model yet</span>
        )}
      </TableCell>
      <TableCell className="px-4">
        <ModelLabel
          id={
            benchmark ? benchmark.comparison_model_id : task.comparison_model_id
          }
          className="text-muted-foreground"
        />
      </TableCell>
      <TableCell className="px-4 tabular-nums">
        {benchmark?.cost ? (
          <BenchmarkMetric benchmark={benchmark} metric="cost" />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="px-4 tabular-nums">
        {benchmark?.speed ? (
          <BenchmarkMetric benchmark={benchmark} metric="speed" />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="px-4">
        {benchmark?.quality ? (
          <BenchmarkQuality benchmark={benchmark} />
        ) : (
          <span className="text-muted-foreground tabular-nums">—</span>
        )}
      </TableCell>
      <TableCell className="pr-5 text-muted-foreground">
        {task.latest_version?.created_at
          ? trainedDate.format(new Date(task.latest_version.created_at))
          : "—"}
      </TableCell>
    </TableRow>
  );
};
