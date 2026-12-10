import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowRight,
  ChartNoAxesCombined,
  CircleDollarSign,
  LoaderCircle,
  RefreshCw,
  Sigma,
  Zap,
} from "@/components/pixel-icons";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";

import { usageQuery } from "@/api/queries";
import { OptionSelect, OptionTabs } from "@/components/option-select";
import { Button } from "@/components/ui/button";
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
import { TabsContent } from "@/components/ui/tabs";
import { useProductContext } from "@/hooks/use-product-context";
import { formatNanoUsd, formatUsd } from "@/lib/format";
import { TRAINING_AVAILABLE, gradKeys } from "@/lib/grad/config";
import { usageRange } from "@/lib/grad/usage";
import { NANO_USD_PER_USD } from "@/lib/money";
import { ConsolePage, LoadFailed } from "@/pages/console-page";
import { compactNumber, utcDayLabel } from "@/pages/chart-format";
import { SegmentedControl } from "@/pages/segmented-control";
import {
  RANGE_OPTIONS,
  dailyUsageSeries,
  usageDateRange,
  type RangeKey,
} from "@/pages/usage-series";

const LazyTrainingUsagePanel = lazy(() =>
  import("@/pages/training/training-usage-page").then((mod) => ({
    default: mod.TrainingUsagePanel,
  })),
);

const USAGE_TABS = [
  { value: "inference", label: "Inference" },
  { value: "training", label: "Training" },
] as const;

type UsageTab = (typeof USAGE_TABS)[number]["value"];

const METRIC_OPTIONS = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
  { value: "requests", label: "Requests" },
] as const;

type ChartMetric = (typeof METRIC_OPTIONS)[number]["value"];

const chartConfig = {
  cost: { label: "Cost", color: "var(--foreground)" },
  requests: { label: "Requests", color: "#4cbd79" },
  tokens: { label: "Tokens", color: "#4cbd79" },
} satisfies ChartConfig;

const modelChartConfig = {
  cost: { label: "Cost", color: "var(--foreground)" },
} satisfies ChartConfig;

export const UsagePage = () => {
  const context = useProductContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ from: "/usage" });
  const gradTraining = TRAINING_AVAILABLE;
  const activeTab: UsageTab =
    gradTraining && search.tab === "training" ? "training" : "inference";

  const [rangeKey, setRangeKey] = useState<RangeKey>("30d");
  const [asOf, setAsOf] = useState(() => new Date());
  const [metric, setMetric] = useState<ChartMetric>("cost");

  useEffect(() => {
    const syncUtcDay = () => {
      const now = new Date();
      setAsOf((prev) =>
        prev.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)
          ? prev
          : now,
      );
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") syncUtcDay();
    };
    window.addEventListener("focus", syncUtcDay);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", syncUtcDay);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  const range = useMemo(() => usageDateRange(rangeKey, asOf), [rangeKey, asOf]);
  const trainingRange = useMemo(
    () => usageRange(rangeKey, asOf),
    [rangeKey, asOf],
  );
  const inferenceEnabled =
    activeTab === "inference" &&
    Boolean(context.organizationId && context.workspaceId);
  const usage = useQuery({
    ...usageQuery(context.organizationId, context.workspaceId, range),
    enabled: inferenceEnabled,
  });
  const trainingUsageFetching =
    useIsFetching({ queryKey: gradKeys.usage(context.workspaceId) }) > 0;
  const isRefreshing =
    activeTab === "training" ? trainingUsageFetching : usage.isFetching;

  const selectRange = (next: RangeKey) => {
    setAsOf(new Date());
    setRangeKey(next);
  };

  const refresh = () => {
    const nextAsOf = new Date();
    const nextRange = usageDateRange(rangeKey, nextAsOf);
    if (nextRange.from !== range.from || nextRange.to !== range.to) {
      setAsOf(nextAsOf);
      return;
    }

    if (activeTab === "training") {
      if (context.workspaceId) {
        void queryClient.refetchQueries({
          queryKey: gradKeys.usage(context.workspaceId),
          type: "active",
        });
      }
    } else if (inferenceEnabled) {
      void usage.refetch();
    }
  };

  const setTab = (next: UsageTab) => {
    setAsOf(new Date());
    void navigate({
      to: "/usage",
      search: next === "training" ? { tab: "training" } : {},
      replace: true,
    });
  };

  const chartData = useMemo(
    () => dailyUsageSeries(usage.data?.daily ?? [], range),
    [range, usage.data?.daily],
  );
  const totalTokens =
    BigInt(usage.data?.input_tokens ?? "0") +
    BigInt(usage.data?.output_tokens ?? "0");
  const requestCount = Number(usage.data?.generation_count ?? 0);
  const successRate = requestCount
    ? (Number(usage.data?.succeeded_count ?? 0) / requestCount) * 100
    : 0;

  const inferenceContent = usage.isError ? (
    <LoadFailed
      subject="usage"
      retrying={usage.isFetching}
      onRetry={refresh}
      className="min-h-80 rounded-xl border bg-card"
    />
  ) : (
    <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <Card className="overflow-hidden shadow-sm">
          <CardHeader className="flex-row items-start justify-between gap-4 border-b p-5">
            <div>
              <CardTitle className="text-base">Activity over time</CardTitle>
              <CardDescription className="mt-1">
                Daily totals for the selected period.
              </CardDescription>
            </div>
            <SegmentedControl
              value={metric}
              onChange={setMetric}
              options={METRIC_OPTIONS}
            />
          </CardHeader>
          <CardContent className="p-5">
            {usage.isPending ? (
              <div className="grid h-[330px] place-items-center">
                <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <ChartContainer config={chartConfig} className="h-[330px] w-full">
                <AreaChart
                  data={chartData}
                  margin={{ left: 4, right: 8, top: 12 }}
                >
                  <defs>
                    <linearGradient id="usage-area" x1="0" y1="0" x2="0" y2="1">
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
                    width={52}
                    tickFormatter={(value: number) =>
                      metric === "cost"
                        ? formatUsd(value)
                        : compactNumber(value)
                    }
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        labelFormatter={(label) => utcDayLabel(String(label))}
                        valueFormatter={(value) =>
                          metric === "cost"
                            ? formatUsd(Number(value))
                            : Number(value).toLocaleString()
                        }
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey={metric}
                    stroke={`var(--color-${metric})`}
                    strokeWidth={2}
                    fill="url(#usage-area)"
                    activeDot={{ r: 4 }}
                  />
                </AreaChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>

        <Card className="divide-y shadow-sm">
          <SummaryMetric
            icon={<CircleDollarSign />}
            label="Total spend"
            value={formatNanoUsd(usage.data?.charge ?? "0")}
          />
          <SummaryMetric
            icon={<Sigma />}
            label="Total tokens"
            value={compactNumber(totalTokens.toString())}
            detail={`${compactNumber(usage.data?.input_tokens ?? "0")} input · ${compactNumber(usage.data?.output_tokens ?? "0")} output`}
          />
          <SummaryMetric
            icon={<Zap />}
            label="Requests"
            value={requestCount.toLocaleString()}
            detail={
              requestCount
                ? `${successRate.toFixed(1)}% succeeded`
                : "No requests in this period"
            }
          />
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,.65fr)]">
        <Card className="shadow-sm">
          <CardHeader className="flex-row items-start justify-between gap-4 border-b p-5">
            <div>
              <CardTitle className="text-base">Spend by model</CardTitle>
              <CardDescription className="mt-1">
                Model share for this period.
              </CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link to="/logs">
                View logs <ArrowRight />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-5">
            {usage.data?.models.length ? (
              <ChartContainer
                config={modelChartConfig}
                className="h-[260px] w-full"
              >
                <BarChart
                  data={usage.data.models.map((model) => ({
                    model: modelDisplayName(model.model_id),
                    cost: Number(model.charge) / Number(NANO_USD_PER_USD),
                  }))}
                  layout="vertical"
                  margin={{ left: 16, right: 24 }}
                >
                  <CartesianGrid horizontal={false} />
                  <XAxis
                    type="number"
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(value) => formatUsd(Number(value))}
                  />
                  <YAxis
                    dataKey="model"
                    type="category"
                    axisLine={false}
                    tickLine={false}
                    width={130}
                    tickFormatter={(value: string) =>
                      value.length > 20 ? `${value.slice(0, 19)}…` : value
                    }
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        hideLabel
                        valueFormatter={(value) => formatUsd(Number(value))}
                      />
                    }
                  />
                  <Bar
                    dataKey="cost"
                    fill="var(--color-cost)"
                    radius={[0, 4, 4, 0]}
                  />
                </BarChart>
              </ChartContainer>
            ) : (
              <EmptyUsage />
            )}
          </CardContent>
        </Card>

        <Card className="shadow-sm">
          <CardHeader className="border-b p-5">
            <CardTitle className="text-base">Token distribution</CardTitle>
            <CardDescription>Input and output share.</CardDescription>
          </CardHeader>
          <CardContent className="p-5">
            {totalTokens > 0n ? (
              <div className="space-y-6">
                <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                  <span
                    className="bg-primary"
                    style={{
                      width: `${(Number(usage.data?.input_tokens ?? 0) / Number(totalTokens)) * 100}%`,
                    }}
                  />
                  <span className="flex-1 bg-[#4cbd79]" />
                </div>
                <TokenRow
                  label="Input"
                  value={usage.data?.input_tokens ?? "0"}
                  color="bg-primary"
                />
                <TokenRow
                  label="Output"
                  value={usage.data?.output_tokens ?? "0"}
                  color="bg-[#4cbd79]"
                />
              </div>
            ) : (
              <EmptyUsage />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );

  return (
    <ConsolePage
      inSettings
      page="usage"
      title="Usage"
      description="See how much this workspace spends and how its models are being used."
      actions={
        <>
          <OptionSelect
            label="Usage time range"
            value={rangeKey}
            options={RANGE_OPTIONS}
            onValueChange={selectRange}
            className="min-w-36 bg-card"
          />
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh usage"
            onClick={refresh}
          >
            <RefreshCw className={isRefreshing ? "animate-spin" : ""} />
          </Button>
        </>
      }
    >
      {gradTraining ? (
        <OptionTabs
          value={activeTab}
          options={USAGE_TABS}
          onValueChange={setTab}
        >
          <TabsContent value="inference">{inferenceContent}</TabsContent>
          <TabsContent value="training">
            <Suspense
              fallback={
                <div className="grid min-h-80 place-items-center rounded-xl border bg-card">
                  <LoaderCircle
                    aria-label="Loading training usage"
                    className="size-5 animate-spin text-muted-foreground"
                  />
                </div>
              }
            >
              <LazyTrainingUsagePanel range={trainingRange} onRetry={refresh} />
            </Suspense>
          </TabsContent>
        </OptionTabs>
      ) : (
        inferenceContent
      )}
    </ConsolePage>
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
  detail?: string;
}) => (
  <div className="p-5" role="group" aria-label={label}>
    <div className="flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-4">
      {icon}
      {label}
    </div>
    <p className="mt-3 text-2xl font-semibold tracking-[-0.035em]">{value}</p>
    {detail ? (
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    ) : null}
  </div>
);

const TokenRow = ({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color: string;
}) => (
  <div className="flex items-center justify-between gap-4 text-sm">
    <span className="flex items-center gap-2 text-muted-foreground">
      <span className={`size-2 rounded-sm ${color}`} />
      {label}
    </span>
    <span className="font-medium tabular-nums">
      {Number(value).toLocaleString()}
    </span>
  </div>
);

const EmptyUsage = () => (
  <div className="grid min-h-52 place-items-center text-center">
    <div>
      <ChartNoAxesCombined className="mx-auto size-5 text-muted-foreground" />
      <p className="mt-3 text-sm font-medium">No usage in this period</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Activity will appear after the first request.
      </p>
    </div>
  </div>
);
