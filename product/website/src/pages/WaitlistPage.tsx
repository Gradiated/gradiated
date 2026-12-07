import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { ReactElement } from "react";
import { Band, Footer, Module, Nav, Substrate } from "../components/design";
import StickerPeel from "../components/sticker-peel/StickerPeel";
import { WaitlistForm } from "../components/WaitlistButton";
import "../components/waitlist.css";
import "../styles/index.css";

const STICKERS = {
  beside: [
    { name: "hand", width: 130, rotate: 10, x: 216, y: 49 },
    { name: "joules", width: 130, rotate: 9, x: 380, y: 143 },
    { name: "moisturised", width: 115, rotate: -8, x: 49, y: 169 },
    { name: "g", width: 110, rotate: -12, x: 212, y: 197 },
    { name: "quality", width: 160, rotate: 7, x: 422, y: 313 },
    { name: "wordmark", width: 300, rotate: -5, x: 137, y: 336 },
  ],
  column: [
    { name: "wordmark", width: 220, rotate: -6, x: 0, y: -380 },
    { name: "g", width: 110, rotate: -10, x: -50, y: -240 },
    { name: "joules", width: 140, rotate: 8, x: 40, y: -95 },
    { name: "quality", width: 150, rotate: -5, x: -20, y: 55 },
    { name: "moisturised", width: 115, rotate: 7, x: 40, y: 210 },
    { name: "hand", width: 120, rotate: -8, x: -30, y: 355 },
  ],
  edge: [
    { name: "wordmark", width: 220, rotate: -6, x: 60, y: -380 },
    { name: "g", width: 110, rotate: -10, x: 10, y: -240 },
    { name: "joules", width: 140, rotate: 8, x: 90, y: -95 },
    { name: "quality", width: 150, rotate: -5, x: 40, y: 55 },
    { name: "moisturised", width: 115, rotate: 7, x: 90, y: 210 },
    { name: "hand", width: 120, rotate: -8, x: 30, y: 355 },
  ],
  below: [
    { name: "wordmark", width: 200, rotate: -5, x: 0, y: -115 },
    { name: "g", width: 78, rotate: -10, x: -100, y: -5 },
    { name: "hand", width: 84, rotate: 9, x: -8, y: 5 },
    { name: "quality", width: 100, rotate: 6, x: 92, y: -10 },
    { name: "joules", width: 100, rotate: -6, x: -55, y: 110 },
    { name: "moisturised", width: 80, rotate: 8, x: 60, y: 115 },
  ],
} as const;

type Layout = keyof typeof STICKERS;

/* The width each cluster was arranged in; narrower homes shrink it to fit. */
const DESIGN_WIDTH: Partial<Record<Layout, number>> = {
  beside: 520,
  below: 320,
};

/* Measured from the home's top-left corner rather than its centre. */
const FROM_CORNER: Layout[] = ["beside"];

const QUERIES: [Layout, string][] = [
  ["below", "(max-width: 43.75rem)"],
  ["edge", "(max-width: 60rem)"],
  ["column", "(max-width: 75rem)"],
];

const useStickerLayout = (): Layout =>
  useSyncExternalStore(
    (onChange) => {
      const lists = QUERIES.map(([, query]) => window.matchMedia(query));
      lists.forEach((list) => list.addEventListener("change", onChange));
      return () =>
        lists.forEach((list) => list.removeEventListener("change", onChange));
    },
    () =>
      QUERIES.find(([, query]) => window.matchMedia(query).matches)?.[0] ??
      "beside",
    () => "beside",
  );

type Origin = {
  layer: HTMLElement;
  left: number;
  top: number;
  scale: number;
};

/* Offsets ignore the entrance transforms that getBoundingClientRect would see. */
const originIn = (
  home: HTMLElement,
  layer: HTMLElement,
  layout: Layout,
): Origin => {
  const design = DESIGN_WIDTH[layout];
  const scale = design ? Math.min(1, home.offsetWidth / design) : 1;
  const corner = FROM_CORNER.includes(layout);
  let left = corner ? 0 : home.offsetWidth / 2;
  let top = corner ? 0 : home.offsetHeight / 2;
  let node: HTMLElement | null = home;

  while (node && node !== layer) {
    left += node.offsetLeft;
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }

  return { layer, left, top, scale };
};

/* The stickers live in a layer over the whole page sheet, so only the
   window's edges stop or clip them; the home box only marks where they start. */
const Stickers = (): ReactElement => {
  const layout = useStickerLayout();
  const home = useRef<HTMLDivElement>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);

  useEffect(() => {
    const element = home.current;
    if (!element) return;

    const layer =
      element.closest<HTMLElement>(".gr-rail-sheet") ?? document.body;
    setOrigin(originIn(element, layer, layout));
  }, [layout]);

  return (
    <div aria-hidden className="gr-waitlist-stickers" ref={home}>
      {origin
        ? createPortal(
            <div aria-hidden className="gr-waitlist-sticker-layer">
              {STICKERS[layout].map(({ name, width, rotate, x, y }) => (
                <StickerPeel
                  imageSrc={`/brand/waitlist/sticker-${name}.webp`}
                  initialPosition={{
                    left: origin.left + x * origin.scale,
                    top: origin.top + y * origin.scale,
                  }}
                  key={`${layout}-${name}`}
                  overhangX={0.4}
                  rotate={rotate}
                  width={Math.round(width * origin.scale)}
                />
              ))}
            </div>,
            origin.layer,
          )
        : null}
    </div>
  );
};

export const WaitlistPage = (): ReactElement => (
  <Substrate>
    <Nav />

    <Band>
      <Module className="gr-module--top gr-waitlist-screen" index={0}>
        <div className="gr-waitlist-page">
          <header className="gr-waitlist-page-head">
            <h1 className="gr-masthead-title">
              <span className="gr-waitlist-phrase">Post-training tools</span>{" "}
              <span className="gr-waitlist-phrase">for everyone</span>
            </h1>
            <p className="gr-body gr-muted">
              We&rsquo;re building the post-training tool stack that will help
              teams better manage their inference and token usage. All our tools
              will always be open source with managed cloud options. We&rsquo;re
              eager to help you figure out your organization&rsquo;s AI
              strategy.
            </p>
          </header>

          <Stickers />

          <div className="gr-waitlist-page-form">
            <WaitlistForm autoFocus={false} />
          </div>
        </div>
      </Module>
    </Band>

    <Band>
      <Footer index={1} />
    </Band>
  </Substrate>
);
