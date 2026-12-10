import { CircleAlert } from "@/components/pixel-icons";

import { DetailList, Stat, StatGrid } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { extractRouterPlanSummary, formatShare } from "@/lib/grad/eval-report";
import {
  formatCost,
  formatCount,
  formatDuration,
  formatSci,
  formatTokens,
} from "@/lib/grad/format";
import type { PlanRunResponse, RouterPlanSummary } from "@/lib/grad/types";

export const PlanSummary = ({ plan }: { plan: PlanRunResponse }) => {
  const config = plan.resolvedConfig;
  const adapter =
    config.adapter.kind === "lora"
      ? `LoRA rank ${config.adapter.rank ?? "default"}`
      : config.adapter.kind.replaceAll("_", " ");
  const routerSummary = extractRouterPlanSummary(plan);

  return (
    <div className="space-y-5" aria-label="Plan" role="group">
      <StatGrid>
        <Stat
          label="Estimated cost"
          value={formatCost(plan.estimatedCostUsd)}
          detail={`${formatCost(plan.pricePerMillionTokens)} per million tokens`}
        />
        <Stat
          label="Tokens"
          value={formatTokens(plan.estimatedTokens)}
          detail={`${formatShare(plan.trainedTokenFraction)} trained`}
        />
        <Stat
          label="Steps"
          value={formatCount(plan.estimatedSteps)}
          detail={`${config.epochs} epoch${config.epochs === 1 ? "" : "s"}, batch ${config.batchSize}`}
        />
        <Stat
          label="Duration"
          value={`~${formatDuration(plan.estimatedDurationS)}`}
          detail="Excludes time in the queue"
        />
      </StatGrid>

      <DetailList
        items={[
          { label: "Base model", value: config.model },
          { label: "Adapter", value: adapter },
          {
            label: "Records",
            value: `${formatCount(plan.usableRecords)} of ${formatCount(plan.totalRecords)} usable`,
          },
          {
            label: "Split",
            value: `${formatCount(config.split.trainRecords)} train · ${formatCount(config.split.evalRecords)} held out`,
          },
          {
            label: "Learning rate",
            value: `${formatSci(config.lr)} (${config.lrSource})`,
          },
          {
            label: "Checkpoint selection",
            value: config.select === "best" ? "Best eval" : "Last step",
          },
          ...(plan.minGpuMemoryGb === null
            ? []
            : [{ label: "GPU memory", value: `${plan.minGpuMemoryGb} GB` }]),
          ...(plan.labeling
            ? [
                {
                  label: "Labeling before training",
                  value: formatCost(plan.labeling.estimatedCostUsd),
                },
              ]
            : []),
          ...(plan.teacher
            ? [
                {
                  label: `Teacher (${plan.teacher.model})`,
                  value: formatCost(plan.teacher.estimatedCostUsd),
                },
              ]
            : []),
        ]}
      />

      {routerSummary ? <RouterPlanHealth summary={routerSummary} /> : null}

      {plan.warnings.length ? (
        <ul className="space-y-2" aria-label="Plan warnings">
          {plan.warnings.map((warning) => (
            <li key={warning} className="flex gap-2 text-sm text-[#9a6a00]">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {warning}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

const RouterPlanHealth = ({ summary }: { summary: RouterPlanSummary }) => {
  const perModelEntries = Object.entries(summary.perModel);
  const tokens = summary.estimatedPromptTokens;

  return (
    <div
      className="space-y-4 rounded-xl border bg-muted/20 p-4"
      aria-label="Router data health"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Router data health</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.sampled ? (
            <Badge variant="outline" className="text-xs font-normal">
              Sampled estimate
            </Badge>
          ) : null}
          <Badge
            variant={summary.allCandidatesPriced ? "secondary" : "outline"}
            className="text-xs font-normal"
          >
            {summary.allCandidatesPriced
              ? "All candidates priced"
              : "Unpriced candidates"}
          </Badge>
        </div>
      </div>

      <DetailList
        items={[
          {
            label: "Prompt groups",
            value: `${formatCount(summary.completeGroups)} complete · ${formatCount(summary.partialGroups)} partial (${formatCount(summary.totalGroups)} total)`,
          },
          {
            label: "Fallback coverage",
            value: summary.fallbackModel
              ? `${summary.fallbackModel} · ${formatCount(summary.missingFallbackGroups)} missing`
              : `${formatCount(summary.missingFallbackGroups)} missing fallback`,
          },
          {
            label: "Pricing coverage",
            value: summary.allCandidatesPriced
              ? summary.missingCostRecords > 0
                ? `All candidates priced (${formatCount(summary.missingCostRecords)} records without cost)`
                : "All candidates priced"
              : `Incomplete (${formatCount(summary.missingCostRecords)} records missing cost)`,
          },
          {
            label: "Router splits",
            value: `${formatCount(summary.splitCounts.trainGroups)} train · ${formatCount(summary.splitCounts.selectionGroups)} selection · ${formatCount(summary.splitCounts.heldoutGroups)} held-out`,
          },
          ...(summary.sessionSkew
            ? [
                {
                  label: "Session skew",
                  value: `${formatCount(summary.sessionSkew.uniqueSessions)} sessions · top share ${formatShare(summary.sessionSkew.topSessionShare)} (${formatCount(summary.sessionSkew.maxSessionRecords)} max records)`,
                },
              ]
            : []),
          ...(tokens
            ? [
                {
                  label: "Estimated prompt tokens",
                  value: `p50 ${formatCount(Math.round(tokens.p50))} · p95 ${formatCount(Math.round(tokens.p95))} · max ${formatCount(tokens.max)}${tokens.estimatedTruncatedGroups > 0 ? ` (${formatCount(tokens.estimatedTruncatedGroups)} est. truncated > ${formatCount(tokens.maxSeqLen)})` : ""}`,
                },
              ]
            : []),
        ]}
      />

      {perModelEntries.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Model</TableHead>
                <TableHead className="text-right">Groups</TableHead>
                <TableHead className="text-right">Records</TableHead>
                <TableHead className="text-right">Mean score</TableHead>
                <TableHead className="pr-4 text-right">Missing cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {perModelEntries.map(([model, info]) => (
                <TableRow key={model}>
                  <TableCell className="pl-4 font-mono text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      {model}
                      {summary.fallbackModel === model ? (
                        <Badge variant="secondary" className="text-[10px]">
                          fallback
                        </Badge>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(info.groups)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(info.records)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {info.meanScore === null
                      ? "—"
                      : formatShare(info.meanScore)}
                  </TableCell>
                  <TableCell className="pr-4 text-right tabular-nums text-muted-foreground">
                    {formatCount(info.missingCostRecords)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
};
