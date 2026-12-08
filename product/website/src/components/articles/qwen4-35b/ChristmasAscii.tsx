import { ChartNoAxesColumn } from "lucide-react";
import { marked } from "marked";
import { useEffect, useId, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import "../kimi-k31-pro/landing-page.css";
import "./landing-page.css";
import "./christmas-ascii.css";

// One unedited attempt per model at its default thinking, through OpenRouter,
// 7 Dec 2026. DIR holds each response (<slug>.txt, Markdown kept out of the site's .md page checks) and its run record (<slug>.json).
const PROMPT = "Make an ASCII christmas scene, and describe your drawing.";
const DIR = "/benchmark/christmas-ascii-described-default";

const MODELS = [
  { model: "Qwen 4 35B", slug: "qwen-4-35b" },
  { model: "Qwen 3.6 35B", slug: "qwen-3.6-35b" },
  { model: "Inkling 2 Mini", slug: "inkling-2-mini" },
  { model: "Haiku 5.5", slug: "claude-haiku-5.5" },
  { model: "GPT-6 Luna", slug: "gpt-6-luna" },
];

type Record = {
  provider: string;
  output_tokens: number;
  reasoning_tokens: number | null;
  cost_usd: number;
  total_time_s: number;
};

const formatDuration = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);

  return minutes ? `${minutes} min ${rest} s` : `${rest} s`;
};

const useTabs = (
  count: number,
): [
  number,
  (index: number) => void,
  (event: KeyboardEvent) => void,
  string,
] => {
  const [active, setActive] = useState(0);
  const id = useId();

  const onKeyDown = (event: KeyboardEvent): void => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;

    event.preventDefault();
    const next = (active + step + count) % count;
    setActive(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };

  return [active, setActive, onKeyDown, id];
};

export const ChristmasAscii = (): ReactElement => {
  const [modelIndex, setModel, onModelKey, modelId] = useTabs(
    MODELS.length + 1,
  );
  const model = MODELS[modelIndex];
  const tabs = [...MODELS.map((item) => item.model), "Compare"];

  return (
    <div className="lp lp--qwen">
      <p className="lp-prompt">“{PROMPT}”</p>

      <div aria-label="Model" className="lp-tabs" role="tablist">
        {tabs.map((label, index) => (
          <button
            aria-controls={`${modelId}-panel`}
            aria-selected={index === modelIndex}
            className={
              index === MODELS.length ? "lp-tab lp-tab--compare" : "lp-tab"
            }
            id={`${modelId}-tab-${index}`}
            key={label}
            onClick={() => setModel(index)}
            onKeyDown={onModelKey}
            role="tab"
            tabIndex={index === modelIndex ? 0 : -1}
            type="button"
          >
            {index === MODELS.length && (
              <ChartNoAxesColumn aria-hidden="true" className="lp-tab__icon" />
            )}
            {label}
          </button>
        ))}
      </div>

      <div
        aria-labelledby={`${modelId}-tab-${modelIndex}`}
        id={`${modelId}-panel`}
        role="tabpanel"
      >
        {model ? (
          <Response base={`${DIR}/${model.slug}`} />
        ) : (
          <Compare dir={DIR} />
        )}
      </div>
    </div>
  );
};

const MEASURES: {
  label: string;
  value: (run: Record) => number;
  format: (value: number) => string;
}[] = [
  {
    label: "Time",
    value: (run) => run.total_time_s,
    format: formatDuration,
  },
  {
    label: "Cost",
    value: (run) => run.cost_usd,
    format: (value) => `${(value * 100).toFixed(2)}¢`,
  },
  {
    label: "Output tokens",
    value: (run) => run.output_tokens,
    format: (value) => value.toLocaleString("en-US"),
  },
  {
    label: "Thinking tokens",
    value: (run) => run.reasoning_tokens ?? 0,
    format: (value) => value.toLocaleString("en-US"),
  },
];

const Compare = ({ dir }: { dir: string }): ReactElement => {
  const [runs, setRuns] = useState<(Record | null)[] | null>(null);

  useEffect(() => {
    let live = true;

    setRuns(null);
    void Promise.all(
      MODELS.map((item) =>
        fetch(`${dir}/${item.slug}.json`)
          .then((r) => (r.ok ? (r.json() as Promise<Record>) : null))
          .catch(() => null),
      ),
    ).then((records) => {
      if (live) setRuns(records);
    });

    return () => {
      live = false;
    };
  }, [dir]);

  if (!runs) return <p className="ca-note">Loading…</p>;

  const rows = MODELS.flatMap((item, index) => {
    const run = runs[index];

    return run ? [{ model: item.model, run }] : [];
  });

  return (
    <div className="lp-compare">
      {MEASURES.map((measure) => {
        const max = Math.max(...rows.map(({ run }) => measure.value(run)));

        return (
          <div className="lp-measure" key={measure.label}>
            <p className="lp-measure__title">{measure.label}</p>
            {rows.map(({ model, run }) => {
              const value = measure.value(run);

              return (
                <div className="lp-measure__row" key={model}>
                  <span>{model}</span>
                  <span className="lp-measure__track">
                    <span
                      className="lp-measure__bar"
                      style={{
                        width: `${Math.max(2, max ? (value / max) * 100 : 0)}%`,
                      }}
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
};

const Response = ({ base }: { base: string }): ReactElement => {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [record, setRecord] = useState<Record | null>(null);

  useEffect(() => {
    let live = true;

    setMarkdown(null);
    setRecord(null);
    void Promise.all([
      fetch(`${base}.txt`).then((r) => (r.ok ? r.text() : null)),
      fetch(`${base}.json`).then((r) =>
        r.ok ? (r.json() as Promise<Record>) : null,
      ),
    ])
      .then(([body, run]) => {
        if (!live) return;

        setMarkdown(body ?? "");
        setRecord(run);
      })
      .catch(() => {
        if (live) setMarkdown("");
      });

    return () => {
      live = false;
    };
  }, [base]);

  if (markdown === null) return <p className="ca-note">Loading…</p>;

  if (!record) return <p className="ca-note">Still running.</p>;

  return (
    <>
      <p className="lp-summary">
        <span>{formatDuration(record.total_time_s)}</span>
        <span>{`${(record.cost_usd * 100).toFixed(2)}¢`}</span>
        <span>{`${record.output_tokens.toLocaleString("en-US")} tokens`}</span>
        {record.reasoning_tokens !== null && (
          <span>{`${record.reasoning_tokens.toLocaleString("en-US")} thinking`}</span>
        )}
        <span className="lp-summary__served">
          Served by {record.provider}, via OpenRouter
        </span>
      </p>

      <div
        className="ca-response"
        dangerouslySetInnerHTML={{ __html: marked.parse(markdown) as string }}
      />
    </>
  );
};
