import { ExternalLink, LoaderCircle, Plus, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { Timestamp } from "@/components/timestamp";
import {
  ImportStatusBadge,
  StatusBadge,
} from "@/components/training/status-badge";
import { TableCard } from "@/components/training/training-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSyncSource } from "@/hooks/use-grad";
import { formatCount, formatCronSchedule } from "@/lib/grad/format";
import { benchmarkLabel } from "@/lib/grad/labels";
import type { ImportJob, Source } from "@/lib/grad/types";

const PROVIDER_LABEL: Record<Source["provider"]["kind"], string> = {
  langfuse: "Langfuse",
  langsmith: "LangSmith",
  braintrust: "Braintrust",
  posthog: "PostHog",
  phoenix: "Arize Phoenix",
  gradiated: "Gradiated traces",
};

const LangfuseIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M5 5v14h14" />
    <path d="M9 14l4-5 3 3 3-4" />
  </svg>
);

const PostHogIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M4 15c0-4 3.5-7 8-7s8 3 8 7" />
    <path d="M4 15h16" />
    <path d="M7 8l1-3m4 3V4m5 4 1-3" />
    <circle cx="15.5" cy="12" r="0.8" fill="currentColor" />
  </svg>
);

const LangSmithIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="14" width="6" height="6" rx="1.5" />
    <path d="M10 7h3a2 2 0 0 1 2 2v5" />
    <path d="M7 10v5a2 2 0 0 0 2 2h5" />
  </svg>
);

const BraintrustIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <circle cx="12" cy="12" r="8" />
    <path d="M9 9.5c0-1.1.9-2 2-2h1.5a2 2 0 0 1 0 4H10" />
    <path d="M10 11.5h2.2a2.2 2.2 0 0 1 0 4.5H9.5" />
    <path d="M9.5 7.5v8.5" />
  </svg>
);

const PhoenixIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="size-4 shrink-0"
  >
    <path d="M12 3c2 3 5 4.5 5 8.5a5 5 0 0 1-10 0C7 7.5 10 6 12 3Z" />
    <path d="M12 11v7" />
    <path d="M9.5 16.5L12 18l2.5-1.5" />
  </svg>
);

export interface SourceIntegrationOption {
  id: "langfuse" | "posthog" | "langsmith" | "braintrust" | "phoenix";
  name: string;
  description: string;
  docsUrl: string;
  icon: () => ReactNode;
}

export const SOURCE_INTEGRATIONS: readonly SourceIntegrationOption[] = [
  {
    id: "langfuse",
    name: "Langfuse",
    description: "Sync LLM traces, generations, and human/LLM scores.",
    docsUrl: "https://gradiated.com/docs/training/integrations/langfuse",
    icon: LangfuseIcon,
  },
  {
    id: "posthog",
    name: "PostHog",
    description: "Import AI generation events and product outcome signals.",
    docsUrl: "https://gradiated.com/docs/training/integrations/posthog",
    icon: PostHogIcon,
  },
  {
    id: "langsmith",
    name: "LangSmith",
    description: "Pull LangChain and LangGraph runs with feedback tags.",
    docsUrl: "https://gradiated.com/docs/training/integrations/langsmith",
    icon: LangSmithIcon,
  },
  {
    id: "braintrust",
    name: "Braintrust",
    description: "Ingest logged experiment traces and evaluation scores.",
    docsUrl: "https://gradiated.com/docs/training/integrations/braintrust",
    icon: BraintrustIcon,
  },
  {
    id: "phoenix",
    name: "Arize Phoenix",
    description: "Connect OpenInference spans and trace annotations.",
    docsUrl: "https://gradiated.com/docs/training/integrations/phoenix",
    icon: PhoenixIcon,
  },
];

export const AddSourceDialog = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Add a trace source</DialogTitle>
        <DialogDescription>
          Choose an observability provider to view the setup guide and connect
          automatic syncing to this dataset.
        </DialogDescription>
      </DialogHeader>
      <div className="divide-y rounded-lg border">
        {SOURCE_INTEGRATIONS.map((integration) => {
          const Icon = integration.icon;
          return (
            <a
              key={integration.id}
              href={integration.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 px-4 py-3 text-left transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-muted/50"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40 text-foreground">
                <Icon />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">
                  {integration.name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {integration.description}
                </span>
              </span>
              <ExternalLink
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </a>
          );
        })}
      </div>
    </DialogContent>
  </Dialog>
);

export const SourcesTable = ({
  sources,
  canSync,
  onAddSource,
}: {
  sources: readonly Source[];
  canSync: boolean;
  onAddSource?: () => void;
}) => {
  const sync = useSyncSource();

  return (
    <div className="space-y-3">
      {onAddSource ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAddSource}
          >
            <Plus />
            Add source
          </Button>
        </div>
      ) : null}
      <TableCard label="Sources">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-11 pl-5">Provider</TableHead>
              <TableHead className="h-11">Status</TableHead>
              <TableHead className="h-11">Schedule</TableHead>
              <TableHead className="h-11">Last sync</TableHead>
              <TableHead className="h-11 pr-5 text-right">Sync</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sources.map((source) => {
              const syncing =
                source.lastSync?.status === "queued" ||
                source.lastSync?.status === "running" ||
                (sync.isPending && sync.variables === source.id);
              const schedule = source.schedule
                ? formatCronSchedule(source.schedule)
                : null;

              return (
                <TableRow key={source.id} className="align-top">
                  <TableCell className="py-3 pl-5">
                    <p className="font-medium">
                      {PROVIDER_LABEL[source.provider.kind]}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[source.provider.project, source.provider.host]
                        .filter(Boolean)
                        .join(" · ") || "Default project"}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-sm py-3 whitespace-normal">
                    {source.status === "paused" ? (
                      <StatusBadge label="Paused" tone="warning" />
                    ) : source.lastError ? (
                      <StatusBadge label="Failing" tone="danger" />
                    ) : (
                      <StatusBadge label="Active" tone="success" />
                    )}
                    {source.lastError ? (
                      <p className="mt-1.5 text-xs text-destructive">
                        {source.lastError}
                        {source.lastErrorAt ? (
                          <>
                            {" ("}
                            <Timestamp value={source.lastErrorAt} />
                            {`, ${source.consecutiveFailures} failed in a row)`}
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    {source.pausedReason ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {source.pausedReason}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="py-3">
                    {schedule ? (
                      <>
                        <span
                          className="text-sm"
                          title={`Cron: ${schedule.raw}`}
                        >
                          {schedule.label}
                        </span>
                        {source.nextSyncAt ? (
                          <p className="text-xs text-muted-foreground">
                            Next <Timestamp value={source.nextSyncAt} />
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">On request</span>
                    )}
                  </TableCell>
                  <TableCell className="py-3">
                    {source.lastSync ? (
                      <div className="space-y-1">
                        <ImportStatusBadge status={source.lastSync.status} />
                        <p className="text-xs text-muted-foreground">
                          <Timestamp
                            value={
                              source.lastSync.finishedAt ??
                              source.lastSync.createdAt
                            }
                          />
                        </p>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Never</span>
                    )}
                  </TableCell>
                  <TableCell className="py-3 pr-5 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canSync || syncing}
                      title={
                        canSync
                          ? undefined
                          : "Only workspace admins can sync sources."
                      }
                      onClick={() =>
                        sync.mutate(source.id, {
                          onSuccess: () => toast.success("Sync started"),
                        })
                      }
                    >
                      {syncing ? (
                        <LoaderCircle className="animate-spin" />
                      ) : (
                        <RefreshCw />
                      )}
                      Sync now
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
};

const CONNECTOR_LABEL: Record<ImportJob["connector"], string> = {
  auto: "Detected",
  grad_trajectories: "grad trajectories",
  openai_chat: "OpenAI chat",
  gradiated: "Gradiated traces",
  otel: "OpenTelemetry",
  langfuse: "Langfuse",
  posthog: "PostHog",
  braintrust: "Braintrust",
  langsmith: "LangSmith",
};

const importOrigin = (job: ImportJob) => {
  const kind = job.source.kind;

  if (kind === "upload") return "CLI / file push";
  if (kind === "hf")
    return `Hugging Face ${String(job.source.repo ?? "")}`.trim();
  if (kind === "benchmark") {
    const name = String(job.source.benchmark ?? "");

    return name ? `Benchmark ${benchmarkLabel(name)}` : "Benchmark";
  }
  if (kind === "source") return "Source sync";

  return CONNECTOR_LABEL[job.connector];
};

export const ImportsTable = ({
  imports,
}: {
  imports: readonly ImportJob[];
}) => (
  <TableCard label="Imports">
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 pl-5">Import</TableHead>
          <TableHead className="h-11">Status</TableHead>
          <TableHead className="h-11 text-right">Added</TableHead>
          <TableHead className="h-11 text-right">Dropped</TableHead>
          <TableHead className="h-11">Version</TableHead>
          <TableHead className="h-11 pr-5">Started</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {imports.map((job) => (
          <TableRow key={job.id} className="align-top">
            <TableCell className="py-3 pl-5">
              <p className="font-medium">{importOrigin(job)}</p>
              <p className="text-xs text-muted-foreground">
                {CONNECTOR_LABEL[job.connector]} format
              </p>
            </TableCell>
            <TableCell className="max-w-sm py-3 whitespace-normal">
              <ImportStatusBadge status={job.status} />
              {job.error ? (
                <p className="mt-1.5 text-xs text-destructive">{job.error}</p>
              ) : null}
              {job.dropReasons.length ? (
                <details className="mt-1.5 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">
                    Why rows were dropped
                  </summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {job.dropReasons.slice(0, 10).map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </TableCell>
            <TableCell className="py-3 text-right tabular-nums">
              {formatCount(job.importedCount)}
            </TableCell>
            <TableCell className="py-3 text-right tabular-nums text-muted-foreground">
              {formatCount(job.droppedCount)}
            </TableCell>
            <TableCell className="py-3 tabular-nums">
              {job.datasetVersion ? `v${job.datasetVersion}` : "—"}
            </TableCell>
            <TableCell className="py-3 pr-5 text-muted-foreground">
              <Timestamp value={job.createdAt} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </TableCard>
);
