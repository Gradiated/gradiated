import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { FlaskConical, Plus, Terminal } from "@/components/pixel-icons";
import { useState } from "react";

import { OptionTabs } from "@/components/option-select";
import { Timestamp } from "@/components/timestamp";
import {
  PushDatasetDialog,
  StartRunDialog,
} from "@/components/training/cli-command-dialogs";
import { RecordsPreview } from "@/components/training/records-preview";
import { AddSourceDialog } from "@/components/training/add-source-dialog";
import {
  ImportsTable,
  sourceSyncLabel,
  SourcesTable,
} from "@/components/training/sources-table";
import { StatusBadge } from "@/components/training/status-badge";
import { BackLink, TableCard } from "@/components/training/training-ui";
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
import { TabsContent } from "@/components/ui/tabs";
import {
  datasetKeys,
  gradSessionFor,
  useDataset,
  useDatasetImports,
  useDatasetVersions,
  isMissingDataset,
  useSources,
  versionsUnsupported,
} from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { useSwitchToResourceWorkspace } from "@/hooks/use-resource-workspace";
import {
  recordVersions,
  type DatasetVersion,
} from "@/lib/grad/dataset-versions";
import { gradErrorCode } from "@/lib/grad/errors";
import { formatCount } from "@/lib/grad/format";
import { benchmarkLabel } from "@/lib/grad/labels";
import type { Dataset } from "@/lib/grad/types";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { isMissingResourceError } from "@/lib/resource-workspace";
import { canManageOrganization } from "@/lib/roles";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const DATASET_TABS = [
  { value: "records", label: "Records" },
  { value: "versions", label: "Versions" },
  { value: "sources", label: "Sources" },
  { value: "imports", label: "Imports" },
] as const;

export type DatasetTab = (typeof DATASET_TABS)[number]["value"];

const back = <BackLink to="/training/datasets">Datasets</BackLink>;

export const DatasetPage = () => {
  const { workspaceId } = useProductContext();
  const { datasetName } = useParams({
    from: "/_training/training/datasets/$datasetName",
  });
  const queryClient = useQueryClient();
  const dataset = useDataset(datasetName, { watch: true });
  const { resolving } = useSwitchToResourceWorkspace({
    resourceKey: `dataset:${datasetName}`,
    missing:
      isMissingResourceError(dataset.error) &&
      gradErrorCode(dataset.error) !== "route_not_found",
    probe: async (candidateId, signal) => {
      const session = gradSessionFor(queryClient, candidateId);
      if (!session) return null;

      return session.grad.api.getDataset(datasetName, { signal });
    },
    onFound: (workspace, found) => {
      queryClient.setQueryData(
        datasetKeys(workspace.id, datasetName).detail,
        found,
      );
    },
  });

  if (dataset.isPending || resolving) {
    return (
      <ConsolePage page="training" title={datasetName} back={back}>
        <div role="status" aria-label="Loading dataset" className="space-y-4">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  // A dataset deleted while the page is open shows as missing; any other
  // failed background refetch keeps the cached dataset (and open dialogs).
  if (isMissingDataset(dataset.error)) {
    return (
      <ConsolePage page="training" title={datasetName} back={back}>
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
          This dataset doesn&apos;t exist. It may have been deleted.
        </p>
      </ConsolePage>
    );
  }

  if (dataset.data === undefined) {
    return (
      <ConsolePage page="training" title={datasetName} back={back}>
        <LoadFailed
          subject="this dataset"
          retrying={dataset.isFetching}
          onRetry={() => void dataset.refetch()}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return (
    <DatasetDetail
      key={`${workspaceId}:${datasetName}`}
      dataset={dataset.data}
    />
  );
};

const benchmarkNameOf = (metadata: Dataset["metadata"]): string | null => {
  const benchmark = metadata.benchmark;
  if (typeof benchmark !== "object" || benchmark === null) return null;
  const name = (benchmark as { name?: unknown }).name;

  return typeof name === "string" && name ? benchmarkLabel(name) : null;
};

const DatasetDetail = ({ dataset }: { dataset: Dataset }) => {
  const navigate = useNavigate();
  const search = useSearch({
    from: "/_training/training/datasets/$datasetName",
  });
  const { selectedOrganization } = useProductContext();
  const sources = useSources();
  const imports = useDatasetImports(dataset.name);
  const versions = useDatasetVersions(dataset.name);
  const [pushOpen, setPushOpen] = useState(false);
  const [trainOpen, setTrainOpen] = useState(false);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  // Versions the records API refused (a superseded version below the loaded
  // history pages, say), with the server's reason: they leave the picker and
  // the page shows the current one. A new ready version or history forgets them.
  const [refusals, setRefusals] = useState<{
    readyVersion: number;
    history: unknown;
    reasons: Readonly<Record<number, string>>;
  }>({
    readyVersion: dataset.readyVersion,
    history: versions.data,
    reasons: {},
  });
  const unreadable =
    refusals.readyVersion === dataset.readyVersion &&
    refusals.history === versions.data
      ? refusals.reasons
      : {};
  const canManage = canManageOrganization(selectedOrganization);
  const integrations = TRAINING_AVAILABLE;
  const canAddSource = canManage && integrations;
  const tab = search.tab ?? "records";
  const history = versions.data
    ? {
        versions: versions.data.pages.flatMap((page) => page.data),
        complete: !versions.hasNextPage,
      }
    : undefined;
  const records = recordVersions({
    requested: search.version,
    readyVersion: dataset.readyVersion,
    latestVersion: dataset.version,
    history,
    unreadable,
  });
  const benchmarkName = benchmarkNameOf(dataset.metadata);
  const ownSources = (sources.data ?? []).filter(
    (source) => source.dataset === dataset.name,
  );

  const show = (next: { tab?: DatasetTab; version?: number }) =>
    void navigate({
      to: "/training/datasets/$datasetName",
      params: { datasetName: dataset.name },
      search: { ...search, ...next },
      replace: true,
    });

  return (
    <ConsolePage
      page="training"
      title={dataset.name}
      back={back}
      description={benchmarkName ? `${benchmarkName} benchmark` : undefined}
      actions={
        <>
          <Button variant="outline" onClick={() => setPushOpen(true)}>
            <Terminal />
            Push records
          </Button>
          <Button
            disabled={dataset.readyVersion === 0}
            title={
              dataset.version > 0 && dataset.readyVersion === 0
                ? "The first version is being prepared."
                : undefined
            }
            onClick={() => setTrainOpen(true)}
          >
            <FlaskConical />
            Train on this dataset
          </Button>
        </>
      }
    >
      <OptionTabs
        value={tab}
        options={DATASET_TABS}
        onValueChange={(next) => show({ tab: next })}
      >
        <TabsContent value="records">
          {dataset.readyVersion === 0 ? (
            <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              {dataset.version === 0
                ? "No records yet. Push a file with the CLI or sync a source to create the first version."
                : "The first version is being prepared. Check the Versions tab for its status."}
            </p>
          ) : (
            <div className="space-y-3">
              {records.notice ? (
                <p
                  role="status"
                  className="rounded-xl border bg-card p-4 text-sm text-muted-foreground"
                >
                  {records.notice}
                </p>
              ) : null}
              <RecordsPreview
                dataset={dataset.name}
                versions={records.options}
                current={dataset.readyVersion}
                version={records.version}
                onVersionChange={(next) => show({ version: next })}
                onVersionUnreadable={(refused, reason) => {
                  if (unreadable[refused] === reason) return;
                  setRefusals({
                    readyVersion: dataset.readyVersion,
                    history: versions.data,
                    reasons: { ...unreadable, [refused]: reason },
                  });
                }}
                {...(versions.hasNextPage
                  ? {
                      onLoadEarlier: () => void versions.fetchNextPage(),
                      loadingEarlier: versions.isFetchingNextPage,
                      loadEarlierFailed: versions.isFetchNextPageError,
                    }
                  : {})}
              />
            </div>
          )}
        </TabsContent>

        <TabsContent value="versions">
          <VersionsTable
            dataset={dataset}
            onView={(next) => show({ tab: "records", version: next })}
          />
        </TabsContent>

        <TabsContent value="sources">
          {sources.isPending ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : sources.isError ? (
            // Not "no sources": adding one now could duplicate one that exists.
            <LoadFailed
              subject="sources"
              retrying={sources.isFetching}
              onRetry={() => void sources.refetch()}
              className="rounded-xl border bg-card"
            />
          ) : ownSources.length ? (
            <SourcesTable
              sources={ownSources}
              canSync={canManage}
              canEditIntegrations={canAddSource}
              {...(canAddSource
                ? { onAddSource: () => setAddSourceOpen(true) }
                : {})}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5">
              <p className="text-sm text-muted-foreground">
                No sources feed this dataset yet. Connect Langfuse, PostHog,
                LangSmith or Braintrust to sync traces automatically
                {integrations ? (
                  "."
                ) : (
                  <>
                    {" "}
                    with{" "}
                    <code className="font-mono text-xs">grad sources add</code>.
                  </>
                )}
              </p>
              {canAddSource ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAddSourceOpen(true)}
                >
                  <Plus />
                  Add source
                </Button>
              ) : null}
            </div>
          )}
        </TabsContent>

        <TabsContent value="imports">
          {imports.isPending ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : imports.isError && !imports.data ? (
            <LoadFailed
              subject="imports"
              retrying={imports.isFetching}
              onRetry={() => void imports.refetch()}
              className="rounded-xl border bg-card"
            />
          ) : imports.data?.length ? (
            <ImportsTable imports={imports.data} />
          ) : (
            <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              No recent imports.
            </p>
          )}
        </TabsContent>
      </OptionTabs>

      {pushOpen ? (
        <PushDatasetDialog
          datasetName={dataset.name}
          open={pushOpen}
          onOpenChange={setPushOpen}
        />
      ) : null}

      {trainOpen ? (
        <StartRunDialog
          dataset={dataset.name}
          open={trainOpen}
          onOpenChange={setTrainOpen}
        />
      ) : null}

      {addSourceOpen && canAddSource ? (
        <AddSourceDialog
          dataset={dataset.name}
          open={addSourceOpen}
          onOpenChange={setAddSourceOpen}
        />
      ) : null}
    </ConsolePage>
  );
};

const VERSION_KIND: Partial<Record<string, string>> = {
  created: "Dataset created",
  push: "Record push",
  import: "Import",
  sync: "Source sync",
  score: "Scoring",
  filter: "Filtered view",
  unknown: "Unknown",
};

const VERSION_STATE: Partial<
  Record<string, { label: string; tone: "active" | "success" | "neutral" }>
> = {
  pending: { label: "Pending", tone: "active" },
  ready: { label: "Ready", tone: "success" },
  superseded: { label: "Superseded", tone: "neutral" },
};

const VersionChanges = ({ counts }: { counts: DatasetVersion["counts"] }) => {
  if (counts?.new_rows !== undefined || counts?.updated_rows !== undefined) {
    return (
      <>
        {formatCount(counts.new_rows ?? 0)} new,{" "}
        {formatCount(counts.updated_rows ?? 0)} updated
      </>
    );
  }

  return counts?.written_rows === undefined
    ? "—"
    : `${formatCount(counts.written_rows)} written`;
};

const VersionsTable = ({
  dataset,
  onView,
}: {
  dataset: Dataset;
  onView: (version: number) => void;
}) => {
  const versions = useDatasetVersions(dataset.name);

  if (versions.isPending)
    return <Skeleton className="h-40 w-full rounded-xl" />;
  if (isMissingDataset(versions.error))
    return (
      <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
        This dataset doesn&apos;t exist. It may have been deleted.
      </p>
    );
  if (versions.isError && !versions.data && versionsUnsupported(versions.error))
    return (
      <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
        Version history needs a newer Grad server. Records are still browsable
        by version on the Records tab.
      </p>
    );
  if (versions.isError && !versions.data) {
    return (
      <LoadFailed
        subject="versions"
        retrying={versions.isFetching}
        onRetry={() => void versions.refetch()}
        className="rounded-xl border bg-card"
      />
    );
  }
  const data = versions.data?.pages.flatMap((page) => page.data) ?? [];

  return data.length ? (
    <TableCard label="Versions">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-11 pl-5">Version</TableHead>
            <TableHead className="h-11">Produced by</TableHead>
            <TableHead className="h-11">Status</TableHead>
            <TableHead className="h-11 text-right">Changes</TableHead>
            <TableHead className="h-11 text-right">Total records</TableHead>
            <TableHead className="h-11">Created</TableHead>
            <TableHead className="h-11 pr-5 text-right" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((version) => (
            <TableRow key={version.version}>
              <TableCell className="h-12 pl-5 font-medium tabular-nums">
                v{version.version}
                {version.version === dataset.readyVersion ? (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    current
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {version.kind === "sync"
                  ? sourceSyncLabel(version.provider)
                  : (VERSION_KIND[version.kind] ?? version.kind)}
              </TableCell>
              <TableCell>
                <StatusBadge
                  {...(VERSION_STATE[version.state] ?? {
                    label: version.state,
                    tone: "neutral",
                  })}
                />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <VersionChanges counts={version.counts} />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {version.record_count === null
                  ? "—"
                  : `${version.record_count_exact ? "" : "~"}${formatCount(version.record_count)}`}
              </TableCell>
              <TableCell className="text-muted-foreground">
                <Timestamp value={version.created_at} />
              </TableCell>
              <TableCell className="pr-5 text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={version.state !== "ready" || version.version === 0}
                  onClick={() => onView(version.version)}
                >
                  View records
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {versions.hasNextPage ? (
        <div className="p-4 text-center">
          {versions.isFetchNextPageError && !versions.isFetchingNextPage ? (
            <p role="alert" className="mb-2 text-xs text-destructive">
              Couldn&apos;t load earlier versions.
            </p>
          ) : null}
          <Button
            variant="outline"
            disabled={versions.isFetchingNextPage}
            onClick={() => void versions.fetchNextPage()}
          >
            {versions.isFetchingNextPage
              ? "Loading…"
              : versions.isFetchNextPageError
                ? "Retry"
                : "Load earlier versions"}
          </Button>
        </div>
      ) : null}
    </TableCard>
  ) : (
    <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
      No versions yet.
    </p>
  );
};
