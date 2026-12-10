import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/* Chippy, from the designer's chippy.svg (983 × 919), split into parts so
   each step can pose it. Coordinates are the original's. On a dark ground
   it is a die-cut sticker: the same shapes again, in white, stroked wider
   underneath. */

export type MascotPose = "welcome" | "org" | "guide" | "terminal";

export const CROWN =
  "M351.386 47.8101H399.886V0H471.886V47.8101H520.386V0H592.386V47.8101H640.886V0H712.886V47.8101H749.774V137.31H231.774V47.8101H279.386V0H351.386V47.8101Z";
export const HEAD =
  "M232.201 612.927H749.771V702.927H231.771V613.06H142.481V137.545H232.201ZM749.773 137.676H839.493V613.19H749.773Z";
export const LEGS =
  "M303.77 702.927H375.27V762.631H375.5V846.631H304V774.854H303.77ZM606.27 702.927H678.27V758.629H678.5V846.629H606.5V774.854H606.27ZM303.769 918.411H231.993V846.635H303.769ZM750.045 918.41H678.269V846.634H750.045Z";
export const LEFT_SHOULDER = "M142.481 258.5H70.5005V330.5H142.481Z";
export const RIGHT_SHOULDER = "M839.493 258.5H911.5V330.5H839.493Z";
export const LEFT_HAND_DOWN = "M0 330.5H71V477.5H0Z";
export const RIGHT_HAND_DOWN = "M911.5 330.5H982.5V477.5H911.5Z";
const RIGHT_HAND_UP = "M911.5 111.5H982.5V258.5H911.5Z";
const EYES = "M418 289.5H346V240.5H418ZM635.503 289.5H563.502V240.5H635.503Z";
const MOUTH = "M635.508 508.473H346.008V380.473H635.508Z";
const PROMPT = "M346 236h72v72h-72zM418 308h72v72h-72zM346 380h72v72h-72z";
const PROMPT_CURSOR = "M490 380h145v72h-145z";
const BRIEFCASE =
  "M874 500h146v24h-146zM874 524h24v36h-24zM996 524h24v36h-24zM840 560h214v180h-214zM864 632v24h166v-24z";
const WINDOW = "M1030 -110h270v260h-270zM1054 -62v188h222v-188z";
const WINDOW_PROMPT =
  "M1078 -30h24v24h-24zM1102 -6h24v24h-24zM1078 18h24v24h-24z";
const WINDOW_CURSOR = "M1126 18h48v24h-48z";

/* The face's white, filled in under the sticker so the head reads solid. */
export const FACE = "M232 137h518v476h-518z";

const Part = ({
  d,
  className,
}: {
  d: string;
  className?: string | undefined;
}) => <path className={className} d={d} fillRule="evenodd" />;

const figure = (pose: MascotPose): ReactNode => {
  const wave = pose === "welcome";

  return (
    <>
      <Part d={CROWN} />
      <Part d={HEAD} />
      <Part d={LEGS} />
      <Part d={LEFT_SHOULDER} />
      <Part d={RIGHT_SHOULDER} />
      <Part d={LEFT_HAND_DOWN} />
      <Part
        className={wave ? "mascot-wave" : undefined}
        d={wave ? RIGHT_HAND_UP : RIGHT_HAND_DOWN}
      />
      {pose === "terminal" ? (
        <>
          <Part d={PROMPT} />
          <Part className="mascot-cursor" d={PROMPT_CURSOR} />
        </>
      ) : (
        <>
          <Part className="mascot-blink" d={EYES} />
          <Part d={MOUTH} />
        </>
      )}
      {pose === "org" ? <Part d={BRIEFCASE} /> : null}
      {pose === "guide" ? (
        <g className="mascot-float">
          <Part d={WINDOW} />
          <Part d={WINDOW_PROMPT} />
          <Part className="mascot-cursor" d={WINDOW_CURSOR} />
        </g>
      ) : null}
    </>
  );
};

export const Mascot = ({
  pose,
  className,
}: {
  pose: MascotPose;
  className?: string;
}) => (
  <svg
    aria-hidden
    className={cn("mascot", className)}
    data-pose={pose}
    viewBox="-260 -300 1600 1280"
  >
    <g className="mascot-bob">
      <g className="mascot-sticker">
        <path d={FACE} />
        {figure(pose)}
      </g>
      <g className="mascot-ink">{figure(pose)}</g>
    </g>
  </svg>
);
