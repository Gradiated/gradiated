import { useEffect, useRef, type RefObject } from "react";
import { drawOpening, specialistReveal } from "./openingFigures";
import references from "./script.references.json";

export const openingFrames: Readonly<Record<string, { description: string; still: number }>> = {
  "specialization-of-models": {
    description: "A small orange sun represents a frontier model.",
    still: 0,
  },
  "rocket-assembly": {
    description: "The orange model writes the ideal rocket equation, assembles four parts from the floor and launches the rocket.",
    still: 2.025,
  },
  riemann: {
    description: "Orange dots mark inputs on the vertical line at one half where zeta equals zero. A perspective trace winds around the line. Its sideways and depth offsets show the zeta output, and both vanish where the trace meets each orange dot.",
    still: 2.67,
  },
  "price-history": {
    description: "On a logarithmic chart, the cost of reaching an AI benchmark score falls faster than the historical price of DNA sequencing, computing, batteries or electricity.",
    still: 3.78,
  },
  "model-size": {
    description: "A logarithmic chart shows the smallest models in Stanford’s comparison to score above 60 percent on MMLU. The orange model shrinks as it follows the line from PaLM at 540 billion parameters in 2022, through LLaMA at 65 billion, Llama 2 at 34 billion and Mistral at 7 billion, to Phi-3-mini at 3.8 billion in 2024.",
    still: 4.84,
  },
  "price-projection": {
    description: "The chart holds on the last reported point, Phi-3-mini with 3.8 billion parameters in 2024.",
    still: 5.80,
  },
  specialists: {
    description: "The sun splits into four smaller, differently coloured models, each for a different job.",
    still: 6.82,
  },
  "specialist-tasks": {
    description: "Four small models work at once. One writes a mathematical derivation, one balances a scale above a legal document, one reads English and spells out French and one routes items to accept or reject.",
    still: 7.85,
  },
  "the-stack": {
    description: "The four specialist models line up above the Tasks row.",
    still: 8.67,
  },
  "stack-layers": {
    description: "The five layers are tasks, software, chips, data centres and power.",
    still: 9.74,
  },
  "stack-task": {
    description: "The four models orbit beside 2 plus 2.",
    still: 10.74,
  },
  "stack-infrastructure": {
    description: "The four models drop through the top opening of the funnel. The purple maths request and two other maths requests travel through pipes inside the machine, then leave through the bottom funnel as one batch.",
    still: 11.37,
  },
  "stack-chip": {
    description: "Four purple blobs follow paths through the chip. They all turn into squares after the neighbouring pairs meet. Only the middle two turn into triangles when they meet again. They round out and merge into one result.",
    still: 12.53,
  },
  "stack-data-centres": {
    description: "The purple blob follows a horizontal pipe, disappears into the red block and emerges on the right. Bubbles rise from the block into the surrounding cooling liquid.",
    still: 13.77,
  },
  "stack-power": {
    description: "The purple blob moves below the data centre and divides into four. Each turns blue and enters a different solar panel. They emerge yellow and travel towards the sun, tracing the power back to its source.",
    still: 14.59,
  },
  "stack-overview": {
    description: "The four solar panels gather into a single small panel with a sun beside it. The five layers of the stack are visible together.",
    still: 15.73,
  },
  "stack-choices": {
    description: "Several choices appear at each layer. Four coloured rivers connect the models to their tasks and serving software.",
    still: 17.98,
  },
  "stack-routes": {
    description: "Four coloured rivers follow the models through their tasks to the serving software. Some tasks share the same serving machine.",
    still: 17.98,
  },
  "stack-focus-today": {
    description: "The four rivers stop at the software layer. A hand-drawn outline circles the models, tasks and software.",
    still: 18.52,
  },
  "stack-focus-next": {
    description: "The four rivers extend down through chips and data centres to the power sources. A second outline circles those layers.",
    still: 19.68,
  },
  "stack-changing-routes": {
    description: "The four rivers change routes in turn, connecting the models to different combinations of serving software, chips, data centres and power sources. Light travels up the rivers from the power sources.",
    still: 20.55,
  },
};

const timeline = Object.keys(openingFrames);

export const OpeningStage = ({ journey }: { journey: RefObject<HTMLDivElement | null> }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const caption = useRef<HTMLElement>(null);
  const priceSource = useRef<HTMLAnchorElement>(null);
  const sizeSource = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    const content = journey.current;
    const label = caption.current;
    const ctx = surface?.getContext("2d");

    if (!surface || !content || !label || !ctx) return;

    const chartSources = [priceSource.current, sizeSource.current];
    const scenes = [...content.querySelectorAll<HTMLElement>("[data-opening-scene]")];
    // A missing prose cue can merge two scenes without shifting the animation that follows.
    const sceneSteps = scenes.map(({ id }) => timeline.indexOf(id));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const themeRoot = surface.closest(".gr-root");
    const readPalette = () => {
      const style = getComputedStyle(surface);
      return {
        ink: style.color,
        muted: style.getPropertyValue("--color-text-muted").trim(),
        grid: style.getPropertyValue("--color-rule").trim(),
        paper: style.getPropertyValue("--color-substrate").trim(),
      };
    };
    let palette = readPalette();
    let frame = 0;
    let width = 0;
    let height = 0;
    let step = 0;
    let scene = 0;
    let visible = false;
    let specialistStartedAt: number | undefined;
    let lastRouteFrame: number | undefined;
    let routingTime = 0;
    let routingProgress = 0;
    const chipMark = new Image();

    const draw = (now: number) => {
      frame = 0;
      if (!width || !height) return;

      const still = reducedMotion.matches;
      if (still || step <= specialistReveal.start) {
        specialistStartedAt = undefined;
      } else if (step >= specialistReveal.end) {
        specialistStartedAt ??= now;
      }
      const specialistTime = still ? null : (now - (specialistStartedAt ?? now)) / 1000;

      const changingRoutes = scenes[scene]?.id === "stack-changing-routes";
      // A hidden tab or a slow frame should not skip part of a route change.
      const elapsed = visible && lastRouteFrame !== undefined
        ? Math.max(0, Math.min(0.05, (now - lastRouteFrame) / 1000))
        : 0;
      lastRouteFrame = visible && !still ? now : undefined;

      const transition = elapsed / 0.36;
      if (!still && changingRoutes) {
        routingTime += elapsed;
        routingProgress = Math.min(1, routingProgress + transition);
      } else {
        routingProgress = still ? 0 : Math.max(0, routingProgress - transition);
        if (routingProgress === 0) routingTime = 0;
      }

      const routing = {
        seconds: still ? 2.6 : routingTime,
        amount: still ? Number(changingRoutes) : routingProgress ** 2 * (3 - 2 * routingProgress),
      };
      const mark = chipMark.complete && chipMark.naturalWidth > 0 ? chipMark : undefined;
      const chartOpacities = drawOpening(
        ctx, width, height, still ? 0 : now / 1000, step, palette, specialistTime, routing, mark,
      );
      chartSources.forEach((link, index) => {
        if (!link) return;

        const opacity = Math.round(chartOpacities[index] * 1000) / 1000;
        if (Number(link.style.opacity) !== opacity) link.style.opacity = String(opacity);
        const inert = opacity < 0.1;
        if (link.inert !== inert) link.inert = inert;
      });

      if (visible && !still) frame = requestAnimationFrame(draw);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const readScroll = () => {
      const viewport = window.innerHeight;
      const stacked = getComputedStyle(content).display === "block";
      const line = stacked
        ? Math.min(viewport * 0.8, Math.max(viewport * 0.58, surface.getBoundingClientRect().bottom + 24))
        : viewport * 0.53;
      const positions = scenes.map((section) => section.getBoundingClientRect());
      const last = positions.length - 1;
      const index = positions.reduce(
        (active, { top }, candidate) => top <= line ? candidate : active,
        0,
      );
      const start = positions[index].top;
      const end = index === last ? positions[index].bottom : positions[index + 1].top;
      const progress = Math.max(0, Math.min(1, (line - start) / Math.max(1, end - start)));
      const startStep = sceneSteps[index];
      const endStep = sceneSteps[index + 1] ?? startStep + 1;
      const activeFrame = openingFrames[scenes[index].id];
      step = reducedMotion.matches ? activeFrame.still : startStep + progress * (endStep - startStep);

      if (scene !== index) {
        scene = index;
        label.textContent = activeFrame.description;
      }

      schedule();
    };
    const resize = () => {
      const bounds = surface.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = bounds.width;
      height = bounds.height;
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(height * dpr);
      const resized = surface.width !== pixelWidth || surface.height !== pixelHeight;

      if (resized) {
        surface.width = pixelWidth;
        surface.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      readScroll();

      // Resizing clears the canvas, so repaint before the browser shows it.
      if (resized) {
        cancelAnimationFrame(frame);
        draw(performance.now());
      }
    };

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) readScroll();
      else lastRouteFrame = undefined;
    });
    const sizeObserver = new ResizeObserver(resize);
    const themeObserver = new MutationObserver(() => {
      palette = readPalette();
      schedule();
    });
    if (themeRoot) themeObserver.observe(themeRoot, { attributeFilter: ["data-theme"] });
    sizeObserver.observe(surface);
    intersection.observe(surface);
    window.addEventListener("scroll", readScroll, { passive: true });
    reducedMotion.addEventListener("change", readScroll);
    chipMark.addEventListener("load", schedule);
    chipMark.src = "/brand/mark-glyph.svg";
    resize();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", readScroll);
      reducedMotion.removeEventListener("change", readScroll);
      chipMark.removeEventListener("load", schedule);
      intersection.disconnect();
      sizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, [journey]);

  return (
    <figure className="why-hardware-stage">
      <canvas ref={canvas} aria-hidden="true" />
      <a
        ref={priceSource}
        className="why-hardware-chart-source"
        href={references["epoch-price"].url}
        target="_blank"
        rel="noopener noreferrer"
        inert
      >
        Epoch AI, {references["epoch-price"].year}
      </a>
      <a
        ref={sizeSource}
        className="why-hardware-chart-source"
        href={references["stanford-model-size"].url}
        target="_blank"
        rel="noopener noreferrer"
        inert
      >
        Stanford AI Index, {references["stanford-model-size"].year}
      </a>
      <figcaption className="why-hardware-stage-caption" ref={caption}>
        {openingFrames["specialization-of-models"].description}
      </figcaption>
    </figure>
  );
};
