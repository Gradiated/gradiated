#!/usr/bin/env -S uv run --quiet --with pillow --with numpy python3
"""Bake the intro film into public/brand/intro-frames.webp.

The console shows the intro at 135 pixels square, dithered to two colours
with an 8x8 Bayer matrix, so the film itself never needs to ship. This
scales every frame to 135px grayscale, quantises each pixel to the 65 levels
the dither can tell apart (which loses nothing in the dithered output), drops
the static tail where the G simply holds, and tiles the rest into one
lossless WebP sprite sheet. Keep COLUMNS, FRAME_RATE and the frame count in
step with src/onboarding/intro-animation.tsx.

    scripts/bake-intro-frames.py path/to/intro.mp4

Needs ffmpeg on PATH.
"""

import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

CELLS = 135
COLUMNS = 12
HOLD_TOLERANCE = 6  # grey levels; below this the tail counts as static
OUT = Path(__file__).resolve().parent.parent / "public/brand/intro-frames.webp"


def main(source: str) -> None:
    with tempfile.TemporaryDirectory() as directory:
        subprocess.run(
            [
                "ffmpeg", "-v", "error", "-y", "-i", source,
                "-vf", f"scale={CELLS}:{CELLS}:flags=area,format=gray",
                f"{directory}/f%04d.png",
            ],
            check=True,
        )
        frames = np.stack(
            [np.array(Image.open(p).convert("L")) for p in sorted(Path(directory).glob("f*.png"))]
        )

    final = frames[-1].astype(int)
    moving = [i for i, f in enumerate(frames) if np.abs(f.astype(int) - final).max() > HOLD_TOLERANCE]
    keep = (max(moving) + 2) if moving else 1

    # The number of Bayer thresholds (k + 0.5) / 64 below each pixel's
    # lightness, stored as 4 * that count, so value / 255 > threshold at
    # run time gives the same answer as the original lightness did.
    bins = np.clip(np.floor(frames[:keep] / 255 * 64 + 0.5), 0, 64)
    stored = np.minimum(bins * 4, 255).astype(np.uint8)

    rows = -(-keep // COLUMNS)
    sheet = Image.new("L", (COLUMNS * CELLS, rows * CELLS), 0)
    for index in range(keep):
        sheet.paste(
            Image.fromarray(stored[index]),
            ((index % COLUMNS) * CELLS, (index // COLUMNS) * CELLS),
        )
    sheet.save(OUT, lossless=True, quality=100, method=6)
    print(f"{OUT.name}: {keep} of {len(frames)} frames, {COLUMNS} columns, {OUT.stat().st_size // 1024}KB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
