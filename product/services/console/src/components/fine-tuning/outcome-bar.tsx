import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatPercent, type Ratio } from "@/lib/format";

// Shares of paired comparisons; unresolved ones are excluded from the bar.
export interface Outcome {
  win: number;
  tie: number;
  loss: number;
  unresolved: number;
}

const SEGMENTS = [
  { key: "win", label: "Better", className: "bg-[#6e7f31] text-white" },
  { key: "tie", label: "Equivalent", className: "bg-[#a9b878] text-[#2f3a0d]" },
  { key: "loss", label: "Worse", className: "bg-[#e4c880] text-[#5c4710]" },
] as const;

const RATIO_TONE_CLASS: Record<Ratio["tone"], string> = {
  good: "text-[#475617]",
  bad: "text-amber-800",
  neutral: "text-muted-foreground",
};

export const RatioLabel = ({
  ratio,
  detail,
}: {
  ratio: Ratio;
  detail?: string;
}) => {
  const label = (
    <span className={`font-medium ${RATIO_TONE_CLASS[ratio.tone]}`}>
      {ratio.label}
    </span>
  );
  if (!detail) return label;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{label}</TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
};

export const OutcomeBar = ({
  outcome,
  height = "h-9",
  labels = true,
}: {
  outcome: Outcome;
  height?: string;
  labels?: boolean;
}) => {
  const resolved = outcome.win + outcome.tie + outcome.loss;
  const description =
    resolved > 0
      ? `Resolved comparisons: ${SEGMENTS.map((segment) => `${segment.label} ${formatPercent(outcome[segment.key] / resolved)}`).join(", ")}. ${formatPercent(outcome.unresolved)} unresolved overall.`
      : "No resolved comparisons.";

  return (
    <div
      role="img"
      aria-label={description}
      className={`flex ${height} w-full overflow-hidden rounded-md`}
    >
      {resolved > 0 ? (
        SEGMENTS.map((segment) => {
          const value = outcome[segment.key];
          const share = value / resolved;

          return (
            <div
              key={segment.key}
              className={`flex min-w-0 items-center justify-center overflow-hidden ${segment.className}`}
              style={{ flex: `${share * 100} 1 0%` }}
              title={`${segment.label} ${formatPercent(share)} of resolved comparisons`}
            >
              {labels && share >= 0.12 ? (
                <span className="truncate px-1 text-xs font-medium tabular-nums">
                  {segment.label} {formatPercent(share)}
                </span>
              ) : null}
            </div>
          );
        })
      ) : (
        <div className="flex w-full items-center justify-center bg-muted text-xs text-muted-foreground">
          {labels ? "No resolved comparisons" : null}
        </div>
      )}
    </div>
  );
};
