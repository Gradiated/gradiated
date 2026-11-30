import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  Arrow,
  Band,
  CodeBlock,
  Footer,
  ModelArt,
  Module,
  Nav,
  Substrate,
  Tabs,
} from "../components/design";
import { GoodForGlyph } from "../components/design/GoodForGlyphs";
import { listModels } from "../api/queries";
import type {
  ModelPageData,
  ModelSnippet,
  ModelSpec,
  ModelVitals,
  SizeLevel,
} from "../models";
import { SIZE_SCALE } from "../models";
import { CONSOLE_BASE_URL } from "../urls";
import { useRailBack } from "../components/design/RailShell";
import "../styles/index.css";

type Section = { id: string; label: string };

const sectionsFor = (model: ModelPageData): Section[] => [
  { id: "overview", label: "Overview" },
  { id: "good-for", label: "What it’s good for" },
  ...(model.notes ? [{ id: "notes", label: "Notes" }] : []),
  { id: "pricing", label: "Pricing" },
  { id: "getting-started", label: "Getting started" },
  ...(model.hardware ? [{ id: "hardware", label: "Hardware" }] : []),
  ...(model.license ? [{ id: "license", label: "License" }] : []),
];

/** The section menu. It appears once the reader starts scrolling, and marks
 *  a section as current when its title crosses the upper part of the
 *  viewport. */
const ContentsRail = ({ sections }: { sections: Section[] }): ReactElement => {
  const [active, setActive] = useState<string>(sections[0].id);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (a, b) => a.boundingClientRect.top - b.boundingClientRect.top,
          )[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    for (const section of sections) {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    }

    const onScroll = () => setShown(window.scrollY > window.innerHeight * 0.1);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [sections]);

  return (
    <nav
      aria-label="On this page"
      className={`gr-model-rail${shown ? " gr-model-rail--shown" : ""}`}
    >
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <a
              className={`gr-model-rail-link${
                active === section.id ? " gr-model-rail-link--active" : ""
              }`}
              href={`#${section.id}`}
            >
              {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
};

type PriceRow = { name: string; id: string; vitals: ModelVitals };

const formatPrice = (
  entries: { type: string; cost: number }[] | undefined,
  type: string,
): string | null => {
  const entry = entries?.find((candidate) => candidate.type === type);
  if (!entry) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(entry.cost / 1_000);
};

/** Renders the static prices first, then the live catalog's prices once
 *  they load. Context and max output stay static. */
const PriceTable = ({ rows }: { rows: PriceRow[] }): ReactElement => {
  const [live, setLive] = useState<Record<string, ModelVitals>>({});

  useEffect(() => {
    let cancelled = false;
    void listModels()
      .then((result) => {
        if (cancelled) return;
        const next: Record<string, ModelVitals> = {};
        for (const row of rows) {
          const model = result.data.find((entry) => entry.id === row.id);
          if (!model) continue;

          const input = model.properties.input_modalities[0];
          const output = model.properties.output_modalities[0];
          // A static "—" means the field doesn't apply (Linden-1 writes no
          // output), so the catalog's zero must not replace it.
          const pick = (field: keyof ModelVitals, value: string | null) =>
            row.vitals[field] === "—" ? "—" : (value ?? row.vitals[field]);
          next[row.id] = {
            input: pick("input", formatPrice(input?.pricing, "prompt")),
            cachedInput: pick(
              "cachedInput",
              formatPrice(input?.pricing, "cached_prompt"),
            ),
            output: pick("output", formatPrice(output?.pricing, "completion")),
            context: row.vitals.context,
            maxOutput: row.vitals.maxOutput,
          };
        }
        setLive(next);
      })
      .catch(() => {
        // The static prices are already on screen.
      });
    return () => {
      cancelled = true;
    };
  }, [rows]);

  return (
    <div className="gr-model-price">
      <table>
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col">Input / 1M</th>
            <th scope="col">Cached / 1M</th>
            <th scope="col">Output / 1M</th>
            <th scope="col">Context</th>
            <th scope="col">Max output</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const vitals = live[row.id] ?? row.vitals;
            return (
              <tr key={row.id}>
                <th scope="row">{row.name}</th>
                <td>{vitals.input}</td>
                <td>{vitals.cachedInput}</td>
                <td>{vitals.output}</td>
                <td>{vitals.context}</td>
                <td>{vitals.maxOutput}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

const SnippetTabs = ({
  snippets,
}: {
  snippets: ModelSnippet[];
}): ReactElement => {
  const [current, setCurrent] = useState(snippets[0].label);
  const active =
    snippets.find((snippet) => snippet.label === current) ?? snippets[0];

  return (
    <div className="gr-model-snippet">
      <Tabs
        label="Code sample language"
        onChange={setCurrent}
        options={snippets.map((snippet) => snippet.label)}
        quiet
        value={current}
      />
      <CodeBlock code={active.code} language={active.language} />
    </div>
  );
};

/** On phones the white top section ends below the hero links, a height CSS
 *  can't know, so this measures it into --model-plate-h. */
const usePlateHeight = (): void => {
  useEffect(() => {
    const module = document.querySelector<HTMLElement>(".gr-module--model");
    const links = document.querySelector<HTMLElement>(
      ".gr-model-intro .gr-model-cta",
    );
    if (!module || !links) return;

    const measure = (): void => {
      const height =
        links.getBoundingClientRect().bottom -
        module.getBoundingClientRect().top;
      module.style.setProperty("--model-plate-h", `${Math.round(height)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(module);
    observer.observe(links);
    return () => observer.disconnect();
  }, []);
};

const SizeMeter = ({ level }: { level: number }): ReactElement => (
  <span className="gr-model-size-steps">
    {SIZE_SCALE.map((entry) => (
      <span
        className={`gr-model-size-step${
          entry.level <= level ? " gr-model-size-step--on" : ""
        }`}
        key={entry.level}
      />
    ))}
  </span>
);

/** The size meter, with the whole scale as its tooltip on hover or focus. */
const SizeRow = ({ level }: { level: SizeLevel }): ReactElement => {
  const step = SIZE_SCALE.find((entry) => entry.level === level);
  return (
    <div className="gr-model-sheet-row gr-model-size">
      <dt>Size</dt>
      <dd>
        <span
          aria-label={`${step?.label}, ${level} of ${SIZE_SCALE.length}: ${step?.meaning}.`}
          className="gr-model-size-meter"
          role="img"
          tabIndex={0}
        >
          <SizeMeter level={level} />
          <span aria-hidden className="gr-model-size-tip">
            {SIZE_SCALE.map((entry) => (
              <span
                className={`gr-model-size-key${
                  entry.level === level ? " gr-model-size-key--this" : ""
                }`}
                key={entry.level}
              >
                <SizeMeter level={entry.level} />
                {entry.meaning}
              </span>
            ))}
          </span>
        </span>
      </dd>
    </div>
  );
};

const SpecSheet = ({
  specs,
  size,
}: {
  specs: ModelSpec[];
  size?: SizeLevel;
}): ReactElement => (
  <div className="gr-model-sheet">
    <h2 className="gr-label gr-model-sheet-title">Model</h2>
    <dl className="gr-model-sheet-rows">
      {specs.map((spec) => (
        <div className="gr-model-sheet-row" key={spec.label}>
          <dt>{spec.label}</dt>
          <dd>{spec.value}</dd>
        </div>
      ))}
      {size ? <SizeRow level={size} /> : null}
    </dl>
  </div>
);

/** Renders [text](url) links in copy kept as plain strings. */
const InlineLinks = ({ text }: { text: string }): ReactElement => (
  <>
    {text.split(/(\[[^\]]+\]\([^)]+\))/).map((part, index) => {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (!link) return part;
      const external = link[2].startsWith("http");
      return (
        <a
          className="gr-model-inline-link"
          href={link[2]}
          key={index}
          rel={external ? "noreferrer" : undefined}
          target={external ? "_blank" : undefined}
        >
          {link[1]}
        </a>
      );
    })}
  </>
);

const ActionLink = ({
  href,
  label,
  quiet = false,
}: {
  href: string;
  label: string;
  quiet?: boolean;
}): ReactElement => (
  <a
    className={`gr-model-cta-link${quiet ? " gr-model-cta-link--quiet" : ""}`}
    href={href}
  >
    <span>{label}</span>
    <Arrow />
  </a>
);

export const ModelDetailPage = ({
  model,
}: {
  model: ModelPageData;
}): ReactElement => {
  useRailBack({ href: "/models/", label: "Models" });
  usePlateHeight();

  const sections = useMemo(() => sectionsFor(model), [model]);
  const ownTab = model.tabLabel ?? model.name;
  const [tab, setTab] = useState(ownTab);
  const variant = model.variants?.find((entry) => entry.label === tab);
  const id = variant?.id ?? model.id;

  const priceRows = useMemo<PriceRow[]>(
    () => [
      { name: model.name, id: model.id, vitals: model.vitals },
      ...(model.variants ?? []).map((entry) => ({
        name: entry.name ?? `${model.name} ${entry.label}`,
        id: entry.id,
        vitals: entry.vitals,
      })),
    ],
    [model],
  );
  const snippets = model.gettingStarted.snippets.map((snippet) => ({
    ...snippet,
    code: snippet.code.replaceAll(model.id, id),
  }));
  const inPlayground = model.inPlayground ?? true;
  const playground = `${CONSOLE_BASE_URL}/playground?model=${encodeURIComponent(id)}`;

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module bleed className="gr-module--model" index={0}>
          {/* Two rows: the art and specs beside the intro, then the section
              menu beside the sections, so the menu starts below the fold. */}
          <div className="gr-model-layout">
            <aside className="gr-model-left">
              <div className="gr-model-side">
                <div className="gr-model-art">
                  <ModelArt
                    gradiated={model.gradiated}
                    icon={model.icon}
                    name={model.name}
                    slug={model.slug}
                  />
                </div>
                <SpecSheet size={model.size} specs={model.specs} />
              </div>
            </aside>

            <div className="gr-model-intro" id="overview">
              <h1 className="gr-model-name">{variant?.name ?? model.name}</h1>
              <p className="gr-lede gr-muted gr-model-lede">
                {variant?.oneLiner ?? model.oneLiner}
              </p>
              {model.variants?.length ? (
                <div className="gr-model-variants">
                  <Tabs
                    label="Variant"
                    onChange={setTab}
                    options={[
                      ownTab,
                      ...model.variants.map((entry) => entry.label),
                    ]}
                    quiet
                    value={tab}
                  />
                </div>
              ) : null}
              <div className="gr-model-overview">
                {(variant?.overview ?? model.overview).map((paragraph) => (
                  <p className="gr-body" key={paragraph.slice(0, 32)}>
                    <InlineLinks text={paragraph} />
                  </p>
                ))}
              </div>
              <div className="gr-model-cta">
                {inPlayground ? (
                  <ActionLink href={playground} label="Gradiated Playground" />
                ) : null}
                {model.link ? (
                  <ActionLink
                    href={model.link.href}
                    label={model.link.label}
                    quiet={inPlayground}
                  />
                ) : null}
              </div>
            </div>

            <ContentsRail sections={sections} />

            <div className="gr-model-sections">
              <section className="gr-model-section" id="good-for">
                <h2 className="gr-model-section-title">
                  What it&rsquo;s good for
                </h2>
                <div className="gr-model-good">
                  {model.goodFor.map((item) => (
                    <div className="gr-model-good-row" key={item.title}>
                      <span aria-hidden className="gr-model-good-art">
                        <GoodForGlyph name={item.glyph} />
                      </span>
                      <div>
                        <h3 className="gr-heading">{item.title}</h3>
                        <p className="gr-body gr-muted">{item.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {model.notes ? (
                <section className="gr-model-section" id="notes">
                  <h2 className="gr-model-section-title">Notes</h2>
                  <div className="gr-model-notes">
                    {model.notes.map((note) => (
                      <div className="gr-model-note" key={note.title}>
                        <h3 className="gr-heading">{note.title}</h3>
                        <p className="gr-body gr-muted">
                          <InlineLinks text={note.body} />
                        </p>
                        <a className="gr-model-note-source" href={note.href}>
                          <span className="gr-label">
                            Read more
                            <span className="gr-visually-hidden">
                              {" "}
                              about “{note.title}”
                            </span>
                          </span>
                          <Arrow />
                        </a>
                      </div>
                    ))}
                  </div>
                  {model.link ? (
                    <div className="gr-model-cta gr-model-cta--inline">
                      <ActionLink
                        href={model.link.href}
                        label={model.link.label}
                      />
                    </div>
                  ) : null}
                </section>
              ) : null}

              <section className="gr-model-section" id="pricing">
                <h2 className="gr-model-section-title">Pricing</h2>
                <PriceTable rows={priceRows} />
              </section>

              <section className="gr-model-section" id="getting-started">
                <h2 className="gr-model-section-title">Getting started</h2>
                <p className="gr-body gr-model-section-lede">
                  {model.gettingStarted.lede}
                </p>
                <div className="gr-model-cta gr-model-cta--inline">
                  <ActionLink
                    href={model.gettingStarted.docsHref}
                    label={model.gettingStarted.docsLabel}
                  />
                </div>
                <div className="gr-model-snippets">
                  <SnippetTabs snippets={snippets} />
                </div>
              </section>

              {model.hardware ? (
                <section className="gr-model-section" id="hardware">
                  <h2 className="gr-model-section-title">Hardware</h2>
                  <p className="gr-body gr-model-section-lede">
                    {model.hardware.summary}
                  </p>
                  <dl className="gr-model-specs gr-model-spec-table">
                    {model.hardware.setup.map((row) => (
                      <div className="gr-model-spec" key={row.label}>
                        <dt className="gr-label">{row.label}</dt>
                        <dd className="gr-body">{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {model.hardware.notes?.map((paragraph) => (
                    <p className="gr-body gr-model-notes-body" key={paragraph}>
                      <InlineLinks text={paragraph} />
                    </p>
                  ))}
                </section>
              ) : null}

              {model.license ? (
                <section className="gr-model-section" id="license">
                  <h2 className="gr-model-section-title">License</h2>
                  {model.license.map((paragraph) => (
                    <p className="gr-body gr-model-notes-body" key={paragraph}>
                      {paragraph}
                    </p>
                  ))}
                </section>
              ) : null}
            </div>
          </div>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>
    </Substrate>
  );
};
