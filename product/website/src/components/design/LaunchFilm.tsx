import { useEffect, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import { Arrow } from "./icons";
import "./LaunchFilm.css";

/**
 * The first screen of a launch piece: a film, then the text.
 *
 * The film is pinned underneath the page, and the piece (`cover`) is a sheet
 * that slides up over it. The film plays once, then the page scrolls so the
 * sheet covers it, and it keeps looping for anyone who scrolls back. The
 * hand-over only happens if the reader is still watching: once they have
 * scrolled on themselves, the page is theirs and nothing moves it.
 *
 * With reduced motion it neither plays nor scrolls. The poster (the film's
 * last frame) stands in, and the arrow is the way down.
 */
export const LaunchFilm = ({
  src,
  poster,
  cover,
}: {
  src: string;
  poster?: string;
  cover: RefObject<HTMLElement | null>;
}): ReactElement => {
  const video = useRef<HTMLVideoElement>(null);

  /* How much of the film is still showing: 1 at the top, 0 once covered. */
  const showing = () => {
    const sheet = cover.current;
    if (!sheet) return 1;
    return Math.max(
      0,
      Math.min(1, sheet.getBoundingClientRect().top / window.innerHeight),
    );
  };

  const toText = () => {
    const sheet = cover.current;
    if (sheet)
      window.scrollTo({
        top: window.scrollY + sheet.getBoundingClientRect().top,
        behavior: "smooth",
      });
  };

  useEffect(() => {
    const film = video.current;
    if (!film) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (still.matches) return;
    film.play().catch(() => undefined);

    /* Covered, it pauses, so the loop costs nothing while the piece is
       being read. */
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (showing() > 0) film.play().catch(() => undefined);
        else film.pause();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    const ended = () => {
      film.loop = true;
      film.play().catch(() => undefined);
      // Still watching = most of the film still uncovered.
      if (showing() > 0.6) toText();
    };
    film.addEventListener("ended", ended, { once: true });

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      film.removeEventListener("ended", ended);
    };
  }, []);

  return (
    <section className="gr-film">
      <video
        aria-hidden
        className="gr-film-video"
        muted
        playsInline
        poster={poster}
        preload="auto"
        ref={video}
        src={src}
      />
      <button
        aria-label="Skip to the article"
        className="gr-film-cue"
        onClick={toText}
        type="button"
      >
        <Arrow />
      </button>
    </section>
  );
};
