import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { FlaskConical, Plus, Terminal } from "lucide-react";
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
  SourcesTable,
} from "@/components/training/sources-table";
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
import { useDataset, useImports, useSources } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { formatCount } from "@/lib/grad/format";
import { benchmarkLabel } from "@/lib/grad/labels";
import type { Dataset, ImportJob } from "@/lib/grad/types";
import { useIntegrationsAvailable } from "@/lib/grad/config";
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

  return (
    <DatasetPageBody key={`${workspaceId}:${datasetName}`} name={datasetName} />
  );
};

const DatasetPageBody = ({ name }: { name: string }) => {
  const dataset = useDataset(name);

  if (dataset.isPending) {
    return (
      <ConsolePage page="training" title={name} width="wide" back={back}>
        <div role="status" aria-label="Loading dataset" className="space-y-4">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </ConsolePage>
    );
  }

  if (dataset.isError) {
    return (
      <ConsolePage page="training" title={name} width="wide" back={back}>
        <LoadFailed
          subject="this dataset"
          retrying={dataset.isFetching}
          onRetry={() => void dataset.refetch()}
          className="rounded-xl border bg-card"
        />
      </ConsolePage>
    );
  }

  return <DatasetDetail dataset={dataset.data} />;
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
  const imports = useImports();
  const [pushOpen, setPushOpen] = useState(false);
  const [trainOpen, setTrainOpen] = useState(false);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const canManage = canManageOrganization(selectedOrganization);
  // Adding a source connects an integration, hidden behind its flag.
  const integrations = useIntegrationsAvailable() === true;
  const canAddSource = canManage && integrations;
  const tab = search.tab ?? "records";
  const version = search.version ?? dataset.version;
  const benchmarkName = benchmarkNameOf(dataset.metadata);
  const ownSources = (sources.data ?? []).filter(
    (source) => source.dataset === dataset.name,
  );
  const ownImports = (imports.data ?? []).filter(
    (job) => job.dataset === dataset.name,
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
      width="wide"
      back={back}
      description={benchmarkName ? `${benchmarkName} benchmark` : undefined}
      actions={
        <>
          <Button variant="outline" onClick={() => setPushOpen(true)}>
            <Terminal />
            Push records
          </Button>
          <Button
            disabled={dataset.version === 0}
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
          {dataset.version === 0 ? (
            <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              No records yet. Push a file with the CLI or sync a source to
              create the first version.
            </p>
          ) : (
            <RecordsPreview
              dataset={dataset.name}
              versions={dataset.version}
              version={version}
              onVersionChange={(next) => show({ version: next })}
            />
          )}
        </TabsContent>

        <TabsContent value="versions">
          <VersionsTable
            dataset={dataset}
            imports={ownImports}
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
                LangSmith, Braintrust, or Arize Phoenix to sync traces
                automatically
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
          ) : ownImports.length ? (
            <ImportsTable imports={ownImports} />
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

const VersionsTable = ({
  dataset,
  imports,
  onView,
}: {
  dataset: Dataset;
  imports: readonly ImportJob[];
  onView: (version: number) => void;
}) => {
  const byVersion = new Map(
    imports.flatMap((job) =>
      job.datasetVersion ? [[job.datasetVersion, job] as const] : [],
    ),
  );
  const versions = Array.from(
    { length: dataset.version },
    (_, index) => dataset.version - index,
  );

  return versions.length ? (
    <TableCard label="Versions">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-11 pl-5">Version</TableHead>
            <TableHead className="h-11">Added by</TableHead>
            <TableHead className="h-11 text-right">Records added</TableHead>
            <TableHead className="h-11">Created</TableHead>
            <TableHead className="h-11 pr-5 text-right" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {versions.map((version) => {
            const job = byVersion.get(version);

            return (
              <TableRow key={version}>
                <TableCell className="h-12 pl-5 font-medium tabular-nums">
                  v{version}
                  {version === dataset.version ? (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      current
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {job
                    ? job.source.kind === "upload"
                      ? "CLI / file push"
                      : "Import or sync"
                    : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {job ? formatCount(job.importedCount) : "—"}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <Timestamp value={job?.updatedAt} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onView(version)}
                  >
                    View records
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  ) : (
    <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
      No versions yet.
    </p>
  );
};
