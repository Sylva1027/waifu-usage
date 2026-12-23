import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Read the exact packed images used by the homepage. Rebuild the nearest
// sampled pixel grid for a single exposure, excluding its neighbours.
export function decode(file, half = false) {
  const run = (name, args) => execFileSync(name, ["-v", "error", ...args], { windowsHide: true, maxBuffer: 172 << 20 });
  const size = run("ffprobe", ["-show_entries", "stream=width,height", "-of", "csv=p=0", file]);
  const [width, height] = String(size)
    .trim()
    .split(",")
    .map((n) => Math.floor(Number(n) / (half ? 2 : 1)));
  const filter = half ? ["-vf", "scale=iw/2:ih/2:flags=area"] : [];
  const data = run("ffmpeg", ["-i", file, ...filter, "-pix_fmt", "rgba", "-f", "rawvideo", "pipe:1"]);
  assert.equal(data.length, width * height * 4, file);
  return { width, height, data };
}
export function clip({ width, height, data }, [x, y, w, h], left, top, pitch) {
  assert(x >= 0 && y >= 0 && x + w <= width && y + h <= height);
  const pixels = Buffer.alloc(4 * w * h);
  for (let j = 0; j < h; j++) {
    const start = 4 * ((y + j) * width + x);
    data.copy(pixels, 4 * j * w, start, start + 4 * w);
  }
  return { pixels, w, h, left, top, pitch };
}

// Truncated RGB error lets the eyes close. Include alpha along the hairline,
// ignoring stray colours in transparent pixels. Work in cropped image pixels.
function error(ref, target, [cx, cy, x0, y0, x1, y1], step, tx, ty, c, s, min) {
  const a = ref.pixels,
    b = target.pixels;
  let score = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const u = Math.round(tx + c * (x - cx) - s * (y - cy)),
        v = Math.round(ty + s * (x - cx) + c * (y - cy));
      const i = 4 * (y * ref.w + x),
        j = 4 * (v * target.w + u);
      const alpha = u < 0 || u >= target.w || v < 0 || v >= target.h ? 0 : b[j + 3];
      const edge = 0.45 * Math.abs(a[i + 3] - alpha);
      if (alpha < 30 || a[i + 3] < 30) score += edge;
      else {
        const rgb = Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]);
        score += Math.min(110, edge + rgb / 3);
      }
    }
    if (score >= min) break;
  }
  return score;
}
function search(ref, target, box, startGrid) {
  const x = (ref.left - target.left + box[0] * ref.pitch) / target.pitch;
  const y = (ref.top - target.top + box[1] * ref.pitch) / target.pitch;
  let best = { x, y, angle: 0, size: 1 };
  // Coarse to fine search. Each level narrows translation, rotation and scale
  // around the previous best. The last scale increment is 0.4 percentage points.
  for (const [step, move, radius, turn, scale, span] of [
    startGrid,
    [4, 2, 2, 0.055, 0.03, 2],
    [3, 1, 2, 0.023, 0.016, 2],
    [2, 0.5, 2, 0.01, 0.008, 2],
    [2, 0.25, 2, 0.006, 0.004, 1],
  ]) {
    let min = Infinity;
    const origin = best;
    for (let i = -span; i <= span; i++)
      for (let j = -span; j <= span; j++) {
        const angle = origin.angle + i * turn,
          size = origin.size + j * scale;
        const c = Math.cos(angle) * size,
          s = Math.sin(angle) * size;
        for (let u = -radius; u <= radius; u++)
          for (let v = -radius; v <= radius; v++) {
            const tx = origin.x + u * move,
              ty = origin.y + v * move;
            const score = error(ref, target, box, step, tx, ty, c, s, min);
            if (score < min) {
              min = score;
              best = { x: tx, y: ty, angle, size };
            }
          }
      }
  }
  const c = Math.cos(best.angle) * best.size,
    s = Math.sin(best.angle) * best.size;
  const area = (box[4] - box[2]) * (box[5] - box[3]);
  return {
    angle: best.angle,
    loss: error(ref, target, box, 1, best.x, best.y, c, s, Infinity) / area,
    pct: (100 * best.size * target.pitch) / ref.pitch,
    x: (best.x - x) * target.pitch,
    y: (best.y - y) * target.pitch,
  };
}

// Closed eyes and a steep tilt can create a false match on a coarse grid.
// Start over on a denser grid and compare both fits over every pixel.
export function measure(ref, target, box) {
  const first = search(ref, target, box, [6, 5, 4, 0.135, 0.07, 2]);
  if (first.loss < 25) return first;
  const second = search(ref, target, box, [4, 4, 5, 0.11, 0.05, 2]);
  return second.loss < first.loss ? second : first;
}
