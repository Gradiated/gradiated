export const SAND_PROGRESS = (function () {
  // A step holds while the reading line is in its text, then moves to the
  // next across the gap, landing as the next text reaches the line.
  const progressAt = (bounds, y) => {
    if (!bounds.length) return 0;

    for (let i = 0; i < bounds.length; i++) {
      const current = bounds[i],
        next = bounds[i + 1];
      if (y <= current.end || !next) return i;
      if (y < next.start) {
        const span = next.start - current.end;
        return i + Math.max(0, Math.min(1, (y - current.end) / span));
      }
    }

    return bounds.length - 1;
  };

  return { progressAt };
})();
