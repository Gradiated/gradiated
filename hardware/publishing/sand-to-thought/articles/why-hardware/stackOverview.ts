type Canvas = CanvasRenderingContext2D;
type Point = readonly [number, number];
type Palette = { ink: string; muted: string; grid: string; paper: string };
export type RiverRouting = { seconds: number; amount: number };

const columns = [
  [0.135, 0.377, 0.626, 0.865],
  [0.25, 0.75],
  [0.16, 0.50, 0.84],
  [0.16, 0.50, 0.84],
  [0.135, 0.377, 0.626, 0.865],
];

// Routes follow the established model order: maths, law, translation, filtering.
const routes = [
  [1, 1, 2, 0, 2],
  [0, 0, 0, 1, 0],
  [2, 0, 1, 2, 1],
  [3, 1, 2, 1, 3],
];

const routeLayouts = [
  routes,
  [
    [1, 0, 1, 1, 1],
    [0, 0, 0, 0, 2],
    [2, 1, 2, 2, 3],
    [3, 1, 2, 2, 0],
  ],
  [
    [1, 1, 0, 2, 0],
    [0, 0, 1, 0, 3],
    [2, 1, 2, 1, 2],
    [3, 0, 1, 2, 1],
  ],
];

export const originalOptions = routes[0];

export const overviewColumns = (left: number, span: number) =>
  columns.map((row) => row.map((position) => left + position * span));

const stroke = (ctx: Canvas, points: readonly Point[]) => {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
};

const rect = (ctx: Canvas, x: number, y: number, width: number, height: number, radius = 1.5) => {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
  ctx.stroke();
};

const drawTask = (ctx: Canvas, option: number, { paper, ink }: Palette) => {
  ctx.strokeStyle = ink;
  ctx.fillStyle = paper;

  if (option === 0) {
    // A hand-drawn balance for the legal task.
    ctx.beginPath();
    ctx.moveTo(-7, 10);
    ctx.quadraticCurveTo(0, 8.8, 7, 10.4);
    ctx.moveTo(0, 9.5);
    ctx.quadraticCurveTo(0.5, 0, -0.5, -9);
    ctx.moveTo(-12, -5);
    ctx.quadraticCurveTo(0, -7.5, 12, -5.5);
    for (const x of [-9, 9]) {
      ctx.moveTo(x, -5.6);
      ctx.lineTo(x - 4, 3);
      ctx.quadraticCurveTo(x, 8.3, x + 4.5, 2.7);
      ctx.lineTo(x, -5.6);
    }
    ctx.stroke();
  } else if (option === 2) {
    ctx.font = "italic 12px Barlow, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink;
    ctx.fillText("Hi", -9, -7);
    ctx.fillText("Salut", 4, 7);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.quadraticCurveTo(7, -8, 11.5, -3.5);
    ctx.lineTo(7.5, -3.3);
    ctx.moveTo(11.5, -3.5);
    ctx.lineTo(10, -7);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-15, 0);
    ctx.quadraticCurveTo(-5, 0.8, -1, -4);
    ctx.quadraticCurveTo(2, -8, 6, -8);
    ctx.moveTo(-8, 0);
    ctx.quadraticCurveTo(-3, -0.7, 0, 5.2);
    ctx.quadraticCurveTo(3, 9, 6.2, 9);
    ctx.stroke();
    ctx.strokeStyle = "#409e8d";
    stroke(ctx, [[9, -7.7], [11.7, -5.3], [16, -11]]);
    ctx.strokeStyle = "#d6604c";
    stroke(ctx, [[9, 6], [15, 12]]);
    stroke(ctx, [[14.5, 6], [9.2, 12.3]]);
  }
};

const drawRouter = (ctx: Canvas, _option: number, { muted }: Palette) => {
  ctx.strokeStyle = muted;
  ctx.fillStyle = "#3a4650";
  ctx.beginPath();
  ctx.moveTo(-11, -12);
  ctx.lineTo(-4, -5);
  ctx.lineTo(4, -5);
  ctx.lineTo(11, -12);
  ctx.closePath();
  ctx.moveTo(-8.5, 5);
  ctx.lineTo(-3.5, 12.5);
  ctx.lineTo(3.5, 12.5);
  ctx.lineTo(8.5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#202329";
  rect(ctx, -12, -14.5, 24, 3.5, 0.8);
  rect(ctx, -4.5, 11.5, 9, 3, 0.7);
  rect(ctx, -16, -5.5, 32, 11, 2.3);
  ctx.strokeStyle = "#a5b1b7";
  stroke(ctx, [[-9, 1], [-6, 1], [-3, -2], [0, 2], [3, 2], [6, -1]]);
  ctx.fillStyle = "#65b4ac";
  ctx.beginPath();
  ctx.arc(10.5, -1, 1.2, 0, Math.PI * 2);
  ctx.fill();
};

const drawChipOption = (ctx: Canvas, option: number, { paper, ink, muted }: Palette) => {
  ctx.fillStyle = paper;
  ctx.strokeStyle = muted;
  if (option === 0) {
    for (const x of [-12, -6, 0, 6, 12]) stroke(ctx, [[x, -11], [x, 11]]);
    ctx.strokeStyle = ink;
    rect(ctx, -16, -6.5, 32, 13, 2);
    ctx.strokeStyle = muted;
    rect(ctx, -9, -3, 18, 6, 1.5);
  } else {
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.moveTo(-10, -11);
    ctx.lineTo(14, -11);
    ctx.lineTo(14, 7);
    ctx.lineTo(10, 11);
    ctx.lineTo(-14, 11);
    ctx.lineTo(-14, -7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = muted;
    for (const y of [-6, 6]) {
      for (const x of [-8, 8]) stroke(ctx, [[x, y * 1.84], [x, y * 2.45]]);
    }
    rect(ctx, -10, -5.5, 8.5, 11);
    rect(ctx, 1.5, -5.5, 8.5, 11);
  }
};

const drawDataCentre = (ctx: Canvas, option: number, { paper, ink, muted }: Palette) => {
  if (option === 1) {
    ctx.fillStyle = paper;
    ctx.strokeStyle = ink;
    rect(ctx, -16, -8, 32, 16, 2);
    ctx.strokeStyle = muted;
    for (const x of [-8, 8]) {
      ctx.beginPath();
      ctx.arc(x, 0, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (let blade = 0; blade < 3; blade++) {
        const a = blade * Math.PI * 2 / 3;
        ctx.moveTo(x, 0);
        ctx.quadraticCurveTo(x + 3 * Math.cos(a + 1), 3 * Math.sin(a + 1), x + 4.5 * Math.cos(a), 4.5 * Math.sin(a));
      }
      ctx.stroke();
    }
  } else {
    const banks = [-10, 10];
    ctx.fillStyle = paper;
    // Keep the aisle clear when a coloured route runs behind the icon.
    ctx.fillRect(-5, -10, 10, 23.5);
    ctx.lineWidth = 2;
    ctx.strokeStyle = ink;
    stroke(ctx, [[0, -15], [0, -11]]);
    ctx.beginPath();
    for (const x of banks) {
      ctx.moveTo(0, -11);
      ctx.quadraticCurveTo(x, -11, x, -6.5);
    }
    ctx.stroke();

    for (const x of banks) rect(ctx, x - 5.8, -6.5, 11.6, 20, 1.6);

    ctx.lineWidth = 1.8;
    ctx.strokeStyle = muted;
    for (const x of banks) {
      for (const y of [-1.5, 3.5, 8.5]) stroke(ctx, [[x - 2.8, y], [x + 2.8, y]]);
    }
  }
};

const drawPower = (ctx: Canvas, option: number, { paper, ink, muted }: Palette) => {
  ctx.fillStyle = paper;
  ctx.strokeStyle = ink;
  if (option === 0) {
    // A cooling tower and two wisps of steam.
    ctx.beginPath();
    ctx.moveTo(-11, 11);
    ctx.quadraticCurveTo(-5, 2, -7, -5);
    ctx.ellipse(0, -5, 7, 2.2, 0, Math.PI, 2 * Math.PI);
    ctx.quadraticCurveTo(5, 2, 11, 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, -5, 7, 2.2, 0, 0, Math.PI);
    ctx.stroke();
    ctx.strokeStyle = muted;
    ctx.beginPath();
    ctx.moveTo(-3, -9);
    ctx.quadraticCurveTo(-5, -11.5, -2, -14);
    ctx.moveTo(3, -9);
    ctx.quadraticCurveTo(1.5, -12.8, 5, -16);
    ctx.stroke();
  } else if (option === 1) {
    const hub: Point = [0, -2];
    stroke(ctx, [[0, 12], hub]);
    stroke(ctx, [[-5, 12], [5, 12]]);
    for (let blade = 0; blade < 3; blade++) {
      const angle = -Math.PI / 2 + blade * Math.PI * 2 / 3;
      const [x, y] = [Math.cos(angle), Math.sin(angle)];
      ctx.beginPath();
      ctx.moveTo(...hub);
      ctx.quadraticCurveTo(x * 5 - y * 2.3, hub[1] + y * 5 + x * 2.3, x * 12, hub[1] + y * 12);
      ctx.lineTo(...hub);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(...hub, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    rect(ctx, 12, -3, 3, 6, 1);
    rect(ctx, -14, -7, 26, 14, 2);
    ctx.strokeStyle = "#b58e3c";
    stroke(ctx, [[1, -4.8], [-3, 0.6], [2, 0.2], [-1.2, 4.8]]);
  }
};

const drawOptions = [drawTask, drawRouter, drawChipOption, drawDataCentre, drawPower];

export const drawStackOptions = (
  ctx: Canvas, x: number[][], y: readonly number[], size: number, reveal: number, palette: Palette,
) => {
  if (reveal === 0) return;

  for (const [row, options] of x.entries()) {
    for (const [option, centre] of options.entries()) {
      if (option === originalOptions[row]) continue;

      ctx.save();
      ctx.translate(centre, y[row] + (1 - reveal) * size * 0.25);
      const scale = size / 32 * (0.77 + 0.23 * reveal);
      ctx.scale(scale, scale);
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = reveal;
      drawOptions[row](ctx, option, palette);
      ctx.restore();
    }
  }
};

const riverPoint = (points: readonly Point[], progress: number): Point => {
  const index = Math.min(points.length - 2, Math.floor(progress));
  const [x, y] = points[index];
  const [nextX, nextY] = points[index + 1];
  const t = progress - index;
  return [x + (nextX - x) * t * t * (3 - 2 * t), y + (nextY - y) * t];
};

const traceRiver = (ctx: Canvas, points: readonly Point[], from: number, to: number) => {
  ctx.beginPath();
  ctx.moveTo(...riverPoint(points, from));
  const samples = Math.max(2, Math.ceil((to - from) * 18));
  for (let index = 1; index <= samples; index++) {
    ctx.lineTo(...riverPoint(points, from + (to - from) * index / samples));
  }
};

const drawRiverPulses = (
  ctx: Canvas, points: readonly Point[], end: number, size: number, position: number, opacity: number,
) => {
  if (opacity === 0) return;

  const spacing = 0.91;
  const length = 0.19;
  const first = position - Math.floor(position / spacing) * spacing - 0.23;
  ctx.lineWidth = Math.max(1, size * 0.052);

  for (let pulse = first; pulse < end; pulse += spacing) {
    const from = Math.max(0, pulse);
    const to = Math.min(end, pulse + length);
    if (to <= from) continue;

    const light = ctx.createLinearGradient(...riverPoint(points, from), ...riverPoint(points, to));
    light.addColorStop(0, "#fff5ed00");
    light.addColorStop(0.5, "#fff5ed");
    light.addColorStop(1, "#fff5ed00");
    ctx.strokeStyle = light;
    ctx.globalAlpha = opacity * 0.58 * (to - from) / length;
    traceRiver(ctx, points, from, to);
    ctx.stroke();
  }
};

export const drawStackRivers = (
  ctx: Canvas,
  { x, y, top, size, depth }: { x: number[][]; y: readonly number[]; top: number; size: number; depth: number },
  colours: readonly string[], time: number, flow: number, routing: RiverRouting,
) => {
  if (flow === 0) return;

  const duration = 4;
  const moveSeconds = 1.7;
  const rivers = routes.map((route, index) => {
    const end = Math.min(depth, Math.max(0, flow * (depth + 0.32) - index * 0.095));
    const elapsed = Math.max(0, routing.seconds - index * 0.20);
    const current = Math.floor(elapsed / duration) % routeLayouts.length;
    const next = (current + 1) % routeLayouts.length;
    const currentRoute = routeLayouts[current][index];
    const nextRoute = routeLayouts[next][index];
    const travel = elapsed % duration - 0.55;
    const offset = (index - 1.5) * size * 0.12;
    const inlet: Point = [x[0][route[0]], top];
    const points: Point[] = [inlet, ...route.map((column, row): Point => {
      const delay = (route.length - 1 - row) * 0.065;
      const progress = Math.max(0, Math.min(1, (travel - delay) / moveSeconds));
      const eased = progress * progress * (3 - 2 * progress);
      const from = x[row][currentRoute[row]];
      const to = x[row][nextRoute[row]];
      const position = from + (to - from) * eased;
      const original = x[row][column];
      return [original + (position - original) * routing.amount + offset, y[row]];
    })];
    return { index, points, end };
  }).filter(({ end }) => end > 0);

  ctx.save();
  ctx.lineCap = "round";
  for (const { index, points, end } of rivers) {
    traceRiver(ctx, points, 0, end);
    ctx.strokeStyle = colours[index];
    ctx.lineWidth = Math.max(4, size * 0.31);
    ctx.globalAlpha = 0.17;
    ctx.stroke();
    ctx.lineWidth = Math.max(1.8, size * 0.105);
    ctx.globalAlpha = 0.77;
    ctx.stroke();
  }

  for (const { index, points, end } of rivers) {
    const offset = index * 0.22;
    drawRiverPulses(ctx, points, end, size, time * 0.61 + offset, 1 - routing.amount);
    drawRiverPulses(ctx, points, end, size, -routing.seconds * 0.75 + offset, routing.amount);
  }
  ctx.restore();
};

export const modelInlets = (x: number[][]) => routes.map(([task]) => x[0][task]);
