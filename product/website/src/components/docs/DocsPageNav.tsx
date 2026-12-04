import { useEffect, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Arrow } from "../design/icons";

export type Heading = { id: string; text: string; level: 2 | 3 };

const headingText = (element: HTMLElement): string => {
  const copy = element.cloneNode(true) as HTMLElement;

  copy
    .querySelectorAll(".gr-doc-step-number, .gr-doc-anchor")
    .forEach((child) => child.remove());

  return (copy.textContent ?? "").replace(/#$/, "").trim();
};

const readHeadings = (root: HTMLElement): Heading[] =>
  Array.from(root.querySelectorAll<HTMLElement>("h2[id], h3[id]")).map(
    (element) => ({
      id: element.id,
      text: headingText(element),
      level: element.tagName === "H2" ? 2 : 3,
    }),
  );

/* The headings on the page and which one the reader is in. */
export const useHeadings = (
  article: RefObject<HTMLElement | null>,
  path: string,
): { headings: Heading[]; current: string | null } => {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const root = article.current;
    if (!root) return;

    setHeadings(readHeadings(root));
    /* A heading is reached where a jump to it lands: the page's scroll
       padding plus the heading's own scroll margin, read rather than
       assumed. A fixed line above that landing left a clicked heading short
       of it, so the mark stayed on the one before until the next click. */
    const padding =
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) ||
      0;
    const landing = (element: HTMLElement) =>
      padding + (parseFloat(getComputedStyle(element).scrollMarginTop) || 0);

    const update = () => {
      const elements = Array.from(
        root.querySelectorAll<HTMLElement>("h2[id], h3[id]"),
      );
      let active: string | null = null;
      for (const element of elements) {
        // A pixel of slack for the fractional scroll a jump can end on.
        if (element.getBoundingClientRect().top <= landing(element) + 1) {
          active = element.id;
        } else break;
      }

      /* At the foot of the page the last headings can't scroll up to the
         landing line. There a jumped-to heading that is on screen wins. */
      const atEnd =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      const target = decodeURIComponent(window.location.hash.slice(1));
      if (atEnd && target) {
        const jumped = elements.find((element) => element.id === target);
        const top = jumped?.getBoundingClientRect().top;
        if (top !== undefined && top >= 0 && top < window.innerHeight)
          active = target;
      }
      setCurrent(active);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("hashchange", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("hashchange", update);
    };
  }, [article, path]);

  return { headings, current };
};

export const TocList = ({
  headings,
  current,
}: {
  headings: Heading[];
  current: string | null;
}): ReactElement => (
  <ol className="gr-doc-toc-list">
    {headings.map((heading) => (
      <li data-level={heading.level} key={heading.id}>
        <a
          aria-current={heading.id === current ? "location" : undefined}
          href={`#${heading.id}`}
        >
          {heading.text}
        </a>
      </li>
    ))}
  </ol>
);

/** "On this page": a sticky column on wide screens, a fold under the lede
    elsewhere. Both are filled in after hydration. Where the phone's bottom
    bar carries the contents, the fold is left out (`fold={false}`). */
export const DocsToc = ({
  article,
  fold = true,
  path,
}: {
  article: RefObject<HTMLElement | null>;
  fold?: boolean;
  path: string;
}): ReactElement | null => {
  const { headings, current } = useHeadings(article, path);
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = article.current;
    if (!root || !fold) return;

    const after =
      root.querySelector(".gr-doc-lead") ?? root.querySelector("h1");
    if (!after) return;

    const element = document.createElement("div");
    element.className = "gr-doc-toc-inline";
    after.after(element);
    setSlot(element);
    return () => {
      element.remove();
      setSlot(null);
    };
  }, [article, fold, path]);

  if (headings.length < 3) return null;

  return (
    <>
      <nav aria-label="On this page" className="gr-doc-toc">
        <p className="gr-doc-toc-title">On this page</p>
        <TocList current={current} headings={headings} />
      </nav>
      {slot
        ? createPortal(
            <details className="gr-doc-toc-fold">
              <summary>On this page</summary>
              <TocList
                current={current}
                headings={headings.filter((heading) => heading.level === 2)}
              />
            </details>,
            slot,
          )
        : null}
    </>
  );
};

/** Previous and next, in the order of the docs navigation: always previous
    on the left and next on the right, with the site's arrow. It is the one
    place a page names its neighbours — a page's own "what next" block drops
    any link that repeats one (DocsNext). */
export const DocsPager = ({
  previous,
  next,
}: {
  previous?: { href: string; label: string };
  next?: { href: string; label: string };
}): ReactElement | null => {
  if (!previous && !next) return null;

  return (
    <nav aria-label="Previous and next page" className="gr-doc-pager">
      {previous ? (
        <Link rel="prev" to={previous.href}>
          <small>Previous</small>
          <span>
            <Arrow />
            {previous.label}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link data-next="true" rel="next" to={next.href}>
          <small>Next</small>
          <span>
            {next.label}
            <Arrow />
          </span>
        </Link>
      ) : null}
    </nav>
  );
};
