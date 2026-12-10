import {
  Children,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import {
  Band,
  CodeWindow,
  CodeWindowPills,
  Footer,
  InCodeWindow,
  Module,
  Nav,
  SectionNavigation,
  Substrate,
  Tabs,
} from "../components/design";
import type { SectionNavigationGroup } from "../components/design";
import { PixelIcon } from "../components/design/PixelIcon";
import { useRailDocNav } from "../components/design/RailShell";
import { DocsApiKeyAction } from "../components/docs/InteractiveQuickstart";
import { DocsModelCatalog } from "../components/docs/DocsModelCatalog";
import {
  DocsBottomBar,
  useCompactDocs,
} from "../components/docs/DocsBottomBar";
import { DocsPager, DocsToc } from "../components/docs/DocsPageNav";
import { DocsSearch } from "../components/docs/DocsSearch";
import { useCopyPage } from "../components/docs/useCopyPage";
import type { CopyMode } from "../components/docs/useCopyPage";
import { DocsStep, DocsSteps } from "../components/docs/DocsSteps";
import { DocsSessionProvider } from "../components/docs/DocsSession";
import {
  DocsLanguageProvider,
  indexForLanguage,
  languageOfLabel,
  useDocsLanguage,
} from "../components/docs/DocsLanguage";
import { DocsApiReference } from "../components/docs/training/ApiReference";
import { DocsChangelog } from "../components/docs/training/Changelog";
import { DocsErrorCodes } from "../components/docs/training/ErrorCodes";
import {
  DocsCallout,
  DocsCostEstimator,
  DocsDatumAnatomy,
  DocsDecisionExamples,
  DocsPipelineSchematic,
  DocsRecipeFinder,
  DocsRouterFrontier,
  DocsRunLifecycle,
  DocsRunReplay,
  DocsTerminal,
  DocsTokenMask,
} from "../components/docs/DocsTrainingInteractive";
import {
  documents,
  legacyPaths,
  markdownPathFor,
  navigation,
} from "./DocsPage";
import "../styles/index.css";

/**
 * The documentation, in the design system.
 *
 * Almost nothing here overrides an element. The MDX renders plain h1/p/ul/a/
 * code, and `.gr-doc` styles those directly — an override per element is how a
 * link ends up with no underline, because the day someone adds a new element
 * to a page nobody remembers to add a component for it. Two things do need a
 * wrapper: a code block, which carries a copy control, and a table, which has
 * to be able to scroll without the page scrolling with it.
 */

const getText = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return getText(node.props.children);
  }
  return "";
};

const LANGUAGE_NAMES: Record<string, string> = {
  bash: "Shell",
  sh: "Shell",
  shell: "Shell",
  console: "Shell",
  python: "Python",
  py: "Python",
  ts: "TypeScript",
  typescript: "TypeScript",
  js: "JavaScript",
  javascript: "JavaScript",
  go: "Go",
  rust: "Rust",
  json: "JSON",
  jsonl: "JSONL",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  http: "HTTP",
  sql: "SQL",
  dockerfile: "Dockerfile",
};

const codeLanguage = (children: ReactNode): string | null => {
  const child = Children.toArray(children)[0];
  if (!isValidElement<{ className?: string }>(child)) return null;

  return /language-([\w-]+)/.exec(child.props.className ?? "")?.[1] ?? null;
};

/** A sample and its copy control, as one object. */
const DocsPre = ({
  children,
  ...props
}: ComponentPropsWithoutRef<"pre"> & {
  "data-title"?: string;
}): ReactElement => {
  const inWindow = useContext(InCodeWindow);
  const language = codeLanguage(children);
  const title = props["data-title"];
  const pre = (
    <pre data-lang={language ?? undefined} tabIndex={0} {...props}>
      {children}
    </pre>
  );

  // Inside a tabbed window the window already has the bar and the Copy.
  if (inWindow) return pre;

  return (
    <CodeWindow
      caption={title || !language ? undefined : LANGUAGE_NAMES[language]}
      className="gr-doc-code"
      copyText={getText(children).trimEnd()}
      filename={title}
    >
      {pre}
    </CodeWindow>
  );
};

/* A table scrolls inside its own box. Letting the page scroll sideways for one
   wide table is how a docs page ends up with a horizontal scrollbar on every
   screen. */
const DocsTable = (props: ComponentPropsWithoutRef<"table">): ReactElement => (
  <div className="gr-doc-tablewrap" tabIndex={0}>
    <table {...props} />
  </div>
);

const DocsLead = ({ children }: { children: ReactNode }): ReactElement => (
  <div className="gr-doc-lead">{children}</div>
);

/* Drops links the pager below already shows. */
const DocsNext = ({
  children,
}: {
  children: ReactNode;
}): ReactElement | null => {
  const { pathname } = useLocation();
  const pager = [neighbour(pathname, -1), neighbour(pathname, 1)].map(
    (page) => page?.href,
  );
  const links = Children.toArray(children).filter(
    (child) =>
      !(
        isValidElement<{ href?: string }>(child) &&
        pager.includes(child.props.href)
      ),
  );
  if (!links.some(isValidElement)) return null;

  return (
    <nav aria-label="Related pages" className="gr-doc-next">
      {links}
    </nav>
  );
};

/* The tab controls are rewritten rather than reused: the shared ones carry
   their Tailwind look inline, including a dark shell built from the legacy
   `--code-bg`, and their "flatten the inner block" rules hook onto the old
   code component's data attribute. The logic is small; the styling is the
   whole point. */

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const DocsHeading = ({
  as: Tag,
  children,
  ...props
}: ComponentPropsWithoutRef<"h2"> & { as: "h2" | "h3" }): ReactElement => {
  const id = props.id ?? slugify(getText(children));
  return (
    <Tag
      {...props}
      className={`gr-doc-heading ${props.className ?? ""}`}
      id={id || undefined}
    >
      {children}
      {id ? (
        <a
          aria-label={`Link to ${getText(children)}`}
          className="gr-doc-anchor"
          href={`#${id}`}
        >
          #
        </a>
      ) : null}
    </Tag>
  );
};

const DocsH2 = (props: ComponentPropsWithoutRef<"h2">): ReactElement => (
  <DocsHeading {...props} as="h2" />
);

const DocsH3 = (props: ComponentPropsWithoutRef<"h3">): ReactElement => (
  <DocsHeading {...props} as="h3" />
);

const DocsLink = (props: ComponentPropsWithoutRef<"a">): ReactElement =>
  /^https?:\/\//.test(props.href ?? "") ? (
    <a {...props} rel="noreferrer" target="_blank" />
  ) : (
    <a {...props} />
  );

type Labelled = { children: ReactNode; label: string };

export const DocsCodeTab = ({ children }: Labelled): ReactElement => (
  <>{children}</>
);

export const DocsCodeVariant = ({ children }: Labelled): ReactElement => (
  <>{children}</>
);

const useTabs = (children: ReactNode, syncLanguage = false) => {
  const items = Children.toArray(children).filter(
    (child): child is ReactElement<Labelled> => isValidElement<Labelled>(child),
  );
  const { language, setLanguage } = useDocsLanguage();
  const [localSelected, setLocalSelected] = useState<number | null>(null);
  const labels = items.map((item) => item.props.label);
  const isLanguageGroup =
    syncLanguage && labels.some((label) => languageOfLabel(label) !== null);
  const synced = isLanguageGroup ? indexForLanguage(labels, language) : -1;

  /* A tab the reader picked in this group wins until the page-wide
     language changes again. */
  const selected = localSelected ?? (synced >= 0 ? synced : 0);
  const groupLanguage = isLanguageGroup ? language : null;
  useEffect(() => setLocalSelected(null), [groupLanguage]);

  const setSelected = (index: number, anchor?: Element | null) => {
    const chosen = languageOfLabel(labels[index] ?? "");
    if (isLanguageGroup && chosen) {
      setLanguage(chosen, anchor);
      setLocalSelected(null);
      return;
    }
    setLocalSelected(index);
  };

  return { items, selected, setSelected };
};

/* A tab group goes into one window only when every tab is a single sample
   (or a set of request formats that each are). A tab that also holds prose,
   or two samples, keeps its tabs above and each sample in its own window. */
const isSample = (node: ReactNode): boolean => {
  const items = Children.toArray(node).filter(
    (child) => !(typeof child === "string" && child.trim() === ""),
  );
  const only = items[0];
  if (items.length !== 1 || !isValidElement<Labelled>(only)) return false;
  if (only.type === DocsPre) return true;
  if (only.type !== DocsCodeVariants) return false;
  return Children.toArray(only.props.children).every(
    (variant) =>
      isValidElement<Labelled>(variant) && isSample(variant.props.children),
  );
};

/** Language tabs: in the bar of the sample's window when they can be. */
export const DocsCodeTabs = ({
  action,
  children,
}: {
  action?: ReactNode;
  children: ReactNode;
}): ReactElement => {
  const { items, selected, setSelected } = useTabs(children, true);
  const labels = items.map((item) => item.props.label);
  const active = items[selected] ?? items[0];
  const choose = (label: string, target?: HTMLElement) =>
    setSelected(labels.indexOf(label), target);

  if (items.every((item) => isSample(item.props.children))) {
    return (
      <CodeWindow
        action={action}
        className="gr-doc-tabs"
        label="Code examples"
        onChange={choose}
        tabs={labels}
        value={labels[selected]}
      >
        {active?.props.children}
      </CodeWindow>
    );
  }

  return (
    <div className="gr-doc-tabs">
      <div className="gr-doc-tabs-head">
        <Tabs
          label="Code examples"
          onChange={choose}
          options={labels}
          quiet
          value={labels[selected]}
        />
        {action ? <div className="gr-doc-tabs-action">{action}</div> : null}
      </div>
      {active ? (
        <div aria-label={labels[selected]} role="tabpanel">
          {active.props.children}
        </div>
      ) : null}
    </div>
  );
};

/** Request formats: pills in the bar of the window the sample is in, or of
 *  a window of their own. */
export const DocsCodeVariants = ({
  children,
}: {
  children: ReactNode;
}): ReactElement => {
  const inWindow = useContext(InCodeWindow);
  const { items, selected, setSelected } = useTabs(children);
  const labels = items.map((item) => item.props.label);
  const active = items[selected] ?? items[0];
  const choose = (label: string) => setSelected(labels.indexOf(label));

  const choice = {
    label: "Request format",
    onChange: choose,
    options: labels,
    value: labels[selected],
  };

  if (inWindow) {
    return (
      <>
        <CodeWindowPills {...choice} slot={inWindow.slot} />
        {active?.props.children}
      </>
    );
  }

  return (
    <CodeWindow className="gr-doc-code" pills={choice}>
      {active?.props.children}
    </CodeWindow>
  );
};

const docsNavigation: SectionNavigationGroup[] = navigation.map((group) => ({
  heading: group.heading,
  items: group.items.map((item) => {
    const document = documents[item];
    const label =
      "sidebarLabel" in document ? document.sidebarLabel : document.title;
    const link = { href: document.path, label };

    if (label !== "Overview") return link;

    const topic = document.title === label ? group.heading : document.title;
    return { ...link, ariaLabel: `Overview of ${topic.toLowerCase()}` };
  }),
}));

/** Copies the page as Markdown, or as a ready-to-paste coding agent prompt. */
const PageActions = ({
  path,
  title,
}: {
  path: string;
  title: string;
}): ReactElement => {
  const [open, setOpen] = useState(false);
  const { copied, copy: copyPage } = useCopyPage(path, title);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const copy = (mode: CopyMode) => {
    setOpen(false);
    void copyPage(mode);
  };

  return (
    <div className="gr-doc-actions" ref={containerRef}>
      <button
        aria-controls={menuId}
        aria-expanded={open}
        aria-haspopup="menu"
        className="gr-doc-copypage"
        onClick={() => setOpen((prev) => !prev)}
        type="button"
      >
        <PixelIcon name={copied ? "check" : "copy"} />
        <span>
          {copied === "page"
            ? "Copied page"
            : copied === "prompt"
              ? "Copied prompt"
              : "Copy"}
        </span>
        <PixelIcon className="gr-doc-copypage-chevron" name="caret-down" />
      </button>

      {open ? (
        <div className="gr-doc-copy-menu" id={menuId} role="menu">
          <button
            className="gr-doc-copy-item"
            onClick={() => void copy("page")}
            role="menuitem"
            type="button"
          >
            <span className="gr-doc-copy-item-title">Copy page</span>
            <span className="gr-doc-copy-item-desc">Raw Markdown (.md)</span>
          </button>
          <button
            className="gr-doc-copy-item"
            onClick={() => void copy("prompt")}
            role="menuitem"
            type="button"
          >
            <span className="gr-doc-copy-item-title">Copy prompt</span>
            <span className="gr-doc-copy-item-desc">
              Ready-to-paste coding agent prompt
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

const order = navigation.flatMap((group) => group.items);

const neighbour = (path: string, step: 1 | -1) => {
  const index = order.findIndex((key) => documents[key].path === path);
  const key = index < 0 ? undefined : order[index + step];
  return key
    ? { href: documents[key].path, label: documents[key].title }
    : undefined;
};

const DocsBody = (): ReactElement => {
  const location = useLocation();
  const path = location.pathname;
  const article = useRef<HTMLElement>(null);

  /* The site rail carries the docs' contents — doc mode is a state of
     the ONE nav, so the page draws no sidebar of its own. */
  useRailDocNav({ title: "Docs", current: path, groups: docsNavigation });
  const compact = useCompactDocs();

  const redirect = legacyPaths[path];
  if (redirect) {
    return <Navigate replace to={redirect} />;
  }

  const entry = Object.entries(documents).find(
    ([, document]) => document.path === path,
  );
  if (!entry) return <Navigate replace to="/docs/" />;

  const [, document] = entry as [
    string,
    (typeof documents)["index"] & { wide?: boolean },
  ];
  const Content = document.Component;

  return (
    <Substrate>
      <Nav />

      <Band>
        <Module className="gr-module--top" index={0}>
          <div className="gr-doc">
            {/* Router links: an <a href> reloads the app. */}
            {compact ? (
              <DocsBottomBar
                article={article}
                current={document.path}
                groups={docsNavigation}
                path={document.path}
                title={document.title}
              />
            ) : null}

            <div
              className="gr-doc-layout"
              data-wide={document.wide ? "true" : undefined}
            >
              <aside className="gr-doc-aside">
                {compact ? null : (
                  <div className="gr-doc-actions-row">
                    <DocsSearch />
                    <PageActions path={document.path} title={document.title} />
                  </div>
                )}
                <DocsToc
                  article={article}
                  fold={!compact}
                  path={document.path}
                />
              </aside>
              <article className="gr-doc-main gr-prose" ref={article}>
                <Content
                  components={{
                    a: DocsLink,
                    h2: DocsH2,
                    h3: DocsH3,
                    pre: DocsPre,
                    table: DocsTable,
                    DocsApiKeyAction,
                    DocsApiReference,
                    DocsCallout,
                    DocsChangelog,
                    DocsCodeTab,
                    DocsCodeTabs,
                    DocsCodeVariant,
                    DocsCodeVariants,
                    DocsCostEstimator,
                    DocsDatumAnatomy,
                    DocsDecisionExamples,
                    DocsErrorCodes,
                    DocsLead,
                    DocsModelCatalog,
                    DocsNext,
                    DocsPipelineSchematic,
                    DocsRecipeFinder,
                    DocsRouterFrontier,
                    DocsRunLifecycle,
                    DocsRunReplay,
                    DocsStep,
                    DocsSteps,
                    DocsTerminal,
                    DocsTokenMask,
                  }}
                />
                <DocsPager
                  next={neighbour(document.path, 1)}
                  previous={neighbour(document.path, -1)}
                />
              </article>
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

export const DocsNextPage = (): ReactElement => (
  <DocsSessionProvider>
    <DocsLanguageProvider>
      <DocsBody />
    </DocsLanguageProvider>
  </DocsSessionProvider>
);
