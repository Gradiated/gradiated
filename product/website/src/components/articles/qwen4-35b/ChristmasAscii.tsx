import { ChartNoAxesColumn, ChevronDown } from "lucide-react";
import { Marked } from "marked";
import type { Token, Tokens } from "marked";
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
  const [modelIndex, setModel, onModelKey, modelId] = useTabs(MODELS.length);
  const [comparing, setComparing] = useState(false);
  const model = MODELS[modelIndex];

  return (
    <div className="lp lp--qwen">
      <p className="lp-prompt ca-prompt">“{PROMPT}”</p>

      <div aria-label="Model" className="lp-tabs ca-tabs" role="tablist">
        {MODELS.map((item, index) => (
          <button
            aria-controls={`${modelId}-panel`}
            aria-selected={index === modelIndex}
            className="lp-tab"
            id={`${modelId}-tab-${index}`}
            key={item.slug}
            onClick={() => setModel(index)}
            onKeyDown={onModelKey}
            role="tab"
            tabIndex={index === modelIndex ? 0 : -1}
            type="button"
          >
            {item.model}
          </button>
        ))}
      </div>

      <div
        aria-labelledby={`${modelId}-tab-${modelIndex}`}
        id={`${modelId}-panel`}
        role="tabpanel"
      >
        {model && <Response base={`${DIR}/${model.slug}`} key={model.slug} />}
      </div>

      <div className="ca-compare">
        <button
          aria-expanded={comparing}
          className="ca-toggle"
          onClick={() => setComparing(!comparing)}
          type="button"
        >
          <ChartNoAxesColumn aria-hidden="true" className="lp-tab__icon" />
          {comparing ? "Hide the comparison" : "Compare all five"}
        </button>
        {comparing && <Compare dir={DIR} />}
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

// Inline code renders as plain text, so the description reads as prose.
const prose = new Marked({
  renderer: {
    codespan: ({ text }) =>
      text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`),
  },
});

// Splits an answer into its first code block (the drawing) and the rest.
// The preview is the first paragraph or list after the drawing that says
// more than a label like "Description:".
const split = (
  markdown: string,
): { art: string | null; preview: string; full: string } => {
  const tokens = prose.lexer(markdown);
  const artIndex = tokens.findIndex((token) => token.type === "code");
  const art = artIndex >= 0 ? (tokens[artIndex] as Tokens.Code).text : null;
  const rest = tokens.filter((_, index) => index !== artIndex);
  const after = artIndex >= 0 ? tokens.slice(artIndex + 1) : tokens;
  const lead =
    after.find(
      (token) =>
        (token.type === "paragraph" && token.text.length > 40) ||
        token.type === "list",
    ) ?? rest.find((token) => token.type === "paragraph");
  const render = (list: Token[]): string =>
    prose.parser(Object.assign(list, { links: Object.create(null) }));

  return {
    art,
    preview: lead ? render([lead]) : "",
    full: render(rest),
  };
};

const Response = ({ base }: { base: string }): ReactElement => {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [record, setRecord] = useState<Record | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;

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

  if (markdown === null)
    return <div className="ca-art ca-art--empty">Loading…</div>;

  if (!record) return <p className="ca-note">Still running.</p>;

  const { art, preview, full } = split(markdown);

  return (
    <>
      {art && (
        <div className="ca-art">
          <pre>{art}</pre>
        </div>
      )}

      <p className="ca-stats">
        <span>{formatDuration(record.total_time_s)}</span>
        <span>{`${(record.cost_usd * 100).toFixed(2)}¢`}</span>
        <span>{`${record.output_tokens.toLocaleString("en-US")} tokens`}</span>
        <span>Served by {record.provider}, via OpenRouter</span>
      </p>

      <div
        className="ca-desc"
        dangerouslySetInnerHTML={{ __html: open ? full : preview }}
      />
      {full !== preview && (
        <button
          aria-expanded={open}
          className="ca-toggle"
          onClick={() => setOpen(!open)}
          type="button"
        >
          {open ? "Show less" : "Read the full answer"}
          <ChevronDown aria-hidden="true" className="ca-chevron" />
        </button>
      )}
    </>
  );
};
