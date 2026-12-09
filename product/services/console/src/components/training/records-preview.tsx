import {
  ChevronDown,
  ChevronRight,
  Code2,
  MessagesSquare,
  Wrench,
} from "lucide-react";
import { Fragment, useEffect, useState } from "react";

import { OptionSelect } from "@/components/option-select";
import { TraceView } from "@/components/report/trace-view";
import {
  LoadMore,
  SkeletonRows,
  TableCard,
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
import { useDatasetRecords } from "@/hooks/use-grad";
import { versionRefusal } from "@/lib/grad/dataset-versions";
import {
  GRAD_ERROR_GUIDANCE,
  gradErrorCode,
  gradErrorMessage,
} from "@/lib/grad/errors";
import { formatCount } from "@/lib/grad/format";
import {
  recordDetails,
  recordPreview,
  recordScores,
  recordStats,
  recordToTraceView,
} from "@/lib/grad/records";
import type { DatasetRecord } from "@/lib/grad/types";
import { cn } from "@/lib/utils";
import { LoadFailed } from "@/pages/console-page";

const ROLE_LABEL: Partial<Record<NonNullable<DatasetRecord["role"]>, string>> =
  {
    desirable: "Desirable",
    undesirable: "Undesirable",
    rollout: "Rollout",
    anchor: "Anchor",
    positive: "Positive",
    negative: "Negative",
  };

const formatValue = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, "");

const RecordDetailsStrip = ({ record }: { record: DatasetRecord }) => {
  const details = recordDetails(record);
  const role = record.role ? ROLE_LABEL[record.role] : undefined;
  const chips = [
    ...details.scores.map(([name, value]) => ({ name, value, kind: "score" })),
    ...details.metrics.map(([name, value]) => ({
      name,
      value,
      kind: "metric",
    })),
  ];

  if (
    !chips.length &&
    !role &&
    !details.expectedOutput &&
    !details.tools.length
  )
    return null;

  return (
    <div className="space-y-3">
      {chips.length || role ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {role ? <Badge variant="outline">{role}</Badge> : null}
          {chips.map((chip) => (
            <span
              key={`${chip.kind}:${chip.name}`}
              title={chip.kind === "score" ? "Score" : "Metric"}
              className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 text-xs"
            >
              <span className="text-muted-foreground">{chip.name}</span>
              <span className="font-medium tabular-nums">
                {formatValue(chip.value)}
              </span>
            </span>
          ))}
        </div>
      ) : null}
      {details.expectedOutput ? (
        <div className="rounded-lg border bg-muted/30 px-3 py-2">
          <p className="text-[11px] font-medium text-muted-foreground">
            Reference answer
          </p>
          <pre className="mt-1 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap">
            {details.expectedOutput}
          </pre>
        </div>
      ) : null}
      {details.tools.length ? (
        <details className="rounded-lg border bg-card px-3 py-2">
          <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
            <Wrench className="size-3" />
            {formatCount(details.tools.length)} tool
            {details.tools.length === 1 ? "" : "s"} available
          </summary>
          <ul className="mt-2 space-y-1.5">
            {details.tools.map((tool, index) => (
              <li key={`${tool.name}-${index}`} className="text-xs">
                <code className="font-mono">{tool.name}</code>
                {tool.description ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {tool.description}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
};

const RetrievalView = ({
  query,
  positive,
  negatives,
}: {
  query: string;
  positive: string | null;
  negatives: readonly string[];
}) => (
  <div className="space-y-3 rounded-xl border bg-card/70 p-4">
    <div>
      <p className="text-[11px] font-medium text-muted-foreground">Query</p>
      <p className="mt-1 text-sm">{query}</p>
    </div>
    {positive ? (
      <div className="rounded-lg border border-[#7a9a1f]/40 bg-[#7a9a1f]/5 px-3 py-2">
        <p className="text-[11px] font-medium text-[#5b6f19]">Match</p>
        <p className="mt-1 text-sm">{positive}</p>
      </div>
    ) : null}
    {negatives.length ? (
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">
          Non-matches ({formatCount(negatives.length)})
        </p>
        {negatives.map((negative, index) => (
          <p
            key={index}
            className="rounded-lg border px-3 py-2 text-sm text-muted-foreground"
          >
            {negative}
          </p>
        ))}
      </div>
    ) : null}
  </div>
);

export const RecordInspectorPanel = ({
  record,
  defaultView = "trace",
}: {
  record: DatasetRecord;
  defaultView?: "trace" | "json";
}) => {
  const [viewMode, setViewMode] = useState<"trace" | "json">(defaultView);
  const trace = recordToTraceView(record);
  const hasView =
    trace.kind === "retrieval" ||
    (trace.kind === "preference"
      ? trace.chosen.length > 0 || trace.rejected.length > 0
      : trace.messages.length > 0);
  const activeMode = hasView ? viewMode : "json";
  const modelMeta =
    typeof record.metadata?.model === "string" ? record.metadata.model : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {record.id ? (
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              {record.id}
            </code>
          ) : null}
          {record.sessionId ? (
            <span>
              Session{" "}
              <code className="font-mono text-[11px]">{record.sessionId}</code>
            </span>
          ) : null}
          {modelMeta ? (
            <span className="font-mono text-[11px]">{modelMeta}</span>
          ) : null}
        </div>
        {hasView ? (
          <div
            role="tablist"
            aria-label="Record view mode"
            className="inline-flex rounded-md border bg-card p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === "trace"}
              onClick={() => setViewMode("trace")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors",
                activeMode === "trace"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <MessagesSquare className="size-3" />
              {trace.kind === "retrieval" ? "Record" : "Trajectory"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === "json"}
              onClick={() => setViewMode("json")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors",
                activeMode === "json"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Code2 className="size-3" />
              Raw JSON
            </button>
          </div>
        ) : null}
      </div>

      <RecordDetailsStrip record={record} />

      {activeMode === "json" ? (
        <pre className="max-h-96 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs leading-5 whitespace-pre-wrap">
          {JSON.stringify(record, null, 2)}
        </pre>
      ) : trace.kind === "retrieval" ? (
        <RetrievalView
          query={trace.query}
          positive={trace.positive}
          negatives={trace.negatives}
        />
      ) : trace.kind === "preference" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-xl border bg-card/70 p-4">
            <Badge
              variant="secondary"
              className="border-[#7a9a1f]/40 bg-[#7a9a1f]/10 font-medium text-[#5b6f19]"
            >
              Chosen
            </Badge>
            <TraceView messages={trace.chosen} untrained={trace.untrained} />
          </div>
          <div className="space-y-2 rounded-xl border bg-card/70 p-4">
            <Badge variant="outline" className="font-medium">
              Rejected
            </Badge>
            <TraceView messages={trace.rejected} untrained={trace.untrained} />
          </div>
        </div>
      ) : (
        <div className="rounded-xl border bg-card/70 p-4">
          <TraceView messages={trace.messages} untrained={trace.untrained} />
        </div>
      )}
    </div>
  );
};

export const RecordsTable = ({
  records,
  loading,
}: {
  records: readonly DatasetRecord[];
  loading: boolean;
}) => {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 w-8 pl-5" />
          <TableHead className="h-11">Input</TableHead>
          <TableHead className="h-11">Output</TableHead>
          <TableHead className="h-11 pr-5">Scores</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading ? <SkeletonRows columns={4} /> : null}
        {records.map((record, index) => {
          const preview = recordPreview(record);
          const stats = recordStats(record);
          const expanded = open === index;

          return (
            <Fragment key={record.id ?? index}>
              <TableRow
                className="cursor-pointer align-top"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : index)}
              >
                <TableCell className="pl-5 text-muted-foreground">
                  {expanded ? (
                    <ChevronDown className="size-4" />
                  ) : (
                    <ChevronRight className="size-4" />
                  )}
                </TableCell>
                <TableCell className="max-w-md py-3 whitespace-normal">
                  <p className="line-clamp-3 text-sm">{preview.input || "—"}</p>
                  {stats.toolCalls > 0 || stats.kind === "preference" ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {stats.toolCalls > 0 ? (
                        <Badge
                          variant="outline"
                          className="gap-1 font-normal text-muted-foreground"
                        >
                          <Wrench className="size-2.5" />
                          {stats.toolCalls} tool call
                          {stats.toolCalls === 1 ? "" : "s"}
                        </Badge>
                      ) : null}
                      {stats.kind === "preference" ? (
                        <Badge
                          variant="outline"
                          className="font-normal text-muted-foreground"
                        >
                          Preference pair
                        </Badge>
                      ) : null}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="max-w-md py-3 whitespace-normal">
                  <p className="line-clamp-3 text-sm text-muted-foreground">
                    {preview.output || "—"}
                  </p>
                </TableCell>
                <TableCell className="py-3 pr-5">
                  <span className="flex flex-wrap gap-1">
                    {recordScores(record).map((score) => (
                      <Badge
                        key={score}
                        variant="secondary"
                        className="font-mono font-normal"
                      >
                        {score}
                      </Badge>
                    ))}
                  </span>
                </TableCell>
              </TableRow>
              {expanded ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="bg-muted/30 px-5 py-4">
                    <RecordInspectorPanel record={record} />
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
};

export const RecordsPreview = ({
  dataset,
  versions,
  current,
  version,
  onVersionChange,
  onVersionUnreadable,
  onLoadEarlier,
  loadingEarlier = false,
  loadEarlierFailed = false,
}: {
  dataset: string;
  /** Readable versions, newest first. */
  versions: readonly number[];
  /** The dataset's current (newest ready) version. */
  current: number;
  version: number;
  onVersionChange: (version: number) => void;
  /** The records API refused this (non-current) version, with its reason. */
  onVersionUnreadable?: (version: number, reason: string) => void;
  /** Loads another page of version history, when there is one. */
  onLoadEarlier?: () => void;
  loadingEarlier?: boolean;
  /** The last page of history failed to load; the loaded versions stay. */
  loadEarlierFailed?: boolean;
}) => {
  const records = useDatasetRecords(dataset, version);
  const refusal =
    records.isError && version !== current
      ? versionRefusal(records.error)
      : null;
  useEffect(() => {
    if (refusal) onVersionUnreadable?.(version, refusal);
  }, [refusal, version, onVersionUnreadable]);
  const partMissing =
    records.isError && gradErrorCode(records.error) === "dataset_part_missing";
  const rows = records.data?.pages.flatMap((page) => page.data) ?? [];
  const total = records.data?.pages[0]?.total;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground tabular-nums">
          {total === undefined
            ? "Loading records…"
            : `${formatCount(total)} ${total === 1 ? "record" : "records"}`}
        </p>
        <OptionSelect
          label="Dataset version"
          value={String(version)}
          options={versions.map((value) => ({
            value: String(value),
            label:
              value === current
                ? `Version ${value} (current)`
                : `Version ${value}`,
          }))}
          onValueChange={(value) => onVersionChange(Number(value))}
          className="min-w-44 bg-card"
        />
        {onLoadEarlier ? (
          <>
            {loadEarlierFailed && !loadingEarlier ? (
              <span role="alert" className="text-xs text-destructive">
                Couldn&apos;t load earlier versions.
              </span>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              disabled={loadingEarlier}
              onClick={onLoadEarlier}
            >
              {loadingEarlier
                ? "Loading…"
                : loadEarlierFailed
                  ? "Retry"
                  : "Load earlier versions"}
            </Button>
          </>
        ) : null}
      </div>
      {partMissing ? (
        <p
          role="alert"
          className="rounded-xl border bg-card p-5 text-sm text-destructive"
        >
          {gradErrorMessage(
            records.error,
            GRAD_ERROR_GUIDANCE.dataset_part_missing,
          )}
        </p>
      ) : records.isError ? (
        <LoadFailed
          subject="records"
          retrying={records.isFetching}
          onRetry={() => void records.refetch()}
          className="rounded-xl border bg-card"
        />
      ) : (
        <TableCard
          label="Records"
          busy={records.isPending}
          footer={
            <LoadMore
              hasMore={records.hasNextPage}
              loading={records.isFetchingNextPage}
              onLoad={() => void records.fetchNextPage()}
            />
          }
        >
          <RecordsTable records={rows} loading={records.isPending} />
        </TableCard>
      )}
    </div>
  );
};
