import { CircleAlert, Rocket, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  Scatter,
  XAxis,
  YAxis,
} from "recharts";

import { CodeSnippet } from "@/components/code-snippet";
import { DeployDialog } from "@/components/training/deploy-dialog";
import {
  DetailList,
  LoadMore,
  SectionCard,
  Stat,
  StatGrid,
} from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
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
} from "@/lib/grad/eval-report";
import { formatCost, formatCount } from "@/lib/grad/format";
import { DEPLOYABLE_FORMATS, isTerminalRun } from "@/lib/grad/labels";
import {
  answerText,
  decisionPython,
  decisionReportOf,
  decisionTypeScript,
  deployName,
  formatPercent,
  formatPoints,
  headText,
  labelSourceOf,
  questionCurves,
  questionResultsOf,
  QUESTION_TYPE_LABEL,
  routerCandidates,
  routerCurves,
  routerFallback,
  routerHeadline,
  routerPython,
  routerReportOf,
  routerTypeScript,
  SHOW_SDK_SNIPPETS,
  skippedText,
  type CalibrationBin,
  type Curves,
  type DecisionAnswer,
  type DecisionQuestion,
  type DecisionReport,
  type ExampleFilter,
  type ModelShape,
  type QuestionResult,
  type RouterExample,
  type RunExample,
} from "@/lib/grad/run-report";
import type { Artifact, Run } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

const COLORS = ["#171714", "#6e7f31", "#b0702c", "#4a6fa5", "#8c5a9e"] as const;
const GREEN = "#6e7f31";
const RED = "#b0442c";

const dash = "—";
const share = (v: number | null | undefined) =>
  v === null || v === undefined ? dash : formatShare(v);
const metric = (v: number | null | undefined) =>
  v === null || v === undefined ? dash : formatMetric(v);
const count = (v: number | null | undefined) =>
  v === null || v === undefined ? dash : formatCount(v);

const waiting = (run: Run, what: string) =>
  !isTerminalRun(run.status)
    ? `${what} appear when the run finishes: the backbone encodes every prompt once, then the head trains in seconds.`
    : run.status === "completed"
      ? `This run recorded no ${what.toLowerCase()}.`
      : `The run ended before it recorded ${what.toLowerCase()}.`;

/** The recipe-aware body of a router or decision run's page. */
export const ModelRunView = ({
  run,
  shape,
  artifact,
  canDeploy,
}: {
  run: Run;
  shape: ModelShape;
  artifact: Artifact | undefined;
  canDeploy: boolean;
}) => (
  <div className="space-y-5">
    {(run.evalReport?.warnings ?? []).map((warning) => (
      <p
        key={warning}
        className="flex items-start gap-2 rounded-lg border border-[#b0702c]/30 bg-[#b0702c]/5 px-4 py-3 text-sm"
      >
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-[#b0702c]" />
        {warning}
      </p>
    ))}
    {shape === "router" ? <RouterView run={run} /> : <DecisionView run={run} />}
    <ExamplesCard run={run} shape={shape} />
    {SHOW_SDK_SNIPPETS ? (
      <DeployCard
        run={run}
        shape={shape}
        artifact={artifact}
        canDeploy={canDeploy}
      />
    ) : null}
  </div>
);

// ---------------------------------------------------------------- router

const RouterView = ({ run }: { run: Run }) => {
  const report = run.evalReport;
  const r = routerReportOf(report);
  const diagnostics = report ? extractRouterDiagnostics(report) : null;
  const candidates = routerCandidates(run);
  const fallback = routerFallback(run);
  const ps = report?.paretoSummary;
  const done = run.status === "completed" && Boolean(report);
  const shares = Object.fromEntries(
    (diagnostics?.candidateBreakdown ?? []).map((c) => [
      c.model,
      c.routedShare,
    ]),
  );
  const headline = routerHeadline(run, shares);
  const ci = ps?.qualityDropCi95;

  return (
    <>
      {done ? (
        <section aria-label="Result" className="space-y-3">
          {headline ? (
            <p className="text-lg font-semibold tracking-[-0.02em]">
              {headline}
            </p>
          ) : null}
          <StatGrid>
            <Stat
              label="Offload rate"
              value={formatPercent(ps?.offloadRate)}
              detail={fallback ? `Away from ${fallback}` : undefined}
            />
            <Stat
              label="Cost saving"
              value={formatPercent(ps?.costSavingsPct)}
              detail={ps?.costSavingsPct === null ? "No prices" : undefined}
            />
            <Stat
              label="Quality drop"
              value={formatPoints(ps?.qualityDrop)}
              detail={
                ci && ci.length === 2
                  ? `95% CI ${formatPoints(ci[0])} to ${formatPoints(ci[1])}`
                  : `Target ≤ ${formatPoints(ps?.targetMaxDrop)}`
              }
            />
            <Stat
              label="Held-out prompts"
              value={count(report?.evalExamples)}
              detail={`Calibration error ${metric(ps?.ece)}`}
            />
          </StatGrid>
        </section>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <SectionCard title="What's being trained">
          <DetailList
            className="sm:grid-cols-1"
            items={[
              {
                label: "Routes between",
                value: candidates.length ? candidates.join(" · ") : dash,
              },
              {
                label: "Fallback",
                value: fallback ?? "Best-scoring candidate",
              },
              {
                label: "Backbone",
                value: `${r?.backbone.model ?? run.resolvedConfig.model}${r?.backbone.layer ? `[:${r.backbone.layer}]` : ""}, frozen`,
              },
              { label: "Head", value: r ? headText(r.head) : "MLP" },
              { label: "Labels", value: <LabelSource run={run} /> },
              ...(r
                ? [
                    {
                      label: "Records",
                      value: `${count(r.data.prompts.train + r.data.prompts.selection + r.data.prompts.report)} prompts from ${count(r.data.records)} records`,
                    },
                    {
                      label: "Skipped",
                      value: skippedText(r.data.skipped) || "None",
                    },
                    {
                      label: "Unscored pairs",
                      value: `${count(r.data.maskedPairs)} masked, not failures`,
                    },
                    {
                      label: "Split",
                      value: `${count(r.data.prompts.train)} train · ${count(r.data.prompts.selection)} tune · ${count(r.data.prompts.report)} held-out`,
                    },
                  ]
                : []),
            ]}
          />
        </SectionCard>
        <CurvesCard
          title="Training loss"
          curves={r ? routerCurves(r) : null}
          note={
            r
              ? [
                  r.training.bestEpoch !== null
                    ? `Best epoch ${r.training.bestEpoch} kept`
                    : null,
                  r.training.earlyStopped
                    ? `stopped early at ${r.training.epochsRun}`
                    : `${r.training.epochsRun} epochs`,
                  r.training.lrGrid.length > 1 && r.training.lr !== null
                    ? `lr ${r.training.lr} picked from ${r.training.lrGrid.join(", ")}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : waiting(run, "Loss curves")
          }
        />
      </div>

      {done && diagnostics ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <SectionCard
            title="Quality vs cost"
            description="The router's frontier on held-out prompts, with the chosen operating point."
          >
            <ParetoChart run={run} />
          </SectionCard>
          <SectionCard
            title="Calibration"
            description="Held-out prompts binned by predicted success; a calibrated router sits on the diagonal."
          >
            {r?.calibration ? (
              <Reliability
                bins={r.calibration.all}
                xLabel="Predicted success"
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {waiting(run, "Calibration bins")}
              </p>
            )}
          </SectionCard>
        </div>
      ) : null}

      {done && diagnostics?.candidateBreakdown.length ? (
        <SectionCard title="Per candidate" contentClassName="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Model</TableHead>
                <TableHead className="text-right">Success rate</TableHead>
                <TableHead className="text-right">Predicted</TableHead>
                <TableHead className="text-right">Routed share</TableHead>
                <TableHead className="text-right">
                  Quality when routed
                </TableHead>
                <TableHead className="text-right">Cost / request</TableHead>
                <TableHead className="pr-5 text-right">ECE</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {diagnostics.candidateBreakdown.map((c) => (
                <TableRow key={c.model}>
                  <TableCell className="pl-5 font-mono text-xs">
                    {c.model}{" "}
                    {c.model === fallback ? (
                      <Badge variant="outline">Fallback</Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {share(c.meanQuality)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {share(c.meanPredictedProb)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {share(c.routedShare)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {metric(c.routedQuality)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {c.meanCostUsd === null ? dash : formatCost(c.meanCostUsd)}
                  </TableCell>
                  <TableCell className="pr-5 text-right tabular-nums text-muted-foreground">
                    {metric(c.ece)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      ) : null}
    </>
  );
};

const LabelSource = ({ run }: { run: Run }) => {
  const source = labelSourceOf(run);
  if (source.kind === "score")
    return <>Score “{source.score}” on the records</>;
  if (source.kind === "judge")
    return (
      <>
        A judge scoring {source.items} rubric item
        {source.items === 1 ? "" : "s"}
      </>
    );
  return <>Each record's only score</>;
};

const ParetoChart = ({ run }: { run: Run }) => {
  const report = run.evalReport!;
  const diagnostics = extractRouterDiagnostics(report);
  const ps = report.paretoSummary;
  const priced =
    ps?.costSavingsPct !== null && ps?.costSavingsPct !== undefined;
  const xOf = (p: {
    costSavingsPct: number | null;
    offloadRate: number | null;
  }) => (priced ? p.costSavingsPct : p.offloadRate);
  const points = (diagnostics?.paretoCurve ?? [])
    .flatMap((p) =>
      xOf(p) !== null && p.routedQuality !== null
        ? [{ x: xOf(p)!, y: p.routedQuality }]
        : [],
    )
    .sort((a, b) => a.x - b.x);
  const oracle = diagnostics?.baselines?.oracle;
  const oracleX = oracle ? xOf(oracle) : null;
  const fallbackQuality = report.fallbackQuality ?? null;
  const ys = [
    ...points.map((p) => p.y),
    fallbackQuality ?? 1,
    oracle?.quality ?? 1,
  ];
  const low = Math.max(0, Math.floor((Math.min(...ys) - 0.05) * 10) / 10);
  const high = Math.min(1, Math.ceil((Math.max(...ys) + 0.02) * 10) / 10);
  const config = {
    y: { label: "Routed quality", color: COLORS[0] },
  } satisfies ChartConfig;

  if (!points.length)
    return (
      <p className="text-sm text-muted-foreground">
        No held-out prompt was scored for every candidate.
      </p>
    );

  return (
    <>
      <ChartContainer config={config} className="h-[240px] w-full">
        <ComposedChart data={points} margin={{ left: 4, right: 12, top: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="x"
            type="number"
            domain={[0, 1]}
            tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="number"
            domain={[low, high > low ? high : low + 0.1]}
            tickFormatter={(v: number) => v.toFixed(2)}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Line
            dataKey="y"
            type="monotone"
            stroke="var(--color-y)"
            strokeWidth={2}
            dot={{ r: 3 }}
            isAnimationActive={false}
          />
          {fallbackQuality !== null ? (
            <ReferenceLine
              y={fallbackQuality}
              stroke="#8a8a80"
              strokeDasharray="4 4"
            />
          ) : null}
          {fallbackQuality !== null && ps ? (
            <ReferenceLine
              y={fallbackQuality - ps.targetMaxDrop}
              stroke={RED}
              strokeDasharray="4 4"
            />
          ) : null}
          {ps && xOf(ps) !== null && ps.routedQuality !== null ? (
            <ReferenceDot
              x={xOf(ps)!}
              y={ps.routedQuality}
              r={6}
              fill={GREEN}
              stroke="white"
            />
          ) : null}
          {oracle && oracleX !== null && oracle.quality !== null ? (
            <Scatter
              data={[{ x: oracleX, y: oracle.quality }]}
              fill={COLORS[2]}
            />
          ) : null}
        </ComposedChart>
      </ChartContainer>
      <Legend
        items={[
          { label: "Router frontier", color: COLORS[0] },
          { label: "Chosen point", color: GREEN, dot: true },
          ...(oracle
            ? [{ label: "Oracle (labels known)", color: COLORS[2], dot: true }]
            : []),
          {
            label: `${routerFallback(run) ?? "Fallback"} alone`,
            color: "#8a8a80",
            dashed: true,
          },
          ...(ps
            ? [
                {
                  label: `Max drop ${formatPoints(ps.targetMaxDrop)}`,
                  color: RED,
                  dashed: true,
                },
              ]
            : []),
        ]}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        X axis: {priced ? "cost saving" : "offload rate"}.
      </p>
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
}: {
  bins: CalibrationBin[];
  xLabel: string;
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
        <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="x"
            type="number"
            domain={[0, 1]}
            tickFormatter={(v: number) => v.toFixed(1)}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="number"
            domain={[0, 1]}
            tickFormatter={(v: number) => v.toFixed(1)}
            axisLine={false}
            tickLine={false}
            width={36}
          />
          <ReferenceLine
            segment={[
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ]}
            stroke="#b5b5ab"
            strokeDasharray="3 3"
          />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Line
            dataKey="y"
            type="linear"
            stroke="var(--color-y)"
            strokeWidth={2}
            dot={{ r: 3 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
      <p className="mt-2 text-xs text-muted-foreground">
        X axis: {xLabel.toLowerCase()}. Y axis: observed.
      </p>
    </>
  );
};

// ---------------------------------------------------------------- curves

const CurvesCard = ({
  title,
  curves,
  note,
}: {
  title: string;
  curves: Curves | null;
  note: string;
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
        s.label.replace(/ ?(train|held-out)$/, ""),
      ),
    ),
  ];

  return (
    <SectionCard
      title={title}
      description={curves?.rows.length ? note : undefined}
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
              <ChartTooltip content={<ChartTooltipContent />} />
              {curves.series.map((s) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type="monotone"
                  stroke={
                    COLORS[
                      runs.indexOf(s.label.replace(/ ?(train|held-out)$/, "")) %
                        COLORS.length
                    ] ?? COLORS[0]
                  }
                  strokeOpacity={s.kept ? 1 : 0.3}
                  strokeDasharray={s.split === "selection" ? "5 4" : "0"}
                  strokeWidth={s.kept ? 2 : 1.25}
                  dot={false}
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
              { label: "Train", color: COLORS[0] },
              { label: "Held-out (tune fold)", color: COLORS[0], dashed: true },
              ...(curves.bestEpoch !== null
                ? [
                    {
                      label: `Best epoch ${curves.bestEpoch}`,
                      color: RED,
                      dot: true,
                    },
                  ]
                : []),
              ...(runs.length > 1
                ? [{ label: "Faint: runs not kept", color: "#b5b5ab" }]
                : []),
            ]}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{note}</p>
      )}
    </SectionCard>
  );
};

// ---------------------------------------------------------------- decision

const DecisionView = ({ run }: { run: Run }) => {
  const report = run.evalReport;
  const d = decisionReportOf(report);
  const results = questionResultsOf(report);
  const names = d ? Object.keys(d.questions) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const question = picked && d?.questions[picked] ? picked : (names[0] ?? null);
  const accuracies = Object.values(results).flatMap((r) =>
    typeof r?.accuracy === "number" ? [r.accuracy] : [],
  );
  const done = run.status === "completed" && Boolean(report);

  return (
    <>
      {done ? (
        <StatGrid>
          <Stat
            label="Questions"
            value={count(names.length || Object.keys(results).length)}
          />
          <Stat
            label="Mean accuracy"
            value={share(
              accuracies.length
                ? accuracies.reduce((a, b) => a + b, 0) / accuracies.length
                : null,
            )}
            detail="Held-out"
          />
          <Stat
            label="Calibration error"
            value={metric(report?.ece)}
            detail="ECE, mean over questions"
          />
          <Stat
            label="Held-out records"
            value={count(report?.evalExamples)}
            detail={
              report?.selectionExamples
                ? `+ ${count(report.selectionExamples)} to tune`
                : undefined
            }
          />
        </StatGrid>
      ) : null}

      <SectionCard
        title="What's being trained"
        description={
          d
            ? `${d.backbone.model}, frozen · ${headText(d.head)} · ${count(d.data.records)} records${skippedText(d.data.skipped) ? `, skipped ${skippedText(d.data.skipped)}` : ""}`
            : `${run.resolvedConfig.model}, frozen · a residual MLP head per question`
        }
        {...(d ? { contentClassName: "p-0" } : {})}
      >
        {d ? (
          <SchemaTable report={d} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {waiting(run, "The trained questions")}
          </p>
        )}
      </SectionCard>

      {d && question ? (
        <section aria-label="Per question" className="space-y-5">
          {names.length > 1 ? (
            <div
              role="tablist"
              aria-label="Question"
              className="flex flex-wrap gap-1 border-b"
            >
              {names.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={name === question}
                  onClick={() => setPicked(name)}
                  className={cn(
                    "-mb-px inline-flex h-10 items-center border-b-2 px-3 font-mono text-sm",
                    name === question
                      ? "border-foreground text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
          <QuestionDetail
            name={question}
            q={d.questions[question]!}
            result={results[question] ?? null}
          />
        </section>
      ) : null}
    </>
  );
};

const SchemaTable = ({ report }: { report: DecisionReport }) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead className="pl-5">Question</TableHead>
        <TableHead>Type</TableHead>
        <TableHead>Options</TableHead>
        <TableHead className="text-right">Train / held-out</TableHead>
        <TableHead className="pr-5">Labels (train)</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {Object.entries(report.questions).map(([name, q]) => (
        <TableRow key={name}>
          <TableCell className="max-w-[320px] pl-5 whitespace-normal">
            <p className="font-mono text-xs">{name}</p>
            {q.text ? (
              <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                {q.text}
              </p>
            ) : null}
          </TableCell>
          <TableCell>
            <Badge variant="outline">{QUESTION_TYPE_LABEL[q.type]}</Badge>
          </TableCell>
          <TableCell className="text-xs">
            {q.type === "noul" ? "yes · no" : q.options.join(" · ")}
          </TableCell>
          <TableCell className="text-right tabular-nums">
            {count(q.examples.train)} / {count(q.examples.report)}
          </TableCell>
          <TableCell className="pr-5">
            <LabelBars
              counts={q.labels.train}
              options={q.type === "noul" ? ["true", "false"] : q.options}
            />
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

const LabelBars = ({
  counts,
  options,
}: {
  counts: Record<string, number>;
  options: string[];
}) => {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total)
    return <span className="text-xs text-muted-foreground">No labels</span>;
  return (
    <div
      role="img"
      aria-label={options.map((o) => `${o}: ${counts[o] ?? 0}`).join(", ")}
      className="flex h-2 w-32 gap-px overflow-hidden rounded-full bg-muted"
    >
      {options.map((o, i) => (
        <span
          key={o}
          title={`${o}: ${formatCount(counts[o] ?? 0)} (${formatShare((counts[o] ?? 0) / total)})`}
          style={{
            flexGrow: counts[o] ?? 0,
            background: COLORS[i % COLORS.length],
          }}
        />
      ))}
    </div>
  );
};

const QuestionDetail = ({
  name,
  q,
  result,
}: {
  name: string;
  q: DecisionQuestion;
  result: QuestionResult | null;
}) => {
  const t = q.training;
  const zero = result?.zeroShot;
  const confusion = result?.confusionMatrix;
  const perOption = Object.entries(result?.perOption ?? {});

  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        <CurvesCard
          title={`Training loss · ${name}`}
          curves={questionCurves(q)}
          note={
            t
              ? [
                  `${t.init === "residual" ? "Residual init (starts at zero-shot linden-1)" : "Cold start"} kept`,
                  t.bestEpoch === 0
                    ? "the zero-shot state was best"
                    : t.bestEpoch !== null
                      ? `best epoch ${t.bestEpoch}`
                      : null,
                  t.earlyStopped ? `stopped early at ${t.epochsRun}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "No training answers: this question answers zero-shot."
          }
        />
        <SectionCard title={`Results · ${name}`}>
          {result ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border [&>*]:bg-card">
                <Stat
                  label="Accuracy"
                  value={share(result.accuracy)}
                  detail={
                    zero?.accuracy != null
                      ? `Zero-shot ${share(zero.accuracy)}`
                      : undefined
                  }
                />
                {q.type === "noul" ? (
                  <Stat
                    label="AUC"
                    value={metric(result.auroc)}
                    detail={
                      zero?.auroc != null
                        ? `Zero-shot ${metric(zero.auroc)}`
                        : undefined
                    }
                  />
                ) : (
                  <Stat
                    label="Macro F1"
                    value={metric(result.macroF1)}
                    detail={
                      zero?.macroF1 != null
                        ? `Zero-shot ${metric(zero.macroF1)}`
                        : undefined
                    }
                  />
                )}
                {q.type === "score" ? (
                  <Stat
                    label="MAE"
                    value={metric(result.mae)}
                    detail="Levels"
                  />
                ) : q.type === "noul" ? (
                  <Stat label="Brier" value={metric(result.brier)} />
                ) : (
                  <Stat label="Examples" value={count(result.examples)} />
                )}
                <Stat
                  label="ECE"
                  value={metric(result.ece)}
                  detail={
                    result.temperature !== null
                      ? `T = ${metric(result.temperature)}`
                      : undefined
                  }
                />
              </div>
              {confusion ? <Confusion {...confusion} /> : null}
              {perOption.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Option</TableHead>
                      <TableHead className="text-right">Precision</TableHead>
                      <TableHead className="text-right">Recall</TableHead>
                      <TableHead className="text-right">F1</TableHead>
                      <TableHead className="text-right">Support</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {perOption.map(([option, m]) => (
                      <TableRow key={option}>
                        <TableCell className="font-mono text-xs">
                          {option}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {metric(m.precision)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {metric(m.recall)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {metric(m.f1)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {count(m.support)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              This question had no answers in the held-out report fold.
            </p>
          )}
        </SectionCard>
      </div>
      {q.calibration ? (
        <SectionCard title={`Calibration · ${name}`}>
          <div className="max-w-xl">
            <Reliability
              bins={q.calibration}
              xLabel={q.type === "noul" ? "Predicted P(yes)" : "Confidence"}
            />
          </div>
        </SectionCard>
      ) : null}
    </>
  );
};

const Confusion = ({
  labels,
  matrix,
}: {
  labels: string[];
  matrix: number[][];
}) => {
  const max = Math.max(1, ...matrix.flat());
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label="Confusion matrix">
        <caption className="caption-bottom pt-2 text-left text-xs text-muted-foreground">
          Rows: label · columns: predicted
        </caption>
        <thead>
          <tr>
            <th />
            {labels.map((l) => (
              <th
                key={l}
                className="px-2 py-1 text-right font-mono text-xs font-normal text-muted-foreground"
              >
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={labels[i] ?? i}>
              <th className="px-2 py-1 text-left font-mono text-xs font-normal text-muted-foreground">
                {labels[i]}
              </th>
              {row.map((n, j) => (
                <td
                  key={j}
                  className={cn(
                    "px-2 py-1 text-right tabular-nums",
                    i === j && "font-semibold",
                  )}
                  style={{
                    background: n
                      ? `color-mix(in srgb, ${i === j ? GREEN : RED} ${Math.round(8 + (n / max) * 40)}%, transparent)`
                      : undefined,
                  }}
                >
                  {formatCount(n)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// ---------------------------------------------------------------- examples

const FILTERS: Record<
  ModelShape,
  { value: ExampleFilter | "all"; label: string }[]
> = {
  router: [
    { value: "all", label: "All" },
    { value: "disagree", label: "Disagreed with labels" },
    { value: "cheap", label: "Sent to cheaper" },
    { value: "strong", label: "Sent to fallback" },
  ],
  decision: [
    { value: "all", label: "All" },
    { value: "wrong", label: "Wrong" },
    { value: "low_confidence", label: "Low confidence" },
  ],
};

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
  const [question, setQuestion] = useState("");
  const [label, setLabel] = useState("");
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
      ...(question ? { question } : {}),
      ...(question && label ? { class: label } : {}),
    },
    finished,
  );
  const pages = examples.data?.pages ?? [];
  const items = pages.flatMap((p) => p.data);
  const first = pages[0];
  const candidates = routerCandidates(run);
  const fallback = routerFallback(run);
  const options =
    question && questions[question]
      ? questions[question]!.type === "noul"
        ? ["true", "false"]
        : questions[question]!.options
      : [];
  const narrowed = filter !== "all" || Boolean(search) || Boolean(question);

  return (
    <SectionCard
      title={shape === "router" ? "What it learned" : "Decisions it makes"}
      description={
        shape === "router"
          ? "Held-out prompts: each candidate's label and predicted success, and the router's pick."
          : "Held-out states: each question's label against the model's answer."
      }
      contentClassName="p-0"
      actions={
        first?.available ? (
          <Badge variant="secondary">{formatCount(first.total)}</Badge>
        ) : undefined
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
              {FILTERS[shape].map((f) => (
                <Button
                  key={f.value}
                  size="sm"
                  variant={filter === f.value ? "secondary" : "ghost"}
                  aria-pressed={filter === f.value}
                  onClick={() => setFilter(f.value)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
            {shape === "decision" && Object.keys(questions).length ? (
              <>
                <select
                  aria-label="Question"
                  className="h-8 rounded-md border bg-background px-2 text-sm"
                  value={question}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                    setLabel("");
                  }}
                >
                  <option value="">Every question</option>
                  {Object.keys(questions).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                {question ? (
                  <select
                    aria-label="Label"
                    className="h-8 rounded-md border bg-background px-2 text-sm"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                  >
                    <option value="">Every label</option>
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : null}
              </>
            ) : null}
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search examples"
                placeholder="Search prompts"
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
                    {candidates.map((m) => (
                      <TableHead key={m} className="text-right">
                        <span className="block max-w-[160px] truncate font-mono text-xs">
                          {m}
                        </span>
                        <span className="text-[11px] font-normal">
                          label · predicted
                        </span>
                      </TableHead>
                    ))}
                    <TableHead>Router picks</TableHead>
                    <TableHead className="pr-5">Verdict</TableHead>
                  </TableRow>
                ) : (
                  <TableRow>
                    <TableHead className="pl-5">State</TableHead>
                    <TableHead>Answers (label → predicted)</TableHead>
                    <TableHead className="pr-5 text-right">
                      Lowest confidence
                    </TableHead>
                  </TableRow>
                )}
              </TableHeader>
              <TableBody>
                {items.map((e) => (
                  <TableRow
                    key={e.id}
                    className="cursor-pointer"
                    onClick={(ev) =>
                      !(ev.target as HTMLElement).closest("button") &&
                      setOpen(e)
                    }
                  >
                    <TableCell className="max-w-[420px] min-w-[220px] pl-5 whitespace-normal">
                      <button
                        type="button"
                        className="line-clamp-2 text-left hover:underline"
                        onClick={() => setOpen(e)}
                      >
                        {preview(e)}
                      </button>
                    </TableCell>
                    {shape === "router" && e.router ? (
                      <RouterCells
                        r={e.router}
                        candidates={candidates}
                        fallback={fallback}
                      />
                    ) : (
                      <DecisionCells
                        answers={e.decision?.answers ?? {}}
                        question={question}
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
            hasMore={Boolean(examples.hasNextPage)}
            loading={examples.isFetchingNextPage}
            onLoad={() => void examples.fetchNextPage()}
          />
        </>
      )}
      {open ? (
        <ExampleDialog
          example={open}
          shape={shape}
          candidates={candidates}
          fallback={fallback}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </SectionCard>
  );
};

const RouterCells = ({
  r,
  candidates,
  fallback,
}: {
  r: RouterExample;
  candidates: string[];
  fallback: string | null;
}) => (
  <>
    {candidates.map((m) => (
      <TableCell key={m} className="text-right tabular-nums">
        {m in r.scores ? (
          formatMetric(r.scores[m]!)
        ) : (
          <span
            className="text-muted-foreground"
            title="Not scored: masked in training"
          >
            {dash}
          </span>
        )}
        <span className="text-muted-foreground">
          {" "}
          · {share(r.probabilities[m])}
        </span>
      </TableCell>
    ))}
    <TableCell className="font-mono text-xs">
      {r.pick}
      {r.pick === fallback ? (
        <span className="text-muted-foreground"> (fallback)</span>
      ) : null}
    </TableCell>
    <TableCell className="pr-5">
      <Verdict r={r} />
    </TableCell>
  </>
);

const Verdict = ({ r }: { r: RouterExample }) => (
  <span className="flex flex-wrap gap-1">
    {r.qualityKept === false ? (
      <Badge className="bg-[#b0442c]/10 text-[#b0442c]">Quality lost</Badge>
    ) : r.qualityKept ? (
      <Badge className="bg-[#6e7f31]/10 text-[#56651f]">Quality kept</Badge>
    ) : (
      <Badge variant="outline">Unscored</Badge>
    )}
    {r.cheaper ? <Badge variant="secondary">Cheaper</Badge> : null}
    {r.oracle !== null && r.oracle !== r.pick ? (
      <Badge variant="outline" title={`The labels favour ${r.oracle}`}>
        Disagrees
      </Badge>
    ) : null}
  </span>
);

const DecisionCells = ({
  answers,
  question,
}: {
  answers: Record<string, DecisionAnswer>;
  question: string;
}) => {
  const shown = Object.entries(answers).filter(
    ([n]) => !question || n === question,
  );
  const lowest = shown.length
    ? Math.min(...shown.map(([, a]) => a.confidence))
    : null;
  return (
    <>
      <TableCell className="whitespace-normal">
        <span className="flex flex-wrap gap-1.5">
          {shown.map(([n, a]) => (
            <span
              key={n}
              className={cn(
                "rounded px-1.5 py-0.5 text-xs",
                a.correct ? "bg-[#6e7f31]/10" : "bg-[#b0442c]/10",
              )}
            >
              <span className="text-muted-foreground">{n}</span>{" "}
              {answerText(a.gold)}
              {a.correct ? null : <> → {answerText(a.predicted)}</>}
            </span>
          ))}
        </span>
      </TableCell>
      <TableCell className="pr-5 text-right tabular-nums">
        {share(lowest)}
      </TableCell>
    </>
  );
};

const ExampleDialog = ({
  example,
  shape,
  candidates,
  fallback,
  onClose,
}: {
  example: RunExample;
  shape: ModelShape;
  candidates: string[];
  fallback: string | null;
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-h-[calc(100vh-48px)] overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>Example {example.recordId ?? example.id}</DialogTitle>
        <DialogDescription>
          {example.truncated
            ? "Long messages are shortened in run reports; the full record is in the dataset."
            : shape === "router"
              ? "Each candidate's label against the router's predicted success."
              : "Each question's label against the model's answer."}
        </DialogDescription>
      </DialogHeader>
      {shape === "router" && example.router ? (
        <div className="space-y-3">
          <Verdict r={example.router} />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">Label (score)</TableHead>
                <TableHead className="text-right">Predicted success</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {candidates.map((m) => (
                <TableRow key={m}>
                  <TableCell className="font-mono text-xs">{m}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m in example.router!.scores
                      ? formatMetric(example.router!.scores[m]!)
                      : "Unscored"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {share(example.router!.probabilities[m])}
                  </TableCell>
                  <TableCell className="space-x-1">
                    {m === example.router!.pick ? (
                      <Badge>Router pick</Badge>
                    ) : null}
                    {m === example.router!.oracle ? (
                      <Badge variant="secondary">Best by labels</Badge>
                    ) : null}
                    {m === fallback ? (
                      <Badge variant="outline">Fallback</Badge>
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
              <TableHead>Label</TableHead>
              <TableHead>Predicted</TableHead>
              <TableHead>Probabilities</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.entries(example.decision?.answers ?? {}).map(([n, a]) => (
              <TableRow key={n}>
                <TableCell className="font-mono text-xs">{n}</TableCell>
                <TableCell>{answerText(a.gold)}</TableCell>
                <TableCell>
                  {answerText(a.predicted)}{" "}
                  {a.correct ? (
                    <Badge className="bg-[#6e7f31]/10 text-[#56651f]">
                      Right
                    </Badge>
                  ) : (
                    <Badge className="bg-[#b0442c]/10 text-[#b0442c]">
                      Wrong
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  <ProbBars probs={a.probabilities} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          {shape === "router" ? "Prompt" : "State"}
        </p>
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

const ProbBars = ({ probs }: { probs: Record<string, number> }) => (
  <span className="grid min-w-44 gap-1">
    {Object.entries(probs)
      .sort((a, b) => b[1] - a[1])
      .map(([option, p]) => (
        <span
          key={option}
          className="grid grid-cols-[64px_1fr_36px] items-center gap-2 text-xs"
        >
          <span className="truncate font-mono">
            {answerText(
              option === "true" ? true : option === "false" ? false : option,
            )}
          </span>
          <span className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full bg-foreground/70"
              style={{ width: `${Math.round(p * 100)}%` }}
            />
          </span>
          <span className="text-right tabular-nums">{share(p)}</span>
        </span>
      ))}
  </span>
);

// ---------------------------------------------------------------- deploy

const LANGUAGES = [
  { value: "python", label: "Python" },
  { value: "typescript", label: "TypeScript" },
] as const;

const DeployCard = ({
  run,
  shape,
  artifact,
  canDeploy,
}: {
  run: Run;
  shape: ModelShape;
  artifact: Artifact | undefined;
  canDeploy: boolean;
}) => {
  const [lang, setLang] = useState<"python" | "typescript">("python");
  const [deployOpen, setDeployOpen] = useState(false);
  const name = deployName(run);
  const decision = decisionReportOf(run.evalReport);
  const code =
    shape === "router"
      ? lang === "python"
        ? routerPython(name, routerCandidates(run))
        : routerTypeScript(name, routerCandidates(run))
      : decision
        ? lang === "python"
          ? decisionPython(name, decision.questions)
          : decisionTypeScript(name, decision.questions)
        : null;
  const deployable = Boolean(
    artifact?.format && DEPLOYABLE_FORMATS.has(artifact.format),
  );
  const blocker: ReactNode = !artifact
    ? isTerminalRun(run.status)
      ? "This run has no artifact to deploy."
      : "Deploy becomes available when the run completes."
    : !deployable
      ? `Deploying ${shape === "router" ? "routers" : "decision models"} from the console is not available yet; use grad deploy.`
      : !canDeploy
        ? "Only workspace admins can deploy models."
        : null;

  return (
    <SectionCard
      title="Deploy and use"
      description={
        blocker ??
        "Publishes this run's artifact as a version of a model on Gradiated Cloud."
      }
      actions={
        <>
          <Button
            size="sm"
            disabled={blocker !== null}
            onClick={() => setDeployOpen(true)}
          >
            <Rocket />
            Deploy
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {artifact ? (
          <CodeSnippet
            code={`grad deploy ${run.id} --model ${name}`}
            language="bash"
            value="cli"
            options={[{ value: "cli", label: "CLI" }]}
            onValueChange={() => undefined}
            copyText="Copy command"
          />
        ) : null}
        {code ? (
          <CodeSnippet
            code={code}
            language={lang}
            value={lang}
            options={LANGUAGES}
            onValueChange={setLang}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            The typed snippet appears with the trained questions.
          </p>
        )}
      </div>
      {artifact && deployOpen ? (
        <DeployDialog
          artifact={artifact}
          open={deployOpen}
          onOpenChange={setDeployOpen}
        />
      ) : null}
    </SectionCard>
  );
};
