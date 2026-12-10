import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  Arrow,
  Band,
  CodeBlock,
  CodeWindow,
  Footer,
  ModelThumb,
  Module,
  Nav,
  Substrate,
  Tabs,
} from "../components/design";
import { GoodForGlyph } from "../components/design/GoodForGlyphs";
import { DocsToc } from "../components/docs/DocsPageNav";
import {
  CyberAccessRequestDialog,
  type CyberAccessModelTarget,
} from "../components/docs/CyberAccessRequestDialog";
import { listModels } from "../api/queries";
import type {
  ModelPageData,
  ModelSnippet,
  ModelSpec,
  ModelVitals,
  SizeLevel,
} from "../models";
import { SIZE_SCALE } from "../models";
import { WAITLIST_URL } from "../urls";
import { useRailBack } from "../components/design/RailShell";
import "../styles/index.css";

type PriceRow = {
  name: string;
  id: string;
  requiresApproval?: boolean;
  vitals: ModelVitals;
};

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
                <th scope="row">
                  <span>{row.name}</span>
                  {row.requiresApproval ? (
                    <span className="ml-2 inline-flex items-center rounded-full border border-line bg-[color-mix(in_srgb,var(--soft)_80%,transparent)] px-2 py-0.5 font-site-mono text-[9px] font-medium uppercase tracking-[0.06em] text-muted">
                      Approval required
                    </span>
                  ) : null}
                </th>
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
    <CodeWindow
      className="gr-model-snippet"
      copyText={active.code}
      label="Code sample language"
      onChange={setCurrent}
      tabs={snippets.map((snippet) => snippet.label)}
      value={current}
    >
      <CodeBlock
        code={active.code}
        copyable={false}
        language={active.language}
      />
    </CodeWindow>
  );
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
}: {
  href: string;
  label: string;
}): ReactElement => (
  <a className="gr-model-cta-link" href={href}>
    <span>{label}</span>
    <Arrow />
  </a>
);

/** Hyphenated words stay whole, so a lede never breaks after "open-". */
const keepHyphenated = (text: string): ReactNode[] =>
  text.split(/(\S+-\S+)/).map((part, index) =>
    index % 2 ? (
      <span className="gr-model-nowrap" key={part}>
        {part}
      </span>
    ) : (
      part
    ),
  );

export const ModelDetailPage = ({
  model,
}: {
  model: ModelPageData;
}): ReactElement => {
  useRailBack({ href: "/models/", label: "Models" });

  const articleRef = useRef<HTMLDivElement>(null);
  const ownTab = model.tabLabel ?? model.name;
  const [tab, setTab] = useState(ownTab);
  const [requestModel, setRequestModel] =
    useState<CyberAccessModelTarget | null>(null);
  const variant = model.variants?.find((entry) => entry.label === tab);
  const id = variant?.id ?? model.id;
  const displayName =
    variant?.name ?? `${model.name}${variant ? ` ${variant.label}` : ""}`;
  const link = variant?.link ?? model.link;

  const priceRows = useMemo<PriceRow[]>(
    () => [
      { name: model.name, id: model.id, vitals: model.vitals },
      ...(model.variants ?? []).map((entry) => ({
        name: entry.name ?? `${model.name} ${entry.label}`,
        id: entry.id,
        requiresApproval: entry.requiresApproval,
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

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <div className="gr-job-top gr-paper-top gr-model-top">
            <header className="gr-model-intro">
              <h1 className="gr-model-name">{variant?.name ?? model.name}</h1>
              <p className="gr-job-summary gr-model-lede">
                {keepHyphenated(variant?.oneLiner ?? model.oneLiner)}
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
            </header>

            <aside className="gr-model-side">
              <div className="gr-model-art">
                <ModelThumb
                  color={model.menuColor}
                  gradiated={model.gradiated}
                  icon={model.icon}
                  name={model.name}
                  thumbnail={model.thumbnail}
                />
              </div>
              <SpecSheet size={model.size} specs={model.specs} />
              {inPlayground || link ? (
                <div className="gr-model-actions">
                  {variant?.requiresApproval ? (
                    <button
                      className="gr-button gr-button--main gr-model-btn"
                      onClick={() => setRequestModel({ id, name: displayName })}
                      type="button"
                    >
                      Request access
                      <Arrow />
                    </button>
                  ) : inPlayground ? (
                    <a
                      className="gr-button gr-button--main gr-model-btn"
                      href={WAITLIST_URL}
                    >
                      Join Waitlist
                      <Arrow />
                    </a>
                  ) : null}
                  {link ? (
                    <a
                      aria-label={`${link.label} (opens in a new tab)`}
                      className="gr-button gr-button--white gr-model-btn"
                      href={link.href}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {link.label}
                      <Arrow />
                    </a>
                  ) : null}
                </div>
              ) : null}
            </aside>
          </div>

          <div className="gr-paper-layout">
            <div className="gr-model-sections" ref={articleRef}>
              <section className="gr-model-section">
                <h2 className="gr-model-section-title" id="good-for">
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
                <section className="gr-model-section">
                  <h2 className="gr-model-section-title" id="notes">
                    Notes
                  </h2>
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
                </section>
              ) : null}

              <section className="gr-model-section">
                <h2 className="gr-model-section-title" id="pricing">
                  Pricing
                </h2>
                <PriceTable rows={priceRows} />
              </section>

              <section className="gr-model-section">
                <h2 className="gr-model-section-title" id="getting-started">
                  Getting started
                </h2>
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
                <section className="gr-model-section">
                  <h2 className="gr-model-section-title" id="hardware">
                    Hardware
                  </h2>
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
                <section className="gr-model-section">
                  <h2 className="gr-model-section-title" id="license">
                    License
                  </h2>
                  {model.license.map((paragraph) => (
                    <p className="gr-body gr-model-notes-body" key={paragraph}>
                      {paragraph}
                    </p>
                  ))}
                </section>
              ) : null}
            </div>

            <aside className="gr-paper-toc">
              <DocsToc article={articleRef} fold={false} path={model.slug} />
            </aside>
          </div>
        </Module>
      </Band>

      <Band>
        <Footer index={1} />
      </Band>

      <CyberAccessRequestDialog
        model={requestModel}
        onClose={() => setRequestModel(null)}
      />
    </Substrate>
  );
};
