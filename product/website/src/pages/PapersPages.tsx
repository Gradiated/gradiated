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
import { useRailBack } from "../components/design/RailShell";
import { RichMathText } from "../components/RichMathText";
import { papers, paperCategories } from "../papers";
import {
  buildAgentPrompt,
  buildOneClickConsoleUrl,
  cliCommandForModel,
  computeLibraryStats,
  filterPapers,
  singleGpuModelsFor,
} from "../papers/helpers";
import type { PaperCategory, PaperGuide } from "../papers/types";
import "../styles/index.css";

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

const nonOneClickReason = (paper: PaperGuide): string => {
  if (paper.computeTier === "Research reference") {
    return "Research reference — documented for architecture and algorithm comparison; no managed one-click recipe.";
  }
  if (paper.computeTier === "1× GPU · Managed CLI") {
    return "Runs as a single-GPU managed recipe via the grad CLI or Python SDK (requires paper-specific CLI flags or a local context file beyond Console's one-click form).";
  }
  if (paper.computeTier === "1× GPU · Sandbox + Trainer") {
    return "Runs with a 1× GPU sandbox and interactive Trainer loop — no managed one-click recipe.";
  }
  return "Runs as an interactive 1× GPU Trainer loop — no managed one-click recipe.";
};

export const PapersIndexPage = ({
  items = papers,
}: {
  items?: readonly PaperGuide[];
}): ReactElement => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PaperCategory | "All">("All");
  const [oneClickOnly, setOneClickOnly] = useState(false);
  const [view, setView] = useState<"list" | "grid">("list");
  const searchId = useId();

  const stats = useMemo(() => computeLibraryStats(items), [items]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<PaperCategory, number>();
    for (const cat of paperCategories) counts.set(cat, 0);
    for (const paper of items) {
      if (oneClickOnly && paper.oneClick === null) continue;
      counts.set(paper.category, (counts.get(paper.category) ?? 0) + 1);
    }
    return counts;
  }, [items, oneClickOnly]);

  const visible = useMemo(
    () => filterPapers(items, { category, oneClickOnly, query }),
    [items, category, oneClickOnly, query],
  );

  const hasActiveFilter =
    query.trim().length > 0 || category !== "All" || oneClickOnly;

  const resetFilters = (): void => {
    setQuery("");
    setCategory("All");
    setOneClickOnly(false);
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
                    aria-label="Show as editorial grid"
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
              Foundational post-training, alignment, and inference papers
              translated into minimal{" "}
              <code className="gr-code-inline">grad</code> implementations —
              with single-GPU one-click Console launches wherever a managed
              recipe fits honestly.
            </p>

            <dl className="gr-papers-stats">
              <div className="gr-papers-stat">
                <dt className="gr-label">Papers</dt>
                <dd>{stats.total}</dd>
              </div>
              <div className="gr-papers-stat">
                <dt className="gr-label">One-click 1× GPU</dt>
                <dd>{stats.oneClickCount}</dd>
              </div>
              <div className="gr-papers-stat">
                <dt className="gr-label">Median grad LoC</dt>
                <dd>{stats.medianLoc}</dd>
              </div>
            </dl>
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
                  placeholder="Search papers, authors, arXiv ID, or recipe…"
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

              <button
                aria-pressed={oneClickOnly}
                className="gr-papers-toggle"
                onClick={() => setOneClickOnly((prev) => !prev)}
                type="button"
              >
                <span aria-hidden className="gr-papers-dot" />
                <span>One-click 1× GPU only</span>
                <span className="gr-papers-toggle-count">
                  {stats.oneClickCount}
                </span>
              </button>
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
                <span className="gr-papers-cat-count">
                  {oneClickOnly ? stats.oneClickCount : stats.total}
                </span>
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
                Try broadening the search term, switching categories, or turning
                off the one-click 1× GPU filter.
              </p>
              <button
                className="gr-button gr-button--sm"
                onClick={resetFilters}
                type="button"
              >
                Reset filters
              </button>
            </div>
          ) : view === "list" ? (
            <div
              className="gr-papers-index"
              role="region"
              aria-label="Paper index"
            >
              <div className="gr-papers-index-head" aria-hidden>
                <span className="gr-label">Year / arXiv</span>
                <span className="gr-label">Paper</span>
                <span className="gr-label">Category / Fit</span>
                <span className="gr-label">grad LoC</span>
                <span className="gr-label">Compute tier</span>
              </div>

              {visible.map((paper) => {
                const launchUrl = buildOneClickConsoleUrl(paper);

                return (
                  <article className="gr-papers-row" key={paper.slug}>
                    <div className="gr-papers-col-id">
                      <span className="gr-papers-year">{paper.year}</span>
                      <a
                        className="gr-papers-arxiv"
                        href={paper.arxivUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {paper.arxivId}
                      </a>
                    </div>

                    <div className="gr-papers-col-paper">
                      <Link
                        className="gr-papers-title-link"
                        to={`/papers/${paper.slug}/`}
                      >
                        {paper.shortTitle}
                      </Link>
                      <p className="gr-papers-oneliner">
                        <RichMathText inline text={paper.oneLiner} />
                      </p>
                      <span className="gr-papers-authors">{paper.authors}</span>
                    </div>

                    <div className="gr-papers-col-meta">
                      <span className="gr-papers-category-label">
                        {paper.category}
                      </span>
                      <span className="gr-papers-smoothness">
                        {paper.smoothness.rating}
                      </span>
                    </div>

                    <div className="gr-papers-col-loc">
                      <span className="gr-papers-loc-grad">
                        {paper.linesOfCode} LoC
                      </span>
                      <span className="gr-papers-loc-base">
                        vs. {paper.typicalBaselineLoc}
                      </span>
                    </div>

                    <div className="gr-papers-col-tier">
                      <span
                        className={`gr-papers-tier${
                          paper.oneClick ? " gr-papers-tier--oneclick" : ""
                        }`}
                      >
                        {paper.oneClick ? (
                          <span aria-hidden className="gr-papers-dot" />
                        ) : null}
                        <span>{paper.computeTier}</span>
                      </span>

                      {launchUrl ? (
                        <a className="gr-papers-launch-link" href={launchUrl}>
                          Launch 1× GPU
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
              {visible.map((paper) => {
                const launchUrl = buildOneClickConsoleUrl(paper);

                return (
                  <article className="gr-papers-card" key={paper.slug}>
                    <div>
                      <div className="gr-papers-card-top">
                        <span>
                          {paper.year} · {paper.arxivId}
                        </span>
                        <span>{paper.smoothness.rating}</span>
                      </div>

                      <div className="gr-papers-card-body">
                        <span className="gr-label">{paper.category}</span>
                        <Link
                          className="gr-papers-card-title"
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
                      <div className="gr-papers-card-metrics">
                        <span>
                          <strong>{paper.linesOfCode} LoC</strong> vs.{" "}
                          {paper.typicalBaselineLoc}
                        </span>
                        <span
                          className={`gr-papers-tier${
                            paper.oneClick ? " gr-papers-tier--oneclick" : ""
                          }`}
                        >
                          {paper.oneClick ? (
                            <span aria-hidden className="gr-papers-dot" />
                          ) : null}
                          <span>{paper.computeTier}</span>
                        </span>
                      </div>

                      <div className="gr-papers-card-actions">
                        <Link className="gr-link" to={`/papers/${paper.slug}/`}>
                          Read guide
                          <Arrow />
                        </Link>
                        {launchUrl ? (
                          <a className="gr-papers-launch-link" href={launchUrl}>
                            Launch 1× GPU
                            <Arrow />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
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
    const cliCommand = cliCommandForModel(paper, selectedModel);
    const datasetSummary = [
      oc.hfDataset,
      oc.hfConfig ? `config=${oc.hfConfig}` : null,
      oc.hfSplit ? `split=${oc.hfSplit}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <aside aria-label="Reproduce paper" className="gr-paper-rail">
        <div className="gr-paper-rail-head">
          <span className="gr-papers-tier gr-papers-tier--oneclick">
            <span aria-hidden className="gr-papers-dot" />
            <span>One-click 1× GPU</span>
          </span>
          <span className="gr-paper-rail-gpu">{oc.gpuLabel}</span>
        </div>

        <div className="gr-field">
          <label className="gr-label" htmlFor={modelSelectId}>
            Single-GPU base model
          </label>
          <select
            className="gr-select"
            id={modelSelectId}
            onChange={(event) => setSelectedModel(event.target.value)}
            value={selectedModel}
          >
            {modelChoices.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} ({option.id})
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
            <dt className="gr-label">Hardware</dt>
            <dd>
              {activeModelOption?.compute ?? oc.gpuLabel}
              {activeModelOption?.minGpuMemoryGb !== undefined
                ? ` (≥${activeModelOption.minGpuMemoryGb}GB)`
                : selectedModel === oc.model
                  ? ` (≥${oc.minGpuMemoryGb}GB)`
                  : ""}
            </dd>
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

        {oc.recipeNote ? (
          <p className="gr-paper-rail-note">
            <RichMathText inline text={oc.recipeNote} />
          </p>
        ) : null}

        {consoleUrl ? (
          <a className="gr-button gr-paper-rail-cta" href={consoleUrl}>
            Reproduce in Console
            <Arrow />
          </a>
        ) : null}

        <div className="gr-paper-rail-block">
          <div className="gr-paper-rail-block-head">
            <span className="gr-label">Run via grad CLI</span>
            <InlineCopyButton label="Copy CLI" text={cliCommand} />
          </div>
          <pre className="gr-paper-cli">
            <code>{cliCommand}</code>
          </pre>
        </div>

        <div className="gr-paper-rail-block">
          <div className="gr-paper-rail-actions">
            <InlineCopyButton
              className="gr-button gr-button--sm gr-paper-secondary-btn"
              copiedLabel="Copied agent prompt"
              label="Copy agent prompt"
              text={agentPrompt}
            />
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside aria-label="Reproduction details" className="gr-paper-rail">
      <div className="gr-paper-rail-head">
        <span className="gr-papers-tier">{paper.computeTier}</span>
        <span className="gr-paper-rail-gpu">{paper.entrypoint}</span>
      </div>

      <p className="gr-paper-rail-notice">{nonOneClickReason(paper)}</p>

      <div className="gr-paper-rail-block">
        <div className="gr-paper-rail-block-head">
          <span className="gr-label">Run locally / via grad</span>
          <InlineCopyButton label="Copy command" text={paper.cliQuickstart} />
        </div>
        <pre className="gr-paper-cli">
          <code>{paper.cliQuickstart}</code>
        </pre>
      </div>

      <div className="gr-paper-rail-block">
        <div className="gr-paper-rail-actions">
          <InlineCopyButton
            className="gr-button gr-button--sm gr-paper-secondary-btn"
            copiedLabel="Copied script"
            label="Copy script"
            text={paper.code}
          />
          <InlineCopyButton
            className="gr-button gr-button--sm gr-paper-secondary-btn"
            copiedLabel="Copied agent prompt"
            label="Copy agent prompt"
            text={agentPrompt}
          />
        </div>
      </div>

      {paper.primitives.length > 0 ? (
        <div className="gr-paper-rail-block">
          <span className="gr-label">grad primitives used</span>
          <ul className="gr-paper-rail-primitives">
            {paper.primitives.map((primitive) => (
              <li key={primitive.href}>
                <a className="gr-link" href={primitive.href}>
                  {primitive.label}
                  <Arrow />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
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

  const codeTabLabel = paper.codeLanguage === "bash" ? "CLI" : "Python";
  const codeTabs = useMemo(
    () => [codeTabLabel, "Dry-run plan", "BibTeX"],
    [codeTabLabel],
  );
  const [activeCodeTab, setActiveCodeTab] = useState<string>(codeTabLabel);
  const [focusedStep, setFocusedStep] = useState<number | null>(null);

  useEffect(() => {
    setActiveCodeTab(paper.codeLanguage === "bash" ? "CLI" : "Python");
    setFocusedStep(null);
  }, [paper.slug, paper.codeLanguage]);

  const activeSnippet = useMemo(() => {
    if (activeCodeTab === "Dry-run plan") {
      return {
        code: paper.dryRunOutput,
        filename: "dry-run output",
        language: "plain" as const,
      };
    }
    if (activeCodeTab === "BibTeX") {
      return {
        code: paper.bibtex,
        filename: `${paper.slug}.bib`,
        language: "plain" as const,
      };
    }
    return {
      code: paper.code,
      filename: paper.codeLabel,
      language: paper.codeLanguage,
    };
  }, [activeCodeTab, paper]);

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
              <span aria-hidden className="gr-paper-kicker-sep">
                /
              </span>
              <span className="gr-label">{paper.year}</span>
              <span aria-hidden className="gr-paper-kicker-sep">
                /
              </span>
              <a
                className="gr-link gr-paper-arxiv-link"
                href={paper.arxivUrl}
                rel="noreferrer"
                target="_blank"
              >
                arXiv:{paper.arxivId}
                <Arrow />
              </a>
              <span aria-hidden className="gr-paper-kicker-sep">
                /
              </span>
              <span
                className={`gr-papers-tier${
                  paper.oneClick ? " gr-papers-tier--oneclick" : ""
                }`}
              >
                {paper.oneClick ? (
                  <span aria-hidden className="gr-papers-dot" />
                ) : null}
                <span>{paper.computeTier}</span>
              </span>
            </div>

            <h1 className="gr-paper-title">{paper.shortTitle}</h1>

            {paper.title !== paper.shortTitle ? (
              <p className="gr-paper-full-title">{paper.title}</p>
            ) : null}

            <p className="gr-paper-authors">{paper.authors}</p>

            <p className="gr-lede gr-paper-lede">
              <RichMathText inline text={paper.oneLiner} />
            </p>

            <dl className="gr-paper-specs">
              <div className="gr-paper-spec">
                <dt className="gr-label">Lines of grad</dt>
                <dd>
                  {paper.linesOfCode} LoC
                  <span className="gr-paper-spec-sub">
                    vs. {paper.typicalBaselineLoc} baseline
                  </span>
                </dd>
              </div>
              <div className="gr-paper-spec">
                <dt className="gr-label">Execution mode</dt>
                <dd>
                  {paper.mode}
                  <span className="gr-paper-spec-sub">{paper.entrypoint}</span>
                </dd>
              </div>
              <div className="gr-paper-spec">
                <dt className="gr-label">Compute tier</dt>
                <dd>
                  {paper.computeTier}
                  <span className="gr-paper-spec-sub">
                    {paper.oneClick ? paper.oneClick.gpuLabel : "Self-managed"}
                  </span>
                </dd>
              </div>
              <div className="gr-paper-spec">
                <dt className="gr-label">Implementation fit</dt>
                <dd>
                  {paper.smoothness.rating}
                  <span className="gr-paper-spec-sub">grad primitives</span>
                </dd>
              </div>
            </dl>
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

                <div className="gr-paper-smoothness-note">
                  <span className="gr-badge">{paper.smoothness.rating}</span>
                  <p>
                    <RichMathText text={paper.smoothness.verdict} />
                  </p>
                </div>
              </section>

              <section className="gr-paper-section" id="walkthrough">
                <h2 className="gr-paper-section-title">
                  Step-by-step walkthrough
                </h2>

                {paper.walkthrough.length > 1 ? (
                  <div
                    aria-label="Walkthrough step selector"
                    className="gr-paper-walk-bar"
                    role="group"
                  >
                    <button
                      aria-pressed={focusedStep === null}
                      className="gr-paper-walk-pill"
                      onClick={() => setFocusedStep(null)}
                      type="button"
                    >
                      All ({paper.walkthrough.length})
                    </button>
                    {paper.walkthrough.map((step, index) => (
                      <button
                        aria-pressed={focusedStep === index}
                        className="gr-paper-walk-pill"
                        key={step.title}
                        onClick={() => setFocusedStep(index)}
                        type="button"
                      >
                        {String(index + 1).padStart(2, "0")}
                      </button>
                    ))}
                  </div>
                ) : null}

                <ol className="gr-paper-steps">
                  {paper.walkthrough.map((step, index) => {
                    if (focusedStep !== null && focusedStep !== index) {
                      return null;
                    }
                    return (
                      <li
                        className={`gr-paper-step${
                          focusedStep === index ? " gr-paper-step--active" : ""
                        }`}
                        key={step.title}
                      >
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
                            <InlineCopyButton
                              label="Copy"
                              text={step.gradCall}
                            />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>

              <section className="gr-paper-section" id="implementation">
                <h2 className="gr-paper-section-title">
                  Complete implementation
                </h2>

                <div className="gr-paper-code-head">
                  <Tabs
                    label="Implementation view"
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

                <CodeBlock
                  code={activeSnippet.code}
                  copyable={false}
                  language={activeSnippet.language}
                />
              </section>

              {paper.benchmarks.length > 0 ? (
                <section className="gr-paper-section" id="benchmarks">
                  <h2 className="gr-paper-section-title">Benchmarks</h2>
                  <p className="gr-paper-prose">
                    Paper-reported figures come from the original publication’s
                    model scale and training budget; template setup describes
                    what this single-GPU{" "}
                    <code className="gr-code-inline">grad</code> configuration
                    evaluates.
                  </p>
                  <div className="gr-table-wrap gr-paper-table-scroll">
                    <table className="gr-paper-table">
                      <thead>
                        <tr>
                          <th>Benchmark</th>
                          <th>Paper-reported</th>
                          <th>Template setup</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paper.benchmarks.map((row) => (
                          <tr key={row.benchmark}>
                            <td>
                              <strong>{row.benchmark}</strong>
                            </td>
                            <td data-mono>{row.paperReported}</td>
                            <td data-muted>
                              <RichMathText inline text={row.templateSetup} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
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
                            <th>Compute</th>
                            <th>Duration</th>
                            <th>Est. cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paper.models.map((model) => (
                            <tr key={model.id}>
                              <td>
                                <strong>{model.label}</strong>{" "}
                                <span className="gr-paper-code-file">
                                  {model.id}
                                </span>
                              </td>
                              <td data-mono>{model.compute}</td>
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
                              <td data-mono>{dataset.source}</td>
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
