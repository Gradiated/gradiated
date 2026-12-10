import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactElement, ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Arrow } from "./icons";
import { ModelThumb } from "./ModelThumb";
import { FEATURED_WRITING as WRITING_PICKS, NOTE_ART } from "../../library-art";
import { models } from "../../models";
import { paperMeta } from "../../papers/meta";
import type { PaperMeta } from "../../papers/meta";
import type { PaperCategory } from "../../papers/types";
import { PixelIcon } from "./PixelIcon";
import { GRAD_REPO_URL, isLoginUrl, LOGIN_URL } from "../../urls";
import { applyTheme, readStoredTheme, storeTheme } from "../../theme";
import type { ThemeId } from "../../theme";
import "../../styles/railshell.css";

/* The two-layer rail nav, as the site shell.
 *
 * LAYER 1, the base: a full-viewport ink surface. Its left edge carries
 * what is always visible — the vertical wordmark, the nav, the CTA. Its
 * body carries each panel section's reveal.
 *
 * LAYER 2, the content: the routed page, on a sheet floating above the
 * base. Hovering a panel-bearing nav item slides the sheet aside and
 * the base shows through. Narrow screens: the base collapses to a strip
 * on the LEFT — wordmark on top, a 2-bar menu below — and opening the
 * menu slides the sheet aside with the same gesture.
 *
 * Ported from the /home-experiment lab. The traps it carries: a reveal
 * taller than the viewport scrolls internally (stretching the base
 * shifts the nav under the cursor and oscillates); the sheet's
 * transitions live in ONE declaration; only panel items slide the
 * sheet.
 */

const BOOKING_URL = "https://cal.com/team/gradiated/chat-with-gradiated";

/* -- doc mode ---------------------------------------------------------------
   The rail's second state: a doc-style page (handbook, docs) registers
   its contents and the rail transforms — the wordmark slides out left,
   the glyph + a back arrow take the top, the page's TOC fills the body.
   One rail, two states; the page never draws its own sidebar. */

export type RailDocGroup = {
  heading?: string;
  items: readonly {
    href: string;
    label: string;
    ariaLabel?: string;
    /** An indented child of the item above it (a journey subsection). */
    sub?: boolean;
    /** A small square before the label: a person's photo, their initials,
     *  or an icon. The team's contents use it; it replaces the chip. */
    thumb?: { icon?: ReactNode; src?: string; text?: string };
  }[];
};

export type RailDocNav = {
  title: string;
  /** The current page's href, for the active state. */
  current?: string;
  groups: readonly RailDocGroup[];
  backHref?: string;
};

const RailDocContext = createContext<(nav: RailDocNav | null) => void>(
  () => {},
);

/* -- back control -----------------------------------------------------------
   A page that sits one level under an index (a note, a job listing)
   registers where "back" goes; the rail draws the arrow above the
   wordmark — on every device — and the page draws nothing above its
   content, so every page's content starts at the same height. */

export type RailBack = { href: string; label: string };

const RailBackContext = createContext<(back: RailBack | null) => void>(
  () => {},
);

/* Fades a scrolling column at its foot while there is more below (its scrollbar is hidden). */
export const fadeWhileMore = (nav: HTMLElement | null) => {
  if (!nav) return;
  const update = () => {
    const more = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 1;
    if (more) nav.dataset.overflow = "";
    else delete nav.dataset.overflow;
  };
  update();
  nav.addEventListener("scroll", update, { passive: true });
  const sized = new ResizeObserver(update);
  sized.observe(nav);
  return () => {
    nav.removeEventListener("scroll", update);
    sized.disconnect();
  };
};

export const useRailBack = (back: RailBack): void => {
  const register = useContext(RailBackContext);
  useEffect(() => {
    register(back);
    return () => register(null);
  }, [register, back.href, back.label]);
};

/** Register the page's contents with the rail for as long as the page
 *  is mounted. Pass module-level `groups` (or memoize) — identity
 *  churn re-renders the rail. */
export const useRailDocNav = (nav: RailDocNav): void => {
  const register = useContext(RailDocContext);
  useEffect(() => {
    register(nav);
    return () => register(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, nav.title, nav.current, nav.groups]);
};

type Card = {
  title: string;
  blurb: string;
  href: string;
  image?: string;
  video?: string;
  zoom?: number;
  rate?: number;
  framed?: boolean;
  art?: string;
  ink?: string;
};

type Model = {
  name: string;
  color: string;
  href: string;
  icon?: string;
  /** One of our own models: the Gradiated mark instead of an icon. */
  gradiated?: boolean;
  thumbnail?: string;
};

/* Every model with a page, in the models page's order. */
const RAIL_MODELS: readonly Model[] = models.map((model) => ({
  name: model.name,
  color: model.menuColor,
  href: `/models/${model.slug}/`,
  icon: model.icon,
  gradiated: model.gradiated,
  thumbnail: model.thumbnail,
}));

type Paper = {
  name: string;
  href: string;
  /** Short enough to set in the tile itself. */
  mark: string;
  color: string;
  /** What the name stands for, under it. */
  expanded: string;
};

/* A paper's tile takes its family's colour, from the models' palette, so the
   two lists read as one system. */
const PAPER_COLORS: Record<PaperCategory, string> = {
  "Reinforcement Learning": "#b8b2f5",
  Distillation: "#9fd8b4",
};

const toPaper = (meta: PaperMeta): Paper => ({
  name: meta.shortTitle,
  href: `/papers/${meta.slug}/`,
  mark: meta.shortTitle.replace(/[^A-Za-z0-9]/g, "").slice(0, 4),
  color: PAPER_COLORS[meta.category],
  expanded: meta.expandedName,
});

/* The papers that run as a managed recipe: the ones a reader can try in the
   product straight away, rather than by writing a training loop. */
const RUNNABLE_PAPERS: readonly Paper[] = paperMeta
  .filter((meta) => meta.computeTier === "1× GPU · Managed CLI")
  .map(toPaper);

const FEATURED_PAPERS: readonly Paper[] = ["grpo", "dapo", "gkd", "minillm"]
  .map((slug) => paperMeta.find((meta) => meta.slug === slug))
  .filter((meta): meta is PaperMeta => meta !== undefined)
  .map(toPaper);

/* Two, because a third would start a second row of tall cards. */
const FEATURED_WRITING: readonly Card[] = WRITING_PICKS.slice(0, 2).map(
  (pick) => ({
    title: pick.title,
    blurb: pick.blurb ?? "",
    href: pick.href,
    image: NOTE_ART[pick.href]?.tall,
  }),
);

type Section = {
  id: string;
  label: string;
  href: string;
  /* Only panel-bearing items slide the sheet. */
  panel?: boolean;
  title?: string;
  cards?: readonly Card[];
  /* A card with its list beside it: the product, then what it runs. */
  rows?: readonly { card: Card; list: RailList }[];
  /* A section label over the cards. */
  cardsLabel?: string;
  /* A link under the cards, to the section's own page. */
  cardsMore?: string;
  /* A list under the cards, past a rule. */
  list?: RailList;
};

type RailList = {
  /** A section label over the list. */
  label: string;
  href: string;
  /** The link under the list, to the rest of it. */
  more: string;
  models?: readonly Model[];
  papers?: readonly Paper[];
};

const SECTIONS: readonly Section[] = [
  {
    id: "product",
    label: "Product",
    href: "/inference/",
    panel: true,
    rows: [
      {
        card: {
          title: "Training",
          blurb: "Automatic fine-tuning from your production traces.",
          href: "/training/",
          image: "/brand/nav/training.webp",
        },
        list: {
          label: "Methods",
          href: "/papers/",
          more: "More papers",
          papers: RUNNABLE_PAPERS,
        },
      },
      {
        card: {
          title: "Inference",
          blurb: "Open-model inference priced on latency.",
          href: "/inference/",
          image: "/brand/nav/inference.webp",
        },
        list: {
          label: "Models",
          href: "/models/",
          more: "More models",
          models: RAIL_MODELS.slice(0, 3),
        },
      },
    ],
  },
  {
    id: "library",
    label: "Library",
    href: "/library/",
    panel: true,
    cardsLabel: "Latest",
    cardsMore: "Read more",
    cards: FEATURED_WRITING,
    list: {
      label: "Papers",
      href: "/papers/",
      more: "More papers",
      papers: FEATURED_PAPERS,
    },
  },
  {
    id: "company",
    label: "Company",
    href: "/about/",
    panel: true,
    cards: [
      {
        title: "Careers",
        blurb: "Come make AI use less energy.",
        href: "/careers/",
        image: "/brand/nav/careers.webp",
      },
      {
        title: "Handbook",
        blurb: "How we operate, and why.",
        href: "/handbook/",
        image: "/brand/nav/handbook.webp",
      },
      {
        title: "About",
        blurb: "AI research lab in Cambridge, UK.",
        href: "/about/",
        image: "/brand/nav/about.webp",
      },
      {
        title: "Thesis",
        blurb: "Why we exist, and what we believe.",
        href: "/library/our-thesis/",
        image: "/brand/nav/thesis.webp",
      },
    ],
  },
  {
    id: "docs",
    label: "Docs",
    href: "/docs/training/",
  },
];

/* Light / dark, in the rail. Storage is read after mount (the stored
   value is unknowable on the server), and a choice lands on EVERY
   .gr-root — the shell's and the page's — the moment it is made. The
   shell owns the state: the rail and the phone strip each draw a
   toggle, and both must agree across a breakpoint change. */
const useRailTheme = (): [ThemeId, (next: ThemeId) => void] => {
  const [theme, setTheme] = useState<ThemeId>("taupe");
  useEffect(() => {
    /* Substrate applies the stored theme to the PAGE root on mount; the
       shell's root (sheet ground, overscroll) needs it too, or a dark
       page sits on a light sheet after navigation. */
    const stored = readStoredTheme();
    setTheme(stored);
    document
      .querySelectorAll<HTMLElement>(".gr-root")
      .forEach((root) => applyTheme(root, stored));
  }, []);
  const choose = useCallback((next: ThemeId) => {
    setTheme(next);
    storeTheme(next);
    document
      .querySelectorAll<HTMLElement>(".gr-root")
      .forEach((root) => applyTheme(root, next));
  }, []);
  return [theme, choose];
};

const STRIP_KEY = "gr-strip";

/* Phones: the strip can be put away so the page takes the full width.
   Remembered per device, and read after mount like the theme. */
const useStripHidden = (): [boolean, (hidden: boolean) => void] => {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    try {
      setHidden(localStorage.getItem(STRIP_KEY) === "hidden");
    } catch {
      // Storage can be unavailable; the strip just starts shown.
    }
  }, []);

  const choose = useCallback((next: boolean) => {
    setHidden(next);
    try {
      if (next) localStorage.setItem(STRIP_KEY, "hidden");
      else localStorage.removeItem(STRIP_KEY);
    } catch {
      // Not remembered, but the choice still applies to this visit.
    }
  }, []);

  return [hidden, choose];
};

const RailThemeToggle = ({
  theme,
  onChoose,
}: {
  theme: ThemeId;
  onChoose: (next: ThemeId) => void;
}): ReactElement => {
  const dark = theme === "dark";
  return (
    <button
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="gr-rail-theme"
      onClick={() => onChoose(dark ? "taupe" : "dark")}
      type="button"
    >
      <PixelIcon name={dark ? "sun" : "moon"} />
    </button>
  );
};

const ModelTile = (model: Model): ReactElement => (
  <span className="gr-rail-model-tile">
    <ModelThumb {...model} />
  </span>
);

const RevealCard = ({
  card,
  headed = false,
}: {
  card: Card;
  /** In a row, the name heads the card instead of captioning it. One link
   *  either way, so the name and the poster answer the pointer together. */
  headed?: boolean;
}): ReactElement => {
  const name = (
    <span className="gr-rail-under-name">
      {card.title} <Arrow />
    </span>
  );
  const art = (
    <span
      className="gr-rail-under-art"
      data-framed={card.framed || undefined}
      style={
        (card.image || card.video) && !card.art
          ? undefined
          : { background: card.art, color: card.ink }
      }
    >
      {card.video ? (
        <video
          autoPlay
          loop
          muted
          playsInline
          poster={`/brand/nav/${card.video}-poster.jpg`}
          ref={(el) => {
            if (el && card.rate) el.playbackRate = card.rate;
          }}
          style={{
            transform: card.zoom ? `scale(${card.zoom})` : undefined,
            mixBlendMode: card.art ? "screen" : undefined,
          }}
        >
          <source src={`/brand/nav/${card.video}.webm`} type="video/webm" />
          <source src={`/brand/nav/${card.video}.mp4`} type="video/mp4" />
        </video>
      ) : (
        card.image && <img alt="" src={card.image} />
      )}
    </span>
  );
  const blurb = <span className="gr-rail-under-blurb">{card.blurb}</span>;

  return headed ? (
    <a className="gr-rail-under-card" data-headed href={card.href}>
      {name}
      <span className="gr-rail-under-card-body">
        {art}
        {blurb}
      </span>
    </a>
  ) : (
    <a className="gr-rail-under-card" href={card.href}>
      {art}
      {name}
      {blurb}
    </a>
  );
};

const RevealList = ({
  list,
  moreInHead = false,
}: {
  list: RailList;
  moreInHead?: boolean;
}): ReactElement => (
  <div className="gr-rail-list" data-more={moreInHead ? "head" : undefined}>
    <p className="gr-label gr-rail-list-label">{list.label}</p>
    <div className="gr-rail-models">
      {list.models?.map((model) => (
        <a className="gr-rail-model" href={model.href} key={model.href}>
          <ModelTile {...model} />
          <span className="gr-rail-model-name">
            <span className="gr-rail-model-text">{model.name}</span>
            <Arrow />
          </span>
        </a>
      ))}
      {list.papers?.map((paper) => (
        <a className="gr-rail-model" href={paper.href} key={paper.href}>
          <span
            className="gr-rail-model-tile gr-rail-paper-tile"
            style={{ background: paper.color }}
          >
            {paper.mark}
          </span>
          <span className="gr-rail-paper-text">
            <span className="gr-rail-model-name">
              <span className="gr-rail-model-text">{paper.name}</span>
              <Arrow />
            </span>
            <span className="gr-rail-paper-expanded">{paper.expanded}</span>
          </span>
        </a>
      ))}
    </div>
    <a className="gr-rail-list-more" href={list.href}>
      {list.more} <Arrow />
    </a>
  </div>
);

const SectionReveal = ({ section }: { section: Section }): ReactElement => (
  <>
    {section.title && <h2 className="gr-rail-under-title">{section.title}</h2>}
    {section.rows && (
      <div className="gr-rail-under-rows">
        {section.rows.map((row) => (
          <div className="gr-rail-under-row" key={row.card.href}>
            <RevealCard card={row.card} headed />
            <RevealList list={row.list} />
          </div>
        ))}
      </div>
    )}
    {section.cards && (
      <div
        className="gr-rail-list"
        data-more={section.cardsMore ? "head" : undefined}
      >
        {section.cardsLabel && (
          <p className="gr-label gr-rail-list-label">{section.cardsLabel}</p>
        )}
        <div className="gr-rail-under-cards">
          {section.cards.map((card) => (
            <RevealCard card={card} key={card.href} />
          ))}
        </div>
        {section.cardsMore && (
          <a className="gr-rail-list-more" href={section.href}>
            {section.cardsMore} <Arrow />
          </a>
        )}
      </div>
    )}
    {section.list && (
      <>
        <hr className="gr-rail-under-rule" />
        <RevealList list={section.list} moreInHead />
      </>
    )}
  </>
);

/* Matches the rail's exit in railshell.css. */
/* Leave before the slide ends: the page keeps playing it while the console
   loads, so the wait overlaps the motion instead of following it. */
const LEAVE_MS = 420;
const GIVE_BACK_MS = 15000;

export const RailShell = ({
  children,
}: {
  children: ReactNode;
}): ReactElement => {
  const [peek, setPeek] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  /* Product opens by default: the menu lands on the offer, not a list. */
  const [menuOpen, setMenuOpen] = useState<string | null>("product");
  const menuRef = useRef<HTMLDivElement>(null);
  /* The section a tap just opened. Opening one closes the one above it,
     and the panel keeps its scroll position, so without this the reader
     lands at the foot of what they opened. */
  const menuAnchor = useRef<string | null>(null);
  const openMenuSection = (id: string) => {
    menuAnchor.current = menuOpen === id ? null : id;
    setMenuOpen((open) => (open === id ? null : id));
  };

  /* Before paint, so the jump never shows: the opened section's heading
     goes to the top of the panel, under its padding. */
  useLayoutEffect(() => {
    const id = menuAnchor.current;
    const panel = menuRef.current;
    menuAnchor.current = null;
    if (!id || id !== menuOpen || !panel) return;
    const item = panel.querySelector<HTMLElement>(`[data-menu-item="${id}"]`);
    if (!item) return;
    const pad = parseFloat(getComputedStyle(panel).paddingTop) || 0;
    panel.scrollTop +=
      item.getBoundingClientRect().top -
      panel.getBoundingClientRect().top -
      pad;
  }, [menuOpen]);
  /* The menu is always mounted (it is the base layer the sheet slides
     off), but its reveal carries the posters — those only load once the
     menu has actually been opened. */
  const [menuTouched, setMenuTouched] = useState(false);
  const [theme, chooseTheme] = useRailTheme();
  const [stripHidden, setStripHidden] = useStripHidden();
  const [signingIn, setSigningIn] = useState(false);
  const signInTimer = useRef<number | undefined>(undefined);
  const { key: locationKey } = useLocation();

  /* Moving to another page of the site calls a pending exit off. */
  useEffect(() => {
    if (signInTimer.current === undefined) return;
    window.clearTimeout(signInTimer.current);
    signInTimer.current = undefined;
    setSigningIn(false);
  }, [locationKey]);

  /* Into the console's sign-in: the rail grows across the screen and its
     contents slide out, then the browser goes on. */
  useEffect(() => {
    let leaving: HTMLAnchorElement | undefined;
    const leave = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;

      const link = (event.target as Element | null)?.closest("a[href]");
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        !isLoginUrl(link.href)
      )
        return;

      event.preventDefault();
      if (signInTimer.current !== undefined) return;

      setSigningIn(true);
      leaving = link;
      signInTimer.current = window.setTimeout(() => {
        window.location.assign(link.href);
        /* Still here long after (stopped, or the console never answered):
           give the page back rather than leave it blank. */
        signInTimer.current = window.setTimeout(cancel, GIVE_BACK_MS);
      }, LEAVE_MS);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && signInTimer.current !== undefined) cancel();
    };
    /* Going anywhere else first (Back, another link) calls the exit off;
       back from the console, the page is restored as it was left. */
    const cancel = () => {
      window.clearTimeout(signInTimer.current);
      signInTimer.current = undefined;
      setSigningIn(false);
      /* Back to the link that started it, once the shell takes focus again. */
      const link = leaving;
      leaving = undefined;
      if (link)
        requestAnimationFrame(() => {
          if (link.isConnected) link.focus({ preventScroll: true });
        });
    };
    const returned = (event: PageTransitionEvent) => {
      if (event.persisted) cancel();
    };

    document.addEventListener("click", leave);
    document.addEventListener("keydown", escape);
    window.addEventListener("pageshow", returned);
    window.addEventListener("popstate", cancel);

    return () => {
      cancel();
      document.removeEventListener("click", leave);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("pageshow", returned);
      window.removeEventListener("popstate", cancel);
    };
  }, []);
  const stripToggle = useRef<HTMLButtonElement>(null);
  const stripReveal = useRef<HTMLButtonElement>(null);
  const stripMoved = useRef(false);

  // Focus follows the control that just moved, but not on the first render.
  useEffect(() => {
    if (!stripMoved.current) return;

    (stripHidden ? stripReveal : stripToggle).current?.focus();
  }, [stripHidden]);

  const toggleStrip = (next: boolean) => {
    stripMoved.current = true;
    if (next) setMenu(false);
    setStripHidden(next);
  };
  /* `doc` drives the rail's geometry (width, wordmark, nav). `shown`
     is what the doc chrome renders — it outlives `doc` by one exit
     animation, so leaving doc mode plays a choreography instead of a
     hard unmount. */
  const [doc, setDoc] = useState<RailDocNav | null>(null);
  const [shown, setShown] = useState<RailDocNav | null>(null);
  const [back, setBack] = useState<RailBack | null>(null);
  const [leaving, setLeaving] = useState(false);
  const exitTimer = useRef<number | undefined>(undefined);

  const registerDoc = useCallback((next: RailDocNav | null) => {
    window.clearTimeout(exitTimer.current);
    if (next) {
      setDoc(next);
      setShown(next);
      setLeaving(false);
      /* On a phone the menu opens on the page's contents. */
      setMenuOpen("doc");
      return;
    }
    setDoc(null);
    setLeaving(true);
    exitTimer.current = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, 400);
  }, []);

  useEffect(() => () => window.clearTimeout(exitTimer.current), []);

  const active = SECTIONS.find((section) => section.id === peek) ?? null;

  return (
    <div
      className="gr-root gr-rail-root"
      data-doc={doc ? true : undefined}
      data-menu={menu || undefined}
      data-strip={stripHidden ? "hidden" : undefined}
      data-signing-in={signingIn || undefined}
      inert={signingIn || undefined}
      data-peek={peek ?? undefined}
    >
      {/* LAYER 1 — the base. Leaving it (entering the sheet) closes the
          peek; travelling nav -> cards keeps it open. */}
      <div className="gr-rail-base" onMouseLeave={() => setPeek(null)}>
        <aside className="gr-rail-rail">
          {/* Doc mode's back control: one link — the arrow AND the title. */}
          {shown && (
            <a
              className="gr-rail-dochead gr-rail-docback"
              data-leaving={leaving || undefined}
              href={shown.backHref ?? "/"}
            >
              <Arrow />
              <span className="gr-rail-doctitle">{shown.title}</span>
            </a>
          )}
          {back && !shown && (
            <a className="gr-rail-back" href={back.href}>
              <Arrow />
              <span>{back.label}</span>
            </a>
          )}
          <a className="gr-rail-wordmark" href="/">
            <img alt="Gradiated" src="/brand/wordmark-hx-white.svg" />
          </a>
          {shown && (
            <nav
              className="gr-rail-docnav"
              data-leaving={leaving || undefined}
              ref={fadeWhileMore}
            >
              {shown.groups.map((group, index) => (
                <div
                  className="gr-rail-docnav-group"
                  key={group.heading ?? index}
                >
                  {group.heading && (
                    <span className="gr-rail-docnav-title">
                      {group.heading}
                    </span>
                  )}
                  {group.items.map((item) =>
                    item.href.startsWith("#") ? (
                      /* In-page anchor — the journey pages navigate by
                         hash, not by route. */
                      <a
                        data-active={item.href === shown.current || undefined}
                        data-sub={item.sub || undefined}
                        href={item.href}
                        key={item.href}
                      >
                        {item.label}
                      </a>
                    ) : (
                      <Link
                        aria-label={item.ariaLabel}
                        data-active={item.href === shown.current || undefined}
                        data-sub={item.sub || undefined}
                        data-thumb={item.thumb ? true : undefined}
                        key={item.href}
                        to={item.href}
                      >
                        {item.thumb ? (
                          <span aria-hidden="true" className="gr-rail-thumb">
                            {item.thumb.src ? (
                              <img alt="" src={item.thumb.src} />
                            ) : (
                              (item.thumb.icon ?? item.thumb.text)
                            )}
                          </span>
                        ) : null}
                        {item.label}
                      </Link>
                    ),
                  )}
                </div>
              ))}
            </nav>
          )}
          <nav className="gr-rail-nav">
            {SECTIONS.map((section) => (
              <a
                className="gr-rail-link"
                data-hot={section.id === peek || undefined}
                href={section.href}
                key={section.id}
                onFocus={() => setPeek(section.panel ? section.id : null)}
                onMouseEnter={() => setPeek(section.panel ? section.id : null)}
              >
                {section.label}
              </a>
            ))}
            <a
              className="gr-rail-link"
              href={GRAD_REPO_URL}
              rel="noreferrer"
              target="_blank"
            >
              GitHub
            </a>
            <a className="gr-rail-link" href={LOGIN_URL}>
              Login
            </a>
          </nav>
          <RailThemeToggle onChoose={chooseTheme} theme={theme} />
          {/* Beside the content on tighter desktops, the label folds to the
              calendar icon so the rail can narrow (railshell.css). */}
          <a
            aria-label="Book a call"
            className="gr-rail-cta"
            href={BOOKING_URL}
            title="Book a call"
          >
            <PixelIcon className="gr-rail-cta-icon" name="calendar" />
            <span className="gr-rail-cta-label">Book a Call</span> <Arrow />
          </a>
        </aside>

        <div
          aria-hidden={!active}
          className="gr-rail-under"
          key={peek ?? "none"}
        >
          {active && <SectionReveal section={active} />}
        </div>
      </div>

      {/* LAYER 2 — the routed page, on the sheet. */}
      <main className="gr-rail-sheet" inert={menu}>
        <RailDocContext.Provider value={registerDoc}>
          <RailBackContext.Provider value={setBack}>
            {children}
          </RailBackContext.Provider>
        </RailDocContext.Provider>
      </main>

      {/* Narrow screens: the base becomes a strip on the LEFT. */}
      <div className="gr-rail-strip" inert={stripHidden}>
        <div className="gr-rail-strip-top">
          {shown ? (
            <a
              aria-label={`Back to ${shown.title}`}
              className="gr-rail-strip-back"
              href={shown.backHref ?? "/"}
            >
              <Arrow />
            </a>
          ) : back ? (
            <a
              aria-label={`Back to ${back.label}`}
              className="gr-rail-strip-back"
              href={back.href}
            >
              <Arrow />
            </a>
          ) : null}
          <a aria-label="Gradiated" className="gr-rail-strip-mark" href="/">
            <img alt="" src="/brand/wordmark-hx-white.svg" />
            {/* Short screens: the mark in place of the wordmark. */}
            <svg aria-hidden="true" viewBox="0 0 32 32">
              <path
                d="M31.7539 31.7539H0V0H31.7539V31.7539ZM6.70605 11.8359V20.9824H12.2314V25.4375H18.332L25.0469 18.7227V14.9004L20.8887 14.8945L16.1523 19.9023H12.2314V11.8359H25.0469V6.31445H12.2314L6.70605 11.8359Z"
                fill="currentColor"
              />
            </svg>
          </a>
        </div>
        <div className="gr-rail-strip-bottom">
          <button
            aria-label="Hide the side bar"
            className="gr-rail-strip-hide"
            onClick={() => toggleStrip(true)}
            ref={stripToggle}
            type="button"
          >
            <PixelIcon name="sidebar-simple" />
          </button>
          <a
            aria-label="GitHub"
            className="gr-rail-strip-icon"
            href={GRAD_REPO_URL}
            rel="noreferrer"
            target="_blank"
          >
            <PixelIcon name="github" />
          </a>
          <RailThemeToggle onChoose={chooseTheme} theme={theme} />
          <button
            aria-expanded={menu}
            aria-label={menu ? "Close menu" : "Open menu"}
            className="gr-rail-burger"
            onClick={() => {
              setMenuTouched(true);
              setMenu((open) => !open);
            }}
            type="button"
          >
            <PixelIcon name={menu ? "x" : "list"} />
          </button>
        </div>
      </div>
      {stripHidden && (
        <button
          aria-label="Show the side bar"
          className="gr-rail-strip-reveal"
          onClick={() => toggleStrip(false)}
          ref={stripReveal}
          type="button"
        >
          <PixelIcon name="caret-double-right" />
        </button>
      )}
      <div className="gr-rail-menu" inert={!menu} ref={menuRef}>
        <nav>
          {shown && (
            <div className="gr-rail-menu-item" data-menu-item="doc">
              <div className="gr-rail-menu-section">
                <button
                  aria-expanded={menuOpen === "doc"}
                  onClick={() => openMenuSection("doc")}
                  type="button"
                >
                  {shown.title} <Arrow />
                </button>
                {menuOpen === "doc" && (
                  <div className="gr-rail-menu-reveal gr-rail-menu-doc">
                    {shown.groups.map((group, index) => (
                      <div
                        className="gr-rail-menu-doc-group"
                        key={group.heading ?? index}
                      >
                        {group.heading && (
                          <span className="gr-rail-menu-doc-title">
                            {group.heading}
                          </span>
                        )}
                        {group.items.map((item) => (
                          <Link
                            data-active={
                              item.href === shown.current || undefined
                            }
                            data-sub={item.sub || undefined}
                            key={item.href}
                            onClick={() => setMenu(false)}
                            to={item.href}
                          >
                            {item.thumb ? (
                              <span
                                aria-hidden="true"
                                className="gr-rail-thumb"
                              >
                                {item.thumb.src ? (
                                  <img alt="" src={item.thumb.src} />
                                ) : (
                                  (item.thumb.icon ?? item.thumb.text)
                                )}
                              </span>
                            ) : null}
                            {item.label}
                          </Link>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {SECTIONS.map((section, index) => (
            <div
              className="gr-rail-menu-item"
              data-menu-item={section.id}
              key={section.id}
            >
              {(index > 0 || shown) && <hr className="gr-rail-menu-rule" />}
              {section.panel ? (
                <div className="gr-rail-menu-section">
                  <button
                    aria-expanded={menuOpen === section.id}
                    onClick={() => openMenuSection(section.id)}
                    type="button"
                  >
                    {section.label} <Arrow />
                  </button>
                  {menuTouched && menuOpen === section.id && (
                    <div className="gr-rail-menu-reveal">
                      <SectionReveal section={section} />
                    </div>
                  )}
                </div>
              ) : (
                <a href={section.href} onClick={() => setMenu(false)}>
                  {section.label}
                </a>
              )}
            </div>
          ))}
          <div className="gr-rail-menu-item">
            <hr className="gr-rail-menu-rule" />
            <a href={GRAD_REPO_URL} rel="noreferrer" target="_blank">
              GitHub
            </a>
          </div>
          <div className="gr-rail-menu-item">
            <hr className="gr-rail-menu-rule" />
            <a href={LOGIN_URL}>Login</a>
          </div>
          <a className="gr-rail-menu-cta" href={BOOKING_URL}>
            Book a Call
          </a>
        </nav>
      </div>
    </div>
  );
};
