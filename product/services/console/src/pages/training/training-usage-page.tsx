import type { models } from "@gradiated/grad";
import { Link } from "@tanstack/react-router";
import { ChartNoAxesCombined, LoaderCircle } from "@/components/pixel-icons";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { resolvedModelDisplayName } from "@/components/model-label";
import { OptionSelect } from "@/components/option-select";
import { SectionCard, Stat, StatGrid } from "@/components/training/training-ui";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUsageSummary } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { formatCost, formatTokens } from "@/lib/grad/format";
import { RECIPE_LABEL } from "@/lib/grad/labels";
import type { RecipeKind } from "@/lib/grad/types";
import {
  USAGE_GROUP_OPTIONS,
  USAGE_KIND_LABEL,
  isTimeGroup,
  isTrainingUsageKind,
  sampledTokensOf,
  type UsageGroupBy,
  type UsageKind,
  type UsageSummary,
} from "@/lib/grad/usage";
import { LoadFailed } from "@/pages/console-page";

const chartConfig = {
  cost: { label: "Cost", color: "var(--foreground)" },
} satisfies ChartConfig;

const groupLabel = (groupBy: models.UsageGroupBy, key: string | null) => {
  if (key === null) return "No recipe";
  if (groupBy === "kind") return USAGE_KIND_LABEL[key as UsageKind] ?? key;
  if (groupBy === "recipe") return RECIPE_LABEL[key as RecipeKind] ?? key;
  if (groupBy === "model") return resolvedModelDisplayName(key);
  if (isTimeGroup(groupBy))
    return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });

  return key;
};

export const TrainingUsagePanel = ({
  range,
  onRetry,
}: {
  range: { from: string; to: string };
  onRetry: () => void;
}) => {
  const { workspaceId } = useProductContext();

  return (
    <TrainingUsageBody key={workspaceId} range={range} onRetry={onRetry} />
  );
};

const TrainingUsageBody = ({
  range,
  onRetry,
}: {
  range: { from: string; to: string };
  onRetry: () => void;
}) => {
  const [groupBy, setGroupBy] = useState<UsageGroupBy>("day");
  const usage = useUsageSummary(range, groupBy);

  if (usage.isError) {
    return (
      <LoadFailed
        subject="training usage"
        retrying={usage.isFetching}
        onRetry={onRetry}
        className="min-h-80 rounded-xl border bg-card"
      />
    );
  }

  if (usage.isPending) {
    return (
      <div className="grid min-h-80 place-items-center rounded-xl border bg-card">
        <LoaderCircle
          aria-label="Loading usage"
          className="size-5 animate-spin text-muted-foreground"
        />
      </div>
    );
  }

  return (
    <UsageBody summary={usage.data} groupBy={groupBy} onGroupBy={setGroupBy} />
  );
};

const UsageBody = ({
  summary,
  groupBy,
  onGroupBy,
}: {
  summary: UsageSummary;
  groupBy: UsageGroupBy;
  onGroupBy: (groupBy: UsageGroupBy) => void;
}) => {
  const trainingKinds = summary.byKind.filter((kind) =>
    isTrainingUsageKind(kind.kind),
  );
  const trainingCostUsd = trainingKinds.reduce(
    (sum, kind) => sum + kind.costUsd,
    0,
  );
  const trainingTokens = trainingKinds.reduce(
    (sum, kind) => sum + kind.tokens,
    0,
  );
  const sampledTokens = sampledTokensOf(summary);
  // Format with the grouping the data was fetched for so keepPreviousData never
  // mislabels previous groups while a newly selected grouping is loading.
  const dataGroupBy = summary.groupBy ?? groupBy;
  const data = summary.groups.map((group) => ({
    label: groupLabel(dataGroupBy, group.key),
    cost: group.costUsd,
  }));
  const vertical = !isTimeGroup(dataGroupBy);

  const topRunsTable = (
    <TopTable
      title="Top runs"
      rows={summary.topRuns}
      link={(row) =>
        row.kind === "trainer"
          ? {
              to: "/training/trainers/$trainerId",
              params: { trainerId: row.id },
            }
          : {
              to: "/training/runs/$runId",
              params: { runId: row.id },
            }
      }
    />
  );

  return (
    <div className="space-y-5">
      <StatGrid>
        <Stat label="Total spend" value={formatCost(summary.costUsd)} />
        <Stat
          label="Tokens"
          value={formatTokens(summary.tokens)}
          detail={
            sampledTokens > 0
              ? `${formatTokens(sampledTokens)} sampled`
              : undefined
          }
        />
        <Stat
          label="Training"
          value={formatCost(trainingCostUsd)}
          detail={`${formatTokens(trainingTokens)} tokens`}
        />
        <Stat
          label="Evals and labeling"
          value={formatCost(Math.max(0, summary.costUsd - trainingCostUsd))}
        />
      </StatGrid>

      <SectionCard
        title="Spend"
        description={
          USAGE_GROUP_OPTIONS.find((option) => option.value === dataGroupBy)
            ?.label
        }
        actions={
          <OptionSelect
            label="Group usage"
            value={groupBy}
            options={USAGE_GROUP_OPTIONS}
            onValueChange={onGroupBy}
            className="min-w-32 bg-card"
          />
        }
      >
        {data.length ? (
          <ChartContainer config={chartConfig} className="h-[280px] w-full">
            <BarChart
              data={data}
              layout={vertical ? "vertical" : "horizontal"}
              margin={{ left: vertical ? 16 : 4, right: 16, top: 8 }}
            >
              <CartesianGrid vertical={vertical} horizontal={!vertical} />
              {vertical ? (
                <>
                  <XAxis
                    type="number"
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(value: number) => formatCost(value)}
                  />
                  <YAxis
                    dataKey="label"
                    type="category"
                    axisLine={false}
                    tickLine={false}
                    width={140}
                  />
                </>
              ) : (
                <>
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={56}
                    tickFormatter={(value: number) => formatCost(value)}
                  />
                </>
              )}
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    valueFormatter={(value) => formatCost(Number(value))}
                  />
                }
              />
              <Bar
                dataKey="cost"
                maxBarSize={vertical ? 28 : 40}
                fill="var(--color-cost)"
                radius={vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              />
            </BarChart>
          </ChartContainer>
        ) : (
          <div className="grid min-h-52 place-items-center text-center">
            <div>
              <ChartNoAxesCombined className="mx-auto size-5 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium">
                No usage in this period
              </p>
            </div>
          </div>
        )}
      </SectionCard>

      {summary.topEvals.length > 0 ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {topRunsTable}
          <TopTable title="Top evals and labeling" rows={summary.topEvals} />
        </div>
      ) : (
        topRunsTable
      )}
    </div>
  );
};

const TopTable = ({
  title,
  rows,
  link,
}: {
  title: string;
  rows: UsageSummary["topRuns"];
  link?: (
    row: UsageSummary["topRuns"][number],
  ) =>
    | { to: "/training/runs/$runId"; params: { runId: string } }
    | { to: "/training/trainers/$trainerId"; params: { trainerId: string } };
}) => (
  <SectionCard title={title} contentClassName="p-0">
    {rows.length ? (
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-5">Name</TableHead>
            <TableHead>Kind</TableHead>
            <TableHead className="text-right">Tokens</TableHead>
            <TableHead className="pr-5 text-right">Cost</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="pl-5 font-medium">
                {link ? (
                  <Link
                    {...link(row)}
                    className="underline-offset-4 hover:underline"
                  >
                    {row.name ?? row.id}
                  </Link>
                ) : (
                  (row.name ?? row.id)
                )}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {USAGE_KIND_LABEL[row.kind] ?? row.kind}
              </TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {formatTokens(row.tokens)}
              </TableCell>
              <TableCell className="pr-5 text-right tabular-nums">
                {formatCost(row.costUsd)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    ) : (
      <p className="p-5 text-sm text-muted-foreground">
        Nothing in this period.
      </p>
    )}
  </SectionCard>
);
