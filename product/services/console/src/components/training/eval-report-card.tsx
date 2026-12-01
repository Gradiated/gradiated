import { CircleAlert } from "lucide-react";

import { DetailList, SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  evalReportRows,
  extractRouterDiagnostics,
  formatMetric,
  formatShare,
  selectionMetric,
  type RouterBaselineEntry,
  type RouterDiagnostics,
} from "@/lib/grad/eval-report";
import { formatCost, formatCount } from "@/lib/grad/format";
import { RECIPE_LABEL } from "@/lib/grad/labels";
import type {
  CheckpointEvalResult,
  EvalReport,
  RecipeKind,
} from "@/lib/grad/types";

const formatOptionalShare = (value: number | null) =>
  value === null ? "—" : formatShare(value);

const formatOptionalMetric = (value: number | null) =>
  value === null ? "—" : formatMetric(value);

const formatOptionalCost = (value: number | null) =>
  value === null ? "—" : formatCost(value);

export const EvalReportCard = ({
  kind,
  report,
  checkpointEvals,
}: {
  kind: RecipeKind;
  report: EvalReport | null;
  checkpointEvals: readonly CheckpointEvalResult[];
}) => {
  if (!report) {
    return (
      <SectionCard
        title="Eval report"
        description={`${RECIPE_LABEL[kind]} recipe`}
      >
        <p className="text-sm text-muted-foreground">
          The report is written when the run completes.
        </p>
      </SectionCard>
    );
  }

  const headline = selectionMetric(report);
  const rows = evalReportRows(kind, report);
  const routerDiag =
    kind === "router" ? extractRouterDiagnostics(report) : null;

  return (
    <SectionCard
      title="Eval report"
      description={`${RECIPE_LABEL[kind]} recipe · ${formatCount(report.trainRecords)} train and ${formatCount(report.evalRecords)} held-out records`}
    >
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <p className="text-xs text-muted-foreground">
            {headline.name} (
            {headline.mode === "min" ? "lower is better" : "higher is better"})
          </p>
          <p className="mt-1 text-3xl font-semibold tracking-[-0.035em] tabular-nums">
            {headline.value === null
              ? "—"
              : headline.share
                ? formatShare(headline.value)
                : formatMetric(headline.value)}
          </p>
        </div>
        <p className="pb-1 text-sm text-muted-foreground">
          Selected step {formatCount(report.selectedStep)}
          {report.bestStep !== null && report.bestStep !== report.selectedStep
            ? ` · best ${formatCount(report.bestStep)}`
            : ""}{" "}
          · final {formatCount(report.finalStep)}
        </p>
      </div>

      {rows.length ? <DetailList className="mt-5" items={rows} /> : null}

      {routerDiag ? (
        <RouterDiagnosticsSection
          diagnostics={routerDiag}
          fallbackModel={report.fallbackModel}
        />
      ) : null}

      {report.warnings.length ? (
        <ul className="mt-5 space-y-2">
          {report.warnings.map((warning) => (
            <li key={warning} className="flex gap-2 text-sm text-[#9a6a00]">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {warning}
            </li>
          ))}
        </ul>
      ) : null}

      {checkpointEvals.length ? (
        <div className="mt-5 overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Checkpoint eval</TableHead>
                <TableHead>Step</TableHead>
                <TableHead>Dataset</TableHead>
                <TableHead>Score</TableHead>
                <TableHead className="pr-4">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {checkpointEvals.map((result) => (
                <TableRow key={`${result.name}-${result.step}`}>
                  <TableCell className="pl-4 font-medium">
                    {result.name}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatCount(result.step)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {result.dataset} v{result.datasetVersion}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {result.score === null
                      ? (result.error ?? result.status)
                      : formatMetric(result.score)}
                  </TableCell>
                  <TableCell className="pr-4 tabular-nums text-muted-foreground">
                    {formatCost(result.costUsd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </SectionCard>
  );
};

const RouterDiagnosticsSection = ({
  diagnostics,
  fallbackModel,
}: {
  diagnostics: RouterDiagnostics;
  fallbackModel?: string | undefined;
}) => {
  const baselineRows: Array<{ label: string; entry: RouterBaselineEntry }> = [];
  if (diagnostics.baselines?.fallback) {
    baselineRows.push({
      label: fallbackModel ? `Fallback (${fallbackModel})` : "Fallback",
      entry: diagnostics.baselines.fallback,
    });
  }
  if (diagnostics.baselines?.router) {
    baselineRows.push({
      label: "Trained router",
      entry: diagnostics.baselines.router,
    });
  }
  if (diagnostics.baselines?.oracle) {
    baselineRows.push({
      label: "Oracle",
      entry: diagnostics.baselines.oracle,
    });
  }

  const showUtilityParam =
    diagnostics.policy === "utility" ||
    diagnostics.paretoCurve.some((pt) => pt.lambda !== null);

  return (
    <div className="mt-5 space-y-5">
      {baselineRows.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            Baselines comparison
          </h3>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Policy</TableHead>
                  <TableHead className="text-right">Quality</TableHead>
                  <TableHead className="text-right">Mean cost</TableHead>
                  <TableHead className="text-right">Quality drop</TableHead>
                  <TableHead className="text-right">Offload rate</TableHead>
                  <TableHead className="pr-4 text-right">
                    Cost savings
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {baselineRows.map(({ label, entry }) => (
                  <TableRow key={label}>
                    <TableCell className="pl-4 font-medium">{label}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(entry.quality)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatOptionalCost(entry.meanCostUsd)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(entry.qualityDrop)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(entry.offloadRate)}
                    </TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">
                      {formatOptionalShare(entry.costSavingsPct)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

      {diagnostics.candidateBreakdown.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            Candidate breakdown
          </h3>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Candidate</TableHead>
                  <TableHead className="text-right">Routed share</TableHead>
                  <TableHead className="text-right">Mean quality</TableHead>
                  <TableHead className="text-right">Routed quality</TableHead>
                  <TableHead className="text-right">Mean cost</TableHead>
                  <TableHead className="pr-4 text-right">ECE</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {diagnostics.candidateBreakdown.map((row) => (
                  <TableRow key={row.model}>
                    <TableCell className="pl-4 font-mono text-xs">
                      <span className="inline-flex items-center gap-1.5">
                        {row.model}
                        {fallbackModel === row.model ? (
                          <Badge variant="secondary" className="text-[10px]">
                            fallback
                          </Badge>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(row.routedShare)}
                      {row.routedCount !== null ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({formatCount(row.routedCount)})
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(row.meanQuality)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatOptionalShare(row.routedQuality)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatOptionalCost(row.meanCostUsd)}
                    </TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">
                      {formatOptionalMetric(row.ece)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

      {diagnostics.paretoCurve.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              Pareto frontier ({formatCount(diagnostics.paretoCurve.length)}{" "}
              point{diagnostics.paretoCurve.length === 1 ? "" : "s"})
            </h3>
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">
                    {showUtilityParam ? "λ" : "Threshold"}
                  </TableHead>
                  <TableHead className="text-right">Routed quality</TableHead>
                  <TableHead className="text-right">Quality drop</TableHead>
                  <TableHead className="text-right">Offload rate</TableHead>
                  <TableHead className="pr-4 text-right">
                    Cost savings
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {diagnostics.paretoCurve.slice(0, 10).map((point, index) => {
                  const paramValue = showUtilityParam
                    ? point.lambda === null
                      ? "never offload"
                      : formatMetric(point.lambda)
                    : point.threshold === null
                      ? "never offload"
                      : formatMetric(point.threshold);
                  return (
                    <TableRow key={`${index}-${paramValue}`}>
                      <TableCell className="pl-4 font-mono text-xs tabular-nums">
                        {paramValue}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatOptionalShare(point.routedQuality)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatOptionalShare(point.qualityDrop)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatOptionalShare(point.offloadRate)}
                      </TableCell>
                      <TableCell className="pr-4 text-right tabular-nums">
                        {formatOptionalShare(point.costSavingsPct)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : null}

      {diagnostics.truncationStats ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            Prompt truncation
          </h3>
          <DetailList
            items={[
              {
                label: "Truncated prompts",
                value: `${formatCount(diagnostics.truncationStats.truncatedPrompts)} / ${formatCount(diagnostics.truncationStats.totalPrompts)} (${formatShare(diagnostics.truncationStats.truncatedPct)})`,
              },
              {
                label: "Sequence limit",
                value: `${formatCount(diagnostics.truncationStats.maxSeqLen)} tokens (${diagnostics.truncationStats.truncationSide}-truncated)`,
              },
              ...(diagnostics.truncationStats.tokenLengthP50 !== null ||
              diagnostics.truncationStats.tokenLengthP95 !== null ||
              diagnostics.truncationStats.tokenLengthMax !== null
                ? [
                    {
                      label: "Token length (p50 / p95 / max)",
                      value: [
                        diagnostics.truncationStats.tokenLengthP50 !== null
                          ? formatCount(
                              Math.round(
                                diagnostics.truncationStats.tokenLengthP50,
                              ),
                            )
                          : "—",
                        diagnostics.truncationStats.tokenLengthP95 !== null
                          ? formatCount(
                              Math.round(
                                diagnostics.truncationStats.tokenLengthP95,
                              ),
                            )
                          : "—",
                        diagnostics.truncationStats.tokenLengthMax !== null
                          ? formatCount(
                              diagnostics.truncationStats.tokenLengthMax,
                            )
                          : "—",
                      ].join(" / "),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      ) : null}
    </div>
  );
};
