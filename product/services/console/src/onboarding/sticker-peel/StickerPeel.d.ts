import type { CSSProperties, ReactElement } from "react";

declare const StickerPeel: (props: {
  imageSrc: string;
  width?: number;
  rotate?: number;
  finish?: "gloss" | "matte" | "holo";
  peelBackHoverPct?: number;
  peelBackActivePct?: number;
  peelDirection?: number;
  followPointer?: boolean;
  curlRadius?: number;
  backColor?: string;
  lightingIntensity?: number;
  shadowIntensity?: number;
  draggable?: boolean;
  swing?: number;
  friction?: number;
  bounce?: number;
  /** Share of a sticker, 0 to 1, that may leave the parent's sides. */
  overhangX?: number;
  intro?: boolean;
  initialPosition?:
    "center" | { x: number; y: number } | { left: number; top: number };
  onDragStart?: () => void;
  onDragEnd?: () => void;
  dpr?: number;
  className?: string;
  style?: CSSProperties;
}) => ReactElement;

export default StickerPeel;
