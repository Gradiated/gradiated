import { drawMaths } from "./mathsWriting";

type Canvas = CanvasRenderingContext2D;
type Point = readonly [number, number];

const stroke = (ctx: Canvas, points: readonly Point[]) => {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.stroke();
};

const dot = (ctx: Canvas, x: number, y: number, radius: number) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
};

const easeBetween = (value: number, from: number, to: number) => {
  const progress = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return progress * progress * (3 - 2 * progress);
};

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

const drawClause = (ctx: Canvas, unit: number, time: number | null, colour: string): Point => {
  const left = -0.20 * unit;
  const right = 0.20 * unit;
  const top = -0.115 * unit;
  const bottom = 0.30 * unit;
  const fold = unit * 0.075;
  const corner = unit * 0.025;
  ctx.beginPath();
  ctx.moveTo(left + corner, top);
  ctx.lineTo(right - fold, top);
  ctx.lineTo(right, top + fold);
  ctx.lineTo(right, bottom - corner);
  ctx.quadraticCurveTo(right, bottom, right - corner, bottom);
  ctx.lineTo(left + corner, bottom);
  ctx.quadraticCurveTo(left, bottom, left, bottom - corner);
  ctx.lineTo(left, top + corner);
  ctx.quadraticCurveTo(left, top, left + corner, top);
  ctx.stroke();
  stroke(ctx, [[right - fold, top], [right - fold, top + fold], [right, top + fold]]);

  ctx.font = `500 ${Math.max(9, unit * 0.121)}px sans-serif`;
  ctx.textAlign = "left";
  ctx.fillText("§", left + unit * 0.055, -unit * 0.005);

  const start = -unit * 0.13;
  stroke(ctx, [[-unit * 0.024, -unit * 0.005], [unit * 0.095, -unit * 0.005]]);
  stroke(ctx, [[start, unit * 0.196], [unit * 0.035, unit * 0.196]]);

  const t = time === null ? 0.64 : (time / 4.25) % 1;
  const phase = (from: number, to: number) => easeBetween(t, from, to);
  const hopOn = phase(0.06, 0.32);
  const hopOff = phase(0.77, 0.99);
  const load = phase(0.26, 0.36) * (1 - phase(0.39, 0.74));
  const tilt = -0.32 * load * Math.cos((t - 0.355) * 25);

  ctx.save();
  ctx.fillStyle = colour + "22";
  ctx.fillRect(start - 2, unit * 0.068, unit * 0.28 + 4, unit * 0.07);
  ctx.strokeStyle = colour;
  stroke(ctx, [[start, unit * 0.103], [unit * 0.13, unit * 0.103]]);
  ctx.restore();

  const pivotY = top - unit * 0.21;
  const footY = top - unit * 0.016;
  const beam = unit * 0.16;
  const beamX = Math.cos(tilt) * beam;
  const beamY = Math.sin(tilt) * beam;
  stroke(ctx, [[0, pivotY - unit * 0.026], [0, footY]]);
  stroke(ctx, [[-unit * 0.061, footY], [unit * 0.061, footY]]);
  stroke(ctx, [[-beamX, pivotY - beamY], [beamX, pivotY + beamY]]);

  const hanger = unit * 0.092;
  const pan = unit * 0.067;

  for (const side of [-1, 1]) {
    const x = side * beamX;
    const tipY = pivotY + side * beamY;
    const panY = tipY + hanger;
    stroke(ctx, [[x - pan, panY], [x, tipY], [x + pan, panY]]);
    ctx.beginPath();
    ctx.moveTo(x - pan, panY);
    ctx.quadraticCurveTo(x, panY + unit * 0.067, x + pan, panY);
    ctx.stroke();
  }

  const homeX = -unit * 0.31;
  const homeY = pivotY + unit * 0.014;
  const panY = pivotY - beamY + hanger;
  const seated = hopOn * (1 - hopOff);
  const jump = (Math.sin(hopOn * Math.PI) + Math.sin(hopOff * Math.PI)) * unit * 0.145;
  return [mix(homeX, -beamX, seated), mix(homeY, panY - unit * 0.027, seated) - jump];
};

const drawFilter = (ctx: Canvas, unit: number, time: number | null, colour: string): Point => {
  const input = -unit * 0.43;
  const join = -unit * 0.18;
  const fork = unit * 0.025;
  const output = unit * 0.15;
  const offset = unit * 0.152;
  const clock = time === null ? 0.61 : time / 3.25;
  const t = clock % 1;
  const accepting = Math.floor(clock) % 2 === 0;
  const lane = accepting ? -offset : offset;
  const phase = (from: number, to: number) => easeBetween(t, from, to);
  const ink = ctx.fillStyle;
  const opacity = ctx.globalAlpha;
  const arrival = phase(0.62, 0.72) * (1 - phase(0.83, 1));

  stroke(ctx, [[input, 0], [join, 0]]);
  ctx.font = `500 ${Math.max(9.5, unit * 0.106)}px sans-serif`;
  ctx.textAlign = "left";

  for (const accept of [true, false]) {
    const y = accept ? -offset : offset;
    const marker = output + unit * 0.037;
    const size = unit * 0.052;
    const markColour = accept ? "#56823e" : colour;

    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.moveTo(join, 0);
    const arm = (fork - join) / 3;
    ctx.bezierCurveTo(join + arm, 0, fork - arm, y, fork, y);
    ctx.lineTo(output, y);
    ctx.stroke();

    if (accept === accepting && arrival > 0) {
      ctx.globalAlpha = opacity * arrival * 0.15;
      ctx.fillStyle = markColour;
      dot(ctx, marker + size / 2, y, size * 0.96);
      ctx.globalAlpha = opacity;
    }

    ctx.strokeStyle = markColour;
    if (accept) {
      stroke(ctx, [[marker, y], [marker + size * 0.32, y + size * 0.39], [marker + size, y - size * 0.40]]);
    } else {
      stroke(ctx, [[marker, y - size * 0.37], [marker + size * 0.78, y + size * 0.37]]);
      stroke(ctx, [[marker, y + size * 0.37], [marker + size * 0.78, y - size * 0.37]]);
    }

    ctx.fillStyle = ink;
    ctx.fillText(accept ? "accept" : "reject", marker + size + unit * 0.022, y);
  }

  const intake = join - input;
  const bend = Math.hypot(fork - join, lane);
  const routeLength = intake + bend + output - fork;
  const alongRoute = (distance: number): Point => {
    if (distance < intake) return [input + distance, 0];
    if (distance < intake + bend) {
      const turn = (distance - intake) / bend;
      return [mix(join, fork, turn), lane * easeBetween(turn, 0, 1)];
    }
    return [output - (routeLength - distance), lane];
  };

  const approach = phase(0.0, 0.30);
  const push = phase(0.30, 0.73);
  const retreat = phase(0.75, 1);
  const position = intake * approach + (routeLength - intake) * push;
  const [itemX, itemY] = alongRoute(position);
  const [pushX, pushY] = alongRoute(position - unit * 0.072);
  ctx.globalAlpha = opacity * phase(0.0, 0.11) * (1 - phase(0.72, 0.88));
  ctx.fillStyle = ink;
  dot(ctx, itemX, itemY, Math.max(1.7, unit * 0.018));

  const homeX = input + unit * 0.09;
  const homeY = -unit * 0.235;
  const contact = phase(0.04, 0.29) * (1 - retreat);
  const x = homeX + (pushX - homeX) * contact;
  const y = homeY + (pushY - homeY) * contact - Math.sin(retreat * Math.PI) * unit * 0.075;
  return [x, y];
};

const translations = [
  ["Hello", "Bonjour"],
  ["Thanks", "Merci"],
  ["Yes", "Oui"],
  ["Water", "Eau"],
] as const;

const drawTranslation = (ctx: Canvas, unit: number, time: number | null, colour: string): Point => {
  const clock = time === null ? 0.84 : time / 4.6;
  const t = clock % 1;
  const [english, french] = translations[Math.floor(clock) % translations.length];
  const phase = (from: number, to: number) => easeBetween(t, from, to);
  const read = phase(0.09, 0.31);
  const glide = phase(0.32, 0.53);
  const returnHome = phase(0.84, 1);
  const centre = unit * 0.246;
  const startX = -centre - unit * 0.069;
  const readingX = startX + read * unit * 0.138;
  const modelX = mix(mix(readingX, centre, glide), startX, returnHome);
  const modelY = -unit * (0.252 + 0.096 * (Math.sin(glide * Math.PI) + Math.sin(returnHome * Math.PI)));
  const fontSize = Math.max(10, unit * 0.133);
  const ink = ctx.fillStyle;
  const opacity = ctx.globalAlpha;
  const wordOpacity = phase(0, 0.075) * (1 - phase(0.92, 1));

  ctx.font = `500 ${fontSize}px sans-serif`;
  ctx.textAlign = "center";
  ctx.globalAlpha = opacity * wordOpacity;
  ctx.fillText(english, -centre, 0);

  ctx.strokeStyle = colour;
  ctx.globalAlpha = opacity * phase(0.07, 0.15) * (1 - phase(0.27, 0.34)) * 0.7;
  const underline = unit * 0.041;
  stroke(ctx, [[readingX - underline, fontSize * 0.64], [readingX + underline, fontSize * 0.64]]);

  for (const start of [0.52, 0.59, 0.66]) {
    const travel = Math.max(0, Math.min(1, (t - start) / 0.20));
    const y = unit * mix(-0.17, -0.049, travel);
    const spread = unit * mix(0.025, 0.089, travel);
    ctx.globalAlpha = opacity * Math.sin(travel * Math.PI) * 0.75;
    ctx.beginPath();
    ctx.moveTo(centre - spread, y);
    ctx.quadraticCurveTo(centre, y + spread * 0.62, centre + spread, y);
    ctx.stroke();
  }

  const spoken = phase(0.59, 0.8);
  const wordWidth = ctx.measureText(french).width;
  const left = centre - wordWidth / 2;
  const edge = left + mix(-2, wordWidth + fontSize * 0.5, spoken);
  const reveal = ctx.createLinearGradient(edge - fontSize * 0.34, 0, edge, 0);
  reveal.addColorStop(0, String(ink));
  reveal.addColorStop(1, "transparent");
  ctx.fillStyle = reveal;
  ctx.textAlign = "left";
  ctx.globalAlpha = opacity * wordOpacity;
  ctx.fillText(french, left, 0);

  return [modelX, modelY];
};

const activities: {
  x: number;
  y: number;
  activeScale: number;
  draw: (ctx: Canvas, unit: number, time: number | null, colour: string) => Point | void;
}[] = [
  { x: 0.25, y: 0.31, activeScale: 0.56, draw: (ctx, unit, time) => drawMaths(ctx, unit, time ?? 0) },
  { x: 0.75, y: 0.31, activeScale: 0.5, draw: drawClause },
  { x: 0.75, y: 0.74, activeScale: 0.65, draw: drawTranslation },
  { x: 0.25, y: 0.74, activeScale: 0.49, draw: drawFilter },
];

export const specialistCorners = (width: number, height: number) => {
  const unit = Math.min(width * 0.43, height * 0.36);

  return activities.map(({ x, y, activeScale, draw }) => ({
    x: x * width,
    y: y * height,
    modelX: x * width - unit * 0.26,
    modelY: y * height - unit * 0.37,
    unit,
    activeScale,
    draw,
  }));
};

export const drawSpecialistTasks = (
  ctx: Canvas,
  corners: ReturnType<typeof specialistCorners>,
  colours: readonly string[],
  ink: string,
  time: number | null,
  opacity: number,
) => {
  return corners.map(({ x, y, unit, draw }, index) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = opacity;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1, unit * 0.013);
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    const model = draw(ctx, unit, time, colours[index]);
    ctx.restore();
    return model ? { x: x + model[0], y: y + model[1] } : undefined;
  });
};
