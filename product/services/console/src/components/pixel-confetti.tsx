import { useEffect, useRef } from "react";

/* A one-off burst of pixel confetti over the whole window: square bits in
   the brand's colours, snapped to a 4px grid so they read as pixels, that
   fire up from the bottom corners and flutter down like paper. Draws nothing for
   people who ask for reduced motion. */

const COLORS = [
  "#4cbd79", // hardware green
  "#a28fe9", // cloud lavender
  "#2a55e4", // cloud blue
  "#f66ae2", // cloud pink
  "#e4504e", // energy red
  "#f4ce56", // energy yellow
  "#009fd9", // cloud azure
];
const PIXEL = 4;
const COUNT = 200;
const DURATION_MS = 4_800;
const GRAVITY = 0.42;
/* Paper drifts: once falling, a bit sinks no faster than this. */
const FLUTTER = 2.4;

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  spin: number;
  phase: number;
}

const snap = (value: number) => Math.round(value / PIXEL) * PIXEL;

export const PixelConfetti = ({
  onStart,
  onDone,
}: {
  /* Called once the burst is on screen. */
  onStart?: () => void;
  onDone?: () => void;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (
      !canvas ||
      !context ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      onDone?.();
      return;
    }

    onStart?.();
    const ratio = window.devicePixelRatio || 1;
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.scale(ratio, ratio);
    context.imageSmoothingEnabled = false;

    /* Two cannons at the bottom corners, aimed up and inwards. */
    const bits: Bit[] = Array.from({ length: COUNT }, (_, index) => {
      const left = index % 2 === 0;
      const angle =
        (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.7;
      const speed = 20 + Math.random() * 16;

      return {
        x: left ? width * 0.1 : width * 0.9,
        y: height + 8,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: PIXEL * (1 + Math.floor(Math.random() * 3)),
        color: COLORS[index % COLORS.length]!,
        spin: 0.08 + Math.random() * 0.2,
        phase: Math.random() * Math.PI * 2,
      };
    });

    const start = performance.now();
    let frame = 0;

    const draw = (now: number) => {
      const elapsed = now - start;
      context.clearRect(0, 0, width, height);
      context.globalAlpha = Math.min(1, (DURATION_MS - elapsed) / 600);

      for (const bit of bits) {
        bit.vy = Math.min(bit.vy + GRAVITY, FLUTTER);
        bit.vx *= 0.97;
        bit.phase += bit.spin;
        bit.x += bit.vx + (bit.vy > 0 ? Math.sin(bit.phase) * 0.8 : 0);
        bit.y += bit.vy;

        /* Tumbling: the square narrows to a sliver and back, in whole
           pixels. */
        const w = Math.max(
          PIXEL,
          snap(bit.size * Math.abs(Math.cos(bit.phase))),
        );
        context.fillStyle = bit.color;
        context.fillRect(snap(bit.x) - w / 2, snap(bit.y), w, bit.size);
      }

      if (elapsed < DURATION_MS) frame = requestAnimationFrame(draw);
      else {
        context.clearRect(0, 0, width, height);
        onDone?.();
      }
    };

    frame = requestAnimationFrame(draw);

    return () => cancelAnimationFrame(frame);
    // Runs once, for the burst it was mounted for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[100] h-screen w-screen"
      ref={canvasRef}
    />
  );
};
