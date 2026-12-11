import { ArrowUpRight, ChartNoAxesColumn } from "lucide-react";
import { useId, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import "../kimi-k31-pro/landing-page.css";
import "./landing-page.css";

// One unedited attempt per model at maximum reasoning through OpenRouter, 7 Dec 2026.
// Costs are the OpenRouter bills; OpenRouter does not report GPU energy.
const PROMPT =
  "Make a landing page for a local bakery, impress me with what you can do.";
const DIR = "/benchmark/bakery-landing-page";

type Run = {
  model: string;
  slug: string;
  servedBy: string;
  tokens: number;
  tokensPerSecond: number;
  seconds: number;
  costUsd: number;
};

const RUNS: Run[] = [
  {
    model: "Qwen 4 35B",
    slug: "qwen-4-35b",
    servedBy: "Makora, via OpenRouter",
    tokens: 7_252,
    tokensPerSecond: 276.9,
    seconds: 27,
    costUsd: 0.0026,
  },
  {
    model: "Qwen 3.6 35B",
    slug: "qwen-3.6-35b",
    servedBy: "CoreWeave, via OpenRouter",
    tokens: 23_009,
    tokensPerSecond: 189.9,
    seconds: 122,
    costUsd: 0.0205,
  },
  {
    model: "Inkling 2 Mini",
    slug: "inkling-2-mini",
    servedBy: "NextBit, via OpenRouter",
    tokens: 10_481,
    tokensPerSecond: 83.9,
    seconds: 126,
    costUsd: 0.0031,
  },
  {
    model: "Haiku 5.5",
    slug: "claude-haiku-5.5",
    servedBy: "Google, via OpenRouter",
    tokens: 59_421,
    tokensPerSecond: 266,
    seconds: 225,
    costUsd: 0.0297,
  },
  {
    model: "GPT-6 Luna",
    slug: "gpt-6-luna",
    servedBy: "Google, via OpenRouter",
    tokens: 11_901,
    tokensPerSecond: 279.2,
    seconds: 44,
    costUsd: 0.006,
  },
];

export const LandingPage = (): ReactElement => {
  const [active, setActive] = useState(0);
  const id = useId();
  const run: Run | undefined = RUNS[active];
  const tabs = [...RUNS.map((item) => item.model), "Compare"];

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;

    event.preventDefault();
    const next = (active + step + tabs.length) % tabs.length;
    setActive(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  return (
    <div className="lp lp--qwen">
      <p className="lp-prompt">“{PROMPT}”</p>

      <div aria-label="Model" className="lp-tabs" role="tablist">
        {tabs.map((label, index) => (
          <button
            aria-controls={`${id}-panel`}
            aria-selected={index === active}
            className={
              index === RUNS.length ? "lp-tab lp-tab--compare" : "lp-tab"
            }
            id={`${id}-tab-${index}`}
            key={label}
            onClick={() => setActive(index)}
            onKeyDown={onKeyDown}
            role="tab"
            tabIndex={index === active ? 0 : -1}
            type="button"
          >
            {index === RUNS.length && (
              <ChartNoAxesColumn aria-hidden="true" className="lp-tab__icon" />
            )}
            {label}
          </button>
        ))}
      </div>

      <div
        aria-labelledby={`${id}-tab-${active}`}
        id={`${id}-panel`}
        role="tabpanel"
      >
        {run ? <RunView run={run} /> : <Compare />}
      </div>
    </div>
  );
};

const RunView = ({ run }: { run: Run }): ReactElement => (
  <>
    <a
      className="lp-preview"
      href={`${DIR}/${run.slug}.html`}
      rel="noopener"
      target="_blank"
    >
      <span aria-hidden="true" className="lp-bar">
        <i />
        <i />
        <i />
        <ArrowUpRight className="lp-arrow" />
      </span>
      <img
        alt={`The top of the landing page ${run.model} made. Opens the full page.`}
        className="lp-shot"
        height={1000}
        loading="lazy"
        src={`${DIR}/${run.slug}.jpg`}
        width={1600}
      />
    </a>

    <p className="lp-summary">
      <span>{formatDuration(run.seconds)}</span>
      <span>{formatCost(run.costUsd)}</span>
      <span>{`${run.tokens.toLocaleString("en-US")} tokens`}</span>
      <span className="lp-summary__served">Served by {run.servedBy}</span>
    </p>
  </>
);

const formatDuration = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);

  // U+00A0 no-break space keeps each number with its unit.
  return minutes ? `${minutes} min ${rest} s` : `${rest} s`;
};

const formatCost = (value: number): string => `${(value * 100).toFixed(2)}¢`;

const MEASURES: {
  label: string;
  value: (run: Run) => number;
  format: (value: number) => string;
}[] = [
  {
    label: "Output tokens",
    value: (run) => run.tokens,
    format: (value) => value.toLocaleString("en-US"),
  },
  {
    label: "Tokens per second",
    value: (run) => run.tokensPerSecond,
    format: (value) => String(value),
  },
  {
    label: "Time",
    value: (run) => run.seconds,
    format: formatDuration,
  },
  {
    label: "Cost",
    value: (run) => run.costUsd,
    format: formatCost,
  },
];

const Compare = (): ReactElement => (
  <div className="lp-compare">
    {MEASURES.map((measure) => {
      const max = Math.max(...RUNS.map((run) => measure.value(run)));

      return (
        <div className="lp-measure" key={measure.label}>
          <p className="lp-measure__title">{measure.label}</p>
          {RUNS.map((run) => {
            const value = measure.value(run);

            return (
              <div className="lp-measure__row" key={run.slug}>
                <span>{run.model}</span>
                <span className="lp-measure__track">
                  <span
                    className="lp-measure__bar"
                    style={{ width: `${Math.max(2, (value / max) * 100)}%` }}
                  />
                </span>
                <b>{measure.format(value)}</b>
              </div>
            );
          })}
        </div>
      );
    })}
    <p className="lp-served">
      All five ran through OpenRouter, which does not report GPU energy.
    </p>
  </div>
);
