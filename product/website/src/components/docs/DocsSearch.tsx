import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import MiniSearch from "minisearch";
import type { MatchInfo, SearchResult } from "minisearch";
import { useNavigate } from "react-router-dom";
import { PixelIcon } from "../design/PixelIcon";

type Entry = {
  group: string;
  path: string;
  title: string;
  heading?: string;
  text: string;
};

type IndexedEntry = Entry & { id: number };

type SearchHit = {
  entry: Entry;
  terms: string[];
};

const MAX_RESULTS = 12;

let indexRequest: Promise<Entry[]> | null = null;

/* Written by prerender; fetched once, the first time anyone opens search. */
const loadIndex = (): Promise<Entry[]> => {
  indexRequest ??= fetch("/docs/search.json")
    .then((response) => {
      if (!response.ok) throw new Error(`search index: ${response.status}`);
      return response.json() as Promise<{ entries: Entry[] }>;
    })
    .then((index) => index.entries)
    .catch((error: unknown) => {
      indexRequest = null;
      throw error;
    });
  return indexRequest;
};

const splitNonAlnum = (text: string): string[] =>
  text.split(/[^a-zA-Z0-9]+/).filter(Boolean);

const splitCamelParts = (chunk: string): string[] =>
  chunk
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(" ")
    .filter(Boolean);

/* Index both whole identifiers (so vLLM/LoRA/SGLang match whole) and their
   camelCase / snake_case / kebab-case / path parts. */
const tokenizeDocument = (text: string): string[] => {
  const tokens: string[] = [];
  for (const chunk of splitNonAlnum(text)) {
    const lower = chunk.toLowerCase();
    tokens.push(lower);
    const parts = splitCamelParts(chunk);
    if (parts.length > 1) {
      for (const part of parts) {
        const lowerPart = part.toLowerCase();
        if (lowerPart !== lower) tokens.push(lowerPart);
      }
    }
  }
  return tokens;
};

const tokenizeQuery = (text: string): string[] => {
  const tokens: string[] = [];
  for (const chunk of splitNonAlnum(text)) {
    if (/^[a-z]{2,}[A-Z]/.test(chunk)) {
      for (const part of splitCamelParts(chunk)) {
        tokens.push(part.toLowerCase());
      }
    } else {
      tokens.push(chunk.toLowerCase());
    }
  }
  return tokens;
};

const normalizePhrase = (text: string): string => tokenizeQuery(text).join(" ");

/* Edit distance 1 for words >= 4 chars, 2 for >= 7 chars; disabled on short
   acronyms like rl, sft, kl to avoid noisy matches. */
const fuzzyTolerance = (term: string): number | false => {
  if (term.length >= 7) return 2;
  if (term.length >= 4) return 1;
  return false;
};

const indexCache = new WeakMap<Entry[], MiniSearch<IndexedEntry>>();

const getIndex = (entries: Entry[]): MiniSearch<IndexedEntry> => {
  const cached = indexCache.get(entries);
  if (cached) return cached;

  const index = new MiniSearch<IndexedEntry>({
    idField: "id",
    fields: ["heading", "title", "text"],
    tokenize: tokenizeDocument,
    processTerm: (term) => term.toLowerCase(),
    searchOptions: {
      tokenize: tokenizeQuery,
      processTerm: (term) => term.toLowerCase(),
      boost: { heading: 6, title: 3, text: 1 },
      combineWith: "AND",
      prefix: true,
    },
  });
  index.addAll(entries.map((entry, id) => ({ ...entry, id })));
  indexCache.set(entries, index);
  return index;
};

const fieldHits = (match: MatchInfo, field: string): number => {
  let hits = 0;
  for (const fields of Object.values(match)) {
    if (fields.includes(field)) hits += 1;
  }
  return hits;
};

const fieldTier = (
  entry: Entry,
  result: SearchResult,
  tokenCount: number,
  queryPhrase: string,
): number => {
  const headingNorm = entry.heading ? normalizePhrase(entry.heading) : "";
  const headingHits = fieldHits(result.match, "heading");
  if (headingNorm) {
    if (headingNorm === queryPhrase) return 8;
    if (headingNorm.startsWith(queryPhrase)) return 7;
    if (headingNorm.includes(queryPhrase) || headingHits >= tokenCount)
      return 6;
    if (headingHits > 0) return 5;
  }

  const titleNorm = normalizePhrase(entry.title);
  const titleHits = fieldHits(result.match, "title");
  if (titleNorm) {
    if (titleNorm === queryPhrase || titleNorm.startsWith(queryPhrase))
      return 4;
    if (titleNorm.includes(queryPhrase) || titleHits >= tokenCount) return 3;
    if (titleHits > 0) return 2;
  }

  if (tokenCount > 1 && normalizePhrase(entry.text).includes(queryPhrase))
    return 1;
  return 0;
};

const rankPass = (
  entries: Entry[],
  results: SearchResult[],
  queryTokens: string[],
  queryPhrase: string,
  rawQuery: string,
): SearchHit[] =>
  results
    .flatMap((result) => {
      const entry = entries[result.id as number];
      if (!entry) return [];
      const matchedTerms = new Set(result.terms);
      const exactTokens = queryTokens.every((token) => matchedTerms.has(token))
        ? 1
        : 0;
      const literalMatch =
        rawQuery.length > 0 &&
        ((entry.heading ?? "").toLowerCase().includes(rawQuery) ||
          entry.title.toLowerCase().includes(rawQuery) ||
          entry.text.toLowerCase().includes(rawQuery))
          ? 1
          : 0;
      return [
        {
          entry,
          terms: result.terms,
          tier: fieldTier(entry, result, queryTokens.length, queryPhrase),
          exactTokens,
          literalMatch,
          pageRoot: entry.heading ? 0 : 1,
          score: result.score,
        },
      ];
    })
    .sort(
      (a, b) =>
        b.tier - a.tier ||
        b.exactTokens - a.exactTokens ||
        b.literalMatch - a.literalMatch ||
        b.pageRoot - a.pageRoot ||
        b.score - a.score,
    )
    .map(({ entry, terms }) => ({ entry, terms }));

const searchHits = (entries: Entry[], query: string): SearchHit[] => {
  const queryTokens = tokenizeQuery(query);
  if (!queryTokens.length || !entries.length) return [];

  const index = getIndex(entries);
  const queryPhrase = queryTokens.join(" ");
  const rawQuery = query.trim().toLowerCase();

  /* Pass 1: exact and prefix matches always rank strictly above fuzzy hits. */
  const exactResults = index.search(query, { fuzzy: false });
  const ranked = rankPass(
    entries,
    exactResults,
    queryTokens,
    queryPhrase,
    rawQuery,
  );

  if (
    ranked.length < MAX_RESULTS &&
    queryTokens.some((token) => fuzzyTolerance(token) !== false)
  ) {
    const seen = new Set(exactResults.map((result) => result.id));
    const fuzzyResults = index
      .search(query, { fuzzy: fuzzyTolerance })
      .filter((result) => !seen.has(result.id));
    ranked.push(
      ...rankPass(entries, fuzzyResults, queryTokens, queryPhrase, rawQuery),
    );
  }

  return ranked.slice(0, MAX_RESULTS);
};

export const searchEntries = (entries: Entry[], query: string): Entry[] =>
  searchHits(entries, query).map(({ entry }) => entry);

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const buildSnippet = (
  text: string,
  terms: string[],
): Array<{ text: string; match: boolean }> => {
  const uniqueTerms = [
    ...new Set(terms.map((term) => term.toLowerCase()).filter(Boolean)),
  ].sort((a, b) => b.length - a.length);

  const lower = text.toLowerCase();
  const positions = uniqueTerms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0);
  const at = positions.length ? Math.min(...positions) : 0;
  const start = Math.max(0, at - 40);
  const slice = `${start ? "…" : ""}${text.slice(start, start + 160)}${text.length > start + 160 ? "…" : ""}`;

  if (!uniqueTerms.length) return [{ text: slice, match: false }];

  const pattern = new RegExp(
    `(${uniqueTerms.map(escapeRegex).join("|")})`,
    "gi",
  );
  return slice
    .split(pattern)
    .map((part, index) => ({ text: part, match: index % 2 === 1 }))
    .filter((part) => part.text.length > 0);
};

/* The text around the first term that matched, with matches marked. */
const Snippet = ({ text, terms }: { text: string; terms: string[] }) => (
  <>
    {buildSnippet(text, terms).map((part, index) =>
      part.match ? (
        <mark key={index}>{part.text}</mark>
      ) : (
        <Fragment key={index}>{part.text}</Fragment>
      ),
    )}
  </>
);

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** The docs search, without a surface: the index, the query, the ranked
    results, keyboard movement and opening a result. The desktop dialog and
    the phone's bottom bar each draw it their own way. */
export const useDocsSearch = (onGo?: () => void) => {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const listId = useId();

  /* The index is fetched the first time anyone searches, not with the page. */
  const load = () => {
    loadIndex()
      .then((loaded) => {
        setEntries(loaded);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  };

  const results = useMemo(
    () => (entries ? searchHits(entries, query) : []),
    [entries, query],
  );

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const go = (entry: Entry | undefined) => {
    if (!entry) return;
    onGo?.();
    setQuery("");
    navigate(entry.path);
    const hash = entry.path.split("#")[1];
    window.setTimeout(() => {
      if (hash) document.getElementById(hash)?.scrollIntoView();
      else window.scrollTo({ top: 0 });
    }, 0);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) =>
        results.length ? (current + step + results.length) % results.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(results[active]?.entry);
    }
  };

  /* The input's half of the combobox. */
  const inputProps = {
    "aria-activedescendant": results[active]
      ? `${listId}-${active}`
      : undefined,
    "aria-autocomplete": "list" as const,
    "aria-controls": listId,
    "aria-expanded": results.length > 0,
    autoComplete: "off",
    onChange: (event: { target: { value: string } }) =>
      setQuery(event.target.value),
    onKeyDown,
    role: "combobox",
    spellCheck: false,
    type: "search",
    value: query,
  };

  return {
    active,
    entries,
    failed,
    go,
    inputProps,
    listId,
    load,
    query,
    results,
    setActive,
    setQuery,
  };
};

export type DocsSearchState = ReturnType<typeof useDocsSearch>;

/** The ranked results and a status line under them. */
export const DocsSearchResults = ({
  hint = "↑↓ to move, Enter to open, Esc to close",
  search,
}: {
  /** Shown under results; a phone has no arrow keys to mention. */
  hint?: string;
  search: DocsSearchState;
}): ReactElement => {
  const { active, entries, failed, go, listId, query, results, setActive } =
    search;
  const hasQuery = query.trim().length > 0;

  return (
    <>
      <ul className="gr-doc-search-results" id={listId} role="listbox">
        {results.map(({ entry, terms }, index) => (
          <li
            aria-selected={index === active}
            id={`${listId}-${index}`}
            key={entry.path}
            onClick={() => go(entry)}
            onMouseMove={() => setActive(index)}
            role="option"
          >
            <span className="gr-doc-search-where">
              {entry.group} · {entry.title}
            </span>
            <span className="gr-doc-search-heading">
              {entry.heading ?? entry.title}
            </span>
            {entry.text ? (
              <span className="gr-doc-search-text">
                <Snippet text={entry.text} terms={terms} />
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="gr-doc-search-status">
        {failed
          ? "Search isn't available right now."
          : !entries
            ? "Loading…"
            : hasQuery && !results.length
              ? `Nothing matches "${query}".`
              : hasQuery
                ? hint
                : `${entries.length} sections, endpoints and error codes`}
      </p>
    </>
  );
};

export const DocsSearch = (): ReactElement => {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const search = useDocsSearch(() => dialog.current?.close());

  const open = () => {
    if (!dialog.current?.open) dialog.current?.showModal();
    input.current?.select();
    search.load();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut =
        (event.key === "k" && (event.metaKey || event.ctrlKey)) ||
        (event.key === "/" && !isTyping(event.target));
      if (!shortcut) return;

      event.preventDefault();
      open();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // `open` reads only refs and a stable loader, so the first one stays valid.
  }, []);

  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label="Search the docs"
        aria-keyshortcuts="Control+K Meta+K /"
        className="gr-doc-search-open"
        onClick={open}
        type="button"
      >
        <SearchIcon />
        <span>Search</span>
        <kbd>/</kbd>
      </button>

      <dialog
        aria-label="Search the docs"
        className="gr-doc-search"
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close();
        }}
        ref={dialog}
      >
        <div className="gr-doc-search-panel">
          <input
            {...search.inputProps}
            className="gr-doc-search-input"
            placeholder="Search the docs: recipes, endpoints, error codes…"
            ref={input}
          />
          <DocsSearchResults search={search} />
        </div>
      </dialog>
    </>
  );
};

/* The pixel magnifier: the site's icons are pixel icons. */
export const SearchIcon = (): ReactElement => (
  <PixelIcon name="magnifying-glass" />
);
