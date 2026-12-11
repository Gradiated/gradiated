import { Code, RefreshCw } from "@/components/pixel-icons";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { CodeSnippet } from "@/components/code-snippet";
import { SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatCount } from "@/lib/grad/format";
import {
  formatComputeMs,
  smoothValues,
  trainerMetricSeries,
  type TrainerMetricSeries,
} from "@/lib/grad/trainers";
import type { Trainer, TrainerOp } from "@/lib/grad/types";

const SERIES_COLORS = [
  "#4cbd79",
  "#4a6fa5",
  "#b0702c",
  "#8c5a9e",
  "var(--foreground)",
] as const;

const stepTick = (value: number) => value.toLocaleString("en-US");

export const MetricChart = ({
  series,
  color,
}: {
  series: TrainerMetricSeries;
  color: string;
}) => {
  const smoothed = series.smooth && series.points.length >= 6;
  const data = useMemo(() => {
    const trend = smoothed ? smoothValues(series.points.map((p) => p.y)) : null;
    return series.points.map((p, i) => ({
      step: p.x,
      raw: p.y,
      trend: trend?.[i] ?? p.y,
    }));
  }, [series.points, smoothed]);
  const latest = series.points.at(-1);
  const config = {
    raw: { label: smoothed ? "Raw" : series.title, color },
    trend: { label: "Smoothed", color },
  } satisfies ChartConfig;

  return (
    <div className="rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="truncate text-sm font-medium">{series.title}</h3>
        <span className="flex items-center gap-2">
          {series.source === "logged" ? (
            <Badge variant="outline" className="text-[10px]">
              logged
            </Badge>
          ) : null}
          <span className="text-sm font-semibold tabular-nums">
            {latest ? series.format(latest.y) : "—"}
          </span>
        </span>
      </div>
      <ChartContainer config={config} className="mt-3 h-[140px] w-full">
        <LineChart data={data} margin={{ left: 0, right: 4, top: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="step"
            type="number"
            domain={["dataMin", "dataMax"]}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
            tickFormatter={stepTick}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            width={52}
            domain={["auto", "auto"]}
            tickFormatter={(value: number) => series.format(value)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(label) => `Step ${stepTick(Number(label))}`}
                valueFormatter={(value) => series.format(Number(value))}
              />
            }
          />
          <Line
            dataKey="raw"
            type="monotone"
            stroke="var(--color-raw)"
            strokeOpacity={smoothed ? 0.3 : 1}
            strokeWidth={smoothed ? 1 : 1.75}
            dot={series.points.length <= 2 ? { r: 3 } : false}
            isAnimationActive={false}
          />
          {smoothed ? (
            <Line
              dataKey="trend"
              type="monotone"
              stroke="var(--color-trend)"
              strokeWidth={1.75}
              dot={false}
              isAnimationActive={false}
            />
          ) : null}
        </LineChart>
      </ChartContainer>
    </div>
  );
};

export const TrainerMetricCharts = ({
  trainer,
  ops,
  loading = false,
  failed = false,
  retrying = false,
  onRetry,
}: {
  trainer: Trainer;
  ops: readonly TrainerOp[];
  loading?: boolean;
  failed?: boolean;
  retrying?: boolean;
  onRetry?: () => void;
}) => {
  const series = useMemo(
    () => trainerMetricSeries(trainer, ops),
    [trainer, ops],
  );

  return (
    <SectionCard
      title="Metrics"
      {...(series.length
        ? {}
        : {
            description:
              "Loss, gradient norm, learning rate, RL metrics and spend appear as ops complete.",
          })}
      actions={<LogMetricsDialog trainerId={trainer.id} />}
    >
      {failed ? (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 text-sm text-muted-foreground"
        >
          <span>Could not load this run&apos;s training ops.</span>
          {onRetry ? (
            <Button
              variant="outline"
              size="sm"
              disabled={retrying}
              onClick={onRetry}
            >
              <RefreshCw className={retrying ? "animate-spin" : ""} />
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {series.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {series.map((s, i) => (
            <MetricChart
              key={s.id}
              series={s}
              color={SERIES_COLORS[i % SERIES_COLORS.length] ?? "#4cbd79"}
            />
          ))}
        </div>
      ) : loading ? (
        <Skeleton className="h-[140px] w-full" />
      ) : failed ? null : (
        <div className="grid h-[140px] place-items-center text-sm text-muted-foreground">
          No completed training ops yet.
        </div>
      )}
    </SectionCard>
  );
};

type SnippetLanguage = "python" | "typescript";

const SNIPPET_LANGUAGES: { value: SnippetLanguage; label: string }[] = [
  { value: "python", label: "Python" },
  { value: "typescript", label: "TypeScript" },
];

const logMetricsSnippet = (language: SnippetLanguage, trainerId: string) =>
  language === "python"
    ? `from grad import Grad

trainer = Grad().trainers.get("${trainerId}")
# Logged at the trainer's current step; pass step=N for another one.
trainer.log_metrics({"mean_reward": 0.62, "mean_turns": 3.4})`
    : `import { Grad } from "@gradiated/grad";

const trainer = await new Grad().trainers.get("${trainerId}");
// Logged at the trainer's current step; pass { step } for another one.
await trainer.logMetrics({ mean_reward: 0.62, mean_turns: 3.4 });`;

const LogMetricsDialog = ({ trainerId }: { trainerId: string }) => {
  const [language, setLanguage] = useState<SnippetLanguage>("python");

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Code />
          Log a metric
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Log a metric</DialogTitle>
          <DialogDescription>
            Report your own metrics for an optimizer step.
          </DialogDescription>
        </DialogHeader>
        <CodeSnippet
          code={logMetricsSnippet(language, trainerId)}
          language={language}
          value={language}
          options={SNIPPET_LANGUAGES}
          onValueChange={setLanguage}
          copyText="Copy code"
        />
      </DialogContent>
    </Dialog>
  );
};
