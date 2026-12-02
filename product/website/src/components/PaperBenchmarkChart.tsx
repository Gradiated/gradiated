import type { ReactElement } from "react";
import type { PaperBenchmarkChart as PaperBenchmarkChartData } from "../papers/types";

const formatBenchmarkValue = (value: number, unit: string): string => {
  const formatted = Number.isInteger(value)
    ? String(value)
    : value.toFixed(value < 1 ? 3 : 1).replace(/\.0+$/, "");

  if (unit === "%" || unit === "×" || unit === "x") {
    return `${formatted}${unit}`;
  }

  return unit ? `${formatted} ${unit}` : formatted;
};

const resolveCeiling = (item: PaperBenchmarkChartData): number => {
  const peak = Math.max(item.baselineValue, item.methodValue);

  if (item.maxValue !== undefined && item.maxValue >= peak) {
    return item.maxValue;
  }

  if (item.unit === "%" && peak >= 25 && peak <= 100) {
    return 100;
  }

  return peak > 0 ? peak * 1.15 : 1;
};

const barWidth = (
  value: number,
  ceiling: number,
  trackWidth: number,
): number => {
  if (ceiling <= 0 || value <= 0) return 0;

  const clamped = Math.min(1, Math.max(0, value / ceiling));

  return Math.max(4, Math.round(clamped * trackWidth * 10) / 10);
};

export const PaperBenchmarkCharts = ({
  charts,
}: {
  charts: readonly PaperBenchmarkChartData[];
}): ReactElement => {
  const trackWidth = 400;

  return (
    <div className="gr-paper-bench-grid">
      {charts.map((item) => {
        const ceiling = resolveCeiling(item);
        const baseW = barWidth(item.baselineValue, ceiling, trackWidth);
        const methodW = barWidth(item.methodValue, ceiling, trackWidth);
        const baseText = formatBenchmarkValue(item.baselineValue, item.unit);
        const methodText = formatBenchmarkValue(item.methodValue, item.unit);
        const ariaSummary = `${item.metric}: ${item.methodLabel} ${methodText} compared with ${item.baselineLabel} ${baseText} (${item.deltaLabel})`;

        return (
          <figure
            className="gr-paper-bench-card"
            key={`${item.metric}-${item.context}`}
          >
            <figcaption className="gr-paper-bench-head">
              <div className="gr-paper-bench-title-group">
                <span className="gr-paper-bench-metric">{item.metric}</span>
                <span className="gr-paper-bench-context">{item.context}</span>
              </div>
              <span className="gr-paper-bench-delta">{item.deltaLabel}</span>
            </figcaption>

            <div className="gr-paper-bench-rows">
              <div className="gr-paper-bench-row">
                <span className="gr-paper-bench-series">
                  {item.baselineLabel}
                </span>
                <span className="gr-paper-bench-val">{baseText}</span>
              </div>

              <svg
                aria-label={ariaSummary}
                className="gr-paper-bench-svg"
                preserveAspectRatio="none"
                role="img"
                viewBox={`0 0 ${trackWidth} 32`}
                xmlns="http://www.w3.org/2000/svg"
              >
                <rect
                  className="gr-paper-bench-track"
                  height="10"
                  rx="2"
                  width={trackWidth}
                  x="0"
                  y="2"
                />
                <rect
                  className="gr-paper-bench-bar gr-paper-bench-bar--base"
                  height="10"
                  rx="2"
                  width={baseW}
                  x="0"
                  y="2"
                />
                <rect
                  className="gr-paper-bench-track"
                  height="10"
                  rx="2"
                  width={trackWidth}
                  x="0"
                  y="20"
                />
                <rect
                  className="gr-paper-bench-bar gr-paper-bench-bar--method"
                  height="10"
                  rx="2"
                  width={methodW}
                  x="0"
                  y="20"
                />
                <line
                  className="gr-paper-bench-ref"
                  strokeDasharray="2 2"
                  strokeWidth="1"
                  x1={baseW}
                  x2={baseW}
                  y1="0"
                  y2="32"
                />
              </svg>

              <div className="gr-paper-bench-row">
                <span className="gr-paper-bench-series gr-paper-bench-series--method">
                  {item.methodLabel}
                </span>
                <span className="gr-paper-bench-val gr-paper-bench-val--method">
                  {methodText}
                </span>
              </div>
            </div>
          </figure>
        );
      })}
    </div>
  );
};
