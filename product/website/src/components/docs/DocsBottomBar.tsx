import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, ReactElement, RefObject } from "react";
import { Link } from "react-router-dom";
import type { SectionNavigationGroup } from "../design/SectionNavigation";
import { PixelIcon } from "../design/PixelIcon";
import { TocList, useHeadings } from "./DocsPageNav";
import { DocsSearchResults, SearchIcon, useDocsSearch } from "./DocsSearch";
import { useCopyPage } from "./useCopyPage";

/* Must match the side column's @media query in docs-training.css. */
const WIDE_QUERY = "(min-width: 60.0625rem)";

export const useCompactDocs = (): boolean => {
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const wide = window.matchMedia(WIDE_QUERY);
    const read = () => setCompact(!wide.matches);
    read();
    wide.addEventListener("change", read);
    return () => wide.removeEventListener("change", read);
  }, []);

  return compact;
};

const useFooterLift = (): number => {
  const [lift, setLift] = useState(0);
  const frame = useRef(0);

  useEffect(() => {
    const measure = () => {
      frame.current = 0;
      const footer = document.querySelector(".gr-footer");
      const top = footer?.getBoundingClientRect().top ?? window.innerHeight;
      setLift(Math.max(0, Math.round(window.innerHeight - top)));
    };
    const schedule = () => {
      if (frame.current === 0) frame.current = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(document.body);
    return () => {
      if (frame.current !== 0) cancelAnimationFrame(frame.current);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resize.disconnect();
    };
  }, []);

  return lift;
};

/* Measured only while searching: Safari's toolbar moves the same numbers
   during a scroll, which made the bar jump. */
const NO_KEYBOARD = { inset: 0, height: null } as const;

const useKeyboard = (
  active: boolean,
): { inset: number; height: number | null } => {
  const [state, setState] = useState<{ inset: number; height: number | null }>(
    NO_KEYBOARD,
  );

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) {
      setState(NO_KEYBOARD);
      return;
    }
    const read = () => {
      const inset = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - viewport.offsetTop),
      );
      const height = Math.round(viewport.height);
      setState((previous) =>
        previous.inset === inset && previous.height === height
          ? previous
          : { inset, height },
      );
    };
    read();
    viewport.addEventListener("resize", read);
    viewport.addEventListener("scroll", read);
    return () => {
      viewport.removeEventListener("resize", read);
      viewport.removeEventListener("scroll", read);
    };
  }, [active]);

  return state;
};

type Sheet = "docs" | "toc" | "copy" | "search";

const SHEET_LABEL: Record<Sheet, string> = {
  docs: "Docs",
  toc: "On this page",
  copy: "Copy",
  search: "Search results",
};

const COPY_CHOICES = [
  ["page", "Copy page", "Raw Markdown (.md)"],
  ["prompt", "Copy prompt", "Ready-to-paste coding agent prompt"],
] as const;

export const DocsBottomBar = ({
  article,
  current,
  groups,
  path,
  title,
}: {
  article: RefObject<HTMLElement | null>;
  current: string;
  groups: SectionNavigationGroup[];
  path: string;
  title: string;
}): ReactElement | null => {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { headings, current: reading } = useHeadings(article, path);
  const lift = useFooterLift();
  const { copied, copy } = useCopyPage(path, title);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = sheet === "search";
  const keyboard = useKeyboard(searching);

  const close = () => {
    setSheet(null);
    search.setQuery("");
    input.current?.blur();
  };
  const search = useDocsSearch(close);

  const toggle = (next: Sheet) =>
    setSheet((open) => (open === next ? null : next));

  /* iOS raises the keyboard only for a focus made inside the tap itself. */
  const startSearch = () => {
    input.current?.focus();
    search.load();
    setSheet("search");
  };

  /* A frame late: a browser does not follow a link that has left the page. */
  const closeAfterChoice = () => requestAnimationFrame(close);

  useEffect(() => setSheet(null), [path]);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `close` only sets state and blurs a ref.
  }, [sheet]);

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>("[aria-current]")
      ?.scrollIntoView({ block: "center" });
  }, [sheet]);

  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHost(
      document.querySelector<HTMLElement>(".gr-substrate-content") ??
        document.querySelector<HTMLElement>(".gr-root"),
    );
  }, []);

  if (!host) return null;

  const hasContents = headings.length >= 3;

  /* Portalled: the module animates `filter`, which would pin a fixed child
     to the module instead of the screen. */
  return createPortal(
    <div
      className="gr-doc-bar"
      data-searching={searching || undefined}
      style={
        {
          "--lift": `${Math.max(lift, keyboard.inset)}px`,
          "--screen": keyboard.height ? `${keyboard.height}px` : undefined,
        } as CSSProperties
      }
    >
      {sheet ? (
        <div aria-hidden className="gr-doc-bar-scrim" onClick={close} />
      ) : null}

      {sheet ? (
        <section
          aria-label={SHEET_LABEL[sheet]}
          className="gr-doc-sheet"
          key={sheet}
        >
          <span aria-hidden className="gr-doc-sheet-handle" />
          <div className="gr-doc-sheet-body" ref={list}>
            {sheet === "docs" ? (
              <nav aria-label="Docs" onClick={closeAfterChoice}>
                {groups.map((group, index) => (
                  <div className="gr-fab-group" key={group.heading ?? index}>
                    {group.heading ? (
                      <p className="gr-fab-heading gr-label">{group.heading}</p>
                    ) : null}
                    {group.items.map((item) => (
                      <Link
                        aria-current={
                          item.href === current ? "page" : undefined
                        }
                        aria-label={item.ariaLabel}
                        className="gr-fab-link"
                        key={item.href}
                        to={item.href}
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                ))}
              </nav>
            ) : null}
            {sheet === "toc" ? (
              <nav aria-label="On this page" onClick={closeAfterChoice}>
                <TocList current={reading} headings={headings} />
              </nav>
            ) : null}
            {sheet === "copy" ? (
              <div className="gr-doc-sheet-actions" role="menu">
                {COPY_CHOICES.map(([mode, label, detail]) => (
                  <button
                    className="gr-doc-copy-item"
                    key={mode}
                    onClick={() => {
                      close();
                      void copy(mode);
                    }}
                    role="menuitem"
                    type="button"
                  >
                    <span className="gr-doc-copy-item-title">{label}</span>
                    <span className="gr-doc-copy-item-desc">{detail}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {searching ? <DocsSearchResults hint="" search={search} /> : null}
          </div>
        </section>
      ) : null}

      <div className="gr-doc-bar-row">
        <div className="gr-doc-bar-tabs" inert={searching}>
          <button
            aria-expanded={sheet === "docs"}
            aria-label="Docs pages"
            className="gr-doc-bar-icon"
            onClick={() => toggle("docs")}
            type="button"
          >
            <PixelIcon name="list" />
          </button>
          {hasContents ? (
            <button
              aria-expanded={sheet === "toc"}
              className="gr-doc-bar-pill"
              onClick={() => toggle("toc")}
              type="button"
            >
              <span className="gr-doc-bar-pill-label">Contents</span>
            </button>
          ) : null}
          <button
            aria-expanded={sheet === "copy"}
            aria-haspopup="menu"
            className="gr-doc-bar-pill gr-doc-bar-copy"
            onClick={() => toggle("copy")}
            type="button"
          >
            <span className="gr-doc-bar-pill-label">
              {copied === "page"
                ? "Copied page"
                : copied === "prompt"
                  ? "Copied prompt"
                  : "Copy"}
            </span>
          </button>
          <button
            aria-label="Search the docs"
            className="gr-doc-bar-icon gr-doc-bar-search"
            onClick={startSearch}
            type="button"
          >
            <SearchIcon />
          </button>
        </div>

        <div aria-hidden={!searching} className="gr-doc-bar-field">
          <SearchIcon />
          <input
            {...search.inputProps}
            aria-label="Search the docs"
            className="gr-doc-bar-input"
            enterKeyHint="go"
            placeholder="Search the docs"
            ref={input}
            tabIndex={searching ? 0 : -1}
          />
          <button
            aria-label="Close search"
            className="gr-doc-bar-icon"
            onClick={close}
            tabIndex={searching ? 0 : -1}
            type="button"
          >
            <PixelIcon name="x" />
          </button>
        </div>
      </div>
    </div>,
    host,
  );
};
