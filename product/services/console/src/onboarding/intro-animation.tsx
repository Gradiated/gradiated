import { useEffect, useRef } from "react";

/* The intro film, played without shipping the film. It only ever shows at
   135 pixels square in two colours, so its frames are baked down to a 135px
   grayscale sprite sheet (scripts/bake-intro-frames.py; 136KB against the
   5MB MP4) and dithered to `ink` on `paper` here, frame by frame, exactly
   as the video was. Every pixel in the sheet is quantised to the 65 levels
   the 8×8 Bayer dither can tell apart, so the output is the same as
   dithering the full-size film. */

const SHEET = {
  src: "/brand/intro-frames.webp",
  cells: 135,
  columns: 12,
  frames: 162, // the film goes static on the G after this; the last frame holds
  frameRate: 30,
};

export const INTRO_CELLS = SHEET.cells;
export const INTRO_DURATION_S = 6;

/* 8×8 ordered (Bayer) dither thresholds. */
const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36,
  14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23,
  61, 29, 53, 21,
].map((value) => (value + 0.5) / 64);

const rgb = (hex: string) => {
  const value = parseInt(hex.slice(1), 16);

  return [(value >> 16) & 255, (value >> 8) & 255, value & 255] as const;
};

/* The sheet, decoded once into one lightness array per frame. */
const loadFrames = async (signal: { cancelled: boolean }) => {
  const image = new Image();
  image.decoding = "async";
  image.src = SHEET.src;
  await image.decode();
  if (signal.cancelled) return null;

  const { cells, columns, frames } = SHEET;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const sheet = context.getImageData(0, 0, canvas.width, canvas.height).data;

  const out: Uint8Array[] = [];
  for (let index = 0; index < frames; index += 1) {
    const left = (index % columns) * cells;
    const top = Math.floor(index / columns) * cells;
    const frame = new Uint8Array(cells * cells);
    for (let y = 0; y < cells; y += 1)
      for (let x = 0; x < cells; x += 1)
        frame[y * cells + x] =
          sheet[((top + y) * canvas.width + left + x) * 4] ?? 0;
    out.push(frame);
  }
  return out;
};

export const IntroAnimation = ({
  ink,
  paper,
  onTime,
  onEnd,
}: {
  ink: string;
  paper: string;
  onTime: (seconds: number) => void;
  /* Finished, or could not load the frames. */
  onEnd: () => void;
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const colours = useRef({ ink, paper });
  const callbacks = useRef({ onTime, onEnd });

  colours.current = { ink, paper };
  callbacks.current = { onTime, onEnd };

  useEffect(() => {
    const { cells, frameRate, frames: count } = SHEET;
    const context = canvas.current?.getContext("2d");
    if (!context) {
      callbacks.current.onEnd();
      return;
    }

    const signal = { cancelled: false };
    let handle = 0;

    void loadFrames(signal)
      .then((frames) => {
        if (signal.cancelled) return;
        if (!frames) {
          callbacks.current.onEnd();
          return;
        }

        const image = context.createImageData(cells, cells);
        const data = image.data;
        const started = performance.now();
        let drawn = "";

        const draw = () => {
          const time = Math.min(
            (performance.now() - started) / 1000,
            INTRO_DURATION_S,
          );
          const index = Math.min(count - 1, Math.floor(time * frameRate));
          const { ink: on, paper: off } = colours.current;
          const key = `${index}/${on}/${off}`;

          // Only touch the pixels when the frame or the theme changes.
          if (key !== drawn) {
            drawn = key;
            const frame = frames[index]!;
            const inkRgb = rgb(on);
            const paperRgb = rgb(off);
            for (let pixel = 0; pixel < cells * cells; pixel += 1) {
              const x = pixel % cells;
              const y = (pixel / cells) | 0;
              const light = frame[pixel]! / 255;
              const colour =
                light > BAYER[(y % 8) * 8 + (x % 8)]! ? inkRgb : paperRgb;
              const offset = pixel * 4;
              data[offset] = colour[0];
              data[offset + 1] = colour[1];
              data[offset + 2] = colour[2];
              data[offset + 3] = 255;
            }
            context.putImageData(image, 0, 0);
          }

          callbacks.current.onTime(time);
          if (time >= INTRO_DURATION_S) callbacks.current.onEnd();
          else handle = requestAnimationFrame(draw);
        };

        draw();
      })
      .catch(() => {
        if (!signal.cancelled) callbacks.current.onEnd();
      });

    return () => {
      signal.cancelled = true;
      cancelAnimationFrame(handle);
    };
  }, []);

  return (
    <canvas
      className="intro-canvas"
      height={SHEET.cells}
      ref={canvas}
      width={SHEET.cells}
    />
  );
};
