import { Info, Search } from "@/components/pixel-icons";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import { ModelLabel, resolvedModelDisplayName } from "@/components/model-label";
import { LossPlot } from "@/components/training/run-charts";
import { LoadMore, SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRunExamples } from "@/hooks/use-grad";
import {
  extractRouterDiagnostics,
  formatMetric,
  formatShare,
  type RouterParetoPoint,
} from "@/lib/grad/eval-report";
import { formatCount } from "@/lib/grad/format";
import { isTerminalRun } from "@/lib/grad/labels";
import { recordedLossSeries, type LossPoint } from "@/lib/grad/run-events";
import {
  answerText,
  decisionReportOf,
  formatPercent,
  questionCurves,
  questionResultsOf,
  routerCandidates,
  routerCurves,
  routerFallback,
  routerReportOf,
  type CalibrationBin,
  yesNoAsConfidence,
  type Curves,
  type DecisionAnswer,
  type DecisionReport,
  type ExampleFilter,
  type ModelShape,
  type QuestionResult,
  type RouterExample,
  type RunExample,
} from "@/lib/grad/run-report";
import type { Run } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

const COLORS = [
  "var(--foreground)",
  "#4cbd79",
  "#b0702c",
  "#4a6fa5",
  "#8c5a9e",
] as const;
const GREEN = "#4cbd79";
const RED = "#b0442c";

const dash = "—";
const share = (v: number | null | undefined) =>
  v === null || v === undefined ? dash : formatShare(v);
const count = (v: number | null | undefined) =>
  v === null || v === undefined ? dash : formatCount(v);

const emptyChart = (run: Run) =>
  !isTerminalRun(run.status) ? "Appears when training finishes" : "No data";

const EmptyChart = ({
  label,
  xLabel,
  yLabel,
}: {
  label: string;
  xLabel?: string;
  yLabel?: string;
}) => (
  <div className="relative h-[240px] w-full pb-6 pl-10 text-xs text-muted-foreground">
    <div className="flex h-full flex-col justify-between">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="border-t border-dashed border-border" />
      ))}
    </div>
    <p className="absolute inset-0 grid place-items-center pb-6 pl-10">
      {label}
    </p>
    {xLabel ? (
      <p className="absolute inset-x-0 bottom-0 pl-10 text-center">{xLabel}</p>
    ) : null}
    {yLabel ? (
      <p className="absolute top-1/2 left-0 -translate-y-1/2 -rotate-90 origin-[0.5rem_50%] whitespace-nowrap pl-2">
        {yLabel}
      </p>
    ) : null}
  </div>
);

const waiting = (run: Run, what: string) =>
  !isTerminalRun(run.status)
    ? `${what} appear when the run finishes: the backbone encodes every prompt once, then the head trains in seconds.`
    : run.status === "completed"
      ? `This run recorded no ${what.toLowerCase()}.`
      : `The run ended before it recorded ${what.toLowerCase()}.`;

const Section = ({
  title,
  description,
  actions,
  flush,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}) => (
  <SectionCard
    title={title}
    description={description}
    actions={actions}
    {...(flush ? { contentClassName: "p-0" } : {})}
  >
    {children}
  </SectionCard>
);

/** The recipe-aware body of a router or decision run's page. */
export const ModelRunView = ({
  run,
  shape,
  stepLoss = [],
  details,
}: {
  run: Run;
  shape: ModelShape;
  stepLoss?: LossPoint[];
  details?: ReactNode;
}) => (
  <div className="space-y-5">
    {shape === "router" ? (
      <RouterView run={run} stepLoss={stepLoss} />
    ) : (
      <DecisionView run={run} />
    )}
    {run.status === "completed" ? (
      <ExamplesCard run={run} shape={shape} />
    ) : null}
    {details}
  </div>
);

// ---------------------------------------------------------------- router

const RouterView = ({ run, stepLoss }: { run: Run; stepLoss: LossPoint[] }) => {
  const report = run.evalReport;
  const diagnostics = report ? extractRouterDiagnostics(report) : null;
  const done = run.status === "completed" && Boolean(report);

  if (!done) return <RouterTraining run={run} stepLoss={stepLoss} />;

  return (
    <>
      {diagnostics ? (
        <Section title="Cost vs score">
          <ParetoChart run={run} />
        </Section>
      ) : null}

      {diagnostics?.candidateBreakdown.length ? (
        <Section title="By model" flush>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Model</TableHead>
                <TableHead className="text-right">Share of traffic</TableHead>
                <TableHead className="text-right">Avg score</TableHead>
                <TableHead className="pr-5 text-right">Avg task cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {diagnostics.candidateBreakdown.map((c) => (
                <TableRow key={c.model}>
                  <TableCell className="pl-5">
                    <ModelLabel id={c.model} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {share(c.routedShare)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.meanQuality === null ? dash : sig(c.meanQuality)}
                  </TableCell>
                  <TableCell className="pr-5 text-right tabular-nums text-muted-foreground">
                    {c.meanCostUsd === null ? dash : perTask(c.meanCostUsd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      ) : null}

      <RouterTraining run={run} stepLoss={stepLoss} />
    </>
  );
};

const InfoTip = ({ children }: { children: ReactNode }) => (
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="What this shows"
          className="inline-flex text-muted-foreground hover:text-foreground"
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="w-80 space-y-2.5 p-3 text-xs leading-5">
        {children}
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

const Block = ({
  title,
  note,
  info,
  children,
}: {
  title: ReactNode;
  note?: ReactNode;
  info?: ReactNode;
  children: ReactNode;
}) => (
  <div className="min-w-0">
    <h3 className="flex items-center gap-1.5 text-sm font-medium">
      {title}
      {info ? <InfoTip>{info}</InfoTip> : null}
    </h3>
    {note ? (
      <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
    ) : null}
    <div className="mt-3">{children}</div>
  </div>
);

const Key = ({
  mark,
  children,
}: {
  mark: "solid" | "dashed" | "dot" | "faint" | "diagonal";
  children: ReactNode;
}) => (
  <div className="flex items-center gap-2.5">
    <span className="flex w-5 shrink-0 justify-center">
      {mark === "dot" ? (
        <span className="size-2 rounded-full bg-[#b0442c]" />
      ) : (
        <span
          className={cn(
            "h-0 w-5 border-t-2",
            mark === "dashed" && "border-dashed",
            mark === "diagonal" && "border-dashed opacity-60",
            mark === "faint" && "opacity-40",
          )}
        />
      )}
    </span>
    <span>{children}</span>
  </div>
);

const LossInfo = ({
  who,
  best,
  discarded,
}: {
  who: string;
  best: boolean;
  discarded: string | null;
}) => (
  <>
    <p className="font-medium">Did the {who} learn, or just memorise?</p>
    <div className="space-y-1">
      <Key mark="solid">Train loss: error on examples it learned from</Key>
      <Key mark="dashed">Test loss: error on examples it never saw</Key>
      {best ? <Key mark="dot">Best epoch: the version we kept</Key> : null}
      {discarded ? <Key mark="faint">Discarded runs: {discarded}</Key> : null}
    </div>
    <p className="opacity-70">
      Both lines should fall. If test loss starts rising while train loss keeps
      falling, it's memorising, so we keep the epoch where test loss was lowest.
    </p>
  </>
);

const CalibrationInfo = ({ title, line }: { title: string; line: string }) => (
  <>
    <p className="font-medium">{title}</p>
    <div className="space-y-1">
      <Key mark="solid">{line}</Key>
      <Key mark="diagonal">Perfect: actual equals predicted</Key>
    </div>
    <p className="opacity-70">The closer the two lines, the better.</p>
  </>
);

const RouterTraining = ({
  run,
  stepLoss,
}: {
  run: Run;
  stepLoss: LossPoint[];
}) => {
  const report = run.evalReport;
  const r = routerReportOf(report);
  const training = r?.training;
  const curves = r && training ? routerCurves(r) : null;
  const recorded = recordedLossSeries(stepLoss, run.latestMetric);

  return (
    <Section title="Training">
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        {curves?.rows.length || !recorded.length ? (
          <CurvesCard
            title="Loss"
            curves={curves}
            note={
              isTerminalRun(run.status)
                ? "No training loss was recorded for this run."
                : "Waiting for training loss"
            }
            info={
              training ? (
                <LossInfo
                  who="router"
                  best={training.bestEpoch !== null}
                  discarded={
                    training.lrGrid.length > 1
                      ? "other learning rates tried"
                      : null
                  }
                />
              ) : undefined
            }
          />
        ) : (
          <Block title="Loss" note="Recorded training steps">
            <LossPlot data={recorded} />
          </Block>
        )}
        <Block
          title="Calibration"
          info={
            r?.calibration ? (
              <CalibrationInfo
                title="Can you trust the predicted scores?"
                line="Actual score, for prompts grouped by predicted score"
              />
            ) : undefined
          }
        >
          {r?.calibration ? (
            <Reliability
              bins={r.calibration.all}
              xLabel="Predicted score"
              yLabel="Actual score"
            />
          ) : (
            <EmptyChart
              label={emptyChart(run)}
              xLabel="Predicted score"
              yLabel="Actual score"
            />
          )}
        </Block>
      </div>
    </Section>
  );
};

type TooltipItem = {
  name?: string | number;
  value?: string | number;
  color?: string;
  payload?: Record<string, unknown>;
};

/** Recharts labels a numeric axis's tooltip with the point's index, so the text comes from the point itself. */
const PointTooltip = ({
  active,
  payload,
  title,
  rows,
}: {
  active?: boolean;
  payload?: readonly TooltipItem[];
  title?: (point: Record<string, unknown>) => ReactNode;
  rows?: (point: Record<string, unknown>) => [string, ReactNode][];
}) => {
  const items = (payload ?? []).filter((i) => typeof i.value === "number");
  const point = items[0]?.payload;
  if (!active || !point) return null;
  const lines: [ReactNode, ReactNode, string | undefined][] = rows
    ? rows(point).map(([k, v]) => [k, v, undefined])
    : items.map((i) => [i.name, sig(Number(i.value)), i.color]);

  return (
    <div className="grid min-w-40 gap-1.5 rounded-lg border bg-background px-3 py-2 text-xs shadow-xl">
      {title && title(point) ? (
        <div className="max-w-56 font-medium">{title(point)}</div>
      ) : null}
      {lines.map(([name, value, color]) => (
        <div
          key={String(name)}
          className="flex items-center justify-between gap-4"
        >
          <span className="flex items-center gap-2 text-muted-foreground">
            {color ? (
              <span
                className="size-2 rounded-[2px]"
                style={{ backgroundColor: color }}
              />
            ) : null}
            {name}
          </span>
          <span className="font-mono font-medium tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  );
};

/** A score or cost of any size to 3 significant figures: 0.884, 12.4, 0.000412, 1,250. */
const sig = (v: number) => {
  if (!Number.isFinite(v)) return dash;
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString("en-US");
  return Number(v.toPrecision(3)).toLocaleString("en-US", {
    maximumFractionDigits: 12,
  });
};

/** Cost per task: cents from $1, else 3 significant figures ($0.012, $0.000412). */
const perTask = (usd: number) =>
  usd >= 1
    ? usd.toLocaleString("en-US", { style: "currency", currency: "USD" })
    : `$${sig(usd)}`;

/**
 * An axis around `vs`: `pad` of the range on each side (kept at or above 0 when
 * the data is), widened to round ticks of 1, 2 or 5 × a power of ten, with the
 * decimals those ticks need. Works for scores and costs of any size.
 */
const niceAxis = (vs: number[], pad: number) => {
  const min = Math.min(...vs);
  const max = Math.max(...vs);
  // One value (or all equal): pad by a tenth of its size instead.
  const range = max - min || Math.abs(max) * 0.1 || 1;
  const lo = min >= 0 ? Math.max(0, min - range * pad) : min - range * pad;
  const hi = max + range * pad;
  const rough = (hi - lo) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10);
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const decimals = Math.max(0, Math.min(10, -Math.floor(Math.log10(step))));
  const ticks: number[] = [];
  for (let t = start; t <= end + step / 2; t += step)
    ticks.push(Number(t.toFixed(decimals)));

  return {
    domain: [ticks[0]!, ticks.at(-1)!] as [number, number],
    ticks,
    label: (v: number, minDecimals = 0) =>
      v.toLocaleString("en-US", {
        minimumFractionDigits: Math.max(decimals, minDecimals),
        maximumFractionDigits: Math.max(decimals, minDecimals),
      }),
  };
};

const ParetoChart = ({ run }: { run: Run }) => {
  const report = run.evalReport!;
  const diagnostics = extractRouterDiagnostics(report);
  const ps = diagnostics?.paretoSummary ?? null;
  const fallback = routerFallback(run);
  const breakdown = diagnostics?.candidateBreakdown ?? [];
  const fallbackCost =
    breakdown.find((c) => c.model === fallback)?.meanCostUsd ?? null;
  // Priced runs plot cost per task; unpriced ones the share of traffic moved
  // off the fallback.
  const priced =
    fallbackCost !== null &&
    ps?.costSavingsPct !== null &&
    ps?.costSavingsPct !== undefined;
  const xOf = (p: {
    costSavingsPct: number | null;
    offloadRate: number | null;
  }) =>
    priced
      ? p.costSavingsPct === null
        ? null
        : fallbackCost! * (1 - p.costSavingsPct)
      : p.offloadRate;
  const points = (diagnostics?.paretoCurve ?? [])
    .flatMap((p) => {
      const x = xOf(p);
      return x !== null &&
        Number.isFinite(x) &&
        p.routedQuality !== null &&
        Number.isFinite(p.routedQuality)
        ? [{ x, y: p.routedQuality, point: p, chosen: false }]
        : [];
    })
    .sort((a, b) => a.x - b.x);
  // The chosen point sits on the frontier; as a data point it gets the tooltip too.
  const chosenX = ps ? xOf(ps) : null;
  const data =
    ps && chosenX !== null && ps.routedQuality !== null
      ? [
          ...points,
          {
            x: chosenX,
            y: ps.routedQuality,
            point: ps as unknown as RouterParetoPoint,
            chosen: true,
          },
        ].sort((a, b) => a.x - b.x)
      : points;
  const pointTitle = (p: Record<string, unknown>): ReactNode => {
    if (p.chosen) return "Chosen point: where the router runs";
    const point = p.point as RouterParetoPoint;
    const only = Object.entries(point.routedShares ?? {}).find(
      ([, share]) => share >= 0.999,
    )?.[0];
    const single =
      only ??
      (point.offloadRate === 0
        ? fallback
        : point.offloadRate === 1 && breakdown.length === 2
          ? breakdown.find((c) => c.model !== fallback)?.model
          : null);
    return single
      ? `All tasks routed to ${resolvedModelDisplayName(single)}`
      : null;
  };
  const models = breakdown.flatMap((c) => {
    if (c.meanQuality === null) return [];
    const x = priced ? c.meanCostUsd : c.model === fallback ? 0 : 1;
    return x === null || !Number.isFinite(x) || !Number.isFinite(c.meanQuality)
      ? []
      : [{ model: c.model, x, y: c.meanQuality }];
  });
  const xs = [...points.map((p) => p.x), ...models.map((m) => m.x)];
  const ys = [...points.map((p) => p.y), ...models.map((m) => m.y)];
  // Costs spanning more than 30× (e.g. $0.0002 to $2) go on a log axis, so the
  // cheap models aren't squashed against the left edge.
  const logCost =
    priced && Math.min(...xs) > 0 && Math.max(...xs) / Math.min(...xs) > 30;
  const xAxis = priced && !logCost ? niceAxis(xs, 0.08) : null;
  const logTicks = logCost
    ? Array.from(
        {
          length:
            Math.ceil(Math.log10(Math.max(...xs))) -
            Math.floor(Math.log10(Math.min(...xs))) +
            1,
        },
        (_, i) => 10 ** (Math.floor(Math.log10(Math.min(...xs))) + i),
      )
    : null;
  const yAxis = niceAxis(ys, 0.2);
  const config = {
    y: { label: "Avg score", color: COLORS[0] },
  } satisfies ChartConfig;

  if (!points.length)
    return (
      <p className="text-sm text-muted-foreground">
        No held-out prompt was scored for every candidate.
      </p>
    );

  return (
    <>
      <ChartContainer config={config} className="h-[280px] w-full">
        <ComposedChart
          data={data}
          margin={{ left: 12, right: 24, top: 20, bottom: 20 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="x"
            type="number"
            {...(logTicks
              ? {
                  scale: "log" as const,
                  domain: [logTicks[0]!, logTicks.at(-1)!],
                  ticks: logTicks,
                }
              : xAxis
                ? { domain: xAxis.domain, ticks: xAxis.ticks }
                : { domain: [-0.05, 1.05] })}
            tickFormatter={(v: number) =>
              logTicks
                ? perTask(v)
                : xAxis
                  ? `$${xAxis.label(v, 2)}`
                  : `${Math.round(v * 100)}%`
            }
            axisLine={false}
            tickLine={false}
            label={{
              value: priced
                ? `Avg task cost${logCost ? " (log scale)" : ""}`
                : "Traffic moved off the fallback",
              position: "insideBottom",
              offset: -14,
              className: "fill-muted-foreground text-xs",
            }}
          />
          <YAxis
            type="number"
            domain={yAxis.domain}
            ticks={yAxis.ticks}
            tickFormatter={(v: number) => yAxis.label(v)}
            axisLine={false}
            tickLine={false}
            width={44}
            label={{
              value: "Avg score",
              angle: -90,
              position: "insideLeft",
              offset: -4,
              className: "fill-muted-foreground text-xs",
            }}
          />
          <ChartTooltip
            content={
              <PointTooltip
                title={pointTitle}
                rows={(p) => {
                  const point = p.point as RouterParetoPoint;
                  return [
                    ...(priced
                      ? ([
                          ["Avg task cost", perTask(Number(p.x))],
                          ["Cost saved", formatPercent(point.costSavingsPct)],
                        ] as [string, ReactNode][])
                      : []),
                    ["Traffic moved", formatPercent(point.offloadRate)],
                    ["Avg score", sig(Number(p.y))],
                  ];
                }}
              />
            }
          />
          <Line
            dataKey="y"
            name="Avg score"
            type="linear"
            stroke="var(--color-y)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          {models.map((m) => (
            <ReferenceDot
              key={m.model}
              x={m.x}
              y={m.y}
              r={4}
              fill="var(--muted-foreground)"
              stroke="white"
              label={{
                value: resolvedModelDisplayName(m.model),
                position: "bottom",
                offset: 8,
                className: "fill-muted-foreground text-[11px]",
              }}
            />
          ))}
          {ps && xOf(ps) !== null && ps.routedQuality !== null ? (
            <ReferenceDot
              x={xOf(ps)!}
              y={ps.routedQuality}
              r={6}
              fill={GREEN}
              stroke="white"
            />
          ) : null}
        </ComposedChart>
      </ChartContainer>
      <Legend
        items={[
          { label: "Router", color: COLORS[0] },
          { label: "Chosen point", color: GREEN, dot: true },
        ]}
      />
    </>
  );
};

const Legend = ({
  items,
}: {
  items: { label: string; color: string; dashed?: boolean; dot?: boolean }[];
}) => (
  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {items.map((item) => (
      <span key={item.label} className="inline-flex items-center gap-1.5">
        {item.dot ? (
          <span
            className="size-2 rounded-full"
            style={{ background: item.color }}
          />
        ) : (
          <span
            className={cn("h-0 w-3 border-t-2", item.dashed && "border-dashed")}
            style={{ borderColor: item.color }}
          />
        )}
        {item.label}
      </span>
    ))}
  </div>
);

const Reliability = ({
  bins,
  xLabel,
  yLabel,
  from = 0,
}: {
  bins: CalibrationBin[];
  xLabel: string;
  yLabel: string;
  /** Where the predicted axis starts: yes/no confidence is never under 0.5. */
  from?: number;
}) => {
  const data = bins
    .filter(
      (b) => b.count > 0 && b.meanPredicted !== null && b.meanObserved !== null,
    )
    .map((b) => ({ x: b.meanPredicted!, y: b.meanObserved!, n: b.count }));
  const config = {
    y: { label: "Observed", color: COLORS[1] },
  } satisfies ChartConfig;
  if (!data.length)
    return (
      <p className="text-sm text-muted-foreground">No calibration data.</p>
    );
  return (
    <>
      <ChartContainer config={config} className="h-[240px] w-full">
        <LineChart
          data={data}
          margin={{ left: 12, right: 12, top: 8, bottom: 20 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="x"
            type="number"
            domain={[from, 1]}
            ticks={
              from ? [0.5, 0.6, 0.7, 0.8, 0.9, 1] : [0, 0.2, 0.4, 0.6, 0.8, 1]
            }
            tickFormatter={(v: number) => v.toFixed(1)}
            axisLine={false}
            tickLine={false}
            label={{
              value: xLabel,
              position: "insideBottom",
              offset: -14,
              className: "fill-muted-foreground text-xs",
            }}
          />
          <YAxis
            type="number"
            domain={[0, 1]}
            ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
            tickFormatter={(v: number) => v.toFixed(1)}
            axisLine={false}
            tickLine={false}
            width={36}
            label={{
              value: yLabel,
              angle: -90,
              position: "insideLeft",
              offset: -4,
              className: "fill-muted-foreground text-xs",
            }}
          />
          <ReferenceLine
            segment={[
              { x: from, y: from },
              { x: 1, y: 1 },
            ]}
            stroke="#a1a1aa"
            strokeDasharray="3 3"
          />
          <ChartTooltip
            content={
              <PointTooltip
                title={(p) =>
                  `${xLabel} ${sig(Number(p.x))} · ${count(Number(p.n))} prompts`
                }
              />
            }
          />
          <Line
            dataKey="y"
            name={yLabel}
            type="linear"
            stroke="var(--color-y)"
            strokeWidth={2}
            dot={{ r: 3 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </>
  );
};

// ---------------------------------------------------------------- curves

const CurvesCard = ({
  title,
  curves,
  note,
  info,
}: {
  title: string;
  curves: Curves | null;
  note: string;
  info?: ReactNode;
}) => {
  const config = useMemo(
    () =>
      Object.fromEntries(
        (curves?.series ?? []).map((s) => [s.key, { label: s.label }]),
      ) as ChartConfig,
    [curves],
  );
  const runs = [
    ...new Set(
      (curves?.series ?? []).map((s) =>
        s.label.replace(/ ?(train|test) loss$/, ""),
      ),
    ),
  ];

  return (
    <Block
      title={title}
      note={curves?.rows.length && !info ? note : undefined}
      info={curves?.rows.length ? info : undefined}
    >
      {curves?.rows.length ? (
        <>
          <ChartContainer config={config} className="h-[240px] w-full">
            <LineChart
              data={curves.rows}
              margin={{ left: 4, right: 12, top: 8 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="epoch"
                type="number"
                domain={["dataMin", "dataMax"]}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={44}
                tickFormatter={(v: number) => formatMetric(v)}
                domain={["auto", "auto"]}
              />
              <ChartTooltip
                content={
                  <PointTooltip title={(p) => `Epoch ${String(p.epoch)}`} />
                }
              />
              {curves.series.map((s) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  type="monotone"
                  stroke={
                    COLORS[
                      runs.indexOf(
                        s.label.replace(/ ?(train|test) loss$/, ""),
                      ) % COLORS.length
                    ] ?? COLORS[0]
                  }
                  strokeOpacity={s.kept ? 1 : 0.3}
                  strokeDasharray={s.split === "selection" ? "5 4" : "0"}
                  strokeWidth={s.kept ? 2 : 1.25}
                  dot={
                    curves.rows.filter((row) => typeof row[s.key] === "number")
                      .length === 1
                      ? { r: 3 }
                      : false
                  }
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
              {curves.bestEpoch !== null ? (
                <ReferenceLine
                  x={curves.bestEpoch}
                  stroke={RED}
                  strokeDasharray="2 3"
                />
              ) : null}
              {curves.bestEpoch !== null && curves.bestValue !== null ? (
                <ReferenceDot
                  x={curves.bestEpoch}
                  y={curves.bestValue}
                  r={5}
                  fill={RED}
                  stroke="white"
                />
              ) : null}
            </LineChart>
          </ChartContainer>
          <Legend
            items={[
              { label: "Train loss", color: COLORS[0] },
              { label: "Test loss", color: COLORS[0], dashed: true },
              ...(curves.bestEpoch !== null
                ? [
                    {
                      label: "Best epoch",
                      color: RED,
                      dot: true,
                    },
                  ]
                : []),
              ...(runs.length > 1
                ? [{ label: "Discarded runs", color: "#a1a1aa" }]
                : []),
            ]}
          />
        </>
      ) : (
        <EmptyChart label={note} xLabel="Epoch" />
      )}
    </Block>
  );
};

// ---------------------------------------------------------------- decision

const DecisionView = ({ run }: { run: Run }) => {
  const d = decisionReportOf(run.evalReport);
  const results = questionResultsOf(run.evalReport);
  const done = run.status === "completed" && Boolean(d);

  return (
    <>
      {done && d ? <QuestionsTable report={d} results={results} /> : null}
      <DecisionTraining run={run} />
    </>
  );
};

const HeadTip = ({
  children,
  tip,
}: {
  children: ReactNode;
  tip: ReactNode;
}) => (
  <span className="inline-flex items-center gap-1.5">
    {children}
    <InfoTip>{tip}</InfoTip>
  </span>
);

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex h-5.5 items-center rounded-md border bg-muted/40 px-1.5 text-xs">
    {children}
  </span>
);

const Options = ({ q }: { q: DecisionReport["questions"][string] }) => (
  <span className="flex flex-wrap gap-1">
    {q.type === "noul" ? (
      <>
        <Chip>yes</Chip>
        <Chip>no</Chip>
      </>
    ) : q.type === "score" && q.options.length > 2 ? (
      <Chip>
        {q.options[0]}–{q.options.at(-1)} scale
      </Chip>
    ) : (
      q.options.map((o) => <Chip key={o}>{o}</Chip>)
    )}
  </span>
);

const QuestionsTable = ({
  report,
  results,
}: {
  report: DecisionReport;
  results: Record<string, QuestionResult | null>;
}) => (
  <Section title="By question" flush>
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Question</TableHead>
          <TableHead>Answers</TableHead>
          <TableHead className="pr-5 text-right">
            <HeadTip
              tip={
                <>
                  <p className="font-medium">How often is it right?</p>
                  <p>
                    The share of held-out examples where its answer matched the
                    actual answer in your data.
                  </p>
                </>
              }
            >
              Accuracy
            </HeadTip>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {Object.entries(report.questions).map(([name, q]) => (
          <TableRow key={name}>
            <TableCell className="max-w-[420px] pl-5 whitespace-normal">
              <p className="font-mono text-xs">{name}</p>
              {q.text ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{q.text}</p>
              ) : null}
            </TableCell>
            <TableCell>
              <Options q={q} />
            </TableCell>
            <TableCell className="pr-5 text-right tabular-nums">
              {share(results[name]?.accuracy)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Section>
);

const Segmented = ({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) => (
  <div
    role="radiogroup"
    aria-label={label}
    className="inline-flex flex-wrap rounded-md bg-muted p-0.5"
  >
    {options.map((o) => (
      <button
        key={o}
        type="button"
        role="radio"
        aria-checked={value === o}
        onClick={() => onChange(o)}
        className={cn(
          "rounded-[5px] px-2 py-1 font-mono text-xs transition-colors",
          value === o
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {o}
      </button>
    ))}
  </div>
);

const DecisionTraining = ({ run }: { run: Run }) => {
  const d = decisionReportOf(run.evalReport);
  const names = d ? Object.keys(d.questions) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const name = picked && d?.questions[picked] ? picked : (names[0] ?? null);
  const q = name ? d?.questions[name] : undefined;
  const curves = q ? questionCurves(q) : null;

  return (
    <Section
      title="Training"
      actions={
        names.length > 1 && name ? (
          <Segmented
            label="Question"
            options={names}
            value={name}
            onChange={setPicked}
          />
        ) : undefined
      }
    >
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
        <CurvesCard
          title="Loss"
          curves={curves}
          note={
            q && !q.training
              ? "No training data: answers zero-shot"
              : emptyChart(run)
          }
          info={
            q?.training ? (
              <LossInfo
                who="model"
                best={q.training.bestEpoch !== null}
                discarded={
                  (curves?.series.length ?? 0) > 2
                    ? "other settings tried"
                    : null
                }
              />
            ) : undefined
          }
        />
        <Block
          title="Calibration"
          info={
            q?.calibration ? (
              <CalibrationInfo
                title="Can you trust its confidence?"
                line="How often it was right, grouped by confidence"
              />
            ) : undefined
          }
        >
          {q?.calibration ? (
            <Reliability
              bins={
                q.type === "noul"
                  ? yesNoAsConfidence(q.calibration)
                  : q.calibration
              }
              xLabel="Confidence"
              yLabel="Share correct"
              from={q.type === "noul" ? 0.5 : 0}
            />
          ) : (
            <EmptyChart
              label={emptyChart(run)}
              xLabel="Confidence"
              yLabel="Share correct"
            />
          )}
        </Block>
      </div>
    </Section>
  );
};

// ---------------------------------------------------------------- examples

const FILTERS: Record<
  ModelShape,
  { value: ExampleFilter | "all"; label: string }[]
> = {
  router: [
    { value: "all", label: "All" },
    { value: "disagree", label: "Wrong prediction" },
  ],
  decision: [
    { value: "all", label: "All" },
    { value: "wrong", label: "Wrong prediction" },
  ],
};

/**
 * "Routed to <model>" per candidate. grad filters by the fallback (`strong`) or
 * not (`cheap`), which name each model only when there are two.
 */
const routedToFilters = (
  candidates: string[],
  fallback: string | null,
): { value: ExampleFilter; label: string }[] =>
  candidates.length === 2 && fallback && candidates.includes(fallback)
    ? candidates.map((m) => ({
        value: m === fallback ? ("strong" as const) : ("cheap" as const),
        label: `Routed to ${resolvedModelDisplayName(m)}`,
      }))
    : [];

const useDebounced = <T,>(value: T, ms = 300) => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
};

const preview = (e: RunExample) => {
  const user =
    [...e.messages].reverse().find((m) => m.role === "user") ??
    e.messages.at(-1);
  return user?.content.slice(0, 400) || e.recordId || e.id;
};

const ExamplesCard = ({ run, shape }: { run: Run; shape: ModelShape }) => {
  const [filter, setFilter] = useState<ExampleFilter | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<RunExample | null>(null);
  const search = useDebounced(q.trim());
  const decision = decisionReportOf(run.evalReport);
  const questions = decision?.questions ?? {};
  const finished = run.status === "completed";
  const examples = useRunExamples(
    run.id,
    {
      ...(filter !== "all" ? { filter } : {}),
      ...(search ? { q: search } : {}),
    },
    finished,
  );
  const pages = examples.data?.pages ?? [];
  const items = pages.flatMap((p) => p.data);
  const first = pages[0];
  const candidates = routerCandidates(run);
  const fallback = routerFallback(run);
  const narrowed = filter !== "all" || Boolean(search);
  const [shown, setShown] = useState(10);
  const rows = items.slice(0, shown);
  // The heading counts every held-out example, whatever the filter: the first
  // page fetched is unfiltered, so its total is kept.
  const [allTotal, setAllTotal] = useState<number | null>(null);
  useEffect(() => {
    if (!narrowed && first?.available) setAllTotal(first.total);
  }, [narrowed, first]);

  return (
    <Section
      flush
      title="Examples"
      description={
        allTotal !== null
          ? `${formatCount(allTotal)} held-out ${shape === "router" ? "prompts the router was" : "examples the model was"} not trained on`
          : undefined
      }
    >
      {!finished || first?.available === false ? (
        <p className="p-5 text-sm text-muted-foreground">
          {waiting(run, "Examples")}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <div
              role="group"
              aria-label="Filter examples"
              className="flex flex-wrap gap-1"
            >
              {[
                ...FILTERS[shape],
                ...(shape === "router"
                  ? routedToFilters(candidates, fallback)
                  : []),
              ].map((f) => (
                <Button
                  key={f.value}
                  size="sm"
                  variant={filter === f.value ? "secondary" : "ghost"}
                  aria-pressed={filter === f.value}
                  onClick={() => {
                    setFilter(f.value);
                    setShown(10);
                  }}
                >
                  {f.label}
                </Button>
              ))}
            </div>
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search examples"
                placeholder={
                  shape === "router" ? "Search prompts" : "Search examples"
                }
                className="h-8 pl-8"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </div>
          {examples.isError ? (
            <p role="alert" className="p-5 text-sm text-destructive">
              {examples.error.message}
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                {shape === "router" ? (
                  <TableRow>
                    <TableHead className="pl-5">Prompt</TableHead>
                    <TableHead className="pr-5">Routed to</TableHead>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableHead className="pl-5">Example</TableHead>
                    {Object.keys(questions).map((n, i, all) => (
                      <TableHead
                        key={n}
                        className={cn("w-32", i === all.length - 1 && "pr-5")}
                      >
                        {n}
                      </TableHead>
                    ))}
                  </TableRow>
                )}
              </TableHeader>
              <TableBody>
                {rows.map((e) => (
                  <TableRow
                    key={e.id}
                    className="cursor-pointer"
                    onClick={(ev) =>
                      !(ev.target as HTMLElement).closest("button") &&
                      setOpen(e)
                    }
                  >
                    <TableCell
                      className={cn("min-w-[220px] whitespace-normal", "pl-5")}
                    >
                      <button
                        type="button"
                        className={cn(
                          "text-left hover:underline",
                          "line-clamp-1",
                        )}
                        onClick={() => setOpen(e)}
                      >
                        {preview(e)}
                      </button>
                    </TableCell>
                    {shape === "router" && e.router ? (
                      <RouterCells r={e.router} />
                    ) : (
                      <DecisionCells
                        answers={e.decision?.answers ?? {}}
                        questions={Object.keys(questions)}
                      />
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {!examples.isPending && !examples.isError && items.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">
              {narrowed
                ? "No matching examples. Try another filter or search."
                : "This run recorded no held-out examples."}
            </p>
          ) : null}
          <LoadMore
            hasMore={items.length > shown || Boolean(examples.hasNextPage)}
            loading={examples.isFetchingNextPage}
            onLoad={() => {
              setShown((n) => n + 40);
              if (items.length < shown + 40 && examples.hasNextPage)
                void examples.fetchNextPage();
            }}
          />
        </>
      )}
      {open ? (
        <ExampleDialog
          example={open}
          shape={shape}
          candidates={candidates}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Section>
  );
};

const RouterCells = ({ r }: { r: RouterExample }) => (
  <TableCell className="pr-5 align-top">
    <ModelLabel id={r.pick} className="text-sm" />
  </TableCell>
);

const DecisionCells = ({
  answers,
  questions,
}: {
  answers: Record<string, DecisionAnswer>;
  questions: string[];
}) => (
  <>
    {questions.map((n, i) => (
      <TableCell
        key={n}
        className={cn(
          "w-32 whitespace-nowrap",
          i === questions.length - 1 && "pr-5",
        )}
      >
        {answers[n] ? <Chip>{answerText(answers[n].predicted)}</Chip> : null}
      </TableCell>
    ))}
  </>
);

const ExampleDialog = ({
  example,
  shape,
  candidates,
  onClose,
}: {
  example: RunExample;
  shape: ModelShape;
  candidates: string[];
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent
      className="max-h-[calc(100vh-48px)] overflow-y-auto sm:max-w-3xl"
      onOpenAutoFocus={(event) => event.preventDefault()}
    >
      <DialogHeader>
        <DialogTitle>Example {example.recordId ?? example.id}</DialogTitle>
        <DialogDescription>
          {example.truncated
            ? "Long messages are shortened in run reports; the full record is in the dataset."
            : null}
        </DialogDescription>
      </DialogHeader>
      {shape === "router" && example.router ? (
        <div className="space-y-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1.5">
                    Actual score
                    <InfoTip>
                      <p className="font-medium">
                        What did this model really score?
                      </p>
                      <p>
                        The score from your records for this model's answer to
                        this prompt. It's what the router learned from.
                      </p>
                    </InfoTip>
                  </span>
                </TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1.5">
                    Predicted score
                    <InfoTip>
                      <p className="font-medium">
                        What did the router expect it to score?
                      </p>
                      <p>
                        Before calling any model, the router predicts each one's
                        score from the prompt alone, then picks by weighing it
                        against each model's cost.
                      </p>
                    </InfoTip>
                  </span>
                </TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {candidates.map((m) => (
                <TableRow key={m}>
                  <TableCell>
                    <ModelLabel id={m} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m in example.router!.scores
                      ? sig(example.router!.scores[m]!)
                      : "Unscored"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {example.router!.probabilities[m] === undefined
                      ? dash
                      : sig(example.router!.probabilities[m]!)}
                  </TableCell>
                  <TableCell className="space-x-1">
                    {m === example.router!.pick ? (
                      <Badge>Router pick</Badge>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Question</TableHead>
              <TableHead>
                <HeadTip
                  tip={
                    <>
                      <p className="font-medium">What was the right answer?</p>
                      <p>
                        The answer in your data for this example. It's what the
                        model learned from.
                      </p>
                    </>
                  }
                >
                  Actual answer
                </HeadTip>
              </TableHead>
              <TableHead>
                <HeadTip
                  tip={
                    <>
                      <p className="font-medium">What did the model answer?</p>
                      <p>
                        The model's answer from this example alone. Red means it
                        differs from the actual answer.
                      </p>
                    </>
                  }
                >
                  Predicted answer
                </HeadTip>
              </TableHead>
              <TableHead className="text-right">
                <HeadTip
                  tip={
                    <>
                      <p className="font-medium">How sure was it?</p>
                      <p>
                        The chance the model gave its answer. Use it to act only
                        on answers it's sure of.
                      </p>
                    </>
                  }
                >
                  Confidence
                </HeadTip>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.entries(example.decision?.answers ?? {}).map(([n, a]) => (
              <TableRow key={n}>
                <TableCell className="font-mono text-xs">{n}</TableCell>
                <TableCell>{answerText(a.gold)}</TableCell>
                <TableCell className={cn(!a.correct && "text-[#b0442c]")}>
                  {answerText(a.predicted)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {share(a.confidence)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Prompt</p>
        {example.messages.map((m, i) => (
          <div key={i} className="rounded-lg border bg-muted/30 p-3">
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {m.role}
            </p>
            <p className="mt-1 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {m.content}
            </p>
          </div>
        ))}
      </div>
    </DialogContent>
  </Dialog>
);
