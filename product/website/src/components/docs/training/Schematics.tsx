import { useId, useState } from "react";
import type { ReactElement } from "react";

/* Timings here are proportions for a schematic, not measurements. */
const L = 1.3;
const F = 4;
const O = 1.4;
const END = 4 * L + F + O;

type Lane = {
  x0: number;
  x1: number;
  label: string;
  tone?: "idle" | "opt";
};

type Hop = {
  from: number;
  to: number;
  up: boolean;
  label: string;
  anchor: "start" | "end";
  dx?: number;
  row?: 0 | 1;
  tone?: "opt" | "return";
};

type Schedule = {
  gpu: Lane[];
  hops: Hop[];
  stat: string;
  statTone: "ok" | "warn";
  saved?: { x0: number; x1: number; label: string };
  caption: string;
};

const SCHEDULES: Record<"pipelined" | "sequential", Schedule> = {
  pipelined: {
    gpu: [
      { x0: L, x1: L + F, label: "forward + backward" },
      { x0: L + F, x1: L + F + O, label: "optim", tone: "opt" },
    ],
    hops: [
      {
        from: 0,
        to: L,
        up: false,
        label: "forward_backward()",
        anchor: "start",
        row: 1,
      },
      {
        from: 0.5,
        to: L + 0.5,
        up: false,
        label: "optim_step()",
        anchor: "start",
        tone: "opt",
      },
      {
        from: L + F,
        to: 2 * L + F,
        up: true,
        label: "fb.result()",
        anchor: "end",
        dx: -7,
        tone: "return",
      },
      {
        from: L + F + O,
        to: 2 * L + F + O,
        up: true,
        label: "opt.result()",
        anchor: "start",
        dx: 7,
        tone: "opt",
      },
    ],
    stat: "No GPU idle gap",
    statTone: "ok",
    saved: {
      x0: L + F + O,
      x1: 3 * L + F + O,
      label: "round trip saved",
    },
    caption:
      "Queue both calls before reading either result, so the worker runs forward, backward, and the weight update back to back.",
  },
  sequential: {
    gpu: [
      { x0: L, x1: L + F, label: "forward + backward" },
      { x0: L + F, x1: 3 * L + F, label: "GPU idle", tone: "idle" },
      { x0: 3 * L + F, x1: 3 * L + F + O, label: "optim", tone: "opt" },
    ],
    hops: [
      {
        from: 0,
        to: L,
        up: false,
        label: "forward_backward()",
        anchor: "start",
      },
      {
        from: L + F,
        to: 2 * L + F,
        up: true,
        label: "fb.result()",
        anchor: "end",
        dx: -8,
        tone: "return",
      },
      {
        from: 2 * L + F,
        to: 3 * L + F,
        up: false,
        label: "optim_step()",
        anchor: "start",
        dx: 8,
        tone: "opt",
      },
      {
        from: 3 * L + F + O,
        to: END,
        up: true,
        label: "opt.result()",
        anchor: "end",
        dx: 0,
        tone: "opt",
      },
    ],
    stat: "GPU sits idle (1 round trip)",
    statTone: "warn",
    caption:
      "Waiting on forward_backward().result() before sending optim_step() leaves the GPU idle for a full network round trip on every step.",
  },
};

export const PipelineSchematic = (): ReactElement => {
  const [mode, setMode] = useState<"pipelined" | "sequential">("pipelined");
  const id = useId();
  const schedule = SCHEDULES[mode];

  const W = 640;
  const H = 194;
  const left = 104;
  const right = 622;
  const unit = (right - left) / END;
  const x = (t: number) => left + t * unit;

  const yClient = 56;
  const yGpu = 148;
  const barH = 28;
  const arrowTop = yClient + 5;
  const arrowBottom = yGpu - barH / 2 - 4;

  const arrowDefaultId = `${id}-arrow`;
  const arrowOptId = `${id}-arrow-opt`;
  const arrowMutedId = `${id}-arrow-muted`;

  return (
    <figure className="gr-dx gr-dx-pipe">
      <div className="gr-dx-pipe-toolbar">
        <fieldset className="gr-dx-seg">
          <legend className="gr-dx-sr-only">Call ordering</legend>
          <div>
            {(["pipelined", "sequential"] as const).map((option) => (
              <label key={option}>
                <input
                  checked={mode === option}
                  name={id}
                  onChange={() => setMode(option)}
                  type="radio"
                />
                <span>{option}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <span
          className={`gr-dx-pipe-stat gr-dx-pipe-stat--${schedule.statTone}`}
        >
          <span aria-hidden="true" className="gr-dx-pipe-stat-dot" />
          {schedule.stat}
        </span>
      </div>

      <div className="gr-dx-pipe-scroll">
        <svg
          aria-label={schedule.caption}
          className="gr-dx-pipe-chart"
          role="img"
          viewBox={`0 0 ${W} ${H}`}
        >
          <defs>
            <marker
              id={arrowDefaultId}
              markerHeight="6"
              markerWidth="6"
              orient="auto-start-reverse"
              refX="5"
              refY="3"
              viewBox="0 0 6 6"
            >
              <path className="gr-dx-pipe-head" d="M0,0.5 L6,3 L0,5.5 z" />
            </marker>
            <marker
              id={arrowOptId}
              markerHeight="6"
              markerWidth="6"
              orient="auto-start-reverse"
              refX="5"
              refY="3"
              viewBox="0 0 6 6"
            >
              <path
                className="gr-dx-pipe-head gr-dx-pipe-head--opt"
                d="M0,0.5 L6,3 L0,5.5 z"
              />
            </marker>
            <marker
              id={arrowMutedId}
              markerHeight="6"
              markerWidth="6"
              orient="auto-start-reverse"
              refX="5"
              refY="3"
              viewBox="0 0 6 6"
            >
              <path
                className="gr-dx-pipe-head gr-dx-pipe-head--return"
                d="M0,0.5 L6,3 L0,5.5 z"
              />
            </marker>
          </defs>

          <text className="gr-dx-pipe-lane" x={0} y={yClient + 4}>
            your process
          </text>
          <text className="gr-dx-pipe-lane" x={0} y={yGpu + 4}>
            trainer GPU
          </text>

          <line
            className="gr-dx-pipe-track"
            x1={left}
            x2={right}
            y1={yClient}
            y2={yClient}
          />
          <line
            className="gr-dx-pipe-track"
            x1={left}
            x2={right}
            y1={yGpu}
            y2={yGpu}
          />

          {schedule.saved ? (
            <g className="gr-dx-pipe-saved">
              <rect
                className="gr-dx-pipe-saved-bar"
                height={barH}
                rx={5}
                width={Math.max(
                  0,
                  x(schedule.saved.x1) - x(schedule.saved.x0) - 8,
                )}
                x={x(schedule.saved.x0) + 6}
                y={yGpu - barH / 2}
              />
              <text
                className="gr-dx-pipe-saved-label"
                textAnchor="middle"
                x={(x(schedule.saved.x0) + 6 + x(schedule.saved.x1) - 2) / 2}
                y={yGpu + 4}
              >
                {schedule.saved.label}
              </text>
            </g>
          ) : null}

          {schedule.gpu.map((lane) => {
            const bx = x(lane.x0) + 1;
            const bw = Math.max(0, x(lane.x1) - x(lane.x0) - 2);
            return (
              <g key={`${lane.label}-${lane.x0}`}>
                <rect
                  className={`gr-dx-pipe-bar${lane.tone ? ` gr-dx-pipe-bar--${lane.tone}` : ""}`}
                  height={barH}
                  rx={5}
                  width={bw}
                  x={bx}
                  y={yGpu - barH / 2}
                />
                <text
                  className={`gr-dx-pipe-bar-text${lane.tone === "idle" ? " gr-dx-pipe-bar-text--idle" : ""}`}
                  textAnchor="middle"
                  x={bx + bw / 2}
                  y={yGpu + 4}
                >
                  {lane.label}
                </text>
              </g>
            );
          })}

          {schedule.hops.map((hop, i) => {
            const [y0, y1] = hop.up
              ? [arrowBottom, arrowTop]
              : [arrowTop, arrowBottom];
            const cx = x(hop.up ? hop.to : hop.from);
            const labelY = hop.row === 1 ? yClient - 36 : yClient - 15;
            const markerId =
              hop.tone === "opt"
                ? arrowOptId
                : hop.tone === "return"
                  ? arrowMutedId
                  : arrowDefaultId;
            const toneClass = hop.tone ? ` gr-dx-pipe-hop--${hop.tone}` : "";
            const callToneClass =
              hop.tone === "opt"
                ? " gr-dx-pipe-call--opt"
                : hop.tone === "return"
                  ? " gr-dx-pipe-call--return"
                  : "";
            const nodeToneClass =
              hop.tone === "opt"
                ? " gr-dx-pipe-node--opt"
                : hop.tone === "return"
                  ? " gr-dx-pipe-node--return"
                  : "";

            return (
              <g key={i}>
                <line
                  className={`gr-dx-pipe-hop${toneClass}${hop.up ? " gr-dx-pipe-hop--up" : ""}`}
                  markerEnd={`url(#${markerId})`}
                  x1={x(hop.from)}
                  x2={x(hop.to)}
                  y1={y0}
                  y2={y1}
                />
                {hop.row === 1 ? (
                  <line
                    className="gr-dx-pipe-leader"
                    x1={cx}
                    x2={cx}
                    y1={labelY + 5}
                    y2={yClient - 5}
                  />
                ) : null}
                <circle
                  className={`gr-dx-pipe-node${nodeToneClass}`}
                  cx={cx}
                  cy={yClient}
                  r={3}
                />
                <text
                  className={`gr-dx-pipe-call${callToneClass}`}
                  textAnchor={hop.anchor}
                  x={cx + (hop.dx ?? 0)}
                  y={labelY}
                >
                  {hop.label}
                </text>
              </g>
            );
          })}

          <text
            className="gr-dx-pipe-time"
            textAnchor="end"
            x={right}
            y={H - 6}
          >
            time →
          </text>
        </svg>
      </div>

      <figcaption className="gr-dx-caption">{schedule.caption}</figcaption>
    </figure>
  );
};
