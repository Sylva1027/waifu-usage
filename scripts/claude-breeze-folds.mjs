import { makeCutoutPainter } from "./claude-breeze-cutout.mjs";

// Outer lips traced on the accepted 144px paper crops. Each number is the x
// coordinate at successive 3px scan lines; the final sample is on row 143.
const edges = {
  "low-fold": [
    116.6, 115.1, 111.6, 109.4, 104, 102.6, 102.1, 100.4, 95.2, 91.3, 89.4, 89,
    85.8, 81.7, 82.4, 79.2, 78.7, 78.6, 75.8, 73.7, 72.2, 71.1, 70.7, 71.2,
    67.9, 64.6, 61.9, 61, 60.8, 65.2, 58.2, 58, 56.2, 53.6, 55.4, 52.4,
    49.6, 46.9, 47, 48.4, 39.3, 33.9, 30.8, 29.9, 28.6, 26.4, 22.2, 18.3,
    17,
  ],
  "lower-fold": [
    126.9, 124.8, 121.2, 116.8, 115, 113, 108, 111.2, 110.4, 109.4, 107.8, 105.8,
    105.4, 102.2, 98.6, 97.1, 87, 83.8, 84.7, 82.6, 82.1, 82.1, 83.1, 80.9,
    79.8, 71.6, 68.3, 63.7, 59.4, 57.4, 56.2, 54.1, 53.2, 51.9, 53.2, 50,
    48.7, 47.4, 45.6, 46.4, 43, 41, 39.6, 40, 38.1, 37.4, 36.6, 36.9,
    37.3,
  ],
  "middle-fold": [
    96.8, 96.3, 96.4, 96, 95.4, 94.8, 93.3, 91.3, 89.5, 87.9, 86.6, 86.1,
    88.3, 85.6, 85.2, 84, 83.8, 83.6, 82.8, 84.4, 80.3, 80, 79.7, 78.1,
    78.3, 76.4, 75.3, 74.7, 73.7, 72.8, 72.4, 72.4, 72.1, 70.9, 69.8, 67.7,
    64.6, 62.2, 62.3, 58.7, 57.7, 57, 55.6, 55.4, 55, 54.7, 51.6, 49.4,
    48.4,
  ],
  "upper-fold": [
    98.3, 94.4, 92.6, 91.2, 92.4, 91.1, 91.1, 90.6, 88.1, 87.6, 87.9, 86.4,
    87.1, 88, 87.4, 86.4, 86.1, 83, 81, 82.1, 80.1, 79.8, 77.1, 76.1,
    77.3, 77.4, 78, 75.9, 76.4, 75.1, 73.7, 73, 70.9, 69.1, 67.4, 66.1,
    66.3, 64.6, 63.7, 63.4, 63.4, 63, 62.9, 64.3, 64.1, 65.3, 64, 62.6,
    61.8,
  ],
};

function smooth(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function makeFoldPainter(patch, size, sample, trace = edges[patch.name]) {
  const edge = trace;
  const end = 143; // Last measured scan line; the tile also holds the cast shadow.
  const rim = edge.map((x, i) => [x, Math.min(3 * i, end)]);
  // Close the top sheet beyond its pinned side. Only the free torn edge is exposed.
  rim.push([-2, end], [-2, 0]);
  function edgeAt(y) {
    const i = Math.floor(y / 3);
    const t = (y - 3 * i) / Math.min(3, end - 3 * i);
    return edge[i] + t * (edge[i + 1] - edge[i]);
  }

  const centerY = patch.center[1] - patch.y;
  const slopeScale = Math.hypot(1, patch.tilt);
  function lift(x, y) {
    const lengthwise = smooth(1 - Math.abs(y - centerY) / 48);
    const inset = Math.max(0, edgeAt(y) - x) / slopeScale;
    return patch.lift * lengthwise * smooth(1 - inset / 23);
  }

  return makeCutoutPainter(patch, size, sample, rim, (x, y, amount) => {
    if (Math.abs(y - centerY) >= 48 || x > edgeAt(y) + 6) return;
    let offset = amount * lift(x, y);
    if (Math.abs(offset) < 0.025) return;
    for (let i = 0; i < 4; i++) offset = amount * lift(x + offset, y + offset * 0.5);
    return [x + offset, y + offset * 0.5];
  });
}
