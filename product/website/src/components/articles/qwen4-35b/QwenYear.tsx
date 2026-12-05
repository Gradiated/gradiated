import { useState, type ReactElement } from "react";
import "./qwen-year.css";

/*
 * A year of Qwen releases, laid out by the hardware each one needs.
 *
 * Rows use the model pages' size scale (SIZE_SCALE in src/models.ts on the
 * model-pages branch): a model's level comes from the GPU memory it needs at
 * the precision it ships in. Here that is each model's official FP8
 * checkpoint on Hugging Face (sizes read 4 Dec 2026), with vLLM's 1.2x
 * serving rule:
 *   27B models 30.9 GB, 35B-A3B 37.5 GB, Qwen4 35B 39.7 GB on the GPU
 *   (+20.5 GB n-gram table in host RAM), Coder-Next 80.4 GB, 122B 127.2 GB,
 *   Flash-Next 185.5 GB: all fit one 141-288 GB GPU -> Medium.
 *   397B 406.2 GB -> several GPUs -> Large.
 *   2.4T 2,496 GB -> more than one 8-GPU server -> Very large.
 * Months come from Hugging Face repos and launch coverage; days are left out
 * because repo dates and public launch dates differ by a few days.
 */

type Level = "small" | "medium" | "large" | "very-large" | "api";
type Status = "current" | "useful" | "replaced";
type Month = "Feb" | "Apr" | "May" | "Jul" | "Aug" | "Nov" | "Dec";

type Release = {
  id: string;
  short: string;
  name: string;
  level: Level;
  month: Month;
  size: string;
  status: Status;
  note: string;
  impact?: { text: string; href: string; label: string };
};

const ROWS: { level: Level; label: string; meaning: string; meter: number }[] =
  [
    { level: "small", label: "Small", meaning: "Runs on a laptop", meter: 1 },
    { level: "medium", label: "Medium", meaning: "Runs on one GPU", meter: 2 },
    {
      level: "large",
      label: "Large",
      meaning: "Needs several GPUs",
      meter: 3,
    },
    {
      level: "very-large",
      label: "Very large",
      meaning: "Needs a whole 8-GPU server",
      meter: 4,
    },
    { level: "api", label: "API only", meaning: "Closed weights", meter: 0 },
  ];

const MONTHS: Month[] = ["Feb", "Apr", "May", "Jul", "Aug", "Nov", "Dec"];

const STATUS_LABEL: Record<Status, string> = {
  current: "Current",
  useful: "Still useful",
  replaced: "Replaced",
};

const RELEASES: Release[] = [
  {
    id: "coder-next",
    short: "Coder Next",
    name: "Qwen3 Coder Next 80B",
    level: "medium",
    month: "Feb",
    size: "80B total, 3B active",
    status: "replaced",
    note: "A coding-only model. Use Qwen4 35B instead.",
  },
  {
    id: "q35-397b",
    short: "3.5 397B",
    name: "Qwen3.5 397B",
    level: "large",
    month: "Feb",
    size: "397B total, 17B active",
    status: "replaced",
    note: "The open flagship that started Qwen3.5. Qwen3.8 2.4T took that role in August.",
    impact: {
      text: "The first Qwen generation trained on text, images and video together from the start, and the base of every Qwen since.",
      href: "https://huggingface.co/Qwen/Qwen3.5-35B-A3B",
      label: "Qwen3.5 model card",
    },
  },
  {
    id: "q35-122b",
    short: "3.5 122B",
    name: "Qwen3.5 122B",
    level: "medium",
    month: "Feb",
    size: "122B total, 10B active",
    status: "replaced",
    note: "A mid-size model. Use Qwen3.8 Flash-Next instead.",
  },
  {
    id: "q35-35b",
    short: "3.5 35B",
    name: "Qwen3.5 35B",
    level: "medium",
    month: "Feb",
    size: "35B total, 3B active",
    status: "useful",
    note: "Still useful for research: it is the latest 35B with a released Base checkpoint.",
  },
  {
    id: "q35-27b",
    short: "3.5 27B",
    name: "Qwen3.5 27B",
    level: "medium",
    month: "Feb",
    size: "27B, dense",
    status: "replaced",
    note: "The dense counterpart. Use Qwen3.8 27B instead.",
  },
  {
    id: "q36-plus",
    short: "3.6 Plus",
    name: "Qwen3.6 Plus",
    level: "api",
    month: "Apr",
    size: "Not published",
    status: "replaced",
    note: "The hosted flagship for Qwen3.6. Use Qwen4 Max instead.",
  },
  {
    id: "q36-35b",
    short: "3.6 35B",
    name: "Qwen3.6 35B",
    level: "medium",
    month: "Apr",
    size: "35B total, 3B active",
    status: "replaced",
    note: "Agentic coding for local use. Use Qwen4 35B instead.",
    impact: {
      text: "Simon Willison ran it on a laptop and it drew a better pelican than Opus 4.7.",
      href: "https://simonwillison.net/2026/Apr/16/qwen-beats-opus/",
      label: "Simon Willison",
    },
  },
  {
    id: "q36-27b",
    short: "3.6 27B",
    name: "Qwen3.6 27B",
    level: "medium",
    month: "Apr",
    size: "27B, dense",
    status: "replaced",
    note: "Use Qwen3.8 27B instead.",
    impact: {
      text: "A 27B dense model that beat Qwen3.5 397B on most of Qwen's coding benchmarks.",
      href: "https://the-decoder.com/qwen3-6-27b-beats-much-larger-predecessor-on-most-coding-benchmarks/",
      label: "The Decoder",
    },
  },
  {
    id: "q37-max",
    short: "3.7 Max",
    name: "Qwen3.7 Max",
    level: "api",
    month: "May",
    size: "Not published",
    status: "replaced",
    note: "Use Qwen4 Max instead.",
    impact: {
      text: "The first Qwen generation with no open weights at all.",
      href: "https://venturebeat.com/technology/alibabas-proprietary-qwen3-7-max-can-run-for-35-hours-autonomously-and-supports-external-harnesses-like-anthropics-claude-code",
      label: "VentureBeat",
    },
  },
  {
    id: "q37-flash",
    short: "3.7 Flash",
    name: "Qwen3.7 Flash",
    level: "api",
    month: "Jul",
    size: "Not published",
    status: "useful",
    note: "Still useful for its price: $0.03 in and $0.13 out per million tokens.",
  },
  {
    id: "q38-2t",
    short: "3.8 2.4T",
    name: "Qwen3.8 2.4T",
    level: "very-large",
    month: "Aug",
    size: "2.4T total, 95B active",
    status: "useful",
    note: "Still useful: the only open Qwen at frontier scale. Its weights need more than one 8-GPU server.",
    impact: {
      text: "The first time Qwen opened a Max-class model, under its first licence with revenue limits.",
      href: "https://huggingface.co/Qwen/Qwen3.8-2.4T-A95B",
      label: "Qwen3.8 2.4T model card",
    },
  },
  {
    id: "q38-27b",
    short: "3.8 27B",
    name: "Qwen3.8 27B",
    level: "medium",
    month: "Aug",
    size: "27B, dense",
    status: "useful",
    note: "Still useful if you need a dense model. Use Qwen4 35B for agentic work.",
  },
  {
    id: "flash-next",
    short: "Flash-Next",
    name: "Qwen3.8 Flash-Next",
    level: "medium",
    month: "Aug",
    size: "125B, plus a 51B n-gram table",
    status: "useful",
    note: "Still useful: it scores a little higher than Qwen4 35B, if you have the memory.",
    impact: {
      text: "The preview of the Qwen4 architecture, four months before Qwen4.",
      href: "https://huggingface.co/Qwen/Qwen3.8-Flash-Next",
      label: "Flash-Next model card",
    },
  },
  {
    id: "q4-max",
    short: "Qwen4 Max",
    name: "Qwen4 Max",
    level: "api",
    month: "Nov",
    size: "Not published",
    status: "current",
    note: "The Qwen4 flagship, through the API only.",
  },
  {
    id: "q4-35b",
    short: "Qwen4 35B",
    name: "Qwen4 35B",
    level: "medium",
    month: "Dec",
    size: "35B total, 3B active, plus a 20B n-gram table",
    status: "current",
    note: "The full Qwen4 architecture, open, on one GPU. Its 4-bit builds run on a 24 GB laptop.",
  },
];

const FEATURED = "q4-35b";

const Meter = ({ level }: { level: number }): ReactElement | null =>
  level === 0 ? null : (
    <span aria-hidden="true" className="qy-meter">
      {[1, 2, 3, 4].map((step) => (
        <span
          className={step <= level ? "qy-step qy-step--on" : "qy-step"}
          key={step}
        />
      ))}
    </span>
  );

export const QwenYear = (): ReactElement => {
  const [selected, setSelected] = useState<string>(FEATURED);
  const active = RELEASES.find((release) => release.id === selected);

  return (
    <figure className="qy" aria-label="Qwen releases in 2026, by size">
      <div className="qy-head">
        <span className="qy-title">A year of Qwen</span>
        <span className="qy-when">2026 · {RELEASES.length} releases</span>
      </div>

      <div className="qy-grid" role="group" aria-label="Choose a release">
        <div aria-hidden="true" className="qy-row qy-months">
          {MONTHS.map((month) => (
            <span className="qy-month" key={month}>
              {month}
            </span>
          ))}
        </div>

        {ROWS.map((row) => {
          const inRow = RELEASES.filter(
            (release) => release.level === row.level,
          );
          return (
            <div
              className={`qy-row qy-row--${row.level}`}
              key={row.level}
              role="group"
              aria-label={`${row.label}: ${row.meaning}`}
            >
              <span className="qy-label">
                <span className="qy-label-name">
                  {row.label}
                  <Meter level={row.meter} />
                </span>
                <span className="qy-label-meaning">{row.meaning}</span>
              </span>

              {inRow.length === 0 ? (
                <span className="qy-empty">
                  None at release precision. 4-bit community builds of the 27B
                  and 35B models run on 24 GB laptops.
                </span>
              ) : (
                MONTHS.map((month) => (
                  <span className="qy-cell" data-month={month} key={month}>
                    {inRow
                      .filter((release) => release.month === month)
                      .map((release) => (
                        <button
                          aria-pressed={selected === release.id}
                          className={[
                            "qy-chip",
                            `qy-chip--${release.status}`,
                            release.impact ? "qy-chip--impact" : "",
                            release.id === FEATURED ? "qy-chip--featured" : "",
                          ].join(" ")}
                          key={release.id}
                          onClick={() => setSelected(release.id)}
                          type="button"
                        >
                          <span className="qy-chip-month">{month} </span>
                          {release.short}
                          <span className="gr-visually-hidden">
                            , {STATUS_LABEL[release.status]}
                            {release.impact ? ", notable" : ""}
                          </span>
                        </button>
                      ))}
                  </span>
                ))
              )}
            </div>
          );
        })}
      </div>

      {active ? (
        <div className="qy-detail" aria-live="polite">
          <div className="qy-detail-head">
            <span className="qy-detail-name">{active.name}</span>
            <span className={`qy-badge qy-badge--${active.status}`}>
              {STATUS_LABEL[active.status]}
            </span>
          </div>
          <p className="qy-detail-meta">
            {active.month} 2026 · {active.size}
          </p>
          <p className="qy-detail-note">{active.note}</p>
          {active.impact ? (
            <p className="qy-detail-impact">
              <span className="qy-impact-mark" aria-hidden="true" />
              {active.impact.text}{" "}
              <a href={active.impact.href} rel="noreferrer" target="_blank">
                {active.impact.label}
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="qy-foot">
        <p className="qy-key" aria-hidden="true">
          <span className="qy-key-item">
            <span className="qy-swatch qy-swatch--current" /> Current
          </span>
          <span className="qy-key-item">
            <span className="qy-swatch qy-swatch--useful" /> Still useful
          </span>
          <span className="qy-key-item">
            <span className="qy-swatch qy-swatch--replaced" /> Replaced
          </span>
          <span className="qy-key-item">
            <span className="qy-impact-mark" /> Moved the field
          </span>
        </p>
        <p className="qy-source">
          Sizes use our model pages&apos; scale: the GPU memory each model needs
          at the precision Qwen released it in. Replaced means a newer Qwen
          model does the same job.
        </p>
      </div>
    </figure>
  );
};
