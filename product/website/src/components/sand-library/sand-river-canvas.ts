type Point = { x: number; y: number };

type Grain = Point & {
  size: number;
  sprite: HTMLCanvasElement;
};

type SweptGrain = Grain & {
  delay: number;
  bend: number;
};

type BankGrain = SweptGrain & { target: Point };

type RiverGrain = SweptGrain & {
  start: number;
  offset: number;
  travel: number;
  phase: number;
  speed: number;
};

const palettes = [
  ["#aaa69b", "#f4efe2", "#fffef8"],
  ["#8b806b", "#e5d9c1", "#fff5dd"],
  ["#9c7a3a", "#e9cb76", "#fff0ae"],
];

const drifts = [
  {
    x: 0.085,
    y: 0.37,
    width: 0.22,
    height: 0.21,
    slope: -0.9,
    curve: 6.4,
    density: 1.17,
  },
  {
    x: 0.27,
    y: 0.78,
    width: 0.24,
    height: 0.15,
    slope: -0.25,
    curve: 3.8,
    density: 1.2,
  },
  {
    x: 0.48,
    y: 0.25,
    width: 0.21,
    height: 0.21,
    slope: 0.7,
    curve: -4.2,
    density: 1.12,
  },
  {
    x: 0.64,
    y: 0.81,
    width: 0.23,
    height: 0.17,
    slope: -0.65,
    curve: -4,
    density: 0.75,
  },
  {
    x: 0.86,
    y: 0.43,
    width: 0.22,
    height: 0.23,
    slope: -0.95,
    curve: 5.2,
    density: 1.23,
  },
];

const randomWithSeed = (seed: number) => () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
};

const smoothstep = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

const riverPoint = (t: number, width: number, height: number): Point => ({
  x: width * (0.92 - 0.84 * t + 0.024 * Math.sin(Math.PI * 3 * t)),
  y: height * (1.13 - 1.27 * t + 0.14 * Math.sin(Math.PI * 4 * t + 0.35)),
});

const makeSprites = () => {
  const random = randomWithSeed(83);

  return palettes.map(([shadow, body, highlight]) =>
    Array.from({ length: 9 }, () => {
      const sprite = document.createElement("canvas");
      sprite.width = 28;
      sprite.height = 28;
      const context = sprite.getContext("2d");
      if (!context) return sprite;

      context.save();
      context.translate(14, 14);
      context.rotate(random() * Math.PI);
      const width = 7 + random() * 3;
      const height = 5 + random() * 3;
      const points = Array.from({ length: 7 }, (_, index) => {
        const angle = (index / 7) * 2 * Math.PI;
        const scale = 0.75 + random() * 0.24;
        return {
          x: Math.cos(angle) * width * scale,
          y: Math.sin(angle) * height * scale,
        };
      });

      context.shadowColor = "#0009";
      context.shadowBlur = 2.5;
      context.shadowOffsetY = 2;
      context.beginPath();
      for (const { x, y } of points) context.lineTo(x, y);
      context.closePath();
      const facets = context.createLinearGradient(-5, -8, 5, 7);
      facets.addColorStop(0, highlight);
      facets.addColorStop(0.23, body);
      facets.addColorStop(0.7, body);
      facets.addColorStop(1, shadow);
      context.fillStyle = facets;
      context.fill();
      context.shadowColor = "transparent";

      context.beginPath();
      context.moveTo(-width * 0.48, -height * 0.19);
      context.lineTo(-width * 0.04, -height * 0.48);
      context.lineTo(width * 0.44, -height * 0.21);
      context.lineTo(-width * 0.12, height * 0.02);
      context.closePath();
      context.fillStyle = highlight;
      context.globalAlpha = 0.22 + random() * 0.53;
      context.fill();
      context.restore();

      return sprite;
    }),
  );
};

const makeGrains = (
  width: number,
  height: number,
  sprites: HTMLCanvasElement[][],
) => {
  const random = randomWithSeed(395);
  const still: Grain[] = [];
  const banks: BankGrain[] = [];
  const stream: RiverGrain[] = [];
  const count = Math.round(
    Math.min(61000, Math.max(11500, width * height * 0.18)),
  );
  const shortSide = Math.min(width, height);
  const steps = 90;
  const centre = Array.from({ length: steps + 1 }, (_, index) =>
    riverPoint(index / steps, width, height),
  );

  for (let index = 0; index < count; index += 1) {
    const u = random();
    const v = random();
    let cover = 0.026;
    for (const drift of drifts) {
      const dx = u - drift.x;
      const along = dx / drift.width;
      const across =
        (v - drift.y - drift.slope * dx - drift.curve * dx * dx) / drift.height;
      const furrows = 0.67 + 0.33 * Math.cos(across * 12 + Math.sin(along * 5));
      cover +=
        drift.density *
        furrows *
        Math.exp(-1.6 * along ** 2 - 2.1 * across ** 2);
    }
    const placement = random();
    if (placement > cover) continue;

    const x = u * width;
    const y = v * height;
    let nearest = 0;
    let nearestDistance = Infinity;
    for (let step = 0; step <= steps; step += 1) {
      const point = centre[step];
      const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
      if (distance < nearestDistance) {
        nearest = step;
        nearestDistance = distance;
      }
    }

    const t = nearest / steps;
    const halfWidth = shortSide * (0.085 + 0.022 * Math.sin(t * 9 + 0.7));
    const distance = Math.sqrt(nearestDistance);
    // Leave an uneven gap before the river opens, with loose grains along it.
    const gap =
      0.22 + 0.78 * smoothstep((distance - halfWidth * 0.54) / halfWidth);
    if (placement > cover * gap) continue;

    const flecks =
      0.13 * Math.sin(u * 15 + v * 12) + 0.11 * Math.cos(v * 19 - u * 8);
    const tone = random() + flecks;
    const set = sprites[tone < 0.43 ? 0 : tone < 0.68 ? 1 : 2];
    const size = 1.65 + 5.6 * random() ** 2.9;
    const sprite = set[Math.floor(random() * set.length)];
    const grain = { x, y, size, sprite };

    const delay = t * 0.35 + random() * 0.054;
    const bend = (random() - 0.5) * shortSide * 0.025;
    const edge = halfWidth + shortSide * 0.025;
    if (distance > edge) {
      still.push(grain);
      continue;
    }

    const point = centre[nearest];
    const first = Math.max(0, nearest - 1);
    const last = Math.min(steps, nearest + 1);
    const dx = centre[last].x - centre[first].x;
    const dy = centre[last].y - centre[first].y;
    const length = Math.hypot(dx, dy);
    const tangentX = dx / length;
    const tangentY = dy / length;
    const normalX = -tangentY;
    const normalY = tangentX;
    const side = Math.sign((x - point.x) * normalX + (y - point.y) * normalY);
    const along = (x - point.x) * tangentX + (y - point.y) * tangentY;
    const progressPerPixel = (last - first) / (steps * length);

    if (random() < 0.71) {
      // Each grain joins at its nearest bend and travels only a short way downstream.
      stream.push({
        ...grain,
        delay,
        bend,
        start: t + along * progressPerPixel,
        offset: side * random() * shortSide * 0.047,
        travel: shortSide * (0.047 + random() * 0.036) * progressPerPixel,
        phase: random(),
        speed: 0.66 + random() * 0.48,
      });
      continue;
    }

    if (distance > halfWidth) {
      still.push(grain);
      continue;
    }

    const offset =
      side * (halfWidth + shortSide * (0.005 + random() ** 2 * 0.027));
    banks.push({
      ...grain,
      delay,
      bend,
      target: {
        x: point.x + normalX * offset + tangentX * along,
        y: point.y + normalY * offset + tangentY * along,
      },
    });
  }

  return { still, banks, stream };
};

const drawGrain = (
  context: CanvasRenderingContext2D,
  grain: Grain,
  x = grain.x,
  y = grain.y,
) => {
  const radius = grain.size / 2;
  context.drawImage(
    grain.sprite,
    x - radius,
    y - radius,
    grain.size,
    grain.size,
  );
};

const sweepAmount = (grain: SweptGrain, progress: number) =>
  smoothstep((progress - grain.delay) / 0.53);

const drawSweptGrain = (
  context: CanvasRenderingContext2D,
  grain: SweptGrain,
  target: Point,
  shift: number,
) => {
  const x = grain.x + (target.x - grain.x) * shift;
  const y =
    grain.y +
    (target.y - grain.y) * shift +
    Math.sin(Math.PI * shift) * grain.bend;
  drawGrain(context, grain, x, y);
};

export const mountSandRiver = (
  host: HTMLSpanElement,
  canvas: HTMLCanvasElement,
) => {
  const context = canvas.getContext("2d");
  if (!context) return;

  const trigger = host.closest<HTMLElement>("a, button");
  const toggle = trigger instanceof HTMLButtonElement ? trigger : null;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sprites = makeSprites();
  const still = document.createElement("canvas");
  const river = document.createElement("canvas");
  const stillContext = still.getContext("2d");
  const riverContext = river.getContext("2d");
  if (!stillContext || !riverContext) return;

  let banks: BankGrain[] = [];
  let stream: RiverGrain[] = [];
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let progress = 0;
  let sweepVelocity = 0;
  let flowTime = 0;
  let previous = 0;
  let frame = 0;
  let visible = false;
  let hovered = false;
  let focused = false;
  let pressed = false;

  const target = () => Number(hovered || focused || pressed);

  const paint = () => {
    if (!width || !height) return;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.drawImage(progress === 1 ? river : still, 0, 0, width, height);
    if (progress < 1) {
      for (const grain of banks)
        drawSweptGrain(
          context,
          grain,
          grain.target,
          sweepAmount(grain, progress),
        );
    }

    for (const grain of stream) {
      const shift = sweepAmount(grain, progress);
      if (shift === 0) {
        drawGrain(context, grain);
        continue;
      }

      const phase = (grain.phase + flowTime * grain.speed) % 1;
      const t = grain.start + grain.travel * phase * shift;
      const inCurrent =
        smoothstep(phase / 0.15) * smoothstep((1 - phase) / 0.17);
      // Fade each short pass as the grain cycles back to its local entry point.
      if (inCurrent < 1) {
        context.globalAlpha = (1 - inCurrent) * (1 - shift);
        drawGrain(context, grain);
        context.globalAlpha = inCurrent;
      }
      const point = riverPoint(t, width, height);
      const next = riverPoint(t + 0.001, width, height);
      const dx = next.x - point.x;
      const dy = next.y - point.y;
      const length = Math.hypot(dx, dy);
      drawSweptGrain(
        context,
        grain,
        {
          x: point.x - (dy / length) * grain.offset,
          y: point.y + (dx / length) * grain.offset,
        },
        shift,
      );
      context.globalAlpha = 1;
    }

    const state = progress.toFixed(3);
    if (state !== host.dataset.progress) host.dataset.progress = state;
  };

  const schedule = () => {
    if (
      !frame &&
      visible &&
      !document.hidden &&
      !motion.matches &&
      (progress !== target() || progress > 0 || sweepVelocity !== 0)
    ) {
      frame = requestAnimationFrame(tick);
    }
  };

  const tick = (now: number) => {
    frame = 0;
    const elapsed = previous ? Math.min((now - previous) / 1000, 0.045) : 0;
    previous = now;
    const destination = target();
    // Carry the sweep speed across hover changes so the grains turn gradually.
    const damping = 5.7;
    const displacement = progress - destination;
    const impulse = sweepVelocity + damping * displacement;
    const decay = Math.exp(-damping * elapsed);
    progress = Math.max(
      0,
      Math.min(1, destination + (displacement + impulse * elapsed) * decay),
    );
    sweepVelocity = (sweepVelocity - damping * impulse * elapsed) * decay;
    if (
      Math.abs(progress - destination) < 0.002 &&
      Math.abs(sweepVelocity) < 0.01
    ) {
      progress = destination;
      sweepVelocity = 0;
    }

    flowTime += elapsed * smoothstep(progress / 0.84);
    if (progress === 0) flowTime = 0;
    paint();
    schedule();
    if (!frame) previous = 0;
  };

  const update = () => {
    if (motion.matches) {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
      progress = target();
      sweepVelocity = 0;
      flowTime = 0;
      paint();
    }
    schedule();
  };

  const resize = () => {
    const nextWidth = host.clientWidth;
    const nextHeight = host.clientHeight;
    const nextPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (
      !nextWidth ||
      !nextHeight ||
      (width === nextWidth &&
        height === nextHeight &&
        pixelRatio === nextPixelRatio)
    )
      return;

    width = nextWidth;
    height = nextHeight;
    pixelRatio = nextPixelRatio;
    for (const layer of [canvas, still, river]) {
      layer.width = Math.round(width * pixelRatio);
      layer.height = Math.round(height * pixelRatio);
    }

    const grains = makeGrains(width, height, sprites);
    banks = grains.banks;
    stream = grains.stream;
    stillContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    for (const grain of grains.still) drawGrain(stillContext, grain);
    riverContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    riverContext.drawImage(still, 0, 0, width, height);
    for (const grain of banks)
      drawGrain(riverContext, grain, grain.target.x, grain.target.y);
    paint();
  };

  const enter = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    hovered = true;
    update();
  };
  const leave = () => {
    hovered = false;
    update();
  };
  const focus = () => {
    focused = true;
    update();
  };
  const blur = () => {
    focused = false;
    update();
  };
  const press = () => {
    pressed = !pressed;
    toggle?.setAttribute("aria-pressed", String(pressed));
    update();
  };
  const visibilityChanged = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
    schedule();
  };

  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(host);
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visibilityChanged();
  });
  intersection.observe(host);
  resize();

  trigger?.addEventListener("pointerenter", enter);
  trigger?.addEventListener("pointerleave", leave);
  if (toggle) {
    toggle.addEventListener("click", press);
  } else {
    trigger?.addEventListener("focus", focus);
    trigger?.addEventListener("blur", blur);
  }
  motion.addEventListener("change", update);
  document.addEventListener("visibilitychange", visibilityChanged);

  return () => {
    cancelAnimationFrame(frame);
    sizeObserver.disconnect();
    intersection.disconnect();
    trigger?.removeEventListener("pointerenter", enter);
    trigger?.removeEventListener("pointerleave", leave);
    toggle?.removeEventListener("click", press);
    trigger?.removeEventListener("focus", focus);
    trigger?.removeEventListener("blur", blur);
    motion.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", visibilityChanged);
  };
};
