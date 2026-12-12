import type { StoryArt } from "./components/design";

/* Real artwork, delivered in the two crops the layout uses (4:5 portrait
   and the lead/pair landscape). Pieces without an entry keep their generated
   wafer cover — the generated covers stay as the fallback, not a competitor. */
export const NOTE_ART: Record<string, StoryArt> = {
  "/library/2026-11-finding-the-bottleneck/": {
    tall: "/brand/library/cheaper-isnt-enough.png",
  },
  "/library/gemma-inference-engine/": {
    tall: "/brand/library/carat.webp",
  },
  "/library/our-thesis/": {
    tall: "/brand/library/thesis.webp",
  },
  "/library/2026-10-starting-on-hard-mode/": {
    tall: "/brand/library/hard-mode.webp",
  },
  "/library/0-to-1-weeks-at-gradiated/": {
    tall: "/brand/library/zero-to-one.webp",
  },
  "/library/kimi-k-3-point-1-pro/": {
    tall: "/brand/library/kimi-k31-pro.jpg",
  },
  "/library/inkling-2-mini/": {
    tall: "/brand/library/inkling-2-mini.jpg",
  },
  "/library/qwen-4-35b/": {
    tall: "/brand/library/qwen4-35b.jpg",
  },
};

/* The Library flyout's picks. Chosen, not derived: the nav is on every page,
   and the article registry carries every piece's full text for its reading
   time — too much to load for two cards. tests/library-art.test.ts holds the
   titles and blurbs to the articles' own front matter. Pick pieces with an
   entry in NOTE_ART; a flyout of generated placeholders undersells the
   Library. */
export const FEATURED_WRITING: readonly {
  href: string;
  title: string;
  blurb?: string;
}[] = [
  {
    href: "/library/2026-11-finding-the-bottleneck/",
    title: "November 2026: Cheaper isn’t enough",
  },
  {
    href: "/library/inkling-2-mini/",
    title: "Inkling 2 Mini",
    blurb: "Why care about looped transformers?",
  },
];
