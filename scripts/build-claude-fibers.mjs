import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeLayerPainter } from "./claude-breeze-cutout.mjs";
import { firstPose, lastPose } from "../public/dev/waifu-visuals/claude-ambient/breeze-patches.js";

import { lightFiberRims } from "./claude-light-traces.mjs";

const theme = process.argv[2] ?? "dark";
if (theme !== "dark" && theme !== "light") throw new Error("Expected light or dark");
const directory = new URL("../public/dev/waifu-visuals/claude-ambient/", import.meta.url);
const ffmpeg = (args, input) =>
  execFileSync("ffmpeg", ["-v", "error", ...args], { input, maxBuffer: 64 * 1024 * 1024 });
const rgb = ffmpeg([
  "-i",
  fileURLToPath(new URL(`art/right-${theme}.webp`, directory)),
  "-pix_fmt",
  "rgb24",
  "-f",
  "rawvideo",
  "-",
]);
const plateWidth = 1536,
  plateHeight = 1280;
if (rgb.length !== plateWidth * plateHeight * 3) throw new Error("Unexpected right plate dimensions");
// The second trace is the exposed edge of the overlapping flap in the notch.
const rims = [
  [
    [1540, 189], [1533, 190], [1528, 196], [1519, 196], [1503, 201], [1495, 206], [1476, 209],
    [1462, 216], [1449, 217], [1437, 224], [1428, 222], [1423, 226], [1417, 226], [1412, 229],
    [1402, 229], [1383, 237], [1377, 236], [1359, 239], [1354, 243], [1346, 242], [1340, 243],
    [1336, 241], [1327, 250], [1319, 252], [1286, 257], [1283, 252], [1277, 256], [1272, 258],
    [1257, 259], [1247, 266], [1219, 275], [1211, 281], [1205, 279], [1193, 282], [1185, 281],
    [1173, 283], [1168, 287], [1142, 295], [1069, 334], [1062, 336], [1053, 343], [1046, 344],
    [1031, 359], [1024, 373], [994, 396], [974, 422], [957, 438], [939, 449], [927, 464],
    [919, 480], [911, 488], [906, 491], [898, 507], [901, 513], [881, 526], [873, 539],
    [873, 546], [862, 556], [860, 566], [854, 569], [850, 575], [857, 579], [849, 606],
    [854, 608], [858, 616], [858, 641], [860, 646], [868, 653], [866, 658], [870, 659],
    [885, 674], [891, 677], [904, 711], [910, 718], [913, 727], [918, 735], [921, 747],
    [919, 764], [909, 790], [903, 788], [884, 802], [856, 832], [848, 846], [847, 854],
    [850, 862], [845, 879], [849, 884], [845, 885], [839, 892], [838, 898], [823, 933],
    [822, 942], [818, 947], [819, 977], [827, 992], [830, 1000], [827, 1004], [831, 1012],
    [833, 1021], [835, 1023], [842, 1025], [852, 1039], [874, 1056], [874, 1059], [896, 1088],
    [923, 1102], [944, 1123], [953, 1130], [968, 1136], [975, 1141], [980, 1146], [985, 1161],
    [990, 1166], [1001, 1171], [1005, 1179], [1016, 1196], [1027, 1202], [1034, 1201], [1043, 1205],
    [1063, 1228], [1061, 1233], [1075, 1251], [1080, 1247], [1086, 1248], [1095, 1257], [1104, 1258],
    [1112, 1261], [1119, 1263], [1133, 1256], [1146, 1261], [1154, 1260], [1160, 1258], [1170, 1262],
    [1179, 1259], [1187, 1257], [1192, 1252], [1203, 1254], [1210, 1251],
  ],
  [
    [920, 751], [920, 758], [906, 803], [897, 819], [892, 823], [887, 840], [880, 846],
    [876, 858], [866, 867], [863, 874], [846, 886],
  ],
];
const left = 750,
  top = 120,
  width = plateWidth - left + 32,
  height = plateHeight - top + 32;
const count = width * height;
const clamp = (x) => Math.min(1, Math.max(0, x));
function smooth(x) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
function source(x, y) {
  return (
    3 *
    (Math.max(0, Math.min(plateHeight - 1, top + y)) * plateWidth +
      Math.max(0, Math.min(plateWidth - 1, left + x)))
  );
}
const nearest = new Float32Array(count).fill(Infinity),
  distance = new Float32Array(count);
const dx = new Float32Array(count),
  dy = new Float32Array(count);
for (const rim of theme === "light" ? lightFiberRims : rims) {
  let length = 0;
  for (let i = 1; i < rim.length; i++) {
    const ax = rim[i - 1][0] - left,
      ay = rim[i - 1][1] - top;
    const bx = rim[i][0] - left,
      by = rim[i][1] - top;
    const vx = bx - ax,
      vy = by - ay,
      span = Math.hypot(vx, vy),
      nx = -vy / span,
      ny = vx / span;
    for (let y = Math.max(0, Math.min(ay, by) - 43); y <= Math.min(height - 1, Math.max(ay, by) + 43); y++) {
      for (let x = Math.max(0, Math.min(ax, bx) - 43); x <= Math.min(width - 1, Math.max(ax, bx) + 43); x++) {
        const t = clamp(((x - ax) * vx + (y - ay) * vy) / (span * span)),
          rx = x - ax - t * vx,
          ry = y - ay - t * vy;
        const i = y * width + x,
          squared = rx * rx + ry * ry;
        if (squared >= nearest[i]) continue;
        nearest[i] = squared;
        const d = Math.sign(rx * nx + ry * ny) * Math.sqrt(squared);
        distance[i] = d;
        // Contact with the lip pins the root; a few more tightly bonded groups yield less.
        const s = length + t * span;
        const adhesion = 1 - 0.69 * smooth((Math.cos(s / 44) - 0.83) / 0.17);
        const flex = Math.min(16, Math.max(0, d - 1.8) * 0.69) * smooth((d - 1.8) / 8) * adhesion;
        dx[i] = flex * (0.73 + 0.15 * nx);
        dy[i] = flex * (0.45 + 0.15 * ny);
      }
    }
    length += span;
  }
}

const cutout = new Float32Array(count * 4),
  paper = new Float32Array(count * 3);
const luma = new Float32Array(count);
const original = new Uint8Array(count * 3);
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++) {
    const i = y * width + x,
      p = source(x, y);
    for (let c = 0; c < 3; c++) paper[3 * i + c] = original[3 * i + c] = rgb[p + c];
    luma[i] = 0.3 * rgb[p] + 0.59 * rgb[p + 1] + 0.11 * rgb[p + 2];
  }
// Compare opposite sides of each narrow light ridge. A broad change in paper
// brightness lacks two darker sides and therefore stays on the fixed plate.
const offsets = [
  2,
  3,
  width * 2,
  width * 3,
  2 * width + 2,
  2 * width - 2,
  3 * width + 1,
  3 * width - 1,
  width + 3,
  width - 3,
];
for (let y = 4; y < height - 4; y++)
  for (let x = 4; x < width - 4; x++) {
    const i = y * width + x,
      d = distance[i];
    if (d < 1.9 || d > 37) continue;
    let score = 0,
      across = 0;
    for (const offset of offsets) {
      const contrast = luma[i] - Math.max(luma[i - offset], luma[i + offset]);
      if (contrast > score) {
        score = contrast;
        across = offset;
      }
    }
    if (score < 1.7) continue;
    const weight = smooth((score - 1) / 5) * smooth((d - 1.8) / 3) * smooth((38 - d) / 6);
    let alpha = 0;
    for (let c = 0; c < 3; c++) {
      const value = paper[3 * i + c];
      const donor = (original[3 * (i + across) + c] + original[3 * (i - across) + c]) / 2;
      const back = value - weight * Math.max(0, value - donor);
      paper[3 * i + c] = back;
      alpha = Math.max(alpha, (value - back) / Math.max(1, Math.min(255 - back, Math.max(70, 180 - back))));
    }
    alpha = clamp(alpha);
    if (alpha < 0.012) {
      for (let c = 0; c < 3; c++) paper[3 * i + c] = original[3 * i + c];
      continue;
    }
    cutout[4 * i + 3] = alpha;
    for (let c = 0; c < 3; c++) cutout[4 * i + c] = original[3 * i + c] - (1 - alpha) * paper[3 * i + c];
  }
// Require continuity along a filament to discard isolated flecks of paper grain.
const visited = new Uint8Array(count);
for (let i = 0; i < count; i++) {
  if (visited[i] || !cutout[4 * i + 3]) continue;
  const group = [i];
  visited[i] = 1;
  let near = distance[i],
    strong = 0,
    x0 = i % width,
    x1 = x0,
    y0 = Math.floor(i / width),
    y1 = y0;
  for (let k = 0; k < group.length; k++) {
    const p = group[k],
      x = p % width,
      y = Math.floor(p / width);
    near = Math.min(near, distance[p]);
    strong = Math.max(strong, cutout[4 * p + 3]);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    for (const off of [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]) {
      const j = p + off;
      if (!visited[j] && cutout[4 * j + 3]) {
        visited[j] = 1;
        group.push(j);
      }
    }
  }
  if (strong >= 0.052 && Math.max(x1 - x0, y1 - y0) >= 4 && near <= 12) continue;
  for (const p of group) {
    cutout.fill(0, 4 * p, 4 * p + 4);
    for (let c = 0; c < 3; c++) paper[3 * p + c] = original[3 * p + c];
  }
}
function interpolate(field, x, y) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    a = x - ix,
    b = y - iy,
    i = iy * width + ix;
  return (
    (1 - b) * ((1 - a) * field[i] + a * field[i + 1]) + b * ((1 - a) * field[i + width] + a * field[i + width + 1])
  );
}
const paint = makeLayerPainter(width, cutout, paper, (x, y, amount) => {
  const i = y * width + x;
  if (dx[i] < 0.02) return;
  let u = x,
    v = y;
  for (let k = 0; k < 4; k++) {
    const next = x + amount * interpolate(dx, u, v);
    v = y + amount * interpolate(dy, u, v);
    u = next;
  }
  return [u, v];
});

// Tight strips along the two-dimensional tear are packed together. A single
// native-resolution canvas recombines them before CSS scales the whole sheet.
const strips = [];
for (let y = 0; y < plateHeight - top; y += 24) {
  let min = width,
    max = -1;
  for (let yy = Math.max(0, y - 12); yy < Math.min(height, y + 24 + 12); yy++)
    for (let x = 0; x < width; x++)
      if (cutout[4 * (yy * width + x) + 3]) {
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
  if (max < min) continue;
  const x0 = Math.max(0, min - 14),
    x1 = Math.min(plateWidth - left, max + 15);
  if (x1 > x0) strips.push([x0, y, x1 - x0, Math.min(24, plateHeight - top - y)]);
}
const sheetWidth = Math.max(384, ...strips.map((r) => r[2]));
let u = 0,
  v = 0,
  band = 0;
for (const r of strips) {
  if (u + r[2] > sheetWidth) {
    v += band;
    u = 0;
    band = 0;
  }
  r.push(u, v);
  u += r[2];
  band = Math.max(band, r[3]);
}
const poseHeight = v + band,
  sheetHeight = poseHeight * (lastPose - firstPose + 1);
const atlas = Buffer.alloc(sheetWidth * sheetHeight * 4);
for (let pose = firstPose; pose <= lastPose; pose++) {
  if (!pose) continue;
  for (const [rx, ry, w, h, sx, sy] of strips)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const out = 4 * (((pose - firstPose) * poseHeight + sy + y) * sheetWidth + sx + x);
        paint(rx + x, ry + y, pose / lastPose, atlas, out);
      }
}
ffmpeg(
  [
    "-y",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-video_size",
    `${sheetWidth}x${sheetHeight}`,
    "-i",
    "-",
    "-frames:v",
    "1",
    "-c:v",
    "libwebp",
    "-lossless",
    "1",
    "-compression_level",
    "6",
    fileURLToPath(new URL(`art/fibers-${theme}.webp`, directory)),
  ],
  atlas,
);
const layout = {
  left,
  top,
  width: plateWidth - left,
  height: plateHeight - top,
  plateWidth,
  plateHeight,
  poseHeight,
};
writeFileSync(
  new URL(theme === "light" ? "fiber-layout-light.js" : "fiber-layout.js", directory),
  [
    "// Generated by scripts/build-claude-fibers.mjs",
    "export const fiberLayout = {",
    ...Object.entries(layout).map(([key, value]) => `  ${key}: ${value},`),
    "  strips: [",
    ...strips.map(strip => `    [${strip.join(", ")}],`),
    "  ],",
    "};",
    "",
  ].join("\n"),
);
