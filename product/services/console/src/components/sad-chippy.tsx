import { useEffect, useRef, useState } from "react";

import {
  CROWN,
  FACE,
  HEAD,
  LEFT_HAND_DOWN,
  LEFT_SHOULDER,
  LEGS,
  RIGHT_HAND_DOWN,
  RIGHT_SHOULDER,
} from "@/onboarding/mascot";

/* Chippy, sad: the designer's figure (crown, head, arms, legs, in its
   983 x 919 coordinates) as a die-cut sticker, with worried brows, a
   frown, tears welling along the bottom of each eye and one rolling down
   each cheek, and eyes that follow the cursor a 24-unit pixel at a time.
   Reduced motion keeps the tears still. */

const BODY = [
  CROWN,
  HEAD,
  LEGS,
  LEFT_SHOULDER,
  RIGHT_SHOULDER,
  LEFT_HAND_DOWN,
  RIGHT_HAND_DOWN,
];
/* Inner ends raised: the brows of someone about to cry. */
const BROWS =
  "M322 192h48v24h-48zM370 168h48v24h-48zM611 192h48v24h-48zM563 168h48v24h-48z";
/* A flat top with the corners dropping. */
const FROWN = "M418 452h145v24h-145zM394 476h24v48h-24zM563 476h24v48h-24z";
const EYES = [346, 563] as const;
const EYE_TOP = 240;
const TEAR = "#8ed3f2";

type Step = -1 | 0 | 1;
const step = (delta: number, deadZone: number): Step =>
  delta < -deadZone ? -1 : delta > deadZone ? 1 : 0;

export const SadChippy = ({ className }: { className?: string }) => {
  const ref = useRef<SVGSVGElement>(null);
  const [look, setLook] = useState<{ x: Step; y: Step }>({ x: 0, y: 0 });

  useEffect(() => {
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = ref.current?.getBoundingClientRect();
        if (!box) return;
        const x = step(event.clientX - (box.left + box.width / 2), 40);
        const y = step(event.clientY - (box.top + box.height * 0.3), 60);
        setLook((was) => (was.x === x && was.y === y ? was : { x, y }));
      });
    };
    window.addEventListener("pointermove", onMove);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
    };
  }, []);

  const body = BODY.map((d) => <path d={d} fillRule="evenodd" key={d} />);

  return (
    <svg
      aria-hidden
      className={className}
      ref={ref}
      shapeRendering="crispEdges"
      viewBox="-60 -60 1103 1039"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* the sticker: white, stroked wider underneath */}
      <g
        fill="#ffffff"
        stroke="#ffffff"
        strokeLinejoin="round"
        strokeWidth="100"
      >
        <path d={FACE} />
        {body}
      </g>
      <g fill="#000000">
        {body}
        <path d={BROWS} />
        <path d={FROWN} />
        {EYES.map((left) => (
          <rect
            height="48"
            key={left}
            width="72"
            x={left + look.x * 24}
            y={EYE_TOP + look.y * 24}
          />
        ))}
      </g>
      {EYES.map((left) => (
        <g fill={TEAR} key={left}>
          {/* welling up along the bottom of the eye */}
          <rect
            className="sad-chippy-pool"
            height="24"
            width="96"
            x={left - 12}
            y={EYE_TOP + 72}
          />
          {/* and one running down the cheek */}
          <rect
            className="sad-chippy-tear"
            height="48"
            width="24"
            x={left === 346 ? 334 : 623}
            y={EYE_TOP + 96}
          />
        </g>
      ))}
    </svg>
  );
};
