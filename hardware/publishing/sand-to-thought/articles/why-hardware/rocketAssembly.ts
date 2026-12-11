import { drawRocketEquation } from "./mathsWriting";

type Canvas = CanvasRenderingContext2D;
type Point = readonly [number, number];
type Palette = { ink: string; muted: string; paper: string };
type RocketPart = {
  restX: number;
  to: Point;
  angle: number;
  start: number;
  end: number;
  size: Point;
  draw: (ctx: Canvas) => void;
};

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

const phase = (value: number, start: number, end: number) => {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
};

const path = (ctx: Canvas, points: readonly Point[]) => {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
};

const line = (ctx: Canvas, points: readonly Point[]) => {
  path(ctx, points);
  ctx.stroke();
};

const panel = (ctx: Canvas) => {
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
};

const drawTank = (ctx: Canvas) => {
  ctx.beginPath();
  ctx.roundRect(-0.087, -0.139, 0.174, 0.278, 0.012);
  panel(ctx);
  for (const y of [-0.116, 0.116]) {
    ctx.beginPath();
    ctx.moveTo(-0.084, y);
    ctx.quadraticCurveTo(0, y + 0.008, 0.084, y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-0.054, -0.091);
  ctx.quadraticCurveTo(-0.058, 0, -0.054, 0.091);
  ctx.stroke();
};

const drawEngine = (ctx: Canvas) => {
  ctx.beginPath();
  ctx.moveTo(-0.087, -0.034);
  ctx.lineTo(0.087, -0.034);
  ctx.quadraticCurveTo(0.093, 0.01, 0.113, 0.043);
  ctx.lineTo(-0.113, 0.043);
  ctx.quadraticCurveTo(-0.093, 0.01, -0.087, -0.034);
  panel(ctx);

  ctx.beginPath();
  ctx.moveTo(-0.034, 0.005);
  ctx.lineTo(0.034, 0.005);
  ctx.quadraticCurveTo(0.041, 0.041, 0.061, 0.062);
  ctx.lineTo(-0.061, 0.062);
  ctx.quadraticCurveTo(-0.041, 0.041, -0.034, 0.005);
  panel(ctx);
  line(ctx, [[-0.051, 0.043], [0.051, 0.043]]);
};

const drawGuidance = (ctx: Canvas) => {
  ctx.beginPath();
  ctx.roundRect(-0.087, -0.034, 0.174, 0.068, 0.007);
  panel(ctx);
  ctx.beginPath();
  ctx.roundRect(-0.027, -0.014, 0.054, 0.028, 0.004);
  ctx.stroke();
  line(ctx, [[-0.063, 0], [-0.027, 0]]);
  line(ctx, [[0.027, 0], [0.063, 0]]);
};

const drawNose = (ctx: Canvas) => {
  ctx.beginPath();
  ctx.moveTo(-0.087, 0.055);
  ctx.bezierCurveTo(-0.087, -0.014, -0.051, -0.088, 0, -0.124);
  ctx.bezierCurveTo(0.051, -0.088, 0.087, -0.014, 0.087, 0.055);
  panel(ctx);
  line(ctx, [[-0.083, 0.032], [0.083, 0.032]]);
};

const rocketX = 0.855;
const floorY = 0.85;
const floorPart: RocketPart = {
  restX: 0.825, to: [rocketX, floorY - 0.062], angle: 0,
  start: 1.26, end: 1.37, size: [0.113, 0.062], draw: drawEngine,
};

const parts: readonly RocketPart[] = [
  floorPart,
  { restX: 0.545, to: [rocketX, 0.618], angle: Math.PI / 2,
    start: 1.40, end: 1.54, size: [0.087, 0.139], draw: drawTank },
  { restX: 0.319, to: [rocketX, 0.445], angle: 0,
    start: 1.57, end: 1.70, size: [0.087, 0.034], draw: drawGuidance },
  { restX: 0.155, to: [rocketX, 0.356], angle: -Math.PI / 2,
    start: 1.73, end: 1.88, size: [0.087, 0.124], draw: drawNose },
];

const drawExhaust = (ctx: Canvas, altitude: number, colour: string, opacity: number) => {
  const nozzle = floorY - altitude;
  const length = Math.min(0.12, altitude * 0.92);
  const tip = nozzle + length;
  const light = ctx.createLinearGradient(rocketX, nozzle, rocketX, tip);
  light.addColorStop(0, colour);
  light.addColorStop(1, colour + "00");

  ctx.globalAlpha = opacity * phase(altitude, 0, 0.04);
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.moveTo(rocketX - 0.044, nozzle);
  ctx.quadraticCurveTo(rocketX - 0.036, nozzle + length * 0.63, rocketX, tip);
  ctx.quadraticCurveTo(rocketX + 0.036, nozzle + length * 0.63, rocketX + 0.044, nozzle);
  ctx.closePath();
  ctx.fill();
};

export const drawRocketAssembly = (
  ctx: Canvas, width: number, height: number, step: number, opacity: number, colour: string,
  { ink, muted, paper }: Palette,
) => {
  const unit = Math.min(width * 0.97, height * 1.06);
  const left = (width - unit) / 2;
  const top = (height - unit) / 2;
  const takeoff = Math.max(0, Math.min(1, (step - 1.97) / 0.15));
  const altitude = 1.16 * takeoff ** 2;
  ctx.save();
  ctx.translate(left, top);
  ctx.scale(unit, unit);
  ctx.lineWidth = Math.max(1, unit * 0.0038) / unit;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.globalAlpha = opacity * 0.32;
  ctx.strokeStyle = muted;
  line(ctx, [[0.024, floorY], [0.978, floorY]]);

  ctx.strokeStyle = ink;
  ctx.globalAlpha = opacity * (1 - phase(step, 1.38, 1.61));
  const writingEnd = 1.22;
  const written = phase(step, 0.95, writingEnd);
  let [modelX, modelY] = drawRocketEquation(ctx, 0.092, 0.30, 0.76, written);
  let modelRadius = 0.013;
  let previousEnd = writingEnd;

  if (altitude > 0) drawExhaust(ctx, altitude, colour, opacity);

  for (const part of parts) {
    const { restX, to, angle, start, end, size, draw } = part;
    const sliding = part === floorPart;
    const travel = phase(step, start, end);
    const turn = angle * (1 - travel);
    const rise = phase(travel, 0, 0.60);
    const x = mix(restX, to[0], sliding ? travel : phase(travel, 0.20, 1));
    const restHeight = size[0] * Math.abs(Math.sin(angle)) + size[1] * Math.abs(Math.cos(angle));
    const restWidth = size[0] * Math.abs(Math.cos(angle)) + size[1] * Math.abs(Math.sin(angle));
    const y = sliding
      ? to[1]
      : mix(floorY - restHeight, to[1], rise) - Math.sin(travel * Math.PI) * 0.048;

    ctx.fillStyle = ink;
    const contact = sliding ? 1 - phase(altitude, 0, 0.25) : 1 - rise;
    ctx.globalAlpha = opacity * contact * 0.12;
    ctx.beginPath();
    ctx.ellipse(
      sliding ? x : restX, floorY + 0.003,
      restWidth * 0.88, 0.009, 0, 0, Math.PI * 2,
    );
    ctx.fill();

    ctx.save();
    ctx.translate(x, y - altitude);
    ctx.rotate(turn);
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = ink;
    ctx.fillStyle = paper;
    draw(ctx);
    ctx.restore();

    const approach = phase(step, previousEnd, start);
    previousEnd = end;
    const halfWidth = size[0] * Math.abs(Math.cos(turn)) + size[1] * Math.abs(Math.sin(turn));
    modelX = mix(modelX, x - halfWidth - 0.020, approach);
    modelY = mix(modelY, y, approach);
    modelRadius = mix(modelRadius, 0.023, approach);
  }

  const finished = phase(step, 1.88, 1.97);
  modelX = mix(modelX, 0.625, finished);
  modelY = mix(modelY, 0.34, finished);
  ctx.restore();

  return { x: left + modelX * unit, y: top + modelY * unit, radius: modelRadius * unit };
};
