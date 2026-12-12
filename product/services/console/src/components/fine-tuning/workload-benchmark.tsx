import type { WorkloadBenchmark } from "@gradiated/contracts";
import { modelDisplayName } from "@gradiated/contracts/model-catalog";
import { benchmarkRatios, benchmarkValues } from "@/lib/workload-benchmark";
import { OutcomeBar, RatioLabel } from "@/components/fine-tuning/outcome-bar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatPercent } from "@/lib/format";

const muted = <span className="text-muted-foreground">—</span>;

// Cost and speed read as the comparison with the replacement, with the
// measured value in the tooltip; without a replacement, the value itself.
export const BenchmarkMetric = ({
  benchmark,
  metric,
}: {
  benchmark: WorkloadBenchmark;
  metric: "cost" | "speed";
}) => {
  const ratio = benchmarkRatios(benchmark)[metric];
  const value = benchmarkValues(benchmark)[metric];
  if (ratio) return <RatioLabel ratio={ratio} detail={value ?? ""} />;

  return value ? <span>{value}</span> : muted;
};

// Paired run outcomes as the better / same / worse bar; without them, the
// pass rates.
export const BenchmarkQuality = ({
  benchmark,
}: {
  benchmark: WorkloadBenchmark;
}) => {
  const quality = benchmark.quality;
  if (!quality) return muted;
  const rates = `${quality.metric}: ${formatPercent(quality.fine_tuned / 100)}${quality.comparison === null ? "" : ` vs ${formatPercent(quality.comparison / 100)}`}`;
  const outcome = quality.outcome;
  if (!outcome) return <span>{rates}</span>;
  const runs = outcome.better + outcome.same + outcome.worse;
  const share = (count: number) => formatPercent(count / runs);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="block w-40 cursor-default">
          <OutcomeBar
            outcome={{
              win: outcome.better / runs,
              tie: outcome.same / runs,
              loss: outcome.worse / runs,
              unresolved: 0,
            }}
            height="h-2"
            labels={false}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {benchmark.comparison_model_id
          ? `vs ${modelDisplayName(benchmark.comparison_model_id)}: `
          : null}
        better {share(outcome.better)} · same {share(outcome.same)} · worse{" "}
        {share(outcome.worse)} of {runs} runs
        <br />
        {rates}
      </TooltipContent>
    </Tooltip>
  );
};
