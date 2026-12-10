import { useEffect, useRef } from "react";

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

/* Plays a video as two-colour pixel art: each frame is drawn at `cells`
   pixels square and dithered to `ink` on `paper`. The video itself stays
   hidden. */
export const DitheredVideo = ({
  src,
  cells,
  ink,
  paper,
  onTime,
  onEnd,
}: {
  src: string;
  cells: number;
  ink: string;
  paper: string;
  onTime: (seconds: number) => void;
  /* Ended, failed, or autoplay refused. */
  onEnd: () => void;
}) => {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const colours = useRef({ ink: rgb(ink), paper: rgb(paper) });
  const callbacks = useRef({ onTime, onEnd });

  colours.current = { ink: rgb(ink), paper: rgb(paper) };
  callbacks.current = { onTime, onEnd };

  useEffect(() => {
    const player = video.current;
    const context = canvas.current?.getContext("2d", {
      willReadFrequently: true,
    });
    if (!player || !context) return;

    let frame = 0;
    const draw = () => {
      if (player.readyState >= 2) {
        context.drawImage(player, 0, 0, cells, cells);
        const image = context.getImageData(0, 0, cells, cells);
        const data = image.data;
        const { ink: on, paper: off } = colours.current;

        for (let index = 0; index < cells * cells; index += 1) {
          const x = index % cells;
          const y = (index / cells) | 0;
          const offset = index * 4;
          const light =
            (0.299 * data[offset]! +
              0.587 * data[offset + 1]! +
              0.114 * data[offset + 2]!) /
            255;
          const colour = light > BAYER[(y % 8) * 8 + (x % 8)]! ? on : off;
          data[offset] = colour[0];
          data[offset + 1] = colour[1];
          data[offset + 2] = colour[2];
          data[offset + 3] = 255;
        }

        context.putImageData(image, 0, 0);
        callbacks.current.onTime(player.currentTime);
      }

      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    player.play().catch(() => callbacks.current.onEnd());

    return () => cancelAnimationFrame(frame);
  }, [cells]);

  return (
    <>
      <canvas
        className="dithered-video"
        height={cells}
        ref={canvas}
        width={cells}
      />
      <video
        className="sr-only"
        muted
        onEnded={() => callbacks.current.onEnd()}
        onError={() => callbacks.current.onEnd()}
        playsInline
        preload="auto"
        ref={video}
        src={src}
      />
    </>
  );
};
