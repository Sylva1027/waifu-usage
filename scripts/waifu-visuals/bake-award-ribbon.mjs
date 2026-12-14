// Rebuild with node scripts/waifu-visuals/bake-award-ribbon.mjs (FFmpeg with libwebp).
// The map describes optics only. No wallpaper or medal pixels are baked into it.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const width = 336;
const height = 228;
const field = new Uint8ClampedArray(width * height * 4);
const bell = (x) => Math.exp(-x * x);
const clamp = (v) => Math.min(1, Math.max(0, v));

// A thin sheet fixed across the top is gathered behind the coin. Use a cubic
// bending profile with zero initial slope. Compression buckles it into four
// folds. The inner pair meet sooner, the selvedges carry less of the load.
function section(y) {
  const t = clamp(y / height);
  const load = t * t * (1.7 - 0.7 * t);
  const span = 149 - 16 * load - 111 * t ** 5;
  const gather = clamp((y - 38) / 138);
  const inner = 46 - 34 * gather * gather * (3 - 2 * gather);
  return { span, inner, load, sway: 2.5 * Math.sin(t * 5) };
}

function relief(x, y) {
  const { span, inner, load, sway } = section(y);
  const u = (x - sway) / span;
  const d = ((x - sway) * 149) / span;
  const fold = (center, radius) => bell((d - center) / (radius * (1 - 0.47 * load)));
  const ridges =
    0.86 * fold(-99 + 15 * load, 16) + fold(-inner, 19) + 0.91 * fold(inner + 3, 17) + 0.8 * fold(102 - 16 * load, 20);
  const edge = span - Math.abs(x - sway);
  return (
    (2.25 + 6.8 * Math.sqrt(load)) * ridges -
    1.8 * u * u +
    0.8 * Math.sin(u * 6 + load * 3) -
    1.7 * Math.exp(-Math.max(0, edge) / 2)
  );
}

function optics(x, y) {
  const { span, sway, load } = section(y);
  const edge = span - Math.abs(x - sway);
  const fade = clamp((height - y) / 22);
  const shadow = 0.13 * bell((edge + 2.5) / 5) * fade;
  if (edge < 0) return [0, 0, 0, 1 - shadow];

  const dx = relief(x + 0.5, y) - relief(x - 0.5, y);
  const dy = relief(x, y + 0.5) - relief(x, y - 0.5);
  const slope = Math.hypot(dx, dy);
  const incidence = Math.atan(slope);
  const ior = 1.46;
  // Snell at the curved face, then at the flatter back of the sheet.
  const inside = incidence - Math.asin(Math.sin(incidence) / ior);
  const outgoing = Math.asin(clamp(Math.sin(inside) * ior));
  const travel = Math.min(15, 2 * Math.tan(inside) + 38 * Math.tan(outgoing)) / (slope || 1);
  // Reflect the viewing ray about the same normal. Two tall studio lights
  // give each pleat a bright shoulder and a quieter return on its far side.
  const k = 2 / (1 + slope * slope);
  const rx = -dx * k,
    ry = -dy * k;
  const strip = (u, w, v, h) => bell((rx - u) / w) * bell((ry - v) / h);
  const f0 = ((ior - 1) / (ior + 1)) ** 2;
  const fresnel = f0 + (1 - f0) * (1 - Math.cos(incidence)) ** 5;
  const light =
    1.22 +
    1.6 * strip(-0.12, 0.25, -0.08, 0.32) +
    4.3 * strip(-0.22, 0.092, -0.08, 0.39) +
    3.1 * strip(0.42, 0.15, -0.04, 0.35) +
    4.5 * strip(0.7, 0.11, -0.12, 0.34) +
    6.8 * strip(-0.45 + ry * 0.42, 0.045, -0.19, 0.17);
  const bevel = 0.68 * bell((edge - 1.1) / 0.88) + 0.16 * bell((edge - 4) / 0.68);
  const shine = clamp(fresnel * light + bevel);
  const shade =
    0.055 +
    0.125 * strip(0.19, 0.15, 0, 0.46) +
    0.08 * strip(-0.54, 0.1, 0, 0.4) +
    0.15 * bell((edge - 2.6) / 1.4) +
    shadow +
    0.044 * load;
  return [dx * travel * fade, dy * travel * fade, shine * fade, 1 - shade * fade];
}

// Supersample the thin edge. BGRA encodes reflectance, Y/X offsets at 1/8
// pixel precision and transmission. Lossy chroma would bend the rays.
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0, 0];
    for (const v of [0.25, 0.75])
      for (const u of [0.25, 0.75]) {
        const sample = optics(x + u - width / 2, y + v);
        for (let c = 0; c < 4; c++) sum[c] += sample[c] / 4;
      }
    const [dx, dy, shine, transmission] = sum;
    field.set([shine * 255, 128 + dy * 8, 128 + dx * 8, transmission * 255], (y * width + x) * 4);
  }
}

const target = fileURLToPath(new URL("../../public/assets/glass/award-ribbon.webp", import.meta.url));
execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-f",
    "rawvideo",
    "-pixel_format",
    "bgra",
    "-video_size",
    `${width}x${height}`,
    "-i",
    "pipe:0",
    "-frames:v",
    "1",
    "-c:v",
    "libwebp",
    "-lossless",
    "1",
    "-compression_level",
    "6",
    "-y",
    target,
  ],
  { input: field, windowsHide: true },
);
