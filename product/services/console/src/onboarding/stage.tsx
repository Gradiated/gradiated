import { Logo as PostHogLogo } from "@posthog/brand/logo";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { PixelArrow } from "@/onboarding/pixel-arrow";
import { PixelIcon } from "@/onboarding/pixel-icon";
import StickerPeel from "@/onboarding/sticker-peel/StickerPeel";
import { cn } from "@/lib/utils";

/* The onboarding screens are designed dark first, with a light option.
   The choice is kept per browser and shared by every stage screen. */
export type StageTheme = "dark" | "light";

const THEME_KEY = "gradiated:stage-theme";
const themeListeners = new Set<() => void>();

const readTheme = (): StageTheme =>
  window.localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

export const setStageTheme = (theme: StageTheme) => {
  window.localStorage.setItem(THEME_KEY, theme);
  themeListeners.forEach((listener) => listener());
};

export const useStageTheme = () =>
  useSyncExternalStore(
    (onChange) => {
      themeListeners.add(onChange);
      return () => themeListeners.delete(onChange);
    },
    readTheme,
    () => "dark" as StageTheme,
  );

export const WEBSITE_URL =
  (import.meta.env.VITE_WEBSITE_URL as string | undefined) ||
  "https://gradiated.com";

/* The website nav's theme switch: one button, the sun in dark, the moon in
   light. */
const ThemeSwitch = () => {
  const dark = useStageTheme() === "dark";
  return (
    <button
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      className="stage-theme"
      onClick={() => setStageTheme(dark ? "light" : "dark")}
      type="button"
    >
      <PixelIcon name={dark ? "sun" : "moon"} />
    </button>
  );
};

/* The website rail's Back link: the arrow turned to point home. */
const HomeLink = () => (
  <a className="stage-back" href={WEBSITE_URL}>
    <PixelArrow />
    <span>Home</span>
  </a>
);

/* A full-screen, never-scrolling screen for sign-in and the first run. */
export const Stage = ({
  children,
  className,
  stickers = false,
  home = true,
  footer = true,
  overlay,
}: {
  children: ReactNode;
  className?: string;
  stickers?: boolean;
  /* The Back-home link and the footer bar, for signed-out screens. */
  home?: boolean;
  footer?: boolean;
  /* Over everything, the corners included: the intro video. */
  overlay?: ReactNode;
}) => {
  const theme = useStageTheme();
  return (
    <div className={cn("stage", className)} data-theme={theme}>
      {stickers ? <StickerStrip /> : null}
      <div className="stage-content">{children}</div>
      {footer ? <StageFooter /> : null}
      {home ? <HomeLink /> : null}
      <ThemeSwitch />
      {overlay}
    </div>
  );
};

/* The website's footer bar (FooterBar.tsx): ownership, the GMT clock and
   the copyright. */
const Clock = () => {
  const [time, setTime] = useState<string | null>(null);

  useEffect(() => {
    const format = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      second: "2-digit",
      timeZone: "UTC",
    });
    let timer: ReturnType<typeof setTimeout>;
    // To the next whole second, so the clock never visibly skips one.
    const tick = () => {
      setTime(format.format(new Date()));
      timer = setTimeout(tick, 1000 - (Date.now() % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, []);

  return (
    <p className="stage-footer-clock">
      Cambridge, <span>{time ?? "--:--:--"}</span> GMT
    </p>
  );
};

const StageFooter = () => (
  <footer className="stage-footer">
    <div className="stage-footer-ownership">
      <a
        aria-label="PostHog"
        href="https://posthog.com/"
        rel="noreferrer"
        target="_blank"
      >
        <PostHogLogo variant="mono" />
      </a>
      <p>Gradiated is a brand owned by PostHog.</p>
    </div>
    <Clock />
    <p className="stage-footer-legal">© 2026 PostHog Inc.</p>
  </footer>
);

/* The waitlist's stickers, spaced evenly across the bottom of the screen
   in this order; y is the sticker's centre above the bottom edge. Widths are for a 1440px screen and shrink with narrower ones. */
const STRIP = [
  { name: "moisturised", width: 120, rotate: -8, y: 235 },
  { name: "quality", width: 165, rotate: 7, y: 95 },
  { name: "hand", width: 125, rotate: 10, y: 275 },
  { name: "chippy", width: 105, rotate: -6, y: 80 },
  { name: "oval", width: 175, rotate: 5, y: 85 },
  { name: "g", width: 110, rotate: -11, y: 250 },
  { name: "wordmark", width: 280, rotate: 4, y: 95 },
  { name: "joules", width: 135, rotate: -7, y: 245 },
] as const;

const StickerStrip = () => {
  const layer = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );

  /* Placed once, at the size the screen opened at: after that the stickers
     are the visitor's to move. */
  useEffect(() => {
    const element = layer.current;
    if (element)
      setSize({ width: element.clientWidth, height: element.clientHeight });
  }, []);

  const scale = size ? Math.min(1, Math.max(0.6, size.width / 1440)) : 1;

  return (
    <div aria-hidden className="stage-stickers" ref={layer}>
      {size
        ? STRIP.map(({ name, width, rotate, y }, index) => (
            <StickerPeel
              imageSrc={`/brand/stickers/sticker-${name}.${name === "oval" ? "png" : "webp"}`}
              initialPosition={{
                left: ((index + 0.5) / STRIP.length) * size.width,
                top: size.height - y * scale,
              }}
              key={index}
              overhangX={0.4}
              rotate={rotate}
              width={Math.round(width * scale)}
            />
          ))
        : null}
    </div>
  );
};
