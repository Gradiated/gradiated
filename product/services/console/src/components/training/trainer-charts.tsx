import { Code } from "@/components/pixel-icons";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { CodeSnippet } from "@/components/code-snippet";
import { SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  trainerActivity,
  trainerMetricSeries,
  type TrainerActivityTone,
  type TrainerMetricSeries,
} from "@/lib/grad/trainers";
import type { Trainer, TrainerOp } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

const SERIES_COLORS = [
  "#4cbd79",
  "#4a6fa5",
  "#b0702c",
  "#8c5a9e",
  "var(--foreground)",
] as const;

const TONE_CLASS: Record<TrainerActivityTone, string> = {
  neutral: "border-border bg-muted/40",
  red: "border-destructive/30 bg-destructive/5",
  amber: "border-amber-500/30 bg-amber-500/10",
  blue: "border-sky-500/30 bg-sky-500/5",
  green: "border-emerald-500/30 bg-emerald-500/5",
};

const DOT_CLASS: Record<TrainerActivityTone, string> = {
  neutral: "bg-muted-foreground",
  red: "bg-destructive",
  amber: "bg-amber-500",
  blue: "bg-sky-500",
  green: "bg-emerald-500",
};

export const TrainerActivityBar = ({
  trainer,
  ops,
}: {
  trainer: Trainer;
  ops: readonly TrainerOp[];
}) => {
  const activity = trainerActivity(trainer, ops);
  return (
    <div
      role="status"
      aria-label="Interactive run activity"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border px-4 py-3",
        TONE_CLASS[activity.tone],
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="relative flex size-2.5 shrink-0">
          {activity.live ? (
            <span
              className={cn(
                "absolute inline-flex size-full animate-ping rounded-full opacity-60",
                DOT_CLASS[activity.tone],
              )}
            />
          ) : null}
          <span
            className={cn(
              "relative inline-flex size-2.5 rounded-full",
              DOT_CLASS[activity.tone],
            )}
          />
        </span>
        <span className="text-sm font-medium">{activity.label}</span>
        <span className="truncate text-sm text-muted-foreground">
          {activity.detail}
        </span>
      </div>
    </div>
  );
};

const stepTick = (value: number) => value.toLocaleString("en-US");

const MetricChart = ({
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
}: {
  trainer: Trainer;
  ops: readonly TrainerOp[];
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
      ) : (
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
