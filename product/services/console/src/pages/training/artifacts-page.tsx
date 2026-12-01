import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { MessagesSquare, Package, Pencil, Search, X } from "lucide-react";
import { useState } from "react";

import { CheckpointEditorDialog } from "@/components/training/checkpoint-editor-dialog";
import {
  DetailList,
  EmptyState,
  LoadMore,
  SectionCard,
  SkeletonRows,
  TableCard,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useArtifacts } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { formatBytes, formatDateTime } from "@/lib/grad/format";
import { FORMAT_LABEL, RECIPE_LABEL } from "@/lib/grad/labels";
import type { Artifact, Checkpoint } from "@/lib/grad/types";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const ArtifactsPage = () => {
  const { workspaceId } = useProductContext();

  return <ArtifactsPageBody key={workspaceId} />;
};

const ArtifactsPageBody = () => {
  const navigate = useNavigate();
  const search = useSearch({ from: "/_training/training/artifacts" });
  const checkpointParam = search.checkpoint ?? "";
  const [query, setQuery] = useState("");
  const [editingCheckpoint, setEditingCheckpoint] = useState(false);
  const [updatedCheckpoint, setUpdatedCheckpoint] = useState<Checkpoint | null>(
    null,
  );

  const artifacts = useArtifacts(query);
  const rows = artifacts.data?.pages.flatMap((page) => page.data) ?? [];
  const matchingArtifact = checkpointParam
    ? rows.find((artifact) => artifact.checkpointId === checkpointParam)
    : undefined;
  const shownCheckpoint =
    updatedCheckpoint?.id === checkpointParam ? updatedCheckpoint : null;

  return (
    <ConsolePage
      page="training"
      title="Artifacts"
      description="Immutable model weights and bundles released by runs, trainers, uploads, or Hugging Face imports."
      width="wide"
    >
      <div className="space-y-5">
        {checkpointParam ? (
          <SectionCard
            title="Checkpoint"
            description={checkpointParam}
            actions={
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingCheckpoint(true)}
                >
                  <Pencil />
                  Edit TTL / Metadata
                </Button>
                <Button asChild size="sm">
                  <Link
                    to="/training/playground"
                    search={{ checkpoint: checkpointParam }}
                  >
                    <MessagesSquare />
                    Chat in Playground
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Clear checkpoint highlight"
                  onClick={() =>
                    void navigate({
                      to: "/training/artifacts",
                      search: {},
                      replace: true,
                    })
                  }
                >
                  <X />
                </Button>
              </>
            }
          >
            <DetailList
              items={[
                {
                  label: "Checkpoint ID",
                  value: (
                    <code className="font-mono text-xs">{checkpointParam}</code>
                  ),
                },
                ...(shownCheckpoint
                  ? [
                      {
                        label: "Expires",
                        value: shownCheckpoint.expiresAt
                          ? formatDateTime(shownCheckpoint.expiresAt)
                          : "Never (permanent)",
                      },
                    ]
                  : []),
                ...(matchingArtifact
                  ? [
                      {
                        label: "Artifact",
                        value: (
                          <Link
                            to="/training/artifacts/$artifactId"
                            params={{ artifactId: matchingArtifact.id }}
                            className="font-mono text-xs underline-offset-4 hover:underline"
                          >
                            {matchingArtifact.name}@{matchingArtifact.version}
                          </Link>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </SectionCard>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter artifacts"
              placeholder="Filter by name…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        {artifacts.isError ? (
          <LoadFailed
            subject="artifacts"
            retrying={artifacts.isFetching}
            onRetry={() => void artifacts.refetch()}
            className="rounded-xl border bg-card"
          />
        ) : !artifacts.isPending && !rows.length ? (
          <EmptyState
            icon={<Package />}
            title={query.trim() ? "No artifacts match" : "No artifacts yet"}
            description={
              query.trim()
                ? "Try a different search query."
                : "A completed training run releases an artifact automatically, or export one from an interactive run."
            }
          />
        ) : (
          <TableCard
            label="Artifacts"
            busy={artifacts.isPending}
            footer={
              <LoadMore
                hasMore={artifacts.hasNextPage}
                loading={artifacts.isFetchingNextPage}
                onLoad={() => void artifacts.fetchNextPage()}
              />
            }
          >
            <ArtifactsTable artifacts={rows} loading={artifacts.isPending} />
          </TableCard>
        )}
      </div>

      {editingCheckpoint && checkpointParam ? (
        <CheckpointEditorDialog
          open
          checkpointId={checkpointParam}
          expiresAt={shownCheckpoint?.expiresAt}
          metadata={shownCheckpoint?.metadata}
          onSaved={(checkpoint) => setUpdatedCheckpoint(checkpoint)}
          onOpenChange={setEditingCheckpoint}
        />
      ) : null}
    </ConsolePage>
  );
};

export const ArtifactsTable = ({
  artifacts,
  loading,
}: {
  artifacts: readonly Artifact[];
  loading: boolean;
}) => {
  const navigate = useNavigate();

  return (
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 pl-5">Artifact</TableHead>
          <TableHead className="h-11">Format</TableHead>
          <TableHead className="h-11">Base model</TableHead>
          <TableHead className="h-11">Source</TableHead>
          <TableHead className="h-11 text-right">Size</TableHead>
          <TableHead className="h-11">Created</TableHead>
          <TableHead className="h-11 pr-5 text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading ? <SkeletonRows columns={7} /> : null}
        {artifacts.map((artifact) => (
          <TableRow
            key={artifact.id}
            className="cursor-pointer"
            onClick={() =>
              void navigate({
                to: "/training/artifacts/$artifactId",
                params: { artifactId: artifact.id },
              })
            }
          >
            <TableCell className="h-14 pl-5">
              <Link
                to="/training/artifacts/$artifactId"
                params={{ artifactId: artifact.id }}
                onClick={(event) => event.stopPropagation()}
                className="font-mono text-xs font-medium hover:underline underline-offset-4"
              >
                {artifact.name}@{artifact.version}
              </Link>
              <span className="block text-xs text-muted-foreground">
                {RECIPE_LABEL[artifact.recipeKind] ?? artifact.recipeKind}
              </span>
            </TableCell>
            <TableCell>
              <Badge variant="outline" className="font-normal">
                {FORMAT_LABEL[artifact.format] ?? artifact.format}
              </Badge>
            </TableCell>
            <TableCell className="max-w-52 truncate font-mono text-xs text-muted-foreground">
              {artifact.baseModel}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              <ProvenanceCell artifact={artifact} />
            </TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">
              {formatBytes(artifact.sizeBytes)}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {formatDateTime(artifact.createdAt)}
            </TableCell>
            <TableCell
              className="pr-5 text-right"
              onClick={(event) => event.stopPropagation()}
            >
              {artifact.format === "peft_lora" ? (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                >
                  <Link
                    to="/training/playground"
                    search={{ artifact: artifact.id }}
                  >
                    <MessagesSquare className="size-3" />
                    Chat in Playground
                  </Link>
                </Button>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const ProvenanceCell = ({ artifact }: { artifact: Artifact }) => {
  const { provenance } = artifact;
  const runId = provenance.runId ?? artifact.runId;

  if (provenance.source === "run" && runId) {
    return (
      <Link
        to="/training/runs/$runId"
        params={{ runId }}
        onClick={(event) => event.stopPropagation()}
        className="font-mono underline-offset-4 hover:text-foreground hover:underline"
      >
        {runId}
      </Link>
    );
  }

  if (provenance.source === "trainer" && provenance.trainerId) {
    return (
      <Link
        to="/training/trainers/$trainerId"
        params={{ trainerId: provenance.trainerId }}
        onClick={(event) => event.stopPropagation()}
        className="font-mono underline-offset-4 hover:text-foreground hover:underline"
      >
        {provenance.trainerId}
      </Link>
    );
  }

  return (
    <span className="capitalize">
      {provenance.source}
      {provenance.uri ? ` · ${provenance.uri}` : ""}
    </span>
  );
};
