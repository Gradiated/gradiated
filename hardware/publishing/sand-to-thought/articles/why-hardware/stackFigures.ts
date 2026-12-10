import { drawTaskEquation } from "./mathsWriting";
import { drawStackOptions, drawStackRivers, modelInlets, originalOptions, overviewColumns } from "./stackOverview";

type Canvas = CanvasRenderingContext2D;
type Point = readonly [number, number];
type WireCurve = { from: Point; out: Point; into: Point; to: Point };
type Model = {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  growth?: { radius: number; amount: number };
};
type Palette = { ink: string; muted: string; grid: string; paper: string };
type Phase = (from: number, to: number) => number;
export type ModelShape = { square: number; triangle: number };
type DrawConnectedModels = (points: readonly Point[], radius: number, shapes?: readonly ModelShape[], colour?: string) => void;
type DrawModel = (x: number, y: number, radius: number, colour: string, opacity: number, shape?: ModelShape) => void;

const blend = (from: number, to: number, amount: number) => from + (to - from) * amount;
export const mixColour = (from: string, to: string, amount: number) =>
  "#" + [1, 3, 5].map((offset) => {
    const start = parseInt(from.slice(offset, offset + 2), 16);
    const end = parseInt(to.slice(offset, offset + 2), 16);
    return Math.round(blend(start, end, amount)).toString(16).padStart(2, "0");
  }).join("");

const along = (from: Point, to: Point, amount: number): Point =>
  [blend(from[0], to[0], amount), blend(from[1], to[1], amount)];

const curve = (from: Point, control: Point, to: Point, amount: number): Point =>
  along(along(from, control, amount), along(control, to, amount), amount);

const alongWire = ({ from, out, into, to }: WireCurve, amount: number): Point =>
  along(curve(from, out, into, amount), curve(out, into, to, amount), amount);

const traceWire = (ctx: Canvas, { out, into, to }: WireCurve) =>
  ctx.bezierCurveTo(...out, ...into, ...to);

const stroke = (ctx: Canvas, points: readonly Point[]) => {
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.stroke();
};

const box = (ctx: Canvas, x: number, y: number, w: number, h: number, radius: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.stroke();
};

const drawMachine = (
  ctx: Canvas,
  { x, width, mouth, top, bottom, spout, outlet }: {
    x: number; width: number; mouth: number; top: number; bottom: number; spout: number; outlet: number;
  },
  time: number,
  activity: number,
  icon: number,
  enclosure: number,
  { ink, muted, paper }: { ink: string; muted: string; paper: string },
) => {
  const half = width / 2;
  const shoulder = Math.min(6, width * 0.048);
  const neck = width * 0.095;

  ctx.fillStyle = paper;
  ctx.strokeStyle = ink;
  ctx.lineWidth = blend(blend(1.5, 3, icon), 4.6, enclosure);

  // Open funnels meet the chamber at the top and bottom.
  ctx.beginPath();
  ctx.moveTo(x - width * 0.37, mouth);
  ctx.quadraticCurveTo(x - width * 0.33, mouth + 5, x - neck, top);
  ctx.lineTo(x + neck, top);
  ctx.quadraticCurveTo(x + width * 0.32, mouth + 6, x + width * 0.36, mouth + 1);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x, mouth, width * 0.365, Math.min(3.5, width * 0.027), 0.01, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - width * 0.32, bottom - 1);
  ctx.quadraticCurveTo(x - width * 0.22, bottom + 5, x - outlet, spout - 5);
  ctx.lineTo(x - outlet, spout);
  ctx.quadraticCurveTo(x, spout + 2, x + outlet, spout);
  ctx.lineTo(x + outlet, spout - 5);
  ctx.quadraticCurveTo(x + width * 0.23, bottom + 4, x + width * 0.32, bottom);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - half + shoulder, top + 1);
  ctx.quadraticCurveTo(x, top - 2, x + half - shoulder, top);
  ctx.quadraticCurveTo(x + half + 1, top, x + half, top + shoulder);
  ctx.lineTo(x + half - 1, bottom - shoulder);
  ctx.quadraticCurveTo(x + half - 1, bottom + 1, x + half - shoulder, bottom);
  ctx.quadraticCurveTo(x, bottom + 2, x - half + shoulder, bottom);
  ctx.quadraticCurveTo(x - half, bottom, x - half, bottom - shoulder);
  ctx.lineTo(x - half - 1, top + shoulder);
  ctx.quadraticCurveTo(x - half - 1, top + 2, x - half + shoulder, top + 1);
  ctx.closePath();
  ctx.fill();
  if (enclosure > 0) {
    ctx.save();
    ctx.globalAlpha *= enclosure;
    ctx.fillStyle = "#202329";
    ctx.fill();
    ctx.restore();
  }
  ctx.stroke();

  ctx.lineWidth = 1;
  ctx.strokeStyle = muted;
  const lampY = top + (bottom - top) * 0.16;
  const lampRadius = Math.max(1.3, Math.min(2.5, width * 0.018));
  const opacity = ctx.globalAlpha;
  for (const [index, colour] of ["#c79b32", "#69a061", "#d76a55"].entries()) {
    const lampX = x + width * (0.17 + index * 0.106);
    const pulse = 0.5 + 0.5 * Math.sin(time * (5 + index * 1.5) + index * 2.4);
    ctx.globalAlpha = opacity * (1 - icon) * (0.45 + activity * pulse * 0.55);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(lampX, lampY, lampRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = opacity;
};

const chipTracks = [
  [[-0.341, 0.349], [-0.283, 0.611], [-0.364, 0.725], [-0.267, 0.811]],
  [[-0.102, 0.384], [-0.132, 0.616], [-0.06, 0.71], [-0.103, 0.791]],
  [[0.135, 0.353], [0.076, 0.638], [0.06, 0.71], [0.091, 0.82]],
  [[0.318, 0.423], [0.368, 0.617], [0.313, 0.742], [0.282, 0.802]],
] as const;

const chipSplitStart = 11.34;

const drawChip = (
  ctx: Canvas,
  { centre, middle, size, scale, railVisibility }: {
    centre: number; middle: number; size: number; scale: number; railVisibility: number;
  },
  phase: Phase,
  palette: Palette,
  mathsColour: string,
  mark: HTMLImageElement | undefined,
  incomingRadius: number,
  drawModel: DrawModel,
  drawConnectedModels: DrawConnectedModels,
) => {
  const appear = phase(10.77, 11.27);
  const focus = phase(11.13, 11.35);
  const left = centre - size / 2;
  const right = left + size;
  const top = middle - size / 2;
  const bottom = top + size;
  const input: Point = [centre, top + size * 0.14];
  const middleY = top + size * 0.71;
  const join: Point = [centre, top + size * 0.88];
  const pinLength = Math.min(13, size * 0.112);
  const radius = Math.max(3, Math.min(5.7, size * 0.054));
  const contactGap = radius * 0.9;
  const place = ([x, y]: Point): Point => [centre + x * size, top + y * size];
  const neighbourCentres = [place([-0.193, 0.508]), place([0.214, 0.552])];
  const motion = [
    phase(chipSplitStart, 11.465),
    phase(11.55, 11.605),
    phase(11.62, 11.665),
    phase(11.665, 11.715),
    phase(11.73, 11.77),
    phase(11.78, 11.875),
  ];
  const exit = phase(11.875, 11.95);
  const paths = chipTracks.map(([work, apart, middle, ready], index) => {
    const [pairX, pairY] = neighbourCentres[Math.floor(index / 2)];
    const inner = index === 1 || index === 2;
    const stops: Point[] = [
      input,
      place(work),
      [pairX + (index % 2 === 0 ? -contactGap : contactGap), pairY],
      place(apart),
      inner ? [centre + (index === 1 ? -contactGap : contactGap), middleY] : place(middle),
      place(ready),
      join,
    ];

    return stops.slice(1).map((to, segment): WireCurve => {
      const from = stops[segment];
      const previous = stops[segment - 1] ?? place([0, 0.02]);
      const next = stops[segment + 2] ?? place([0, 1.01]);
      return {
        from,
        out: [from[0] + (to[0] - previous[0]) / 6, from[1] + (to[1] - previous[1]) / 6],
        into: [to[0] - (next[0] - from[0]) / 6, to[1] - (next[1] - from[1]) / 6],
        to,
      };
    });
  });

  ctx.save();
  ctx.fillStyle = palette.paper;
  ctx.strokeStyle = palette.ink;

  ctx.globalAlpha = appear;
  ctx.strokeStyle = palette.ink;
  box(ctx, left, top, size, size, blend(3, 6, focus));
  if (mark) {
    const compact = Math.max(0, Math.min(1, (80 - size * scale) / 44));
    const contrast = compact * compact * (3 - 2 * compact);
    const watermark = blend(0.20, 0.26, focus);
    const markHeight = size * 0.74;
    const markWidth = markHeight * mark.naturalWidth / mark.naturalHeight;

    ctx.save();
    ctx.globalCompositeOperation = "difference";
    ctx.globalAlpha = appear * blend(watermark, 0.78, contrast);
    ctx.drawImage(mark, centre - markWidth / 2, middle - markHeight / 2, markWidth, markHeight);
    ctx.restore();
  }

  ctx.save();
  ctx.globalAlpha = appear * 0.79;
  ctx.strokeStyle = palette.muted;
  ctx.lineWidth = Math.min(3.7, size * 0.036);
  const pinStart = ctx.lineWidth / 2;

  for (let pin = -4; pin <= 4; pin++) {
    const offset = size * pin * 0.09;
    const x = centre + offset;
    const y = middle + offset;
    stroke(ctx, [[x, top - pinStart], [x, top - pinLength]]);
    stroke(ctx, [[x, bottom + pinStart], [x, bottom + pinLength]]);
    stroke(ctx, [[left - pinStart, y], [left - pinLength, y]]);
    stroke(ctx, [[right + pinStart, y], [right + pinLength, y]]);
  }
  ctx.restore();

  if (focus > 0 && railVisibility > 0) {
    ctx.globalAlpha = focus * railVisibility * 0.47;
    stroke(ctx, [[centre, top], input]);
    for (const path of paths) {
      ctx.beginPath();
      ctx.moveTo(...input);
      for (const wire of path) traceWire(ctx, wire);
      ctx.stroke();
    }
    stroke(ctx, [join, [centre, bottom]]);
  }

  if (focus > 0) {
    const interactions = [
      {
        centres: neighbourCentres,
        spread: phase(11.598, 11.645),
        opacity: phase(11.598, 11.61) * (1 - phase(11.618, 11.645)),
      },
      {
        centres: [[centre, middleY]],
        spread: phase(11.709, 11.754),
        opacity: phase(11.709, 11.721) * (1 - phase(11.729, 11.754)),
      },
    ];
    ctx.strokeStyle = mathsColour;
    for (const { centres, spread, opacity } of interactions) {
      if (opacity === 0) continue;
      ctx.globalAlpha = focus * opacity * 0.63;
      for (const [x, y] of centres) {
        ctx.beginPath();
        ctx.arc(x, y, radius * blend(1.45, 2.75, spread), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  ctx.restore();

  const segment = motion.findIndex((amount) => amount < 1);
  let result: { x: number; y: number; radius: number } | undefined;

  if (segment === -1) {
    const outlet = bottom + pinLength + radius * 1.45;
    result = { x: centre, y: blend(join[1], outlet, exit), radius: radius * 2 };
  } else if (motion[0] > 0) {
    const points = paths.map((path) => alongWire(path[segment], motion[segment]));

    const square = phase(11.619, 11.66);
    const triangle = phase(11.731, 11.77);
    const angular = 1 - phase(11.803, 11.835);
    const shapes = points.map((_, index) => {
      const middle = index === 1 || index === 2;
      return {
        square: square * angular * (middle ? 1 - triangle : 1),
        triangle: middle ? triangle * angular : 0,
      };
    });

    if (segment === 0) {
      drawConnectedModels(points, blend(incomingRadius, radius, phase(chipSplitStart, 11.44)));
    } else if (segment === motion.length - 1) {
      drawConnectedModels(points, blend(radius, radius * 2, phase(11.835, 11.875)), shapes);
    } else {
      points.forEach(([x, y], index) => drawModel(x, y, radius, mathsColour, 1, shapes[index]));
    }
  }

  return { input, result };
};

const drawCoolingTank = (
  ctx: Canvas,
  { centre, middle, span, scale }: { centre: number; middle: number; span: number; scale: number },
  h: number,
  time: number,
  phase: Phase,
  palette: Palette,
) => {
  const reveal = phase(12.14, 12.33);
  const heat = phase(12.29, 12.59);
  const unit = Math.min(span * 0.42, h * 0.34, 156) * scale;
  const surfaceY = middle - Math.min(unit * 0.56, h * 0.173);
  const pipeRadius = unit * 0.095;
  const reach = Math.min(span * 0.43, unit * 1.34);
  const blue = "#429ab8";
  const red = "#f65347";
  const heaterWidth = unit * 0.89;
  const depthX = unit * 0.24;
  const depthY = unit * 0.12;
  const heaterLeft = centre - (heaterWidth + depthX) / 2;
  const heaterRight = heaterLeft + heaterWidth;
  const heaterTop = middle - unit * 0.20;
  const heaterBottom = middle + unit * 0.20;
  const pipeY = (heaterTop + heaterBottom - depthY) / 2;
  const inlet: Point = [centre - reach, pipeY];
  const outlet: Point = [centre + reach, pipeY];
  const face = (points: readonly Point[]) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };

  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.lineWidth = 1.1;

  const water = ctx.createRadialGradient(centre, middle - unit * 0.13, 0, centre, middle - unit * 0.13, unit * 0.94);
  water.addColorStop(0, "#429ab847");
  water.addColorStop(0.54, "#429ab82a");
  water.addColorStop(1, "#429ab800");
  ctx.fillStyle = water;
  ctx.fillRect(centre - unit, middle - unit * 1.08, unit * 2, unit * 2);

  ctx.globalAlpha = reveal * heat * (0.91 + Math.sin(time * 2.9) * 0.08);
  const glow = ctx.createRadialGradient(centre, middle, 0, centre, middle, unit * 0.72);
  glow.addColorStop(0, "#f6534799");
  glow.addColorStop(0.52, "#f653473a");
  glow.addColorStop(1, "#f6534700");
  ctx.fillStyle = glow;
  ctx.fillRect(centre - unit, middle - unit, unit * 2, unit * 2);

  ctx.globalAlpha = reveal * (0.46 + heat * 0.54);
  ctx.strokeStyle = red;
  ctx.fillStyle = "#af302b";
  face([[heaterLeft, heaterTop], [heaterRight, heaterTop], [heaterRight, heaterBottom], [heaterLeft, heaterBottom]]);
  ctx.fillStyle = "#fa7964";
  face([[heaterLeft, heaterTop], [heaterLeft + depthX, heaterTop - depthY], [heaterRight + depthX, heaterTop - depthY], [heaterRight, heaterTop]]);
  ctx.fillStyle = "#782b2a";
  face([[heaterRight, heaterTop], [heaterRight + depthX, heaterTop - depthY], [heaterRight + depthX, heaterBottom - depthY], [heaterRight, heaterBottom]]);

  const pipeTop = pipeY - pipeRadius;
  const pipeBottom = pipeY + pipeRadius;
  const rimRadius = pipeRadius * 0.35;
  const socketX = heaterRight + depthX / 2;
  ctx.globalAlpha = reveal;
  ctx.fillStyle = "#54211f";
  ctx.strokeStyle = "#c77c70";
  ctx.beginPath();
  ctx.ellipse(socketX, pipeY, pipeRadius * 0.54, pipeRadius * 1.19, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();

  ctx.globalAlpha = reveal * 0.92;
  ctx.strokeStyle = palette.muted;
  ctx.lineCap = "butt";
  const tube = ctx.createLinearGradient(0, pipeTop, 0, pipeBottom);
  tube.addColorStop(0, palette.grid);
  tube.addColorStop(0.36, palette.paper);
  tube.addColorStop(0.74, palette.paper);
  tube.addColorStop(1, palette.grid);
  ctx.fillStyle = tube;
  ctx.fillRect(inlet[0], pipeTop, heaterLeft - inlet[0], pipeRadius * 2);
  stroke(ctx, [[inlet[0], pipeTop], [heaterLeft, pipeTop]]);
  stroke(ctx, [[inlet[0], pipeBottom], [heaterLeft, pipeBottom]]);

  ctx.beginPath();
  ctx.moveTo(outlet[0], pipeTop);
  ctx.lineTo(socketX, pipeTop);
  ctx.ellipse(socketX, pipeY, rimRadius, pipeRadius, 0, -Math.PI / 2, -Math.PI * 1.5, true);
  ctx.lineTo(outlet[0], pipeBottom);
  ctx.fill();
  ctx.stroke();

  for (const [x, y] of [inlet, outlet]) {
    ctx.beginPath();
    ctx.ellipse(x, y, rimRadius, pipeRadius, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }

  const boil = reveal * heat;
  const detail = Math.max(0, Math.min(1, (unit - 18) / 40, (scale - 0.36) / 0.38));
  ctx.fillStyle = "#d0f3ff30";
  ctx.lineCap = "round";
  for (const [group, delay] of [0.07, 0.20, 0.46, 0.73].entries()) {
    const strength = boil * (group === 0 ? 1 : detail);
    if (strength === 0) continue;

    for (let plume = 0; plume < 7; plume++) {
      const depth = 0.2 + (plume * 3 % 7) * 0.095;
      const originX = heaterLeft + heaterWidth * (0.10 + plume * 0.128) + depthX * depth;
      const originY = heaterTop - depthY * depth;
      const surface = surfaceY + unit * (0.047 * depth + 0.013 * Math.sin(time * 4 + plume * 1.4));
      const age = (time * (0.78 + (plume * 5 % 7) * 0.105) + plume * 0.618 + delay) % 1;
      const rise = Math.max(0, Math.min(1, (age - 0.10) / 0.63));
      const lift = rise * (0.52 + 0.48 * rise);
      const radius = Math.max(1.05, unit * (0.017 + ((plume + group * 2) % 5) * 0.0045));
      const x = originX + lift * unit * (0.045 * Math.sin(age * 8 + plume * 1.6) + (plume - 3) * 0.015);

      if (age < 0.76) {
        const size = radius * blend(0.39, 1, Math.sqrt(age / 0.76));
        const wobble = 1 + lift * 0.19 * Math.sin(age * 23 + plume * 2);
        const y = blend(originY - size * 0.6, surface + size * 0.63, lift);
        ctx.globalAlpha = strength * Math.min(1, age * 16, (0.76 - age) * 35);
        ctx.lineWidth = Math.max(0.65, Math.min(1.25, size * 0.54));
        ctx.strokeStyle = blue;
        ctx.beginPath();
        ctx.ellipse(x, y, size * wobble, size / wobble, 0.15, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = "#bde9fa";
        ctx.beginPath();
        ctx.ellipse(x, y, size * wobble, size / wobble, 0.15, Math.PI * 1.04, Math.PI * 1.55);
        ctx.stroke();
      } else {
        const burst = (age - 0.76) / 0.24;
        ctx.globalAlpha = strength * 0.78 * Math.sin(burst * Math.PI);
        ctx.strokeStyle = blue;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.ellipse(x, surface, radius * (0.8 + burst * 2.1), Math.max(0.45, radius * 0.26), 0, 0, 2 * Math.PI);
        ctx.stroke();
      }
    }
  }

  ctx.restore();

  return { inlet, outlet, pipeRadius, heaterLeft, socketX, heaterBottom };
};

const solarPanelWidth = (span: number, height: number) => Math.min(span * 0.19, height * 0.152, 72);

const drawSolarArray = (
  ctx: Canvas,
  { centre, middle, span, height }: { centre: number; middle: number; span: number; height: number },
  model: { from: Point; radius: number; colour: string; heaterBottom: number },
  phase: Phase,
  palette: Palette,
  drawModel: DrawModel,
  drawConnectedModels: DrawConnectedModels,
) => {
  const panels = phase(13.19, 13.40);
  const compact = phase(14.04, 14.68);
  const merge = phase(14.23, 14.62);
  const width = solarPanelWidth(span, height);
  const scale = blend(1, 0.73, compact);
  const panelWidth = width * scale;
  const gap = width * 0.075;
  const originalTilt = width * 0.23;
  const tilt = originalTilt * scale;
  const rise = panelWidth * 0.40;
  const arrayWidth = width * 4 + gap * 3 + originalTilt;
  const left = centre - arrayWidth / 2;
  const front = middle + panelWidth * 0.14;
  const foot = front + panelWidth * 0.17;
  const iconLeft = centre - (panelWidth + tilt) / 2;
  const targets: { approach: Point; surface: Point }[] = [];

  ctx.save();
  const glass = ctx.createLinearGradient(0, front - rise, 0, front);
  glass.addColorStop(0, "#3c6380");
  glass.addColorStop(1, "#193245");

  for (let index = 0; index < 4; index++) {
    const opacity = panels * (index === 1 ? 1 : 1 - merge);
    if (compact > 0 && opacity === 0) continue;

    const x = blend(left + index * (width + gap), iconLeft, compact);
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = palette.muted;
    ctx.lineWidth = 1.3;
    for (const leg of [x + panelWidth * 0.15, x + panelWidth * 0.84]) {
      stroke(ctx, [[leg, front - 1], [leg, foot]]);
    }

    const cell = (across: number, back: number): Point =>
      [x + across * panelWidth + back * tilt, front - back * rise];
    targets.push({ approach: cell(0.5, 1.28), surface: cell(0.5, 0.56) });
    ctx.fillStyle = glass;
    ctx.strokeStyle = "#6898b5";
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(...cell(0, 0));
    ctx.lineTo(...cell(1, 0));
    ctx.lineTo(...cell(1, 1));
    ctx.lineTo(...cell(0, 1));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.globalAlpha = opacity * 0.71;
    ctx.strokeStyle = "#8fb5d0";
    ctx.lineWidth = 0.8;
    for (const column of [0.25, 0.5, 0.75]) stroke(ctx, [cell(column, 0), cell(column, 1)]);
    for (const row of [1 / 3, 2 / 3]) stroke(ctx, [cell(0, row), cell(1, row)]);
  }

  const gold = "#efb644";
  const sun = along(
    [left + arrayWidth + width * 0.08, front - rise - height * 0.095],
    [centre + panelWidth * 0.85, front - rise - panelWidth * 0.18],
    compact,
  );
  const sunRadius = Math.max(1.8, width * blend(blend(0.11, 0.137, phase(13.91, 14.0)), 0.079, compact));
  const sunlit = phase(13.93, 14.0);
  ctx.globalAlpha = panels * (0.72 + sunlit * 0.28);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(...sun, sunRadius, 0, Math.PI * 2);
  if (sunlit > 0) {
    ctx.save();
    ctx.globalAlpha *= sunlit;
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.restore();
  }
  ctx.stroke();
  for (let ray = 0; ray < 8; ray++) {
    const angle = ray * Math.PI / 4;
    const x = Math.cos(angle) * sunRadius;
    const y = Math.sin(angle) * sunRadius;
    stroke(ctx, [[sun[0] + x * 1.45, sun[1] + y * 1.45], [sun[0] + x * 1.87, sun[1] + y * 1.87]]);
  }
  ctx.restore();

  if (compact > 0) return;

  const mid: Point = [centre, model.heaterBottom + Math.max(height * 0.019, model.radius * 1.22)];
  const splitAt: Point = [centre, Math.max(mid[1], front - rise - height * 0.08)];
  const turn = phase(13.015, 13.28);
  const drop = phase(13.28, 13.40);
  const split = phase(13.40, 13.60);
  const fullRadius = Math.max(3.65, model.radius);
  const little = fullRadius * 0.60;

  if (split === 0) {
    const position = turn < 1
      ? alongWire({
        from: model.from,
        out: [Math.min(centre + span * 0.48, model.from[0] + span * 0.10), model.from[1] + height * 0.077],
        into: [centre + span * 0.14, mid[1]],
        to: mid,
      }, turn)
      : along(mid, splitAt, drop);
    drawModel(...position, blend(model.radius, fullRadius, turn), model.colour, 1);
    return;
  }

  const blue = "#62b9ee";
  const colour = mixColour(model.colour, blue, phase(13.47, 13.635));
  if (split < 1) {
    const points = targets.map(({ approach }) =>
      curve(splitAt, [blend(centre, approach[0], 0.78), splitAt[1]], approach, split));
    drawConnectedModels(points, blend(fullRadius, little, split), undefined, colour);
    return;
  }

  for (const [index, { approach, surface }] of targets.entries()) {
    const enter = phase(13.60, 13.72);
    const delay = index * 0.006;
    const emerge = phase(13.726 + delay, 13.785 + delay);
    const towardsSun = phase(13.734 + delay, 13.978 + delay);
    const fade = phase(13.916 + delay, 13.978 + delay);
    const [x, y] = along(approach, surface, enter);
    drawModel(x, y, blend(little, little * 0.53, enter), colour, 1 - enter);

    const [sunX, sunY] = along(surface, sun, towardsSun);
    drawModel(sunX, sunY, little * blend(0.64, 1, emerge), gold, emerge * (1 - fade));
  }
};

const drawStackCircle = (
  ctx: Canvas, { w, top, bottom, seam }: { w: number; top: number; bottom: number; seam: number },
  progress: number, opacity: number, ink: string,
) => {
  if (progress === 0 || opacity === 0) return;

  const left = 4;
  const right = w - 4;
  const middle = (top + bottom) / 2;
  const corner = Math.min(24, (bottom - top) * 0.17);
  const curl = Math.min(20, w * 0.08);
  const length = 2 * (right - left + bottom - top) - 1.7 * corner + 14;

  ctx.save();
  ctx.globalAlpha = opacity * 0.8;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.65;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([length * progress, length]);

  ctx.beginPath();
  ctx.moveTo(seam - curl * 0.24, top + 9);
  ctx.bezierCurveTo(seam, top + 4, seam + curl * 0.46, top + 2, seam + curl, top + 2);
  ctx.bezierCurveTo(blend(seam + curl, right, 0.46), top, right - corner * 1.35, top + 1.7, right - corner, top + 2);
  ctx.quadraticCurveTo(right + 1, top + 2.5, right, top + corner);
  ctx.bezierCurveTo(right - 2.5, middle - 2, right + 1.5, middle + 3, right, bottom - corner);
  ctx.quadraticCurveTo(right - 1, bottom + 0.5, right - corner, bottom);
  ctx.bezierCurveTo(w * 0.71, bottom - 2, w * 0.31, bottom + 2, left + corner, bottom - 0.5);
  ctx.quadraticCurveTo(left, bottom - 1, left, bottom - corner);
  ctx.bezierCurveTo(left + 1, middle + 4, left - 1.5, middle - 3, left, top + corner);
  ctx.quadraticCurveTo(left + 1, top + 0.5, left + corner, top + 1);
  ctx.bezierCurveTo(w * 0.26, top + 2.5, seam - curl, top - 1.7, seam + curl * 0.26, top + 0.5);
  ctx.stroke();
  ctx.restore();
};

const stackRows = {
  resting: [0.18, 0.419, 0.652, 0.80, 0.93],
  tasks: [0.18, ...[0, 1 / 3, 2 / 3, 1].map((amount) => blend(0.466, 0.93, amount))],
  infrastructure: [0.16, 0.419, 0.679, 0.813, 0.93],
  chips: [0.16, 0.355, 0.625, 0.825, 0.93],
  dataCentres: [0.12, 0.34, 0.47, 0.71, 0.93],
  power: [0.12, 0.28, 0.43, 0.61, 0.83],
  overview: [0.18, 0.355, 0.53, 0.705, 0.88],
};

export const drawStack = (
  ctx: Canvas,
  w: number,
  h: number,
  time: number,
  step: number,
  palette: Palette,
  colours: readonly string[],
  mark: HTMLImageElement | undefined,
  routingTime: number,
  drawModel: DrawModel,
  drawConnectedModels: DrawConnectedModels,
): Model[] => {
  const [mathsColour] = colours;
  const phase = (from: number, to: number) => {
    const t = Math.max(0, Math.min(1, (step - from) / (to - from)));
    return t * t * (3 - 2 * t);
  };
  const labels = phase(7.95, 8.50);
  const task = phase(8.98, 9.34);
  const router = phase(9.97, 10.23);
  const lineUp = phase(10.03, 10.25);
  const pipes = phase(10.35, 10.54);
  const mainFlow = phase(10.50, 10.96);
  const gather = phase(10.80, 10.96);
  const batch = phase(10.90, 10.98);
  const toOutlet = phase(10.96, 11.13);
  const toChip = phase(11.13, 11.34);
  const chipFocus = phase(11.13, 11.35);
  const cooling = phase(12.01, 12.23);
  const power = phase(13.00, 13.32);
  const shuffle = phase(14.77, 15.47);
  const options = phase(15.36, 15.82);
  const revealModels = phase(15.83, 16.11);
  const flow = phase(16.12, 16.86);
  const riverDepth = blend(2, 5, phase(18.01, 18.42));
  const reroute = phase(19.00, 19.23);
  const pipeOpacity = pipes * (1 - phase(11.13, 11.33));

  const margin = Math.max(6, w * 0.035);
  const rail = Math.max(78, Math.min(w * 0.31, 153));
  const right = w - margin;
  const span = right - rail;
  const centre = (rail + right) / 2;
  const columns = shuffle > 0 ? overviewColumns(rail, span) : undefined;
  const iconSize = Math.min(span * 0.125, h * 0.125, 37);
  const modelTop = h * 0.057;
  const chipRows = stackRows.resting.map((position, index) => {
    const taskRow = blend(position, stackRows.tasks[index], task);
    const infrastructureRow = blend(taskRow, stackRows.infrastructure[index], router);
    return blend(infrastructureRow, stackRows.chips[index], chipFocus);
  });
  const y = chipRows.map((position, index) => {
    const coolingRow = blend(position, stackRows.dataCentres[index], cooling);
    const powerRow = blend(coolingRow, stackRows.power[index], power);
    return h * blend(powerRow, stackRows.overview[index], shuffle);
  });
  const iconX = (row: number, from: number) =>
    columns ? blend(from, columns[row][originalOptions[row]], shuffle) : from;
  const lineY = h * 0.085;
  const font = Math.max(11, Math.min(15, w * 0.03));
  const splitLabel = rail - margin < 113;
  const equationX = rail + span * 0.105;
  const equationWidth = Math.min(95, span * 0.38);
  const equationCentre = blend(equationX + equationWidth / 2, centre, phase(10.44, 11.15));
  const lineupY = h * 0.223;
  const lineupClearance = Math.min(w, h) * 0.035 + 2;
  const equationLift = Math.max(0, y[0] + equationWidth * 0.135 + lineupClearance - lineupY)
    * phase(10.00, 10.23) * (1 - phase(10.43, 10.65));
  const orbitWidth = Math.min(span * 0.175, 29);
  const orbitHeight = Math.min(h * 0.056, 19);
  const modelPadding = Math.max(7, Math.min(w, h) * 0.037);
  const orbitGap = Math.min(7, span * 0.042);
  const orbitX = Math.min(
    equationX + equationWidth + orbitGap + orbitWidth + modelPadding,
    right - orbitWidth - modelPadding,
  );
  const activity = phase(10.40, 10.58) * (1 - phase(10.87, 11.12));
  const requestRadius = Math.max(2.5, Math.min(5, h * 0.015));
  const batchRadius = requestRadius * 2.05;
  const chipInputRadius = blend(batchRadius, batchRadius * 0.66, toChip);
  const outletWidth = batchRadius * 2 + 5;
  const intakeWidth = Math.max(requestRadius * 2 + 4, Math.min(w, h) * 0.04 + 4);
  const machine = {
    x: centre + Math.sin(time * 13) * activity * 0.43,
    width: Math.min(span * 0.88, 174),
    mouth: h * 0.267,
    top: h * 0.333,
    bottom: h * 0.51,
    spout: h * 0.574,
    outlet: outletWidth / 2 + 2,
  };
  const laneTop = h * 0.396;
  const laneEnd = h * 0.438;
  const mergeY = h * 0.481;
  const merge: Point = [machine.x, mergeY];
  const machineCentreY = (machine.mouth + machine.spout) / 2;
  const machineY = blend(machineCentreY, y[1] - h * 0.025 * (1 - shuffle), chipFocus);
  const machineScale = blend(blend(1, 0.30, chipFocus), iconSize / machine.width, shuffle);
  const outletX = centre + (machine.x - centre) * machineScale;
  const outletY = machineY + (machine.spout - machineCentreY) * machineScale;
  const chip = {
    centre,
    middle: h * chipRows[2],
    size: blend(Math.min(span * 0.54, h * 0.15, 68), Math.min(span * 0.79, h * 0.425, 205), chipFocus),
  };
  const sideLanes = [-1, 1].map((side) => {
    const laneX = machine.x + side * machine.width * 0.19;
    const start: Point = [machine.x + side * machine.width * 0.39, laneTop];
    const elbow: Point = [laneX, laneTop];
    const lane: Point = [laneX, laneEnd];
    const turn: Point = [laneX, mergeY];
    return { side, start, elbow, lane, turn };
  });

  ctx.save();
  ctx.lineWidth = 1;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.textBaseline = "middle";

  if (columns) {
    drawStackRivers(ctx, { x: columns, y, top: modelTop, size: iconSize, depth: riverDepth }, colours, time, flow, reroute, routingTime);
    drawStackOptions(ctx, columns, y, iconSize, options, palette);
  }

  if (labels > 0) {
    ctx.textAlign = "left";
    ctx.font = `500 ${font}px Barlow, sans-serif`;
    ctx.strokeStyle = palette.grid;
    ctx.globalAlpha = labels;
    stroke(ctx, [[rail - 4, y[0] - h * 0.085], [rail - 4, y[4] + h * 0.027]]);
    const names = ["Tasks", "LLM infrastructure", "Chips", "Data centres", "Power"];
    const highlights = [task * (1 - router), router * (1 - toChip), toChip * (1 - cooling), cooling * (1 - power), power * (1 - shuffle)];

    for (const [index, name] of names.entries()) {
      const lines = index === 1 && splitLabel ? ["LLM", "infrastructure"] : [name];
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = labels * blend(0.64, 0.96, highlights[index]);

      for (const [line, text] of lines.entries()) {
        ctx.fillText(text, margin, y[index] + font * (line - (lines.length - 1) / 2));
      }
    }
  }

  if (task > 0) {
    const width = blend(equationWidth, iconSize * 1.19, shuffle);
    const x = iconX(0, equationCentre) - width / 2;
    ctx.globalAlpha = task * 0.86;
    ctx.strokeStyle = palette.ink;
    ctx.lineWidth = Math.max(1.15, width * 0.024);
    drawTaskEquation(ctx, x, y[0] + width * 0.12 - equationLift, width);
    ctx.lineWidth = 1;
  }

  ctx.save();
  ctx.translate(iconX(1, centre), machineY);
  ctx.scale(machineScale, machineScale);
  ctx.translate(-centre, -machineCentreY);

  if (router > 0) {
    ctx.globalAlpha = router * blend(1, 0.78, chipFocus);
    drawMachine(ctx, machine, time, activity, chipFocus, shuffle, palette);
  }

  if (pipeOpacity > 0) {
    const branchRadius = requestRadius + 2.5;
    ctx.globalAlpha = pipeOpacity * 0.87;
    ctx.lineWidth = 1.2;
    ctx.lineCap = "butt";
    for (const { side, start, elbow, lane } of sideLanes) {
      const fade = ctx.createLinearGradient(...start, ...elbow);
      fade.addColorStop(0, "transparent");
      fade.addColorStop(0.75, mathsColour);
      ctx.strokeStyle = fade;

      const inletX = machine.x + side * intakeWidth / 2;
      const exitX = machine.x + side * outletWidth / 2;
      const insideX = lane[0] - side * branchRadius;
      const outsideX = lane[0] + side * branchRadius;
      const innerY = mergeY - branchRadius * 0.72;
      const outerY = mergeY + branchRadius;

      // The walls turn into the central pipe, leaving the junction open.
      ctx.beginPath();
      ctx.moveTo(start[0], start[1] - branchRadius);
      ctx.quadraticCurveTo(insideX, elbow[1] - branchRadius, insideX, lane[1]);
      ctx.quadraticCurveTo(insideX, innerY, inletX + side * branchRadius * 0.36, innerY);
      ctx.quadraticCurveTo(inletX, innerY, inletX, innerY - branchRadius * 0.46);
      ctx.lineTo(inletX, machine.top + 2);

      ctx.moveTo(start[0], start[1] + branchRadius);
      ctx.quadraticCurveTo(outsideX, elbow[1] + branchRadius, outsideX, lane[1]);
      ctx.quadraticCurveTo(outsideX, outerY, exitX + side * branchRadius * 0.9, outerY);
      ctx.quadraticCurveTo(exitX, outerY, exitX, outerY + branchRadius * 0.75);
      ctx.lineTo(exitX, machine.spout - 1);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.translate(iconX(2, centre), y[2]);
  const chipScale = blend(blend(1, 0.26, cooling), iconSize * 0.75 / chip.size, shuffle);
  ctx.scale(chipScale, chipScale);
  ctx.translate(-centre, -chip.middle);
  const { input: [chipX, chipInputY], result } = step > 10.77
    ? drawChip(
      ctx, { ...chip, scale: chipScale, railVisibility: 1 - cooling },
      phase, palette, mathsColour, mark, chipInputRadius, drawModel, drawConnectedModels,
    )
    : { input: [centre, y[2]], result: undefined };
  ctx.restore();

  if (result) {
    const { x, y: resultY, radius } = result;
    if (cooling > 0) {
      const coolingSize = Math.min(span * 0.42, h * 0.34, 156);
      const coolingScale = blend(blend(1, 0.36, power), iconSize * 0.47 / coolingSize, shuffle);
      const { inlet, outlet, pipeRadius, heaterLeft, socketX, heaterBottom } = drawCoolingTank(
        ctx, { centre: iconX(3, centre), middle: y[3], span, scale: coolingScale }, h, time, phase, palette,
      );
      const pipeModelRadius = Math.min(radius * 0.69, pipeRadius * 0.84);
      if (power > 0) {
        const solarScale = blend(1, iconSize * 0.83 / (solarPanelWidth(span, h) * 0.73), shuffle);
        ctx.save();
        ctx.translate(iconX(4, centre), y[4]);
        ctx.scale(solarScale, solarScale);
        ctx.translate(-centre, -y[4]);
        drawSolarArray(
          ctx, { centre, middle: y[4], span, height: h },
          { from: outlet, radius: pipeModelRadius, heaterBottom, colour: mathsColour },
          phase, palette, drawModel, drawConnectedModels,
        );
        ctx.restore();
      } else {
        const entry = phase(12.01, 12.31);
        const across = phase(12.31, 12.87);
        const [flowX, flowY] = entry < 1
          ? alongWire({
            from: [x, resultY],
            out: [x - span * 0.15, Math.min(h - 8, resultY + h * 0.035)],
            into: [inlet[0] - span * 0.035, inlet[1]],
            to: inlet,
          }, entry)
          : along(inlet, outlet, across);
        const flowRadius = blend(radius, pipeModelRadius, entry);

        ctx.save();
        if (entry === 1) {
          ctx.beginPath();
          ctx.rect(0, 0, heaterLeft, h);
          ctx.rect(socketX, 0, w - socketX, h);
          ctx.clip();
        }
        drawModel(flowX, flowY, flowRadius, mathsColour, 1);
        ctx.restore();
      }
    } else {
      drawModel(x, resultY, radius, mathsColour, 1);
    }
  }
  ctx.restore();

  for (const [index, { start, elbow, lane, turn }] of sideLanes.entries()) {
    const travel = phase(10.49 + index * 0.035, 10.80);
    const [x, y] = gather > 0 ? curve(lane, turn, merge, gather) : curve(start, elbow, lane, travel);
    drawModel(x, y, requestRadius, mathsColour, phase(10.51, 10.62) * (1 - batch));
  }

  if (columns && revealModels > 0) {
    const radius = Math.max(3.4, iconSize * 0.23);
    modelInlets(columns).forEach((x, index) => {
      const drift = Math.sin(time * 1.2 + index * 1.9) * radius * 0.19;
      drawModel(x + drift, modelTop + drift, radius * blend(0.49, 1, revealModels), colours[index], revealModels);
    });
  }

  if (columns && step > 17) {
    const split = (y[1] + y[2]) / 2;
    const gap = Math.min(8, h * 0.025);

    drawStackCircle(
      ctx, { w, top: 3, bottom: split - gap, seam: blend(columns[0][1], columns[0][2], 0.5) },
      phase(17.00, 17.35), 1 - phase(17.92, 18.17), palette.ink,
    );
    drawStackCircle(
      ctx, { w, top: split + gap, bottom: Math.min(h - 4, y[4] + h * 0.09), seam: blend(columns[2][0], columns[2][1], 0.5) },
      phase(18.11, 18.46), 1 - reroute, palette.ink,
    );
  }

  return [0, 1, 2, 3].map((index) => {
    const lineX = blend(w * (0.23 + index * 0.18), rail + span * (0.19 + index * 0.21), labels);
    const angle = time * 0.62 + Math.PI * (index / 2 + 0.18);
    const orbit: Point = [orbitX + Math.cos(angle) * orbitWidth, y[0] + Math.sin(angle) * orbitHeight];
    const from = along([lineX, lineY], orbit, task);
    const slot = (index - 1.5) * machine.width;
    const maths = index === 0;
    const above: Point = [machine.x + slot * 0.19, lineupY];
    const mouthX = maths ? machine.x : above[0];
    const throat: Point = [maths ? machine.x : machine.x + slot * 0.036, machine.top + 4];
    const startDrop = maths ? 10.24 : 10.265 + index * 0.012;
    const drop = phase(startDrop, startDrop + 0.233);
    const rim = (machine.mouth - lineupY) / (throat[1] - lineupY);
    const through = Math.max(0, (drop - rim) / (1 - rim));
    const approach = curve(from, [from[0], lineupY + h * 0.025], above, lineUp);
    const centreBeforeDrop = maths ? phase(10.135, 10.228) : 0;
    const ready: Point = [blend(approach[0], mouthX, centreBeforeDrop), approach[1]];
    const [dropX, dropY] = along(ready, [mouthX, throat[1]], drop);
    const entry: Point = [blend(dropX, throat[0], through), dropY];
    const scale = blend(1, 0.95, task) * blend(1, 0.74, lineUp) * blend(1, 0.68, through);

    if (maths) {
      const [x, yInside] = along(entry, merge, mainFlow);

      return {
        x: blend(blend(x, outletX, toOutlet), chipX, toChip),
        y: blend(blend(yInside, outletY, toOutlet), chipInputY, toChip),
        scale,
        opacity: step <= chipSplitStart ? 1 : 0,
        growth: { radius: chipInputRadius, amount: batch },
      };
    }

    return { x: entry[0], y: entry[1], scale, opacity: 1 - phase(startDrop + 0.175, startDrop + 0.233) };
  });
};
