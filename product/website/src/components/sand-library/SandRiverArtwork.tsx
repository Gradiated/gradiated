import { useEffect, useRef } from "react";
import { mountSandRiver } from "./sand-river-canvas";
import "./sand-river.css";

export const SandRiverArtwork = () => {
  const hostRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (host && canvas) return mountSandRiver(host, canvas);
  }, []);

  return (
    <span aria-hidden="true" className="sand-river-artwork" ref={hostRef}>
      <canvas ref={canvasRef} />
    </span>
  );
};
