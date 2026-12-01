import { Link, useNavigate } from "@tanstack/react-router";
import { Boxes, Search } from "lucide-react";
import { useState } from "react";

import { CodeSnippet } from "@/components/code-snippet";
import { Timestamp } from "@/components/timestamp";
import {
  EmptyState,
  LoadMore,
  SectionCard,
  SkeletonRows,
  TableCard,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useEnvironments } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import {
  environmentByoRolloutSnippet,
  environmentDescription,
  environmentDisplayRef,
  environmentQuickStartSnippet,
  environmentUpdatedAt,
} from "@/lib/grad/environments";
import { formatBytes, formatCount } from "@/lib/grad/format";
import { ENVIRONMENT_FORMAT_LABEL } from "@/lib/grad/labels";
import type { Environment } from "@/lib/grad/types";
import { ConsolePage, LoadFailed } from "@/pages/console-page";

export const EnvironmentsPage = () => {
  const { workspaceId } = useProductContext();

  return <EnvironmentsPageBody key={workspaceId} />;
};

const EnvironmentsPageBody = () => {
  const [query, setQuery] = useState("");
  const [snippetTab, setSnippetTab] = useState<"byo" | "cli">("byo");
  const environments = useEnvironments(query);
  const rows = environments.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <ConsolePage
      page="training"
      title="Environments"
      description="Versioned task bundles and local BYO rollout environments registered for training and evaluation."
      width="wide"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter environments"
              placeholder="Filter by name…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        {environments.isError ? (
          <LoadFailed
            subject="environments"
            retrying={environments.isFetching}
            onRetry={() => void environments.refetch()}
            className="rounded-xl border bg-card"
          />
        ) : !environments.isPending && !rows.length ? (
          <EmptyState
            icon={<Boxes />}
            title={
              query.trim() ? "No environments match" : "No environments yet"
            }
            description={
              query.trim()
                ? "Try a different environment name or clear the search filter."
                : "Register a versioned environment bundle with `grad envs push` or record local agent trajectories with `grad proxy`."
            }
          />
        ) : (
          <TableCard
            label="Environments"
            busy={environments.isPending}
            footer={
              <LoadMore
                hasMore={environments.hasNextPage}
                loading={environments.isFetchingNextPage}
                onLoad={() => void environments.fetchNextPage()}
              />
            }
          >
            <EnvironmentsTable
              environments={rows}
              loading={environments.isPending}
            />
          </TableCard>
        )}

        <SectionCard
          title="Quick start & BYO rollouts"
          description="Capture local agent rollouts with `grad proxy` or register a versioned bundle with `grad envs`."
        >
          <CodeSnippet
            value={snippetTab}
            onValueChange={setSnippetTab}
            options={[
              { value: "byo", label: "BYO rollouts (grad proxy)" },
              { value: "cli", label: "Register bundle (grad envs)" },
            ]}
            code={
              snippetTab === "byo"
                ? environmentByoRolloutSnippet()
                : environmentQuickStartSnippet()
            }
            language="bash"
          />
        </SectionCard>
      </div>
    </ConsolePage>
  );
};

export const EnvironmentsTable = ({
  environments,
  loading,
}: {
  environments: readonly Environment[];
  loading: boolean;
}) => {
  const navigate = useNavigate();

  return (
    <Table>
      <TableHeader className="bg-muted/40">
        <TableRow className="hover:bg-transparent">
          <TableHead className="h-11 pl-5">Environment</TableHead>
          <TableHead className="h-11">Version</TableHead>
          <TableHead className="h-11">Description</TableHead>
          <TableHead className="h-11">Format</TableHead>
          <TableHead className="h-11 text-right">Tasks</TableHead>
          <TableHead className="h-11 text-right">Bundle</TableHead>
          <TableHead className="h-11 pr-5 text-right">Updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading ? <SkeletonRows columns={7} /> : null}
        {environments.map((env) => {
          const ref = environmentDisplayRef(env);
          const desc = environmentDescription(env);
          const updated = environmentUpdatedAt(env);

          return (
            <TableRow
              key={env.id}
              className="cursor-pointer"
              onClick={() =>
                void navigate({
                  to: "/training/environments/$name",
                  params: { name: ref },
                })
              }
            >
              <TableCell className="h-14 pl-5">
                <Link
                  to="/training/environments/$name"
                  params={{ name: ref }}
                  onClick={(event) => event.stopPropagation()}
                  className="font-mono text-xs font-medium hover:underline underline-offset-4"
                >
                  {env.name}
                </Link>
                <span className="block font-mono text-[11px] text-muted-foreground">
                  {env.id}
                </span>
              </TableCell>
              <TableCell className="font-mono text-xs">{env.version}</TableCell>
              <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                {desc ?? "—"}
              </TableCell>
              <TableCell>
                <span className="inline-flex items-center gap-1.5">
                  <Badge variant="outline" className="font-normal">
                    {ENVIRONMENT_FORMAT_LABEL[env.format] ?? env.format}
                  </Badge>
                  {env.requiresCompose ? (
                    <Badge variant="secondary" className="font-normal">
                      Compose
                    </Badge>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatCount(env.taskCount)}
              </TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {formatBytes(env.bundleBytes)}
              </TableCell>
              <TableCell className="pr-5 text-right text-muted-foreground">
                <Timestamp value={updated} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
};
