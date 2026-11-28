import { useEffect, useState } from "react";
import type { RefObject } from "react";

export const usePrefersReducedMotion = (): boolean => {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  return reduced;
};

/** Scroll to the element with this id, and again once the page has settled
    after hydration (the rail, the contents, widgets that mount late), unless
    the reader has started moving. */
export const useLandOn = (id: string | null): void => {
  useEffect(() => {
    if (!id) return;

    let moved = false;
    const onIntent = () => {
      moved = true;
    };
    const intents = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    intents.forEach((type) => window.addEventListener(type, onIntent));

    const land = () => {
      if (!moved) document.getElementById(id)?.scrollIntoView();
    };
    const frame = window.requestAnimationFrame(land);
    const later = window.setTimeout(land, 1000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(later);
      intents.forEach((type) => window.removeEventListener(type, onIntent));
    };
  }, [id]);
};

/** True once the element comes within a screen of the viewport. */
export const useNearViewport = (ref: RefObject<Element | null>): boolean => {
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNear(true);
      },
      { rootMargin: "100% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near]);

  return near;
};
