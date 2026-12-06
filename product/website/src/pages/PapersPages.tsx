import { Boxes } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import {
  Arrow,
  Band,
  CodeBlock,
  Footer,
  GridIcon,
  ListIcon,
  Module,
  Nav,
  PixelIcon,
  Reveal,
  Substrate,
  Tabs,
} from "../components/design";
import type { CodeLanguage } from "../components/design/CodeBlock";
import { useRailBack } from "../components/design/RailShell";
import { PaperBenchmarkCharts } from "../components/PaperBenchmarkChart";
import { RichMathText } from "../components/RichMathText";
import { DocsToc } from "../components/docs/DocsPageNav";
import { papers, paperCategories } from "../papers";
import { paperMeta } from "../papers/meta";
import { paperComparison } from "../papers/paper-comparison";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  paperByline,
  singleGpuModelsFor,
} from "../papers/helpers";
import {
  paperModelDisplayName,
  paperModelIcon,
  paperModelNote,
  paperModelSelectLabel,
} from "../papers/model-display";
import type {
  PaperCategory,
  PaperGuide,
  PaperModelOption,
} from "../papers/types";
import "../styles/index.css";

const ExternalArrowIcon = (): ReactElement => (
  <svg
    aria-hidden="true"
    className="gr-paper-ext-icon"
    fill="none"
    height="12"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.75"
    viewBox="0 0 12 12"
    width="12"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M3.5 8.5L8.5 3.5" />
    <path d="M4.25 3.5H8.5V7.75" />
  </svg>
);

const useCopyText = (): {
  copied: boolean;
  copy: (text: string) => void;
} => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = (text: string): void => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;

    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  return { copied, copy };
};

const InlineCopyButton = ({
  className = "gr-paper-copy-btn",
  copiedLabel = "Copied",
  icon = false,
  label,
  text,
}: {
  className?: string;
  copiedLabel?: string;
  icon?: boolean;
  label: string;
  text: string;
}): ReactElement => {
  const { copied, copy } = useCopyText();

  return (
    <>
      <button className={className} onClick={() => copy(text)} type="button">
        {copied ? copiedLabel : label}
        {icon ? (
          <PixelIcon
            className="gr-paper-btn-icon"
            name={copied ? "check" : "copy"}
          />
        ) : null}
      </button>
      <span aria-live="polite" className="gr-visually-hidden">
        {copied ? `${label}: copied to clipboard` : ""}
      </span>
    </>
  );
};

const PaperModelCell = ({
  model,
}: {
  model: PaperModelOption;
}): ReactElement => {
  const icon = paperModelIcon(model.id);
  const displayName = paperModelDisplayName(model.id);
  const note = paperModelNote(model.id, model.label);

  return (
    <div className="gr-paper-model-cell">
      {icon ? (
        <img
          alt=""
          aria-hidden="true"
          className="gr-paper-model-icon"
          height={16}
          src={icon}
          width={16}
        />
      ) : (
        <Boxes
          aria-hidden="true"
          className="gr-paper-model-icon gr-paper-model-icon--fallback"
          size={16}
        />
      )}
      <div className="gr-paper-model-text">
        <span className="gr-paper-model-name-row">
          <strong className="gr-paper-model-name">{displayName}</strong>
          {note ? <span className="gr-paper-model-note">{note}</span> : null}
        </span>
        <span className="gr-paper-code-file">{model.id}</span>
      </div>
    </div>
  );
};

const PaperTldr = ({ paper }: { paper: PaperGuide }): ReactElement => {
  const { oneLiner } = paper;
  const emphasis = paperComparison.get(paper.slug)?.summaryEmphasis ?? "";
  const start = oneLiner.indexOf(emphasis);

  if (!emphasis || start < 0) return <RichMathText inline text={oneLiner} />;

  return (
    <>
      <RichMathText inline text={oneLiner.slice(0, start)} />
      <strong>{emphasis}</strong>
      <RichMathText inline text={oneLiner.slice(start + emphasis.length)} />
    </>
  );
};

const PaperGuidance = ({
  paper,
  view,
}: {
  paper: PaperGuide;
  view: "list" | "grid";
}): ReactElement => {
  const guidance = paperComparison.get(paper.slug);
  const fields = [
    {
      label: "When to use it",
      points: guidance?.useWhen,
      fallback: paper.whenToUse,
    },
    {
      label: "Why it helps",
      points: guidance?.reason,
      fallback: paper.insight,
    },
  ].map(({ label, points, fallback }) => ({
    label,
    text: points ? (
      <ul className="gr-papers-guidance-list">
        {points.map(({ before, emphasis, after }) => (
          <li key={emphasis}>
            {before}
            <strong>{emphasis}</strong>
            {after}
          </li>
        ))}
      </ul>
    ) : (
      <RichMathText inline text={fallback} />
    ),
  }));

  if (view === "grid") {
    return (
      <dl className="gr-papers-card-guidance">
        {fields.map(({ label, text }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    );
  }

  return (
    <>
      {fields.map(({ label, text }) => (
        <div className="gr-papers-guidance" key={label} role="cell">
          <span aria-hidden="true" className="gr-papers-mobile-label">
            {label}
          </span>
          {text}
        </div>
      ))}
    </>
  );
};

const PaperCatalogListing = ({
  headingId,
  items,
  view,
}: {
  headingId: string;
  items: readonly PaperGuide[];
  view: "list" | "grid";
}): ReactElement =>
  view === "list" ? (
    <div aria-labelledby={headingId} className="gr-papers-index" role="table">
      <div className="gr-papers-index-head" role="row">
        <span className="gr-label" role="columnheader">
          Year
        </span>
        <span className="gr-label" role="columnheader">
          Method
        </span>
        <span className="gr-label" role="columnheader">
          When to use it
        </span>
        <span className="gr-label" role="columnheader">
          Why it helps
        </span>
      </div>

      {items.map((paper) => {
        const launchUrl = buildOneClickConsoleUrl(paper);

        return (
          <div className="gr-papers-row" key={paper.slug} role="row">
            <span className="gr-papers-year" role="cell">
              {paper.year}
            </span>
            <div
              aria-labelledby={`paper-link-${paper.slug}`}
              className="gr-papers-col-paper"
              role="rowheader"
            >
              <Link
                id={`paper-link-${paper.slug}`}
                className="gr-papers-title-link gr-papers-stretched-link"
                to={`/papers/${paper.slug}/`}
              >
                {paper.shortTitle}
              </Link>
              <div className="gr-papers-summary">
                <p className="gr-papers-oneliner">
                  <PaperTldr paper={paper} />
                </p>
                <div className="gr-papers-row-meta">
                  <span>{paperByline(paper)}</span>
                  <a
                    aria-label={`Open ${paper.shortTitle} on arXiv (${paper.arxivId})`}
                    className="gr-papers-arxiv"
                    href={paper.arxivUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <span>arXiv</span>
                    <ExternalArrowIcon />
                  </a>
                  {launchUrl ? (
                    <a className="gr-papers-launch-link" href={launchUrl}>
                      Launch
                      <Arrow />
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
            <PaperGuidance paper={paper} view={view} />
          </div>
        );
      })}
    </div>
  ) : (
    <div className="gr-papers-grid">
      {items.map((paper) => {
        const launchUrl = buildOneClickConsoleUrl(paper);

        return (
          <article className="gr-papers-card" key={paper.slug}>
            <div className="gr-papers-card-main">
              <div className="gr-papers-card-top">
                <span className="gr-papers-card-meta">{paper.year}</span>
                <a
                  aria-label={`Open ${paper.shortTitle} on arXiv (${paper.arxivId})`}
                  className="gr-papers-arxiv"
                  href={paper.arxivUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <span>arXiv</span>
                  <ExternalArrowIcon />
                </a>
              </div>

              <div className="gr-papers-card-body">
                <Link
                  className="gr-papers-card-title gr-papers-stretched-link"
                  to={`/papers/${paper.slug}/`}
                >
                  {paper.shortTitle}
                </Link>
                <p className="gr-papers-oneliner">
                  <PaperTldr paper={paper} />
                </p>
              </div>
            </div>

            <PaperGuidance paper={paper} view={view} />
            <div className="gr-papers-card-foot">
              <span className="gr-papers-authors">{paperByline(paper)}</span>
              {launchUrl ? (
                <a className="gr-papers-launch-link" href={launchUrl}>
                  Launch
                  <Arrow />
                </a>
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
  );

export const PapersIndexPage = ({
  initialView = "list",
  items = papers,
}: {
  initialView?: "list" | "grid";
  items?: readonly PaperGuide[];
}): ReactElement => {
  const [category, setCategory] = useState<PaperCategory>(
    items[0]?.category ?? "Reinforcement Learning",
  );
  const [view, setView] = useState<"list" | "grid">(initialView);
  const visible = items.filter((paper) => paper.category === category);
  const headingId = `paper-${category.toLowerCase().replaceAll(" ", "-")}`;

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <header className="gr-masthead gr-papers-masthead">
            <div className="gr-masthead-line">
              <div>
                <Reveal as="h1" by="word" className="gr-masthead-title">
                  Paper library
                </Reveal>
              </div>

              <div className="gr-library-controls">
                <div
                  aria-label="Catalogue layout"
                  className="gr-papers-view-switch"
                  role="group"
                >
                  <button
                    aria-label="Show as index table"
                    aria-pressed={view === "list"}
                    className="gr-papers-view-btn"
                    onClick={() => setView("list")}
                    type="button"
                  >
                    <ListIcon />
                    <span>Index</span>
                  </button>
                  <button
                    aria-label="Show as card grid"
                    aria-pressed={view === "grid"}
                    className="gr-papers-view-btn"
                    onClick={() => setView("grid")}
                    type="button"
                  >
                    <GridIcon />
                    <span>Grid</span>
                  </button>
                </div>
              </div>
            </div>

            <p className="gr-lede gr-muted gr-papers-lede">
              Post-training papers, explained and implemented with{" "}
              <code className="gr-code-inline">grad</code>.
            </p>
          </header>

          <div
            aria-label="Paper categories"
            className="gr-papers-toolbar"
            role="group"
          >
            <div className="gr-papers-cats">
              {paperCategories.map((cat) => (
                <button
                  aria-pressed={category === cat}
                  className="gr-papers-cat"
                  key={cat}
                  onClick={() => setCategory(cat)}
                  type="button"
                >
                  <span>{cat}</span>
                  <span className="gr-papers-cat-count">
                    {items.filter((paper) => paper.category === cat).length}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <section aria-labelledby={headingId} className="gr-papers-groups">
            <h2 className="gr-paper-section-title" id={headingId}>
              {category}
            </h2>
            {visible.length > 0 ? (
              <PaperCatalogListing
                items={visible}
                headingId={headingId}
                view={view}
              />
            ) : (
              <p className="gr-paper-prose">No papers in this category.</p>
            )}
          </section>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

const PaperFacts = ({ paper }: { paper: PaperGuide }): ReactElement => (
  <dl className="gr-job-facts gr-paper-facts">
    <div>
      <dt className="gr-label gr-muted">Authors</dt>
      <dd>{paper.authors}</dd>
    </div>
    {paper.organization ? (
      <div>
        <dt className="gr-label gr-muted">Organization</dt>
        <dd>{paper.organization}</dd>
      </div>
    ) : null}
  </dl>
);

const ReadPaperButton = ({ paper }: { paper: PaperGuide }): ReactElement => (
  <a
    aria-label={`Read the ${paper.shortTitle} paper on arXiv (opens in a new tab)`}
    className="gr-button gr-button--sm gr-paper-secondary-btn"
    href={paper.arxivUrl}
    rel="noopener noreferrer"
    target="_blank"
  >
    Read the paper
    <PixelIcon className="gr-paper-btn-icon" name="arrow-up-right" />
  </a>
);

const PaperLaunchRail = ({ paper }: { paper: PaperGuide }): ReactElement => {
  const singleGpuModels = useMemo(() => singleGpuModelsFor(paper), [paper]);
  const modelSelectId = useId();
  const initialModel = paper.oneClick?.model ?? singleGpuModels[0]?.id ?? "";
  const [selectedModel, setSelectedModel] = useState(initialModel);

  useEffect(() => {
    setSelectedModel(paper.oneClick?.model ?? singleGpuModels[0]?.id ?? "");
  }, [paper.slug, paper.oneClick?.model, singleGpuModels]);

  const modelChoices = useMemo(() => {
    if (!paper.oneClick) return singleGpuModels;

    const hasDefault = singleGpuModels.some(
      (model) => model.id === paper.oneClick?.model,
    );

    if (hasDefault) return singleGpuModels;

    return [
      {
        id: paper.oneClick.model,
        label: paper.oneClick.model,
        compute: paper.oneClick.gpuLabel,
        duration: `~${paper.oneClick.estMinutes} min`,
        estCost: `~$${paper.oneClick.estUsd.toFixed(2)}`,
        singleGpu: true,
      },
      ...singleGpuModels,
    ];
  }, [paper.oneClick, singleGpuModels]);

  const activeModelOption = modelChoices.find(
    (option) => option.id === selectedModel,
  );
  const agentPrompt = useMemo(
    () => buildAgentPrompt(paper, selectedModel),
    [paper, selectedModel],
  );

  if (paper.oneClick) {
    const oc = paper.oneClick;
    const consoleUrl = buildOneClickConsoleUrl(paper, selectedModel);
    const datasetSummary = [
      oc.hfDataset,
      oc.hfConfig ? `config=${oc.hfConfig}` : null,
      oc.hfSplit ? `split=${oc.hfSplit}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <aside aria-label="Launch run" className="gr-paper-rail">
        <PaperFacts paper={paper} />
        <ReadPaperButton paper={paper} />

        <div className="gr-field">
          <label className="gr-label" htmlFor={modelSelectId}>
            Base model
          </label>
          <select
            className="gr-select"
            id={modelSelectId}
            onChange={(event) => setSelectedModel(event.target.value)}
            value={selectedModel}
          >
            {modelChoices.map((option) => (
              <option key={option.id} value={option.id}>
                {paperModelSelectLabel(option.id, option.label)}
              </option>
            ))}
          </select>
        </div>

        <dl className="gr-paper-rail-facts">
          <div className="gr-paper-rail-fact">
            <dt className="gr-label">Recipe</dt>
            <dd>{oc.recipe}</dd>
          </div>
          <div className="gr-paper-rail-fact">
            <dt className="gr-label">Dataset</dt>
            <dd>{datasetSummary}</dd>
          </div>
          <div className="gr-paper-rail-fact">
            <dt className="gr-label">Estimate</dt>
            <dd>
              {activeModelOption
                ? `${activeModelOption.duration} · ${activeModelOption.estCost}`
                : `~${oc.estMinutes} min · ~$${oc.estUsd.toFixed(2)}`}
            </dd>
          </div>
          <div className="gr-paper-rail-fact">
            <dt className="gr-label">Spend cap</dt>
            <dd>${oc.maxCostUsd} USD</dd>
          </div>
        </dl>

        {consoleUrl ? (
          <a className="gr-button gr-paper-rail-cta" href={consoleUrl}>
            Launch
            <Arrow />
          </a>
        ) : null}

        <div className="gr-paper-rail-actions">
          <InlineCopyButton
            className="gr-button gr-button--sm gr-paper-secondary-btn"
            copiedLabel="Copied agent prompt"
            icon
            label="Copy agent prompt"
            text={agentPrompt}
          />
        </div>
      </aside>
    );
  }

  return (
    <aside aria-label="Paper details" className="gr-paper-rail">
      <PaperFacts paper={paper} />

      <div className="gr-paper-rail-actions">
        <ReadPaperButton paper={paper} />
        <InlineCopyButton
          className="gr-button gr-button--sm gr-paper-secondary-btn"
          copiedLabel="Copied agent prompt"
          icon
          label="Copy agent prompt"
          text={agentPrompt}
        />
      </div>
    </aside>
  );
};

export const PaperDetailPage = ({
  items = papers,
  paper,
}: {
  items?: readonly PaperGuide[];
  paper: PaperGuide;
}): ReactElement => {
  useRailBack({ href: "/papers/", label: "Papers" });

  const articleRef = useRef<HTMLDivElement>(null);

  const codeTabs = useMemo(() => {
    const tabs: string[] = ["Python"];
    if (paper.tsCode) tabs.push("TypeScript");
    tabs.push("CLI");
    return tabs;
  }, [paper.tsCode]);

  const [activeCodeTab, setActiveCodeTab] = useState<string>("Python");

  useEffect(() => {
    setActiveCodeTab("Python");
  }, [paper.slug]);

  const activeSnippet = useMemo((): {
    code: string;
    filename: string;
    language: CodeLanguage;
  } => {
    if (activeCodeTab === "TypeScript" && paper.tsCode) {
      return {
        code: paper.tsCode,
        filename: "train.ts",
        language: "typescript",
      };
    }

    if (activeCodeTab === "CLI") {
      return {
        code: paper.cliQuickstart,
        filename: "shell",
        language: "bash",
      };
    }

    return {
      code: paper.code,
      filename: paper.codeLabel,
      language: paper.codeLanguage,
    };
  }, [activeCodeTab, paper]);

  const paperLookup = useMemo(
    () => new Map(items.map((entry) => [entry.slug, entry])),
    [items],
  );

  const resolvedRelated = useMemo(
    () =>
      paper.relatedPapers
        .map((rel) => {
          const target = paperLookup.get(rel.slug);

          return target ? { note: rel.note, target } : null;
        })
        .filter(
          (entry): entry is { note: string; target: PaperGuide } =>
            entry !== null,
        ),
    [paper.relatedPapers, paperLookup],
  );

  const expandedName = paperMeta.find(
    (entry) => entry.slug === paper.slug,
  )?.expandedName;

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <div className="gr-job-top gr-paper-top">
            <header className="gr-paper-head">
              <p className="gr-label gr-muted">
                {paper.year} / {paper.category}
              </p>
              <h1 className="gr-job-title">
                {expandedName
                  ? `${expandedName} (${paper.shortTitle})`
                  : paper.shortTitle}
              </h1>

              <p className="gr-job-summary">
                <PaperTldr paper={paper} />
              </p>
            </header>

            <PaperLaunchRail paper={paper} />
          </div>

          <div className="gr-paper-layout">
            <div className="gr-paper-main" ref={articleRef}>
              <section
                className="gr-paper-section"
                data-editor={paper.slug === "grpo" || undefined}
              >
                <h2 className="gr-paper-section-title" id="implementation">
                  Try {paper.shortTitle} with{" "}
                  <code className="gr-code-inline">grad</code>
                </h2>

                <div className="gr-paper-code-head">
                  <Tabs
                    label="Implementation language"
                    onChange={setActiveCodeTab}
                    options={codeTabs}
                    quiet
                    value={activeCodeTab}
                  />
                  <div className="gr-paper-code-meta">
                    <span className="gr-paper-code-file">
                      {activeSnippet.filename}
                    </span>
                    <InlineCopyButton label="Copy" text={activeSnippet.code} />
                  </div>
                </div>

                <div className="gr-paper-code-body">
                  {paper.slug === "grpo" && (
                    <span aria-hidden="true" className="gr-paper-line-numbers">
                      {activeSnippet.code
                        .split("\n")
                        .map((_, index) => index + 1)
                        .join("\n")}
                    </span>
                  )}
                  <CodeBlock
                    code={activeSnippet.code}
                    copyable={false}
                    language={activeSnippet.language}
                  />
                </div>
              </section>

              <section className="gr-paper-section">
                <h2 className="gr-paper-section-title" id="when-to-use">
                  When to use
                </h2>
                <p className="gr-paper-prose">
                  <RichMathText text={paper.whenToUse} />
                </p>

                <blockquote className="gr-paper-insight">
                  <span className="gr-label">Core insight</span>
                  <p>
                    <RichMathText text={paper.insight} />
                  </p>
                </blockquote>
              </section>

              {paper.benchmarkCharts.length > 0 ? (
                <section className="gr-paper-section">
                  <h2 className="gr-paper-section-title" id="benchmarks">
                    Benchmarks
                  </h2>
                  <p className="gr-paper-prose">
                    Reported results from the original paper compared against
                    its baseline.
                  </p>
                  <PaperBenchmarkCharts charts={paper.benchmarkCharts} />
                </section>
              ) : null}

              {paper.models.length > 0 || paper.datasets.length > 0 ? (
                <section className="gr-paper-section">
                  <h2 className="gr-paper-section-title" id="configurations">
                    Models &amp; datasets
                  </h2>

                  {paper.models.length > 0 ? (
                    <div className="gr-table-wrap gr-paper-table-scroll">
                      <table className="gr-paper-table">
                        <thead>
                          <tr>
                            <th>Model</th>
                            <th>Duration</th>
                            <th>Est. cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paper.models.map((model) => (
                            <tr key={model.id}>
                              <td>
                                <PaperModelCell model={model} />
                              </td>
                              <td data-mono>{model.duration}</td>
                              <td data-mono>{model.estCost}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {paper.datasets.length > 0 ? (
                    <div className="gr-table-wrap gr-paper-table-scroll">
                      <table className="gr-paper-table">
                        <thead>
                          <tr>
                            <th>Dataset</th>
                            <th>Source</th>
                            <th>Size</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paper.datasets.map((dataset) => (
                            <tr key={dataset.id}>
                              <td>
                                <strong>{dataset.label}</strong>
                              </td>
                              <td>
                                <a
                                  className="gr-paper-source-link"
                                  href={dataset.sourceUrl}
                                  rel="noopener noreferrer"
                                  target="_blank"
                                >
                                  <span>
                                    {dataset.sourceLabel ?? "Hugging Face"}
                                  </span>
                                  <ExternalArrowIcon />
                                </a>
                              </td>
                              <td data-mono>{dataset.examples}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {paper.gotchas.length > 0 ? (
                <section className="gr-paper-section">
                  <h2 className="gr-paper-section-title" id="gotchas">
                    Practical gotchas
                  </h2>
                  <ul className="gr-paper-gotchas">
                    {paper.gotchas.map((gotcha) => (
                      <li key={gotcha}>
                        <RichMathText text={gotcha} />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {paper.slug !== "grpo" && resolvedRelated.length > 0 ? (
                <section className="gr-paper-section">
                  <h2 className="gr-paper-section-title" id="related-papers">
                    Related papers
                  </h2>
                  <ul className="gr-paper-related-list">
                    {resolvedRelated.map(({ note, target }) => (
                      <li className="gr-paper-related-item" key={target.slug}>
                        <div className="gr-paper-related-head">
                          <Link
                            className="gr-link"
                            to={`/papers/${target.slug}/`}
                          >
                            {target.shortTitle}
                            <Arrow />
                          </Link>
                          <span className="gr-paper-code-file">
                            {target.year} · {target.category}
                          </span>
                        </div>
                        <p className="gr-paper-prose">
                          <RichMathText inline text={note} />
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {paper.primitives.length > 0 ? (
                <section className="gr-paper-section">
                  <h2 className="gr-paper-section-title" id="primitives">
                    <code className="gr-code-inline">grad</code> primitives
                  </h2>
                  <ul className="gr-paper-primitives">
                    {paper.primitives.map((primitive) => (
                      <li key={primitive.href}>
                        <a className="gr-link" href={primitive.href}>
                          {primitive.label}
                          <Arrow />
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>

            <aside className="gr-paper-toc">
              <DocsToc article={articleRef} fold={false} path={paper.slug} />
            </aside>
          </div>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};
