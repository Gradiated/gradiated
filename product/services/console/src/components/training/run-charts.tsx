import { useMemo, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { InfoTip, Key, Legend } from "@/components/training/chart-key";
import { MetricChart } from "@/components/training/trainer-charts";
import { SectionCard } from "@/components/training/training-ui";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatMetric, metricLabel } from "@/lib/grad/eval-report";
import {
  evalMetricNames,
  evalSeries,
  lossSeries,
  stepMetricSeries,
  type LossPoint,
} from "@/lib/grad/run-events";
import type { RunEvent } from "@/lib/grad/types";

const SERIES_COLORS = [
  "var(--foreground)",
  "#4cbd79",
  "#b0702c",
  "#4a6fa5",
  "#8c5a9e",
] as const;

const lossConfig = {
  loss: { label: "Train loss", color: SERIES_COLORS[0] },
  evalLoss: { label: "Eval loss", color: SERIES_COLORS[1] },
} satisfies ChartConfig;

const stepTick = (value: number) => value.toLocaleString("en-US");

const EmptyChart = ({ children }: { children: string }) => (
  <div className="grid h-[240px] place-items-center text-center text-sm text-muted-foreground">
    {children}
  </div>
);

export const LossPlot = ({ data }: { data: LossPoint[] }) => (
  <ChartContainer config={lossConfig} className="h-[240px] w-full">
    <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
      <CartesianGrid vertical={false} />
      <XAxis
        dataKey="step"
        type="number"
        domain={["dataMin", "dataMax"]}
        axisLine={false}
        tickLine={false}
        minTickGap={32}
        tickFormatter={stepTick}
      />
      <YAxis
        axisLine={false}
        tickLine={false}
        width={48}
        domain={["auto", "auto"]}
        tickFormatter={(value: number) => formatMetric(value)}
      />
      <ChartTooltip
        content={
          <ChartTooltipContent
            labelFormatter={(label) => `Step ${stepTick(Number(label))}`}
            valueFormatter={(value) => formatMetric(Number(value))}
          />
        }
      />
      <Line
        dataKey="loss"
        type="monotone"
        stroke="var(--color-loss)"
        strokeWidth={1.5}
        dot={data.length === 1 ? { r: 3 } : false}
        isAnimationActive={false}
      />
      <Line
        dataKey="evalLoss"
        type="monotone"
        stroke="var(--color-evalLoss)"
        strokeWidth={2}
        dot={{ r: 3 }}
        connectNulls
        isAnimationActive={false}
      />
    </LineChart>
  </ChartContainer>
);

/** The tooltip is drawn in the foreground colour, so that series uses the text colour there. */
const keyColor = (color: string) =>
  color === SERIES_COLORS[0] ? "currentColor" : color;

const ChartTitle = ({ title, info }: { title: string; info: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    {title}
    <InfoTip label={`About the ${title.toLowerCase()} chart`}>{info}</InfoTip>
  </span>
);

const LossInfo = () => (
  <>
    <p className="font-medium">Is the model learning, or memorising?</p>
    <div className="space-y-1">
      <Key mark="solid" color={keyColor(lossConfig.loss.color)}>
        Train loss: error on the examples it trains on
      </Key>
      <Key mark="solid" color={keyColor(lossConfig.evalLoss.color)}>
        Eval loss: error on held-out examples it never trains on
      </Key>
    </div>
    <p className="opacity-70">
      Both lines should fall. If eval loss starts rising while train loss keeps
      falling, the model is memorising its examples instead of learning from
      them.
    </p>
  </>
);

export const LossChart = ({ events }: { events: readonly RunEvent[] }) => {
  const data = useMemo(() => lossSeries(events), [events]);
  const hasEval = data.some((point) => point.evalLoss !== undefined);

  return (
    <SectionCard title={<ChartTitle title="Loss" info={<LossInfo />} />}>
      {data.length ? (
        <>
          <LossPlot data={data} />
          <Legend
            items={[
              { label: lossConfig.loss.label, color: lossConfig.loss.color },
              ...(hasEval
                ? [
                    {
                      label: lossConfig.evalLoss.label,
                      color: lossConfig.evalLoss.color,
                    },
                  ]
                : []),
            ]}
          />
        </>
      ) : (
        <EmptyChart>No training steps yet.</EmptyChart>
      )}
    </SectionCard>
  );
};

const METRIC_MEANING: Record<string, string> = {
  eval_loss: "error on held-out examples. Lower is better.",
  eval_token_accuracy:
    "share of held-out answer tokens the model predicts exactly. Higher is better.",
  preference_accuracy:
    "share of held-out pairs where the model prefers the chosen answer. Higher is better.",
  eval_kl:
    "how far the model's answers drift from its reference. Lower is better.",
  recall_at_10:
    "share of held-out queries whose match is in the top 10 results. Higher is better.",
};

const EvalInfo = ({
  names,
  colors,
}: {
  names: string[];
  colors: Record<string, string>;
}) => (
  <>
    <p className="font-medium">How does it do on examples it never saw?</p>
    {names.length ? (
      <div className="space-y-1">
        {names.map((name) => (
          <Key
            key={name}
            mark="solid"
            color={keyColor(colors[name] ?? SERIES_COLORS[0])}
          >
            {metricLabel(name)}
            {METRIC_MEANING[name] ? `: ${METRIC_MEANING[name]}` : null}
          </Key>
        ))}
      </div>
    ) : null}
    <p className="opacity-70">
      Records held back from training are scored at each eval step. Every eval
      step also saves a checkpoint, so you can keep whichever scored best.
    </p>
  </>
);

export const EvalChart = ({ events }: { events: readonly RunEvent[] }) => {
  const points = useMemo(() => evalSeries(events), [events]);
  const names = useMemo(() => evalMetricNames(points), [points]);
  const others = names.filter((name) => name !== "eval_loss");
  const palette = SERIES_COLORS.filter(
    (color) => color !== lossConfig.evalLoss.color,
  );
  const colors: Record<string, string> = Object.fromEntries(
    names.map((name) => [
      name,
      name === "eval_loss"
        ? lossConfig.evalLoss.color
        : (palette[others.indexOf(name) % palette.length] ?? SERIES_COLORS[0]),
    ]),
  );
  const colorOf = (name: string) => colors[name] ?? SERIES_COLORS[0];
  const config = Object.fromEntries(
    names.map((name) => [
      name,
      { label: metricLabel(name), color: colorOf(name) },
    ]),
  ) satisfies ChartConfig;
  const data = points.map((point) => ({ step: point.step, ...point.values }));

  return (
    <SectionCard
      title={
        <ChartTitle
          title="Held-out evals"
          info={<EvalInfo names={names} colors={colors} />}
        />
      }
    >
      {data.length ? (
        <>
          <ChartContainer config={config} className="h-[240px] w-full">
            <LineChart data={data} margin={{ left: 4, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="step"
                type="number"
                domain={["dataMin", "dataMax"]}
                axisLine={false}
                tickLine={false}
                minTickGap={32}
                tickFormatter={stepTick}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={48}
                domain={["auto", "auto"]}
                tickFormatter={(value: number) => formatMetric(value)}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(label) =>
                      `Step ${stepTick(Number(label))}`
                    }
                    valueFormatter={(value) => formatMetric(Number(value))}
                  />
                }
              />
              {names.map((name) => (
                <Line
                  key={name}
                  dataKey={name}
                  type="monotone"
                  stroke={`var(--color-${name})`}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
          <Legend
            items={names.map((name) => ({
              label: metricLabel(name),
              color: colorOf(name),
            }))}
          />
        </>
      ) : (
        <EmptyChart>No eval steps yet.</EmptyChart>
      )}
    </SectionCard>
  );
};

const STEP_COLORS: Record<string, string> = {
  lr: "var(--foreground)",
  grad_norm: "#8c5a9e",
  token_accuracy: "#4cbd79",
  tokens_per_sec: "#4a6fa5",
};

export const StepCharts = ({ events }: { events: readonly RunEvent[] }) => {
  const series = useMemo(() => stepMetricSeries(events), [events]);
  if (!series.length) return null;

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {series.map((s) => (
        <MetricChart
          key={s.id}
          series={s}
          color={STEP_COLORS[s.id] ?? "#4cbd79"}
        />
      ))}
    </div>
  );
};
