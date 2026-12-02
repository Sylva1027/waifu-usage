import { makeCutoutPainter } from "./claude-breeze-cutout.mjs";

// Pixel centers on the 144px leaf crop. Successive columns trace the top and underside
// separately, including the hook at the tip and the steep, shadowed lower edge.
const outline = [
  [19.5, 99.5, 99.5], [22, 84, 97.6], [28, 65, 96], [35, 60.6, 93.6],
  [40, 57.2, 93.1], [45, 54.4, 93], [50, 51.9, 93.7], [55, 49.7, 92.8],
  [60, 45.9, 92.9], [65, 42.2, 92.6], [70, 39.8, 92.1], [75, 37, 91.8],
  [80, 34.2, 89.3], [83, 33.1, 87.1], [86, 31.9, 84.4], [89, 30.9, 80.4],
  [92, 29.8, 77.6], [94, 29.1, 76.6], [96, 28.6, 73.8], [98, 28.7, 69.1],
  [100, 29.1, 65.5], [101, 29.4, 63.6], [102, 29.7, 61.4], [103, 30.1, 58.5],
  [104, 30.6, 55.1], [106, 31, 49.9], [108, 31.8, 45.8], [110, 32.7, 43.7],
  [112, 33.9, 42.4], [114, 35.4, 41.8], [116, 36.6, 41.3], [118, 37.8, 42.9],
  [119.8, 40.4, 40.4],
];
export function makeLeafPainter(patch, size, sample, trace = outline) {
  const rim = [
    ...trace.map(([x, top]) => [x, top]),
    ...trace.slice(1, -1).reverse().map(([x, , bottom]) => [x, bottom]),
  ];
  function bend(x) {
    const t = Math.min(1, Math.max(0, (x - 41) / 78));
    return t * t * (3 - 2 * t);
  }

  return makeCutoutPainter(patch, size, sample, rim, (x, y, amount) => {
    if (x <= 41 || x > 124 || y < 20 || y > 102) return;
    // Invert the tip displacement; the petiole remains under the edge of the top sheet.
    let u = x;
    for (let i = 0; i < 4; i++) u = x + 6.4 * amount * bend(u);
    const v = y + 5.4 * amount * bend(u);
    return [u, v];
  });
}
