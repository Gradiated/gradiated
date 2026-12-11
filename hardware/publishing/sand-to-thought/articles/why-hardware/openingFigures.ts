import prices from "./price-history.json";
import zetaTrace from "./zeta-critical-line.json";
import { drawRocketAssembly } from "./rocketAssembly";
import { drawStack, mixColour, type ModelShape } from "./stackFigures";
import { drawSpecialistTasks, specialistCorners } from "./specialistTasks";
import type { RiverRouting } from "./stackOverview";

type Point = readonly number[];
type Canvas = CanvasRenderingContext2D;
type Position = { x: number; y: number };
type Orb = Position & { radius: number };
type Palette = { ink: string; muted: string; grid: string; paper: string };

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => value * value * (3 - 2 * value);
const blend = (from: number, to: number, amount: number) =>
  from + (to - from) * amount;

const orange = "#e56825";
const blobMotionSpeed = 1.5;
export const specialistReveal = { start: 6.90, end: 6.99 };

// Epoch AI, “The plunging price of thought”, Figure 1.
// Published workbook “Cost declines by tech.xlsx”, “Figure data” tab.
const aiPrice = { label: "AI", points: prices.ai, colour: "#c85623", dash: [] };
const electricityPrice = {
  label: "Electricity", points: prices.electricity, colour: "#92710e", dash: [7, 3, 2, 3],
};
const series = [
  aiPrice,
  { label: "DNA sequencing", points: prices.dna, colour: "#9955a9", dash: [2, 3] },
  { label: "Computing", points: prices.compute, colour: "#277ca8", dash: [] },
  { label: "Lithium batteries", points: prices.batteries, colour: "#56823e", dash: [7, 3] },
  electricityPrice,
];

const drawLine = (ctx: Canvas, x0: number, y0: number, x1: number, y1: number) => {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
};

const drawCircle = (ctx: Canvas, x: number, y: number, radius: number) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
};

const drawGlow = (
  ctx: Canvas,
  x: number,
  y: number,
  radius: number,
  colour: string,
  opacity = 1,
) => {
  const extent = radius + Math.max(6, radius * 0.65);
  const light = ctx.createRadialGradient(x, y, radius * 0.85, x, y, extent);
  light.addColorStop(0, colour + "29");
  light.addColorStop(0.42, colour + "11");
  light.addColorStop(1, colour + "00");

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = light;
  drawCircle(ctx, x, y, extent);
  ctx.restore();
};

const orbOutline = (angle: number, time: number) =>
  1 + Math.sin(angle * 3 + time * 0.7) * 0.035 +
  Math.sin(angle * 5 - time * 0.8) * 0.013;

const polygonProfile = (angle: number, sides: number, normal: number) => {
  const sector = 2 * Math.PI / sides;
  const offset = angle - normal;
  const fromNormal = offset - sector * Math.round(offset / sector);
  const equalArea = Math.sqrt(2 * Math.PI / (sides * Math.sin(sector)));
  return equalArea * Math.cos(sector / 2) / Math.cos(fromNormal);
};

const orbContour = Array.from({ length: 96 }, (_, index) => {
  const angle = index / 96 * Math.PI * 2;
  return {
    angle,
    dx: Math.cos(angle),
    dy: Math.sin(angle),
    square: polygonProfile(angle, 4, 0),
    triangle: polygonProfile(angle, 3, Math.PI / 2),
  };
});

const roundModel: ModelShape = { square: 0, triangle: 0 };

const traceOrb = (ctx: Canvas, x: number, y: number, radius: number, time: number, shape = roundModel) => {
  const round = 1 - shape.square - shape.triangle;
  for (const [index, { angle, dx, dy, square, triangle }] of orbContour.entries()) {
    const extent = radius * (round * orbOutline(angle, time) + shape.square * square + shape.triangle * triangle);
    const px = x + extent * dx;
    const py = y + extent * dy;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
};

const drawOrb = (
  ctx: Canvas,
  x: number,
  y: number,
  radius: number,
  time: number,
  colour = orange,
  shape?: ModelShape,
) => {
  ctx.fillStyle = colour;
  ctx.beginPath();
  traceOrb(ctx, x, y, radius, time, shape);
  ctx.fill();
};

const traceBlobConnection = (ctx: Canvas, [x, y]: Point, [tx, ty]: Point, radius: number) => {
  const distance = Math.hypot(tx - x, ty - y);
  if (distance <= radius || distance >= radius * 2.65) return;

  const ux = (tx - x) / distance;
  const uy = (ty - y) / distance;
  const point = (along: number, across: number): [number, number] =>
    [x + ux * along - uy * across, y + uy * along + ux * across];

  const inset = radius * 0.38;
  const shoulder = radius * 0.9;
  const middle = distance / 2;
  const handle = (middle - inset) * 0.58;
  const neck = radius * 0.82 * ease(clamp((2.65 - distance / radius) / 1.65));

  ctx.moveTo(...point(inset, -shoulder));
  ctx.bezierCurveTo(...point(inset + handle, -shoulder), ...point(middle - handle, -neck), ...point(middle, -neck));
  ctx.bezierCurveTo(...point(middle + handle, -neck), ...point(distance - inset - handle, -shoulder),
    ...point(distance - inset, -shoulder));
  ctx.lineTo(...point(distance - inset, shoulder));
  ctx.bezierCurveTo(...point(distance - inset - handle, shoulder), ...point(middle + handle, neck),
    ...point(middle, neck));
  ctx.bezierCurveTo(...point(middle - handle, neck), ...point(inset + handle, shoulder), ...point(inset, shoulder));
  ctx.closePath();
};

const drawConnectedBlobs = (
  ctx: Canvas, points: readonly Point[], radius: number, time: number, colour: string, shapes?: readonly ModelShape[],
) => {
  const gap = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
  const glow = blend(1 / points.length, 1, ease(clamp(gap / (radius * 2.65))));

  ctx.save();
  ctx.globalAlpha = 1;
  for (const [x, y] of points) drawGlow(ctx, x, y, radius, colour, glow);

  ctx.fillStyle = colour;
  ctx.beginPath();
  points.forEach(([x, y], index) => traceOrb(ctx, x, y, radius, time, shapes?.[index]));
  for (let i = 1; i < points.length; i++) traceBlobConnection(ctx, points[i - 1], points[i], radius);
  ctx.fill();
  ctx.restore();
};

const riemannPlot = (w: number, h: number) => {
  const left = w * 0.19;
  const right = w * 0.84;
  const top = h * 0.13;
  const bottom = h * 0.86;
  const middle = (top + bottom) / 2;
  return { left, right, top, bottom, middle, critical: (left + right) / 2 };
};

// First six positive heights, also mirrored across the real axis.
const zeroHeights = [14.1347, 21.022, 25.0109, 30.4249, 32.9351, 37.5862];
const zeroY = (middle: number, bottom: number, height: number) =>
  middle - (height / 42) * (bottom - middle);

const drawLightRay = (
  ctx: Canvas,
  { x, y, radius }: Orb,
  { x: targetX, y: targetY }: Position,
  { time, opacity, offset = 0, width = 1 }: {
    time: number; opacity: number; offset?: number; width?: number;
  },
) => {
  const distance = Math.hypot(targetX - x, targetY - y);
  if (distance <= radius) return;

  const dx = (targetX - x) / distance;
  const dy = (targetY - y) / distance;
  const startX = x + dx * radius * 0.85;
  const startY = y + dy * radius * 0.85;
  const phase = time * 0.92 + offset * 1.7;
  const breath = Math.sin(phase - 0.5);
  const bend = Math.min(distance * 0.045, 5) *
    (Math.sin(phase) + 0.32 * Math.sin(time * 0.43 - offset));
  const halfWidth = Math.max(1, radius * 0.13) * (1 + 0.16 * breath) * width;
  const middleX = blend(startX, targetX, 0.46);
  const middleY = blend(startY, targetY, 0.46);
  const outer = bend + halfWidth * 0.48;
  const inner = bend - halfWidth * 0.48;
  const ray = ctx.createLinearGradient(startX, startY, targetX, targetY);
  ray.addColorStop(0, orange + "50");
  ray.addColorStop(0.58 + 0.07 * breath, orange + "24");
  ray.addColorStop(1, orange + "00");

  ctx.save();
  ctx.globalAlpha = opacity * (0.89 + 0.11 * breath);
  ctx.fillStyle = ray;
  ctx.beginPath();
  ctx.moveTo(startX - dy * halfWidth, startY + dx * halfWidth);
  ctx.quadraticCurveTo(middleX - dy * outer, middleY + dx * outer, targetX, targetY);
  ctx.quadraticCurveTo(
    middleX - dy * inner, middleY + dx * inner,
    startX + dy * halfWidth, startY - dx * halfWidth,
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
};

const rayHeights = [zeroHeights[5], zeroHeights[2], zeroHeights[0], -zeroHeights[0]];

const drawRiemannRays = (
  ctx: Canvas,
  sun: Orb,
  w: number,
  h: number,
  opacity: number,
  time: number,
) => {
  const { critical, middle, bottom } = riemannPlot(w, h);

  for (const [index, height] of rayHeights.entries()) {
    drawLightRay(ctx, sun, { x: critical, y: zeroY(middle, bottom, height) }, {
      time,
      opacity,
      offset: index,
    });
  }
};

// Samples of ζ(½ + it) from the Euler-transformed eta series, spaced more closely near t = 0.
const positiveZetaSamples = [
  ...zetaTrace.map(([height, real, imaginary]) => ({ height, real, imaginary })),
  // Place the crossings at the same heights as the marked zeros.
  ...zeroHeights.map((height) => ({ height, real: 0, imaginary: 0 })),
].sort((a, b) => a.height - b.height);
const zetaSamples = [
  ...positiveZetaSamples.slice(1).reverse().map(({ height, real, imaginary }) => ({
    height: -height, real, imaginary: -imaginary,
  })),
  ...positiveZetaSamples,
];

const drawZetaTrace = (
  ctx: Canvas, spine: number, middle: number, bottom: number, scale: number,
  ink: string, opacity: number,
) => {
  const projected = zetaSamples.map(({ height, real, imaginary }) => {
    // Look slightly across the output plane. Positive depth is closer to the reader.
    const perspective = scale / (1 - imaginary * 0.15);
    return {
      x: spine + (real + imaginary * 0.42) * perspective,
      y: zeroY(middle, bottom, height) - imaginary * 0.37 * perspective,
      depth: imaginary,
    };
  });

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  for (const foreground of [false, true]) {
    ctx.globalAlpha = opacity * (foreground ? 0.43 : 0.19);
    ctx.beginPath();
    let drawing = false;
    for (let i = 1; i < projected.length; i++) {
      const before = projected[i - 1];
      const after = projected[i];
      const near = before.depth + after.depth > 0;
      if (near !== foreground) {
        drawing = false;
        continue;
      }
      if (!drawing) ctx.moveTo(before.x, before.y);
      ctx.lineTo(after.x, after.y);
      drawing = true;
    }
    ctx.stroke();
  }

  ctx.restore();
};

const drawRiemann = (
  ctx: Canvas,
  w: number,
  h: number,
  opacity: number,
  reveal: number,
  { ink, grid, muted, paper }: Palette,
) => {
  const { left, right, top, bottom, middle, critical } = riemannPlot(w, h);
  const fontSize = Math.max(11, Math.min(16, w / 33));
  const traceOpacity = opacity * ease(clamp((reveal - 0.28) / 0.52));
  ctx.save();
  if (traceOpacity > 0) {
    drawZetaTrace(
      ctx, critical, middle, bottom, Math.min(w * 0.106, h * 0.115),
      ink, traceOpacity,
    );
  }
  ctx.globalAlpha = opacity;
  ctx.font = `500 ${fontSize}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.strokeStyle = grid;
  ctx.fillStyle = ink;
  drawLine(ctx, left, top, left, bottom);
  drawLine(ctx, right, top, right, bottom);
  drawLine(ctx, left - 15, middle, right + 14, middle);

  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = muted;
  drawLine(ctx, critical, top, critical, bottom);
  ctx.setLineDash([]);
  ctx.textAlign = "center";
  ctx.fillText("0", left, bottom + 14);
  ctx.fillText("½", critical, bottom + 14);
  ctx.fillText("1", right, bottom + 14);

  if (traceOpacity > 0) {
    const label = "ζ(s)";
    const labelSize = Math.max(18, Math.min(28, w * 0.057));
    const x = right - w * 0.06;
    const y = middle - Math.max(labelSize / 2 + 4, h * 0.052);
    ctx.font = `italic 600 ${labelSize}px Georgia, serif`;
    const width = ctx.measureText(label).width;
    ctx.globalAlpha = traceOpacity;
    ctx.fillStyle = paper;
    ctx.fillRect(x - width / 2 - 3, y - labelSize / 2, width + 6, labelSize);
    ctx.fillStyle = ink;
    ctx.fillText(label, x, y);
  }

  zeroHeights.forEach((height, index) => {
    ctx.globalAlpha = opacity * ease(clamp(reveal * 1.7 - index * 0.13));

    for (const sign of [-1, 1]) {
      const y = zeroY(middle, bottom, sign * height);
      ctx.fillStyle = orange;
      drawCircle(ctx, critical, y, 2.9);
    }
  });

  ctx.restore();
};

const logPrice = (price: number) => -Math.log10(price);

const pointAlongYears = (points: readonly Point[], progress: number) => {
  const last = points[points.length - 1];
  const year = blend(points[0][0], last[0], progress);
  const index = points.findIndex(([years]) => years >= year);
  if (index === 0) return points[0];
  if (index < 0) return last;

  const [start, end] = [points[index - 1], points[index]];
  const amount = (year - start[0]) / (end[0] - start[0]);
  return [year, 10 ** -blend(logPrice(start[1]), logPrice(end[1]), amount)];
};

const chartHeadingY = (width: number) => width < 340 ? 36 : 13;

const priceTicks = [
  [1, "Start"],
  [1e-3, "Thousandth"],
  [1e-6, "Millionth"],
  [1e-9, "Billionth"],
] as const;

const drawPrices = (
  ctx: Canvas,
  w: number,
  h: number,
  opacity: number,
  travel: number,
  { ink, grid, muted, paper }: Palette,
) => {
  const fontSize = Math.max(10, Math.min(15, w / 34));
  const heading = chartHeadingY(w);
  const top = heading + Math.max(16, fontSize * 1.6);
  const bottom = h - fontSize * 4;
  const yearsShown = 82;
  const sun = pointAlongYears(prices.ai, travel);

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.font = `500 ${fontSize}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink;
  ctx.fillText("Relative price · log scale", 8, heading);

  const left = Math.ceil(Math.max(...priceTicks.map(([, label]) => ctx.measureText(label).width))) + 12;
  const widths = series.map(({ label }) => ctx.measureText(label).width);
  const electricityWidth = ctx.measureText(electricityPrice.label).width;
  const right = w - 14 - electricityWidth;
  const x = (year: number) => blend(left, right, year / yearsShown);
  const y = (price: number) => blend(top, bottom, logPrice(price) / 11.3);

  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.fillStyle = muted;
  ctx.textAlign = "right";

  for (const [price, label] of priceTicks) {
    drawLine(ctx, left, y(price), right, y(price));
    ctx.fillText(label, left - 8, y(price));
  }

  drawLine(ctx, left, top, left, bottom);
  drawLine(ctx, left, bottom, right, bottom);
  ctx.textAlign = "center";

  const years = right - left < 86 ? [0, 40, 80] : [0, 20, 40, 60, 80];
  for (const year of years) {
    ctx.fillText(String(year), x(year), bottom + fontSize * 1.3);
  }

  ctx.globalAlpha = opacity;
  ctx.fillText("Years since start of price decline", (left + right) / 2, bottom + fontSize * 2.8);

  const trace = (points: readonly Point[], colour: string, dash: number[], width: number) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();

    for (const [year, price] of points) ctx.lineTo(x(year), y(price));

    ctx.stroke();
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 2, top - 2, right - left + 4, bottom - top + 4);
  ctx.clip();

  for (const { points, colour, dash } of series.slice(1)) trace(points, colour, dash, 1.45);
  trace(prices.ai.slice(0, 2), aiPrice.colour, [3, 4], 1.5);
  trace(prices.ai.slice(1), aiPrice.colour, [], 1.8);
  ctx.restore();

  const labels = series.map(({ label, points }, index) => {
    const last = points[points.length - 1];
    const [year, price] = pointAlongYears(points, Math.min(1, yearsShown / last[0]));
    const pointX = x(year);
    const labelWidth = widths[index];
    const gap = label === aiPrice.label ? 10 : 6;
    const rightOfLine = Math.min(pointX + gap, w - labelWidth - 7);
    // The computing line passes to the right of DNA's endpoint in the overview.
    const tuckUnder = label === "DNA sequencing" ? ease(clamp((yearsShown - 28) / 20)) : 0;
    const underLine = pointX - labelWidth * blend(0.9, 0.48, clamp((w - 250) / 245));

    return {
      label, width: labelWidth,
      x: blend(rightOfLine, Math.max(8, underLine), tuckUnder),
      y: blend(y(price), Math.min(y(price) + fontSize * 2.15 + 4, y(10 ** -7.5)), tuckUnder),
    };
  }).sort((a, b) => a.y - b.y);

  ctx.globalAlpha = opacity;
  ctx.textAlign = "left";
  const labelGap = fontSize + 4;

  for (const [index, label] of labels.entries()) {
    for (const previous of labels.slice(0, index)) {
      const overlap = label.x < previous.x + previous.width + 5 &&
        previous.x < label.x + label.width + 5;
      if (overlap) label.y = Math.max(label.y, previous.y + labelGap);
    }

    ctx.fillStyle = paper;
    ctx.fillRect(label.x - 2, label.y - fontSize * 0.52, label.width + 4, fontSize * 1.04);
    ctx.fillStyle = ink;
    ctx.fillText(label.label, label.x, label.y);
  }

  ctx.restore();
  return [x(sun[0]), y(sun[1])] as const;
};

// Stanford AI Index 2025, Figure 2.1.38. Counts as plotted, with first publication dates.
const modelSizes = [
  { date: Date.UTC(2022, 3, 5), name: "PaLM", billions: 540 },
  { date: Date.UTC(2023, 1, 27), name: "LLaMA", billions: 65 },
  { date: Date.UTC(2023, 6, 18), name: "Llama 2", billions: 34 },
  { date: Date.UTC(2023, 8, 27), name: "Mistral", billions: 7 },
  { date: Date.UTC(2024, 3, 22), name: "Phi-3-mini", billions: 3.8 },
];

const drawModelSizes = (
  ctx: Canvas, w: number, h: number, opacity: number, travel: number, palette: Palette,
): Orb => {
  const font = Math.max(10, Math.min(14, w / 36));
  const left = font * 3.3;
  const right = w - font * 1.5;
  const bottom = h - font * 2.25;
  const start = Date.UTC(2022, 0);
  const end = Date.UTC(2024, 5);
  const x = (date: number) => blend(left, right, (date - start) / (end - start));
  const largest = Math.min(17, Math.max(9, Math.min(w, h) * 0.052));
  const smallest = Math.min(4, largest * 0.34);

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.font = `500 ${font}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = palette.ink;
  const title = "Smallest models above 60% on MMLU";
  const wrap = ctx.measureText(title).width > w - 16;
  const heading = chartHeadingY(w);
  ctx.fillText(wrap ? "Smallest models" : title, 8, heading);
  if (wrap) ctx.fillText("Above 60% on MMLU", 8, heading + font * 1.25);
  const subtitle = heading + font * (wrap ? 2.65 : 1.45);
  ctx.fillStyle = palette.muted;
  ctx.fillText("Parameters · log scale", 8, subtitle);

  const top = subtitle + font * 1.55;
  const y = (billions: number) => blend(bottom, top, Math.log10(billions) / 3);
  const points = modelSizes.map(({ date, billions }) => ({
    x: x(date),
    y: y(billions),
    radius: blend(smallest, largest, Math.log(billions / 3.8) / Math.log(540 / 3.8)),
  }));

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.textAlign = "right";
  for (const [billions, label] of [[1000, "1T"], [100, "100B"], [10, "10B"], [1, "1B"]] as const) {
    drawLine(ctx, left, y(billions), right, y(billions));
    ctx.fillText(label, left - 6, y(billions));
  }
  drawLine(ctx, left, top, left, bottom);
  ctx.textAlign = "center";
  for (const year of [2022, 2023, 2024]) {
    const tick = x(Date.UTC(year, 0));
    drawLine(ctx, tick, bottom, tick, bottom + 4);
    ctx.fillText(String(year), tick, bottom + font * 1.2);
  }

  ctx.strokeStyle = orange;
  ctx.globalAlpha = opacity * 0.68;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.stroke();

  const showNames = w >= 375 && h >= 215;
  points.forEach((point, index) => {
    ctx.globalAlpha = opacity;
    ctx.fillStyle = orange;
    drawCircle(ctx, point.x, point.y, 2.8);

    const { name, billions } = modelSizes[index];
    const label = showNames ? `${name} · ${billions}B` : `${billions}B`;
    const labelRight = index === 0 || index === 2;
    const gap = Math.max(10, point.radius + 6);
    ctx.fillStyle = palette.ink;
    ctx.textAlign = labelRight ? "left" : "right";
    ctx.fillText(label, point.x + (labelRight ? gap : -gap), point.y + (labelRight ? -4 : 8));
  });
  ctx.restore();

  const leg = travel * (points.length - 1);
  const index = Math.min(Math.floor(leg), points.length - 2);
  const [from, to] = [points[index], points[index + 1]];
  const amount = ease(leg - index);
  return { x: blend(from.x, to.x, amount), y: blend(from.y, to.y, amount), radius: blend(from.radius, to.radius, amount) };
};

const pieces = [
  {
    cutAngle: -2.45, cutBend: 0.09, colour: "#9378c5",
    endX: -0.68, endY: -1.31, endRadius: 0.34, delay: 0.07, travelBend: -0.15,
  },
  {
    cutAngle: -1.55, cutBend: -0.12, colour: "#409e8d",
    endX: 1.21, endY: -0.80, endRadius: 0.58, delay: 0.01, travelBend: 0.18,
  },
  {
    cutAngle: 0.38, cutBend: 0.12, colour: "#cc9b28",
    endX: 0.65, endY: 1.06, endRadius: 0.42, delay: 0.12, travelBend: 0.17,
  },
  {
    cutAngle: 1.54, cutBend: -0.09, colour: "#d6604c",
    endX: -1.28, endY: 0.46, endRadius: 0.64, delay: 0.04, travelBend: -0.12,
  },
];

const splitCentre = { x: 0.06, y: -0.08 };

const cut = ({ cutAngle: angle, cutBend }: (typeof pieces)[number]) =>
  Array.from({ length: 21 }, (_, i) => {
    const t = i / 20;
    const curve = Math.sin(Math.PI * t) * (1 - 2 * t) * cutBend * 2;
    const x = blend(splitCentre.x, Math.cos(angle), t) - Math.sin(angle) * curve;
    const y = blend(splitCentre.y, Math.sin(angle), t) + Math.cos(angle) * curve;
    return [x, y];
  });

const shards = pieces.map((piece, index) => {
  const next = pieces[(index + 1) % pieces.length];
  const start = piece.cutAngle;
  const end = next.cutAngle + (next.cutAngle < start ? Math.PI * 2 : 0);
  const angle = (start + end) / 2;
  const centreX = Math.cos(angle) * 0.45;
  const centreY = Math.sin(angle) * 0.45;
  const arc = Array.from({ length: 35 }, (_, i) => {
    const a = blend(start, end, (i + 1) / 36);
    return [Math.cos(a), Math.sin(a)];
  });

  // The adjacent pieces share each curved cut and the parent's outer edge.
  const outline = [...cut(piece), ...arc, ...cut(next).reverse().slice(0, -1)];
  const contour = outline.map(([x, y]) => ({
    x, y, angle: Math.atan2(y, x),
    finalAngle: Math.atan2(y - centreY, x - centreX),
  }));

  return { ...piece, centreX, centreY, contour };
});

const shardColours = shards.map(({ colour }) => colour);

const drawShards = (
  ctx: Canvas,
  { x, y, radius }: Orb,
  amount: number,
  motionTime: number,
  corners: ReturnType<typeof specialistCorners>,
  dispatch: number,
  working: number,
  stack: ReturnType<typeof drawStack> | undefined,
  stackArrival: number,
) => {
  const open = (start: number, end: number) => ease(clamp((amount - start) / (end - start)));
  const joined = 1 - open(0.10, 0.28);

  const fragments = shards.map((shard, index) => {
    const travel = open(shard.delay, 1);
    const roundness = open(shard.delay + 0.03, 0.91);
    const drift = open(0.62, 1) * Math.sin(motionTime * 0.72 + index * 1.9) * 1.4;
    const bend = Math.sin(travel * Math.PI) * shard.travelBend;
    const shiftX = (shard.endX - shard.centreX) * travel - bend * shard.endY;
    const shiftY = (shard.endY - shard.centreY) * travel + bend * shard.endX;
    const colour = mixColour(orange, shard.colour, open(0.17 + shard.delay, 0.82));

    const { modelX, modelY, activeScale } = corners[index];
    const startX = x + radius * (shard.centreX + shiftX);
    const startY = y + radius * (shard.centreY + shiftY) + drift;
    const cx = blend(startX, modelX, dispatch);
    const modelDrift = activeScale < 1 ? drift * (1 - working) : drift;
    const cy = blend(startY, modelY + modelDrift * 0.5, dispatch) -
      Math.sin(dispatch * Math.PI) * (modelX - startX) * 0.06;
    const scale = radius * blend(1, 0.64, dispatch) * blend(1, activeScale, working);

    const target = stack?.[index];
    const stackScale = radius * 0.64 * (target?.scale ?? 1);
    const targetScale = target?.growth
      ? blend(stackScale, target.growth.radius / shard.endRadius, target.growth.amount)
      : stackScale;

    return {
      shard, roundness, bend, colour,
      cx: target ? blend(cx, target.x, stackArrival) : cx,
      cy: target ? blend(cy, target.y, stackArrival) : cy,
      scale: blend(scale, targetScale, stackArrival),
      opacity: target ? blend(1, target.opacity, stackArrival) : 1,
    };
  });

  if (joined > 0) drawGlow(ctx, x, y, radius, orange, joined);

  for (const { shard, cx, cy, scale, colour, opacity } of fragments) {
    drawGlow(ctx, cx, cy, scale * shard.endRadius, colour, opacity * (1 - joined));
  }

  if (joined > 0) {
    ctx.save();
    ctx.globalAlpha = joined;
    drawOrb(ctx, x, y, radius, motionTime);
    ctx.restore();
  }

  ctx.save();
  for (const [index, fragment] of fragments.entries()) {
    const { shard, roundness, bend, cx, cy, scale, colour, opacity } = fragment;
    if (opacity === 0) continue;

    ctx.globalAlpha = opacity;
    ctx.fillStyle = colour;
    ctx.beginPath();

    for (const point of shard.contour) {
      const parent = orbOutline(point.angle, motionTime);
      const angle = point.finalAngle + bend * 2;
      const size = shard.endRadius * orbOutline(angle, motionTime + index * 1.7);
      const px = blend(point.x * parent - shard.centreX, Math.cos(angle) * size, roundness);
      const py = blend(point.y * parent - shard.centreY, Math.sin(angle) * size, roundness);
      ctx.lineTo(cx + scale * px, cy + scale * py);
    }

    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
};

export const drawOpening = (
  ctx: Canvas, w: number, h: number, time: number, step: number, palette: Palette,
  specialistTime: number | null,
  routing: RiverRouting,
  chipMark: HTMLImageElement | undefined,
) => {
  const progress = (from: number, to: number) => clamp((step - from) / (to - from));
  const phase = (from: number, to: number) => ease(progress(from, to));
  const centreX = w / 2;
  const centreY = h / 2;
  const radius = Math.min(w, h) * 0.09;
  const rocket = phase(0.65, 1.0) * (1 - phase(2.105, 2.18));
  const rocketWork = phase(0.74, 0.99) * (1 - phase(2.01, 2.20));
  const riemann = phase(2.11, 2.29) * (1 - phase(2.78, 3.18));
  const priceEntry = phase(2.8, 3.25);
  const priceHistory = priceEntry * (1 - phase(3.93, 4.08));
  const followPrice = priceEntry * (1 - phase(4.20, 4.23));
  const sizeOpacity = phase(4.08, 4.20) * (1 - phase(5.95, 6.10));
  const followSize = phase(3.94, 4.20) * (1 - phase(5.93, 6.19));
  const split = progress(6.22, 6.82);
  const float = 1 - Math.max(riemann, followPrice, followSize);
  const motionTime = time * blobMotionSpeed;
  const chartSize = Math.max(5, radius * 0.13);
  const lift = phase(1.72, 2.2) * (1 - phase(2.8, 3.22));

  // The canvas can retain drawing settings between scenes and preview updates.
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, w, h);

  if (riemann > 0) drawRiemann(ctx, w, h, riemann, phase(2.02, 2.67), palette);

  let x = centreX - w * lift * 0.18 + Math.sin(motionTime * 0.57) * 3 * float;
  let y = centreY - h * lift * 0.28 + Math.sin(motionTime * 0.83) * 3 * float;
  let size = radius * blend(1, 0.41, lift);

  if (rocket > 0) {
    const model = drawRocketAssembly(ctx, w, h, step, rocket, orange, palette);
    x = blend(x, model.x, rocketWork);
    y = blend(y, model.y, rocketWork);
    size = blend(size, model.radius, rocketWork);
  }

  if (followPrice > 0 && followSize < 1) {
    const [px, py] = drawPrices(ctx, w, h, priceHistory, phase(3.02, 3.78), palette);
    x = blend(x, px, followPrice);
    y = blend(y, py, followPrice);
    size = blend(size, chartSize, followPrice);
  }

  if (followSize > 0) {
    const model = drawModelSizes(ctx, w, h, sizeOpacity, progress(4.20, 4.82), palette);
    x = blend(x, model.x, followSize);
    y = blend(y, model.y, followSize);
    size = blend(size, model.radius, followSize);
  }

  const sun = { x, y, radius: size };

  if (split > 0) {
    const corners = specialistCorners(w, h);
    const dispatch = phase(6.83, specialistReveal.end);
    const activity = phase(specialistReveal.start, specialistReveal.end);
    const stackArrival = phase(7.90, 8.50);
    const taskOpacity = activity * (1 - stackArrival);

    if (taskOpacity > 0) {
      const models = drawSpecialistTasks(ctx, corners, shardColours, palette.ink, specialistTime, taskOpacity);
      models.forEach((model, index) => {
        if (!model) return;
        const corner = corners[index];
        corner.modelX = blend(corner.modelX, model.x, activity);
        corner.modelY = blend(corner.modelY, model.y, activity);
      });
    }
    const stack = stackArrival > 0
      ? drawStack(ctx, w, h, motionTime, step - 1, palette, shardColours, chipMark, routing, (x, y, radius, colour, opacity, shape) => {
        if (opacity === 0) return;

        ctx.save();
        ctx.globalAlpha = opacity;
        drawGlow(ctx, x, y, radius, colour);
        drawOrb(ctx, x, y, radius, motionTime, colour, shape);
        ctx.restore();
      }, (points, radius, shapes, colour = shardColours[0]) =>
        drawConnectedBlobs(ctx, points, radius, motionTime, colour, shapes))
      : undefined;

    drawShards(ctx, sun, split, motionTime, corners, dispatch, activity, stack, stackArrival);
  } else {
    const rays = riemann * phase(1.9, 2.18) * (1 - phase(2.68, 3.02));
    if (rays > 0) drawRiemannRays(ctx, sun, w, h, rays, time);
    drawGlow(ctx, x, y, size, orange);
    drawOrb(ctx, x, y, size, motionTime);
  }

  return [priceHistory, sizeOpacity] as const;
};
