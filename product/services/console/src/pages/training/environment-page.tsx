import { useParams } from "@tanstack/react-router";
import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";

import { CodeSnippet } from "@/components/code-snippet";
import { Timestamp } from "@/components/timestamp";
import {
  BackLink,
  DetailList,
  SectionCard,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDownloadEnvironmentBundle, useEnvironment } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import {
  environmentByoRolloutSnippet,
  environmentDescription,
  environmentDisplayRef,
  environmentQuickStartSnippet,
  environmentUpdatedAt,
  formatTaskMemory,
  formatTaskTimeout,
  resolveEnvironmentRef,
} from "@/lib/grad/environments";
import { formatBytes, formatCount } from "@/lib/grad/format";
import { ENVIRONMENT_FORMAT_LABEL } from "@/lib/grad/labels";
import type { Environment } from "@/lib/grad/types";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const EnvironmentPage = () => {
  const { workspaceId } = useProductContext();
  const { name } = useParams({
    from: "/_training/training/environments/$name",
  });
  const ref = resolveEnvironmentRef(name);

  return <EnvironmentPageBody key={`${workspaceId}:${ref}`} envRef={ref} />;
};

const back = <BackLink to="/training/environments">Environments</BackLink>;

const EnvironmentPageBody = ({ envRef }: { envRef: string }) => {
  const env = useEnvironment(envRef);

  if (env.isPending) {
    return (
      <ConsolePage page="training" title="Environment" width="wide" back={back}>
        <div
          role="status"
          aria-label="Loading environment"
          className="space-y-5"
        >
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  if (env.isError) {
    return (
      <ConsolePage page="training" title="Environment" width="wide" back={back}>
        <LoadFailed
          subject="this environment"
          retrying={env.isFetching}
          onRetry={() => void env.refetch()}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return <EnvironmentDetail env={env.data} />;
};

const EnvironmentDetail = ({ env }: { env: Environment }) => {
  const download = useDownloadEnvironmentBundle();
  const [snippetTab, setSnippetTab] = useState<"byo" | "cli">("byo");
  const ref = environmentDisplayRef(env);
  const desc = environmentDescription(env);
  const updated = environmentUpdatedAt(env);
  const hasSpec = Object.keys(env.defaultSpec ?? {}).length > 0;

  return (
    <ConsolePage
      page="training"
      title={ref}
      width="wide"
      back={back}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant="outline" className="font-normal">
            {ENVIRONMENT_FORMAT_LABEL[env.format] ?? env.format}
          </Badge>
          {env.requiresCompose ? (
            <Badge variant="secondary" className="font-normal">
              Compose
            </Badge>
          ) : null}
          <span>
            {formatCount(env.taskCount)} task{env.taskCount === 1 ? "" : "s"}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Updated <Timestamp value={updated} />
          </span>
          {desc ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{desc}</span>
            </>
          ) : null}
        </span>
      }
      actions={
        <Button
          variant="outline"
          disabled={download.isPending}
          onClick={() => download.mutate(env.id)}
        >
          {download.isPending ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Download />
          )}
          Download bundle ({formatBytes(env.bundleBytes)})
        </Button>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
        <div className="min-w-0 space-y-5">
          <SectionCard
            title="BYO rollout & CLI quick start"
            description="Run tasks in your own local runtime and capture rollouts into a training dataset."
          >
            <CodeSnippet
              value={snippetTab}
              onValueChange={setSnippetTab}
              options={[
                { value: "byo", label: "BYO rollouts (grad proxy)" },
                { value: "cli", label: "CLI quick start (grad envs)" },
              ]}
              code={
                snippetTab === "byo"
                  ? environmentByoRolloutSnippet(env.name, env.version)
                  : environmentQuickStartSnippet(ref)
              }
              language="bash"
            />
          </SectionCard>

          <SectionCard
            title={`Tasks (${formatCount(env.tasksMeta.length)})`}
            contentClassName="p-0"
          >
            {env.tasksMeta.length === 0 ? (
              <p className="p-5 text-sm text-muted-foreground">
                No tasks parsed from this bundle.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-5">Task</TableHead>
                      <TableHead>Instruction</TableHead>
                      <TableHead className="text-right">Timeout</TableHead>
                      <TableHead className="pr-5 text-right">
                        Resources
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {env.tasksMeta.map((task) => (
                      <TableRow key={task.name}>
                        <TableCell className="pl-5 font-mono text-xs">
                          <span>{task.name}</span>
                          {task.requiresCompose ? (
                            <span className="block text-[11px] text-muted-foreground">
                              compose
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {task.instructionSummary || "—"}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatTaskTimeout(task.timeoutS)}
                        </TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs tabular-nums">
                          {task.cpus} CPU · {formatTaskMemory(task.memoryMb)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>

          {hasSpec ? (
            <SectionCard title="Default metadata / spec">
              <pre className="overflow-x-auto rounded-lg bg-muted/40 p-3 font-mono text-xs">
                {JSON.stringify(env.defaultSpec, null, 2)}
              </pre>
            </SectionCard>
          ) : null}
        </div>

        <div className="space-y-5">
          <SectionCard title="Details">
            <DetailList
              items={[
                {
                  label: "ID",
                  value: <code className="font-mono text-xs">{env.id}</code>,
                },
                {
                  label: "Reference",
                  value: <code className="font-mono text-xs">{ref}</code>,
                },
                {
                  label: "Format",
                  value: ENVIRONMENT_FORMAT_LABEL[env.format] ?? env.format,
                },
                {
                  label: "Compose",
                  value: env.requiresCompose ? "Required" : "No",
                },
                {
                  label: "Tasks",
                  value: formatCount(env.taskCount),
                },
                {
                  label: "Bundle size",
                  value: formatBytes(env.bundleBytes),
                },
                {
                  label: "SHA-256",
                  value: (
                    <code
                      className="font-mono text-xs"
                      title={env.bundleSha256}
                    >
                      {env.bundleSha256.slice(0, 16)}…
                    </code>
                  ),
                },
                {
                  label: "Created",
                  value: <Timestamp value={env.createdAt} />,
                },
              ]}
            />
          </SectionCard>
        </div>
      </div>
    </ConsolePage>
  );
};
