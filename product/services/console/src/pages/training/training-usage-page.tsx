import type { models } from "@gradiated/grad";
import { Link } from "@tanstack/react-router";
import {
  ChartNoAxesCombined,
  CircleDollarSign,
  LoaderCircle,
  Sigma,
  Zap,
} from "@/components/pixel-icons";
import { useMemo, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";

import { resolvedModelDisplayName } from "@/components/model-label";
import { OptionSelect } from "@/components/option-select";
import { SectionCard } from "@/components/training/training-ui";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  dailyTrainingUsageSeries,
  isTimeGroup,
  isTrainingUsageKind,
  sampledTokensOf,
  type UsageGroupBy,
  type UsageKind,
  type UsageSummary,
} from "@/lib/grad/usage";
import { compactNumber, utcDayLabel } from "@/pages/chart-format";
import { LoadFailed } from "@/pages/console-page";
import { SegmentedControl } from "@/pages/segmented-control";

const METRIC_OPTIONS = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
] as const;

type TrainingChartMetric = (typeof METRIC_OPTIONS)[number]["value"];

const chartConfig = {
  cost: { label: "Cost", color: "var(--foreground)" },
  tokens: { label: "Tokens", color: "#4cbd79" },
} satisfies ChartConfig;

const groupLabel = (groupBy: models.UsageGroupBy, key: string | null) => {
  if (key === null) return "No recipe";
  if (groupBy === "kind") return USAGE_KIND_LABEL[key as UsageKind] ?? key;
  if (groupBy === "recipe") return RECIPE_LABEL[key as RecipeKind] ?? key;
  if (groupBy === "model") return resolvedModelDisplayName(key);
  if (isTimeGroup(groupBy)) {
    const parsed = new Date(`${key}T00:00:00Z`);

    return Number.isNaN(parsed.getTime()) ? key : utcDayLabel(key);
  }

  return key;
};

const chartDescription = (groupBy: models.UsageGroupBy) => {
  if (groupBy === "day") return "Daily totals for the selected period.";
  if (groupBy === "week") return "Weekly totals for the selected period.";

  return (
    USAGE_GROUP_OPTIONS.find((option) => option.value === groupBy)?.label ??
    "Totals for the selected period."
  );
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
  const [metric, setMetric] = useState<TrainingChartMetric>("cost");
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
    <UsageBody
      summary={usage.data}
      range={range}
      groupBy={groupBy}
      onGroupBy={setGroupBy}
      metric={metric}
      onMetric={setMetric}
    />
  );
};

const UsageBody = ({
  summary,
  range,
  groupBy,
  onGroupBy,
  metric,
  onMetric,
}: {
  summary: UsageSummary;
  range: { from: string; to: string };
  groupBy: UsageGroupBy;
  onGroupBy: (groupBy: UsageGroupBy) => void;
  metric: TrainingChartMetric;
  onMetric: (metric: TrainingChartMetric) => void;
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
  const isDaily = dataGroupBy === "day";
  const vertical = !isTimeGroup(dataGroupBy);

  const dailySeries = useMemo(
    () =>
      isDaily
        ? dailyTrainingUsageSeries(
            summary.groups,
            { from: summary.from, to: summary.to },
            range,
          )
        : [],
    [isDaily, range, summary.from, summary.groups, summary.to],
  );

  const barData = useMemo(
    () =>
      isDaily
        ? []
        : summary.groups.map((group) => ({
            label: groupLabel(dataGroupBy, group.key),
            cost: group.costUsd,
            tokens: group.tokens,
          })),
    [dataGroupBy, isDaily, summary.groups],
  );

  const formatAxisValue = (value: number) =>
    metric === "cost" ? formatCost(value) : compactNumber(value);

  const formatTooltipValue = (value: unknown) =>
    metric === "cost"
      ? formatCost(Number(value))
      : Number(value).toLocaleString();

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
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="overflow-hidden shadow-sm">
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-4 border-b p-5">
            <div>
              <CardTitle className="text-base">
                {isTimeGroup(dataGroupBy)
                  ? "Activity over time"
                  : "Usage breakdown"}
              </CardTitle>
              <CardDescription className="mt-1">
                {chartDescription(dataGroupBy)}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                value={metric}
                onChange={onMetric}
                options={METRIC_OPTIONS}
              />
              <OptionSelect
                label="Group usage"
                value={groupBy}
                options={USAGE_GROUP_OPTIONS}
                onValueChange={onGroupBy}
                className="min-w-32 bg-card"
              />
            </div>
          </CardHeader>
          <CardContent className="p-5">
            {isDaily ? (
              <ChartContainer config={chartConfig} className="h-[330px] w-full">
                <AreaChart
                  data={dailySeries}
                  margin={{ left: 4, right: 8, top: 12 }}
                >
                  <defs>
                    <linearGradient
                      id="training-usage-area"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="5%"
                        stopColor={`var(--color-${metric})`}
                        stopOpacity={0.28}
                      />
                      <stop
                        offset="95%"
                        stopColor={`var(--color-${metric})`}
                        stopOpacity={0.02}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="date"
                    axisLine={false}
                    tickLine={false}
                    minTickGap={32}
                    tickFormatter={utcDayLabel}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={56}
                    tickFormatter={formatAxisValue}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        labelFormatter={(label) => utcDayLabel(String(label))}
                        valueFormatter={formatTooltipValue}
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey={metric}
                    stroke={`var(--color-${metric})`}
                    strokeWidth={2}
                    fill="url(#training-usage-area)"
                    activeDot={{ r: 4 }}
                  />
                </AreaChart>
              </ChartContainer>
            ) : barData.length ? (
              <ChartContainer config={chartConfig} className="h-[330px] w-full">
                <BarChart
                  data={barData}
                  layout={vertical ? "vertical" : "horizontal"}
                  margin={{ left: vertical ? 16 : 4, right: 16, top: 12 }}
                >
                  <CartesianGrid vertical={vertical} horizontal={!vertical} />
                  {vertical ? (
                    <>
                      <XAxis
                        type="number"
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={formatAxisValue}
                      />
                      <YAxis
                        dataKey="label"
                        type="category"
                        axisLine={false}
                        tickLine={false}
                        width={140}
                        tickFormatter={(value: string) =>
                          value.length > 20 ? `${value.slice(0, 19)}…` : value
                        }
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
                        tickFormatter={formatAxisValue}
                      />
                    </>
                  )}
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        valueFormatter={formatTooltipValue}
                      />
                    }
                  />
                  <Bar
                    dataKey={metric}
                    maxBarSize={vertical ? 28 : 40}
                    fill={`var(--color-${metric})`}
                    radius={vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]}
                  />
                </BarChart>
              </ChartContainer>
            ) : (
              <div className="grid h-[330px] place-items-center text-center">
                <div>
                  <ChartNoAxesCombined className="mx-auto size-5 text-muted-foreground" />
                  <p className="mt-3 text-sm font-medium">
                    No usage in this period
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="divide-y shadow-sm">
          <SummaryMetric
            icon={<CircleDollarSign />}
            label="Total spend"
            value={formatCost(summary.costUsd)}
          />
          <SummaryMetric
            icon={<Sigma />}
            label="Total tokens"
            value={formatTokens(summary.tokens)}
            detail={
              sampledTokens > 0
                ? `${formatTokens(sampledTokens)} sampled`
                : undefined
            }
          />
          <SummaryMetric
            icon={<Zap />}
            label="Training"
            value={formatCost(trainingCostUsd)}
            detail={`${formatTokens(trainingTokens)} tokens`}
          />
        </Card>
      </div>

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

const SummaryMetric = ({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string | undefined;
}) => (
  <div className="p-5" role="group" aria-label={label}>
    <div className="flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-4">
      {icon}
      {label}
    </div>
    <p className="mt-3 text-2xl font-semibold tracking-[-0.035em] tabular-nums">
      {value}
    </p>
    {detail ? (
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    ) : null}
  </div>
);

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
