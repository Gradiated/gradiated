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
  Reveal,
  Substrate,
  Tabs,
} from "../components/design";
import type { CodeLanguage } from "../components/design/CodeBlock";
import { useRailBack } from "../components/design/RailShell";
import { PaperBenchmarkCharts } from "../components/PaperBenchmarkChart";
import { RichMathText } from "../components/RichMathText";
import { papers, paperCategories } from "../papers";
import { grpoComparison, grpoFamily } from "../papers/grpo-family";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  buildPaperRunSteps,
  filterPapers,
  singleGpuModelsFor,
  type PaperRunStep,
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
  label,
  text,
}: {
  className?: string;
  copiedLabel?: string;
  label: string;
  text: string;
}): ReactElement => {
  const { copied, copy } = useCopyText();

  return (
    <>
      <button className={className} onClick={() => copy(text)} type="button">
        {copied ? copiedLabel : label}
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

const PaperCatalogListing = ({
  label,
  items,
  view,
}: {
  label: string;
  items: readonly PaperGuide[];
  view: "list" | "grid";
}): ReactElement =>
  view === "list" ? (
    <div aria-label={label} className="gr-papers-index" role="region">
      <div aria-hidden="true" className="gr-papers-index-head">
        <span className="gr-label">Year</span>
        <span className="gr-label">Paper</span>
        <span className="gr-label">Category</span>
      </div>

      {items.map((paper) => {
        const launchUrl = buildOneClickConsoleUrl(paper);

        return (
          <article className="gr-papers-row" key={paper.slug}>
            <span className="gr-papers-year">{paper.year}</span>
            <div className="gr-papers-col-paper">
              <Link
                className="gr-papers-title-link gr-papers-stretched-link"
                to={`/papers/${paper.slug}/`}
              >
                {paper.shortTitle}
              </Link>
              <p className="gr-papers-oneliner">
                <RichMathText inline text={paper.oneLiner} />
              </p>
              <div className="gr-papers-row-meta">
                <span>{paper.authors}</span>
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
            </div>

            <div className="gr-papers-col-category">
              <span className="gr-papers-category-label">{paper.category}</span>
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
  ) : (
    <div className="gr-papers-grid">
      {items.map((paper) => {
        const launchUrl = buildOneClickConsoleUrl(paper);

        return (
          <article className="gr-papers-card" key={paper.slug}>
            <div className="gr-papers-card-main">
              <div className="gr-papers-card-top">
                <span className="gr-papers-card-meta">
                  <span>{paper.year}</span>
                  <span aria-hidden="true">·</span>
                  <span>{paper.category}</span>
                </span>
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
                  <RichMathText inline text={paper.oneLiner} />
                </p>
              </div>
            </div>

            <div className="gr-papers-card-foot">
              <span className="gr-papers-authors">{paper.authors}</span>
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
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PaperCategory | "All">("All");
  const [view, setView] = useState<"list" | "grid">(initialView);
  const searchId = useId();

  const categoryCounts = useMemo(() => {
    const counts = new Map<PaperCategory, number>();
    for (const cat of paperCategories) counts.set(cat, 0);
    for (const paper of items) {
      counts.set(paper.category, (counts.get(paper.category) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const visible = useMemo(
    () => filterPapers(items, { category, query }),
    [items, category, query],
  );

  const reinforcementLearning = visible.filter(
    (paper) => paper.category === "Reinforcement Learning",
  );
  const family = [...grpoFamily.keys()].flatMap((slug) =>
    reinforcementLearning.filter((paper) => paper.slug === slug),
  );
  const showGrpoVariants = family.length > 1 && family[0]?.slug === "grpo";
  const otherRlPapers = reinforcementLearning.filter(
    (paper) => !grpoFamily.has(paper.slug),
  );
  const otherPapers = visible.filter(
    (paper) => paper.category !== "Reinforcement Learning",
  );

  const hasActiveFilter = query.trim().length > 0 || category !== "All";

  const resetFilters = (): void => {
    setQuery("");
    setCategory("All");
  };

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
              <code className="gr-code-inline">grad</code>. Read the math and
              run the examples.
            </p>
          </header>

          <section aria-label="Filter papers" className="gr-papers-toolbar">
            <div className="gr-papers-toolbar-row">
              <div className="gr-papers-search-wrap">
                <label className="gr-visually-hidden" htmlFor={searchId}>
                  Search papers
                </label>
                <input
                  autoComplete="off"
                  className="gr-input gr-papers-search"
                  id={searchId}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search papers, authors, arXiv ID, or topic…"
                  type="search"
                  value={query}
                />
                {query ? (
                  <button
                    aria-label="Clear search"
                    className="gr-papers-search-clear"
                    onClick={() => setQuery("")}
                    type="button"
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </div>

            <div
              aria-label="Paper categories"
              className="gr-papers-cats"
              role="group"
            >
              <button
                aria-pressed={category === "All"}
                className="gr-papers-cat"
                onClick={() => setCategory("All")}
                type="button"
              >
                <span>All</span>
                <span className="gr-papers-cat-count">{items.length}</span>
              </button>
              {paperCategories.map((cat) => {
                const count = categoryCounts.get(cat) ?? 0;

                return (
                  <button
                    aria-pressed={category === cat}
                    className="gr-papers-cat"
                    key={cat}
                    onClick={() => setCategory(cat)}
                    type="button"
                  >
                    <span>{cat}</span>
                    <span className="gr-papers-cat-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="gr-papers-results-bar">
            <p className="gr-papers-results-count">
              Showing {visible.length} of {items.length}{" "}
              {items.length === 1 ? "paper" : "papers"}
            </p>
            {hasActiveFilter ? (
              <button className="gr-link" onClick={resetFilters} type="button">
                Reset filters
              </button>
            ) : null}
          </div>

          {visible.length === 0 ? (
            <div className="gr-papers-empty">
              <p className="gr-heading">No matching papers</p>
              <p className="gr-body gr-muted">
                Try a different search term or clear the category filter.
              </p>
              <button
                className="gr-button gr-button--sm"
                onClick={resetFilters}
                type="button"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="gr-papers-groups">
              {reinforcementLearning.length > 0 ? (
                <section
                  aria-labelledby="paper-reinforcement-learning"
                  className="gr-papers-groups"
                >
                  <h2
                    className="gr-paper-section-title"
                    id="paper-reinforcement-learning"
                  >
                    Reinforcement Learning
                  </h2>
                  {family.length > 0 ? (
                    <section
                      aria-labelledby="paper-grpo-family"
                      className="gr-paper-section"
                      data-parent-paper={showGrpoVariants ? "grpo" : undefined}
                    >
                      <h3 className="gr-heading" id="paper-grpo-family">
                        GRPO Family
                      </h3>
                      <PaperCatalogListing
                        items={family}
                        label="GRPO family paper index"
                        view={view}
                      />
                    </section>
                  ) : null}
                  {otherRlPapers.length > 0 ? (
                    <section className="gr-paper-section">
                      {family.length > 0 ? (
                        <h3 className="gr-heading">Other RL methods</h3>
                      ) : null}
                      <PaperCatalogListing
                        items={otherRlPapers}
                        label="Other reinforcement learning papers"
                        view={view}
                      />
                    </section>
                  ) : null}
                </section>
              ) : null}
              {otherPapers.length > 0 ? (
                <PaperCatalogListing
                  items={otherPapers}
                  label="Distillation and inference-time paper index"
                  view={view}
                />
              ) : null}
            </div>
          )}
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};

const PaperRunStepsList = ({
  steps,
}: {
  steps: readonly PaperRunStep[];
}): ReactElement => (
  <ol className="gr-paper-rail-steps">
    {steps.map((step, index) => (
      <li className="gr-paper-rail-step" key={step.title}>
        <div className="gr-paper-rail-block-head">
          <span className="gr-paper-rail-step-title">
            <span className="gr-paper-rail-step-num">{index + 1}.</span>
            <span>{step.title}</span>
          </span>
          <InlineCopyButton label="Copy" text={step.command} />
        </div>
        {step.note && step.linkLabel && step.href ? (
          <p className="gr-paper-rail-note">
            {step.note}{" "}
            <a className="gr-link" href={step.href}>
              {step.linkLabel}
            </a>{" "}
            from below, then run:
          </p>
        ) : null}
        <pre className="gr-paper-cli">
          <code>{step.command}</code>
        </pre>
      </li>
    ))}
  </ol>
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
  const runSteps = useMemo(
    () => buildPaperRunSteps(paper, selectedModel),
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

        <div className="gr-paper-rail-block">
          <span className="gr-label">Run with grad</span>
          <PaperRunStepsList steps={runSteps} />
        </div>

        <div className="gr-paper-rail-actions">
          <InlineCopyButton
            className="gr-button gr-button--sm gr-paper-secondary-btn"
            copiedLabel="Copied agent prompt"
            label="Copy agent prompt"
            text={agentPrompt}
          />
        </div>
      </aside>
    );
  }

  return (
    <aside aria-label="Run with grad" className="gr-paper-rail">
      <div className="gr-paper-rail-block gr-paper-rail-block--flush">
        <span className="gr-label">Run with grad</span>
        <PaperRunStepsList steps={runSteps} />
      </div>

      <div className="gr-paper-rail-actions">
        <InlineCopyButton
          className="gr-button gr-button--sm gr-paper-secondary-btn"
          copiedLabel="Copied agent prompt"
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

  const comparisonRows =
    paper.slug === "grpo"
      ? [...grpoComparison].flatMap(([slug, guidance]) => {
          const target = slug === paper.slug ? paper : paperLookup.get(slug);

          return target ? [{ target, ...guidance }] : [];
        })
      : [];
  const currentIndex = items.findIndex((entry) => entry.slug === paper.slug);
  const prevPaper = currentIndex > 0 ? items[currentIndex - 1] : null;
  const nextPaper =
    currentIndex >= 0 && currentIndex < items.length - 1
      ? items[currentIndex + 1]
      : null;

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <header className="gr-paper-head">
            <div className="gr-paper-kicker">
              <span className="gr-label">{paper.category}</span>
              <span aria-hidden="true" className="gr-paper-kicker-sep">
                /
              </span>
              <span className="gr-label">{paper.year}</span>
              <span aria-hidden="true" className="gr-paper-kicker-sep">
                /
              </span>
              <a
                aria-label={`Open ${paper.shortTitle} on arXiv (${paper.arxivId})`}
                className="gr-link gr-paper-arxiv-link"
                href={paper.arxivUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span>arXiv</span>
                <ExternalArrowIcon />
              </a>
            </div>

            <h1 className="gr-paper-title">
              {paper.slug === "grpo" && (
                <img
                  alt=""
                  className="gr-paper-title-mark"
                  height={64}
                  src="/grpo-mark.svg"
                  width={64}
                />
              )}
              {paper.shortTitle}
            </h1>

            {paper.title !== paper.shortTitle ? (
              <p className="gr-paper-full-title">{paper.title}</p>
            ) : null}

            <p className="gr-paper-authors">{paper.authors}</p>

            <p className="gr-lede gr-paper-lede">
              <RichMathText inline text={paper.oneLiner} />
            </p>
          </header>

          <div className="gr-paper-layout">
            <div className="gr-paper-main">
              <section className="gr-paper-section" id="why-it-mattered">
                <h2 className="gr-paper-section-title">Why it mattered</h2>
                <p className="gr-paper-prose">
                  <RichMathText text={paper.story} />
                </p>

                <blockquote className="gr-paper-insight">
                  <span className="gr-label">Core insight</span>
                  <p>
                    <RichMathText text={paper.insight} />
                  </p>
                </blockquote>

                <p className="gr-paper-prose">
                  <RichMathText text={paper.whyGrad} />
                </p>
              </section>

              <section className="gr-paper-section" id="when-to-use">
                <h2 className="gr-paper-section-title">When to use</h2>
                <p className="gr-paper-prose">
                  <RichMathText text={paper.whenToUse} />
                </p>
              </section>

              <section className="gr-paper-section" id="walkthrough">
                <h2 className="gr-paper-section-title">
                  Step-by-step walkthrough
                </h2>

                <ol className="gr-paper-steps">
                  {paper.walkthrough.map((step, index) => (
                    <li className="gr-paper-step" key={step.title}>
                      <span className="gr-paper-step-num">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="gr-paper-step-body">
                        <h3 className="gr-paper-step-title">
                          <RichMathText inline text={step.title} />
                        </h3>
                        <p className="gr-paper-prose">
                          <RichMathText text={step.explanation} />
                        </p>
                        <div className="gr-paper-step-call">
                          <code>{step.gradCall}</code>
                          <InlineCopyButton label="Copy" text={step.gradCall} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              <section
                className="gr-paper-section"
                data-editor={paper.slug === "grpo" || undefined}
                id="implementation"
              >
                <h2 className="gr-paper-section-title">Implementation</h2>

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

              {paper.benchmarkCharts.length > 0 ? (
                <section className="gr-paper-section" id="benchmarks">
                  <h2 className="gr-paper-section-title">Benchmarks</h2>
                  <p className="gr-paper-prose">
                    Reported results from the original paper compared against
                    its baseline.
                  </p>
                  <PaperBenchmarkCharts charts={paper.benchmarkCharts} />
                </section>
              ) : null}

              {paper.models.length > 0 || paper.datasets.length > 0 ? (
                <section className="gr-paper-section" id="configurations">
                  <h2 className="gr-paper-section-title">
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
                <section className="gr-paper-section" id="gotchas">
                  <h2 className="gr-paper-section-title">Practical gotchas</h2>
                  <ul className="gr-paper-gotchas">
                    {paper.gotchas.map((gotcha) => (
                      <li key={gotcha}>
                        <RichMathText text={gotcha} />
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {comparisonRows.length > 1 ? (
                <section className="gr-paper-section" id="related-papers">
                  <h2
                    className="gr-paper-section-title"
                    id="paper-grpo-comparison"
                  >
                    GRPO variants and alternatives
                  </h2>
                  <div className="gr-paper-table-scroll">
                    <table
                      aria-labelledby="paper-grpo-comparison"
                      className="gr-paper-table gr-papers-comparison"
                    >
                      <thead>
                        <tr>
                          <th scope="col">Method</th>
                          <th scope="col">When to use it</th>
                          <th scope="col">Why it helps</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparisonRows.map(({ target, useWhen, reason }) => (
                          <tr key={target.slug}>
                            <th scope="row">
                              {target.slug === paper.slug ? (
                                target.shortTitle
                              ) : (
                                <Link
                                  className="gr-link"
                                  to={`/papers/${target.slug}/`}
                                >
                                  {target.shortTitle}
                                </Link>
                              )}
                            </th>
                            <td>
                              {useWhen.before}
                              <strong>{useWhen.signal}</strong>
                              {useWhen.after}
                            </td>
                            <td>{reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              {paper.slug !== "grpo" && resolvedRelated.length > 0 ? (
                <section className="gr-paper-section" id="related-papers">
                  <h2 className="gr-paper-section-title">Related papers</h2>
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
                <section className="gr-paper-section" id="primitives">
                  <h2 className="gr-paper-section-title">grad primitives</h2>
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

              {prevPaper || nextPaper ? (
                <nav aria-label="Adjacent papers" className="gr-paper-pager">
                  {prevPaper ? (
                    <Link
                      className="gr-paper-pager-link"
                      to={`/papers/${prevPaper.slug}/`}
                    >
                      <span className="gr-label">Previous</span>
                      <span className="gr-paper-pager-title">
                        {prevPaper.shortTitle}
                      </span>
                    </Link>
                  ) : (
                    <span />
                  )}
                  {nextPaper ? (
                    <Link
                      className="gr-paper-pager-link gr-paper-pager-link--next"
                      to={`/papers/${nextPaper.slug}/`}
                    >
                      <span className="gr-label">Next</span>
                      <span className="gr-paper-pager-title">
                        {nextPaper.shortTitle}
                      </span>
                    </Link>
                  ) : null}
                </nav>
              ) : null}
            </div>

            <PaperLaunchRail paper={paper} />
          </div>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};
