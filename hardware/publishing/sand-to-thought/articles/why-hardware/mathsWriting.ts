type Canvas = CanvasRenderingContext2D;
type Point = readonly [number, number];
type Stroke = readonly Point[];
type MathsRun = string | { text: string; shift: number };
type Segment = { from: Point; to: Point; end: number; length: number; ink: boolean };

const sup = (text: string): MathsRun => ({ text, shift: -0.48 });
const sub = (text: string): MathsRun => ({ text, shift: 0.22 });

// A small stroke alphabet for the symbols in the derivation.
const alphabet: Readonly<Record<string, readonly Stroke[]>> = {
  Δ: [[[0, 7], [3.2, 0], [6.3, 7], [0, 7]]],
  v: [[[0.2, 2.7], [1.7, 7], [4.2, 2.6]]],
  l: [[[1.7, 0], [0.8, 5.5], [1.2, 6.8], [2.3, 6.9]]],
  m: [[[0.2, 7], [0.6, 2.6], [0.6, 4.3], [2.2, 2.6], [3.1, 2.8], [3.2, 4.0],
    [3.0, 7], [3.2, 4], [4.8, 2.7], [6.0, 3.2], [6.1, 4.4], [5.8, 7]]],
  f: [[[1.2, 8.1], [2.5, 1.5], [3.7, 0.1], [4.7, 0.5]], [[0.3, 3.6], [4.2, 3.6]]],
  I: [[[0, 0], [5, 0]], [[2.8, 0], [2.2, 7]], [[0, 7], [5, 7]]],
  F: [[[0, 7], [0.7, 0], [5, 0]], [[0.4, 3.2], [4, 3.2]]],
  Γ: [[[0, 7], [0.6, 0], [5, 0]]],
  ℝ: [
    [[0, 7], [0, 0], [3, 0], [4.8, 1], [4.8, 2.5], [3, 3.7], [0, 3.7]],
    [[2.6, 3.7], [5.2, 7]], [[1, 0], [1, 7]],
  ],
  e: [[[0.7, 4.8], [4.3, 4.1], [4, 2.8], [2.1, 2.6], [0.7, 4], [0.7, 5.9], [2.1, 7], [4.1, 6.3]]],
  d: [
    [[4.5, 3.2], [2.6, 2.6], [0.9, 3.6], [0.7, 5.8], [1.9, 6.9], [4, 5.6]],
    [[4.9, 0], [4.2, 6], [4.8, 6.9]],
  ],
  x: [[[0.3, 2.6], [4.4, 7]], [[4.2, 2.5], [0, 7]]],
  y: [[[0.2, 2.6], [0.6, 5.9], [2.3, 6.5], [4, 4.2]], [[4.4, 2.5], [3.6, 7.3], [2.4, 9], [0.8, 9]]],
  r: [[[0, 7], [0.7, 2.5], [0.4, 4.1], [1.8, 2.6], [3.1, 2.7]]],
  c: [[[4, 3], [2.2, 2.6], [0.8, 3.5], [0.6, 5.5], [1.8, 6.9], [3.8, 6.6]]],
  o: [[[4, 3.4], [2.6, 2.5], [1, 3], [0.5, 4.8], [1, 6.5], [2.8, 6.9], [4.2, 5.7], [4.4, 4.2], [4, 3.4]]],
  s: [[[4, 3], [2.4, 2.5], [0.9, 3.2], [0.8, 4.2], [3.7, 5.1], [3.9, 6.2], [2.5, 7], [0.6, 6.6]]],
  i: [[[1.4, 2.6], [0.5, 6.3], [1.5, 7]], [[1.7, 0.6], [1.8, 0.6]]],
  n: [[[0, 7], [0.6, 2.6], [0.4, 4.3], [2.3, 2.7], [4, 2.8], [4.4, 4.1], [3.9, 7]]],
  t: [[[2.6, 0.9], [1.1, 5.8], [1.6, 7], [3.1, 6.6]], [[0, 2.9], [3.8, 2.9]]],
  θ: [
    [[3.7, 0], [2.5, 0.5], [1.2, 2.3], [0.5, 4.5], [0.8, 6.5], [2.1, 7], [3.5, 6], [4.6, 3.9], [4.7, 1.6], [3.7, 0]],
    [[0.9, 3.7], [4.4, 3.7]],
  ],
  π: [[[0, 3.2], [1.2, 2.6], [5.8, 2.7]], [[1.8, 2.7], [1.1, 7]], [[4.4, 2.7], [4, 6.4], [5.2, 7]]],
  ξ: [
    [[3.7, 0.2], [2.2, 0.1], [1, 1.2], [1.7, 2.2], [3.3, 2.4], [1.4, 3.1], [0.4, 4.4],
      [0.9, 5.9], [3.8, 6.8], [4.4, 7.8], [3.5, 8.8], [2.1, 8.7]],
  ],
  "∫": [[[5.3, -0.7], [4.4, -1], [3.4, -0.3], [2.8, 2], [2.4, 6], [1.8, 8.1], [0.8, 8.8], [0, 8.4]]],
  "∞": [[[4, 3.5], [2.4, 1.9], [0.9, 2], [0.2, 3.6], [0.9, 5.2], [2.4, 5.3], [5.6, 1.9],
    [7, 2], [7.8, 3.6], [7, 5.2], [5.6, 5.3], [4, 3.5]]],
  "√": [[[0, 4.8], [1, 4.2], [2.4, 7], [4.3, 0], [7, 0]]],
  "=": [[[0, 2.7], [5, 2.7]], [[0, 5], [5, 5]]],
  "+": [[[0, 3.7], [5, 3.7]], [[2.5, 1.2], [2.5, 6.2]]],
  "−": [[[0, 3.7], [4.6, 3.7]]],
  "(": [[[2.2, -0.4], [0.8, 1.4], [0.2, 3.6], [0.6, 5.8], [1.8, 7.4]]],
  ")": [[[0.2, -0.4], [1.5, 1.3], [2, 3.6], [1.5, 5.7], [0.2, 7.4]]],
  "[": [[[2.2, 0], [0.4, 0], [0.4, 7.4], [2.2, 7.4]]],
  "]": [[[0, 0], [1.8, 0], [1.8, 7.4], [0, 7.4]]],
  "′": [[[1.6, -0.5], [0.4, 1.1]]],
  "/": [[[4.6, 0], [0.4, 7]]],
  "∴": [[[2.5, 2], [2.6, 2]], [[0.4, 6], [0.5, 6]], [[4.7, 6], [4.8, 6]]],
  "0": [[[3.4, 0], [1.8, 0.5], [0.8, 2.3], [0.5, 4.9], [1.5, 6.8], [3.2, 7],
    [4.5, 5.4], [5.1, 2.7], [4.6, 0.8], [3.4, 0]]],
  "2": [[[0.7, 1.2], [1.9, 0.2], [3.8, 0.3], [4.8, 1.5], [4.4, 3], [0.3, 7], [5, 7]]],
  "4": [[[3.9, 7], [4.4, 0.2], [0.4, 4.9], [5.6, 4.9]]],
  "½": [
    [[0.1, 1.6], [1.4, 0], [1.2, 3.6]], [[5.2, 0], [0.7, 7]],
    [[3.7, 4.5], [4.9, 3.8], [5.8, 4.2], [5.7, 5.1], [3.5, 7], [6, 7]],
  ],
};

const integral = alphabet["∫"][0];
const squared: Stroke = [[0.5, 0.9], [1.3, 0.2], [2.5, 0.2], [3.1, 0.9], [2.9, 1.8], [0.4, 3.9], [3.2, 3.9]];
const strokesFor = (char: string): readonly Stroke[] =>
  char === "²" ? [squared]
    : char === "∬" ? [integral, integral.map(([x, y]) => [x + 3.3, y])]
      : alphabet[char];

// Gaussian integral, its Fourier transform and the related Gamma value.
const formulae: readonly (readonly MathsRun[])[] = [
  ["I = ∫", sub("ℝ"), " e", sup("−x²"), " dx"],
  ["I² = ∬", sub("ℝ²"), " e", sup("−(x²+y²)"), " dx dy"],
  ["x = r cos θ"],
  ["y = r sin θ"],
  ["dx dy = r dr dθ"],
  ["I² = 2π∫", sub("0"), sup("∞"), " r e", sup("−r²"), " dr"],
  ["= π [−e", sup("−r²"), "]", sub("0"), sup("∞"), " = π"],
  ["∴ I = √π"],
  ["F(ξ) = ∫", sub("ℝ"), " e", sup("−x²−iξx"), " dx"],
  ["F′(ξ) = −½ξ F(ξ)"],
  ["F(0) = √π"],
  ["F(ξ) = √π e", sup("−ξ²/4")],
  ["Γ(½) = ∫", sub("0"), sup("∞"), " t", sup("−½"), " e", sup("−t"), " dt"],
  ["Γ(½) = I = √π"],
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const along = ([ax, ay]: Point, [bx, by]: Point, t: number): Point =>
  [lerp(ax, bx, t), lerp(ay, by, t)];

const roundStroke = (stroke: Stroke): Stroke => {
  const points: Point[] = [stroke[0]];

  for (let index = 1; index < stroke.length - 1; index++) {
    const previous = stroke[index - 1];
    const corner = stroke[index];
    const next = stroke[index + 1];
    const before = along(corner, previous, 0.28);
    const after = along(corner, next, 0.28);
    points.push(before);

    // Sample the rounded corner once so the visible stroke and pen use the same path.
    for (let sample = 1; sample <= 6; sample++) {
      const t = sample / 6;
      points.push(along(along(before, corner, t), along(corner, after, t), t));
    }
  }

  points.push(stroke[stroke.length - 1]);
  return points;
};

const curvedGlyphs = new Set("lmefdyrcosintθπξ∫∬∞()02²½");

const layoutMaths = (runs: readonly MathsRun[]) => {
  const letters = [];
  let x = 0;

  for (const run of runs) {
    const shift = typeof run === "string" ? 0 : run.shift;
    const text = typeof run === "string" ? run : run.text;
    const scale = shift === 0 ? 1 : 0.68;

    for (const char of text) {
      if (char === " ") {
        x += 3 * scale;
        continue;
      }

      const strokes = strokesFor(char).map((stroke) => {
        const path = curvedGlyphs.has(char) && stroke.length > 2 ? roundStroke(stroke) : stroke;
        return path.map(([px, py]): Point => [x + px * scale, (py - 7) * scale + shift * 7]);
      });
      const advance = Math.max(...strokes.flat().map(([px]) => px - x)) + 1.7 * scale;
      const segments: Segment[] = [];
      let end = 0;
      let from = strokes[0][0];

      for (const stroke of strokes) {
        for (const [index, to] of stroke.entries()) {
          const ink = index > 0;
          const length = Math.hypot(to[0] - from[0], to[1] - from[1]) * (ink ? 1 : 0.50);
          if (length > 0) {
            end += length;
            segments.push({ from, to, length, end, ink });
          }
          from = to;
        }
      }

      letters.push({ x, advance, segments, length: end, first: strokes[0][0], last: from });
      x += advance;
    }
  }

  return { letters, width: x };
};

const tape = layoutMaths(formulae.flatMap((formula) => [...formula, "    "]));
const rocketEquation = layoutMaths(["Δv = v", sub("e"), " ln(m", sub("0"), "/m", sub("f"), ")"]);

const liftPen = (from: Point, to: Point, t: number): Point => {
  const eased = t * t * (3 - 2 * t);
  const [x, y] = along(from, to, eased);
  return [x, y - Math.sin(eased * Math.PI) * 1.35];
};

const traceGlyph = (
  ctx: Canvas,
  glyph: (typeof tape.letters)[number],
  x: number,
  y: number,
  scale: number,
  length: number,
): Point => {
  let tip = glyph.first;
  let onPaper = false;

  for (const segment of glyph.segments) {
    const fraction = Math.min(1, (length - segment.end + segment.length) / segment.length);
    if (fraction <= 0) break;

    tip = segment.ink
      ? along(segment.from, segment.to, fraction)
      : liftPen(segment.from, segment.to, fraction);

    if (segment.ink) {
      if (!onPaper) {
        ctx.moveTo(x + segment.from[0] * scale, y + segment.from[1] * scale);
      }
      ctx.lineTo(x + tip[0] * scale, y + tip[1] * scale);
    }
    onPaper = segment.ink;
  }

  return tip;
};

export const drawTaskEquation = (ctx: Canvas, x: number, y: number, width: number) => {
  const scale = width / 31;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineWidth /= scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();

  ctx.moveTo(0.55, -6.35);
  ctx.bezierCurveTo(1.5, -9.1, 6.1, -9.45, 7.2, -6.85);
  ctx.bezierCurveTo(8.25, -4.3, 2.4, -2.2, 0.45, -0.08);
  ctx.quadraticCurveTo(4.15, -0.4, 7.9, 0.05);

  ctx.moveTo(9.85, -4.1);
  ctx.quadraticCurveTo(12.4, -4.5, 15.1, -4.35);
  ctx.moveTo(12.65, -6.9);
  ctx.quadraticCurveTo(12.35, -4.2, 12.55, -1.55);

  ctx.moveTo(17.35, -5.9);
  ctx.bezierCurveTo(17.95, -8.95, 23.3, -9.25, 24.05, -6.25);
  ctx.bezierCurveTo(24.6, -4.05, 19.3, -1.65, 17.2, 0.35);
  ctx.quadraticCurveTo(21.1, 0.05, 24.6, 0.35);

  ctx.moveTo(26.4, -5.45);
  ctx.quadraticCurveTo(28.7, -5.65, 31, -5.35);
  ctx.moveTo(26.5, -3.05);
  ctx.quadraticCurveTo(28.55, -3.25, 30.8, -2.95);

  ctx.stroke();
  ctx.restore();
};

export const drawRocketEquation = (
  ctx: Canvas, x: number, y: number, width: number, progress: number,
): Point => {
  const scale = width / rocketEquation.width;
  const written = progress * rocketEquation.width;
  let tip: Point = rocketEquation.letters[0].first;
  ctx.beginPath();

  for (const [index, glyph] of rocketEquation.letters.entries()) {
    if (glyph.x > written) break;
    const ink = Math.min(1, (written - glyph.x) / (glyph.advance * 0.84));
    tip = traceGlyph(ctx, glyph, x, y, scale, ink * glyph.length);

    const next = rocketEquation.letters[index + 1];
    if (next && ink === 1 && written < next.x) {
      const travel = (written - glyph.x - glyph.advance * 0.84) /
        (next.x - glyph.x - glyph.advance * 0.84);
      tip = liftPen(tip, next.first, travel);
    }
  }

  ctx.stroke();
  return [x + tip[0] * scale, y + tip[1] * scale - 0.011];
};

export const drawMaths = (ctx: Canvas, unit: number, time: number): Point => {
  const fontSize = Math.max(10, Math.min(18, unit * 0.14));
  const scale = fontSize / 7;
  const left = -unit * 0.53;
  const anchor = unit * 0.34;
  const written = (tape.width * 0.43 + time * 9.4) % tape.width;
  const nextIndex = tape.letters.findIndex(({ x }) => x > written);
  const index = (nextIndex < 0 ? tape.letters.length : nextIndex) - 1;
  const letter = tape.letters[index];
  const strokeEnd = letter.x + letter.advance * 0.84;
  const strokeProgress = Math.min(1, (written - letter.x) / (strokeEnd - letter.x));
  const length = letter.length * strokeProgress;
  const fade = ctx.createLinearGradient(left, 0, left + unit * 0.32, 0);
  fade.addColorStop(0, "transparent");
  fade.addColorStop(1, String(ctx.strokeStyle));
  ctx.strokeStyle = fade;
  ctx.lineWidth = Math.max(0.95, fontSize * 0.079);
  ctx.beginPath();
  ctx.rect(left, -fontSize * 1.25, unit * 1.06, fontSize * 1.85);
  ctx.clip();
  ctx.beginPath();

  let pen = letter.first;

  for (const shift of [-tape.width, 0]) {
    for (const glyph of tape.letters) {
      const x = anchor + (glyph.x + shift - written) * scale;
      if (x > anchor || x + glyph.advance * scale < left) continue;

      const active = shift === 0 && glyph === letter;
      const tip = traceGlyph(
        ctx, glyph, anchor + (shift - written) * scale, 0, scale, active ? length : glyph.length,
      );
      if (active) pen = tip;
    }
  }
  ctx.stroke();

  if (written > strokeEnd) {
    const next = tape.letters[(index + 1) % tape.letters.length];
    const wrap = next.x <= letter.x ? tape.width : 0;
    const travel = (written - strokeEnd) / (next.x + wrap - strokeEnd);
    pen = liftPen(letter.last, [next.first[0] + wrap, next.first[1]], travel);
  }

  return [anchor + (pen[0] - written) * scale, pen[1] * scale - 1];
};
