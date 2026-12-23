// Offline only. Cut complete drawings, not fixed 512 px cells. The white
// end of a moving tail can cross a grid line by more than twenty pixels.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { positions, register } from "./glm-routine-poses.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
const src = new URL("../../docs/plans/2026-12-15-waifu-diorama/concepts/glm-routine-v1/", import.meta.url);
const out = new URL("../../output/glm-routine/art/", import.meta.url);
const run = (args, input) =>
  execFileSync("ffmpeg", ["-v", "error", "-xerror", ...args], {
    input,
    windowsHide: true,
    maxBuffer: 172 << 20,
  });
export function decode(name) {
  return run(["-i", fileURLToPath(new URL(`${name}.png`, src)), "-pix_fmt", "rgba", "-f", "rawvideo", "-"]);
}

export function split(name) {
  const data = decode(name);
  const width = 1536,
    count = width * 1024;
  assert.equal(data.length, 4 * count, name);
  const labels = new Int32Array(count),
    queue = new Int32Array(count),
    figures = [];
  let serial = 0;
  for (let p = 0; p < count; p++) {
    if (labels[p] || data[4 * p + 3] < 64) continue;
    const id = ++serial;
    let end = 1,
      x0 = width,
      x1 = 0,
      y0 = 1024,
      y1 = 0;
    queue[0] = p;
    labels[p] = id;
    for (let k = 0; k < end; k++) {
      const pos = queue[k],
        x = pos % width,
        y = Math.floor(pos / width);
      x0 = Math.min(x, x0);
      x1 = Math.max(x, x1);
      y0 = Math.min(y, y0);
      y1 = Math.max(y, y1);
      for (const q of [pos - width, pos + width, x ? pos - 1 : pos, x < width - 1 ? pos + 1 : pos]) {
        if (!labels[q] && data[4 * q + 3] >= 64) {
          labels[q] = id;
          queue[end++] = q;
        }
      }
    }
    if (end > 12000) figures.push({ id, x0, y0, x1, y1, end });
  }
  assert.equal(figures.length, 6, `${name} must have six separate silhouettes`);
  const cells = [];
  for (const { id, x0, y0, x1, y1 } of figures) {
    const col = Math.floor((x0 + x1) / 1024),
      row = Math.floor((y0 + y1) / 1024),
      n = row * 3 + col;
    const left = Math.max(0, x0 - 4),
      top = Math.max(0, y0 - 4);
    const w = Math.min(width, x1 + 5) - left,
      h = Math.min(1024, y1 + 5) - top;
    const pixels = Buffer.alloc(w * h * 4);
    const a = left - 512 * col,
      b = top - 512 * row;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const pos = (j + top) * width + i + left;
        if (!data[pos * 4 + 3] || (labels[pos] && labels[pos] !== id)) continue;
        // Include a thin antialiased fringe, never the neighbouring figure.
        if (!labels[pos]) {
          let near = false;
          for (let v = -3; v <= 3 && !near; v++)
            for (let u = -3; u <= 3; u++)
              if (labels[pos + u + v * width] === id) {
                near = true;
                break;
              }
          if (!near) continue;
        }
        pixels.writeUInt32LE(data.readUInt32LE(pos * 4), (j * w + i) * 4);
      }
    }
    assert(!cells[n], name);
    cells[n] = { name: name + (n + 1), w, h, pixels, left: a, top: b, pitch: 1, contact: y1 - row * 512 + 1 };
  }
  return cells;
}

// Repack the approved pounce without its repeated transparent stage. Keep
// all 103 cels at their original two pixels per CSS pixel, including the
// stationary book under the travelling drawings.
function packPounce() {
  const home = new URL("../../output/glm-pounce-home/art/", import.meta.url);
  const story = JSON.parse(readFileSync(new URL("manifest.json", home)));
  const { width, height, frames } = story;
  const source = new URL(story.sheet, home);
  const stride = Math.max(...frames.map((f) => f.x)) + width + 2;
  const pixels = run(["-i", fileURLToPath(source), "-pix_fmt", "rgba", "-f", "rawvideo", "-"]);
  assert.equal(pixels.length, (Math.max(...frames.map((f) => f.y)) + height + 2) * stride * 4);
  const crops = frames.map((f) => {
    let left = width,
      top = height,
      right = 0,
      bottom = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const p = (f.x + x + (f.y + y) * stride) * 4;
        if (!pixels[p + 3]) continue;
        if (x < left) left = x;
        if (y < top) top = y;
        if (x > right) right = x;
        if (y > bottom) bottom = y;
      }
    // The renderer isolates this rectangle for the whole airborne arc.
    if (f.section === "扑跃") {
      left = Math.min(left, 273);
      top = Math.min(top, 348);
      right = Math.max(right, 328);
      bottom = Math.max(bottom, 379);
    }
    const w = right - left + 1,
      h = bottom - top + 1;
    assert(w > 0 && h > 0);
    f.region = [left, top, w, h];
    return { f, w, h, left, top };
  });
  const span = 3072;
  let x = 2,
    y = 2,
    line = 0;
  for (const cel of crops.sort((a, b) => b.h - a.h)) {
    if (x + cel.w + 2 > span) {
      y += line + 4;
      x = 2;
      line = 0;
    }
    Object.assign(cel, { x, y });
    x += cel.w + 4;
    line = Math.max(line, cel.h);
  }
  const rows = (y + line + 3) & ~1;
  assert(rows <= 4096);
  const dst = Buffer.alloc(span * rows * 4);
  for (const { f, w, h, left, top, x, y } of crops) {
    for (let j = 0; j < h; j++) {
      const start = ((f.y + top + j) * stride + f.x + left) * 4;
      pixels.copy(dst, ((y + j) * span + x) * 4, start, start + w * 4);
    }
    f.x = x - left;
    f.y = y - top;
  }
  story.sheet = "pounce.webp";
  webp(story.sheet, dst, span, rows);
  return story;
}

function webp(name, pixels, w, h, shrink = false) {
  const filter = shrink
    ? [
        "-vf",
        "format=gbrap16le,premultiply=inplace=1,scale=iw/2:ih/2:flags=area+accurate_rnd,format=gbrap16le,unpremultiply=inplace=1,format=bgra",
      ]
    : ["-pix_fmt", "bgra"];
  const result = run(
    [
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgba",
      "-video_size",
      `${w}x${h}`,
      "-i",
      "-",
      ...filter,
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-lossless",
      "1",
      "-quality",
      "65",
      "-f",
      "webp",
      "-",
    ],
    pixels,
  );
  writeFileSync(new URL(name, out), result);
  console.log(name, `${shrink ? w / 2 : w}×${shrink ? h / 2 : h}`, `${Math.round(result.length / 1024)} KiB`);
}
export function build() {
  mkdirSync(out, { recursive: true });
  const poses = {};
  const keys = Object.keys(positions);
  for (let i = 0; i < keys.length; i += 6) {
    const chunk = keys.slice(i, i + 6);
    const sheet = `fox-${i / 6}.webp`;
    const step = 560,
      width = 6 * step,
      height = chunk.length * step;
    const pixels = Buffer.alloc(width * height * 4);
    chunk.forEach((key, row) => {
      split(key).forEach((cel, index) => {
        const { w, h, name } = cel;
        // A missing calibration marks a rejected or superseded drawing.
        if (!positions[key][index]) return;
        const x = 2 + index * step,
          y = 2 + row * step;
        assert(w <= step - 4 && h <= step - 4, name);
        for (let j = 0; j < h; j++) cel.pixels.copy(pixels, ((y + j) * width + x) * 4, j * w * 4, (j + 1) * w * 4);
        const { x: left, y: top, head, scale } = register(key, index, cel);
        const sw = Math.ceil(w / 2),
          sh = Math.ceil(h / 2);
        const round = (n) => Math.round(1000 * n) / 1000;
        poses[name] = {
          sheet,
          src: [x / 2, y / 2, sw, sh],
          dest: [left, top, sw * 2 * scale, sh * 2 * scale].map(round),
          head: head.map(round),
        };
      });
    });
    webp(sheet, pixels, width, height, true);
  }
  const story = packPounce();
  writeFileSync(new URL("manifest.json", out), JSON.stringify({ poses, story }));
  console.log(Object.keys(poses).length, "routine cels,", story.frames.length, "pounce cels");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) build();
