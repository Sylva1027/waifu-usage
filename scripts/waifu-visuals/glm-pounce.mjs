import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { player } from "./glm-pounce-player.mjs";
import { encodePounce } from "./glm-pounce-video.mjs";
import { stage } from "./glm-pounce-stage.mjs";
import { sheets } from "./glm-pounce-cels.mjs";
import { render } from "./glm-pounce-light.mjs";

const dir = fileURLToPath(new URL("../../output/glm-pounce/", import.meta.url));
const old = fileURLToPath(new URL("../../output/glm-corrected/", import.meta.url));
const source = JSON.parse(await readFile(join(old, "timing.json"), "utf8"));
assert.deepEqual([source.width, source.height, source.fps, source.frames.length], [864, 608, 24, 45]);
const draft = process.argv.includes("--draft");
const number = (n) => String(n).padStart(3, "0");
const png = (src) => Buffer.from(src.split(",")[1], "base64");
const image = async (path) => `data:image/png;base64,${(await readFile(path)).toString("base64")}`;
const offset = [368, 176];
const timing = { width: 1440, height: 840, fps: 24, offset, frames: [] };
let cursor = 0;
function expose(section, hold, spec) {
  const n = timing.frames.length + 1;
  timing.frames.push({ number: n, section, hold, firstFrame: cursor, file: `frames/${number(n)}.png`, ...spec });
  cursor += hold;
}
for (const [sheet, [section, rows]] of Object.entries(sheets)) {
  for (const [index, entry] of rows.entries()) {
    if (!entry) continue;
    const [hold, face, base, k, aim, ground = 720, beat = section] = entry;
    const alt = sheet === "impact";
    const column = index % 3,
      row = Math.floor(index / 3);
    const cuts = alt ? [0, 514, 1010, 1536] : [0, 512, 1024, 1536];
    const crop = [cuts[column], row * 512, cuts[column + 1] - cuts[column], 512];
    const x = aim - face * k + (crop[0] - column * 512) * k;
    const y = ground - base * k;
    const lift = Math.max(0, (720 - ground) / 4);
    const seated = ["glance", "pivot"].includes(sheet);
    const cx = (aim + (250 - face) * k) / 4;
    expose(beat, hold, {
      sheet,
      cell: index + 1,
      crop,
      x,
      y,
      k,
      shadow: [Math.round(cx), seated ? 61 : 73 + lift * 0.14, Math.max(0.095, 0.41 - lift * 0.006)],
    });
  }
}
timing.join = timing.frames.length + 1;
timing.joinsAt = cursor;
for (const f of source.frames) {
  const n = f.number;
  const center = n < 18 ? 222 : n < 24 ? Math.round(222 - 5 * (n - 17)) : n < 36 ? 193 : 196;
  expose(f.section, f.hold, { original: n, shadow: [center, n < 15 ? 61 : 49, 0.41] });
}
assert.equal(cursor - timing.joinsAt, 192);
timing.count = cursor;
const find = (sheet, cell) => timing.frames.find((p) => p.sheet === sheet && p.cell === cell).firstFrame;
timing.perk = find("listen", 2);
timing.reveal = find("unmask", 4);
timing.contact = find("impact", 1);
timing.lightStart = timing.perk - 6;
timing.lightEnd = timing.contact + 84;
timing.focus = find("track", 3) + 5;
timing.bookLift = timing.frames.find((p) => p.original === 30).firstFrame;

async function assemble({ timing, atlases, held }) {
  const { width, height, frames, offset } = timing;
  async function decode(src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }
  const book = await decode(held);
  const inputs = {};
  for (const [name, url] of Object.entries(atlases)) {
    inputs[name] = await decode(url);
    if (inputs[name].width !== 1536 || inputs[name].height !== 1024) throw Error(`Atlas dimensions: ${name}`);
  }
  const stage = document.createElement("canvas");
  stage.width = width;
  stage.height = height;
  const ctx = stage.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  const all = [];
  for (const f of frames) {
    if (f.original) break;
    const { sheet, crop, x, y, k } = f;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(inputs[sheet], ...crop, x, y, crop[2] * k, crop[3] * k);
    const data = ctx.getImageData(0, 0, width, height);
    const a = data.data;
    for (let j = 3; j < a.length; j += 4) {
      const v = a[j];
      if (v < 152) a[j] = v < 58 ? 0 : (v * (v - 58)) / 94;
    }
    ctx.putImageData(data, 0, 0);
    ctx.save();
    if (["listen", "reachmask", "unmask", "track"].includes(sheet)) ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(book, 165, 516, 120, 72, offset[0] + 165, offset[1] + 516, 120, 72);
    ctx.restore();
    all.push(stage.toDataURL());
  }
  return all;
}

async function reviewSheet({ art, bg, frames, cols }) {
  const h = 175,
    w = 300;
  const canvas = document.createElement("canvas");
  canvas.width = cols * w;
  canvas.height = h * Math.ceil(art.length / cols);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  const back = new Image();
  back.src = bg;
  await back.decode();
  for (let i = 0; i < art.length; i++) {
    const img = new Image();
    img.src = art[i];
    await img.decode();
    const x = (i % cols) * w,
      y = Math.floor(i / cols) * h;
    g.drawImage(back, x, y, w, h);
    g.drawImage(img, x, y, w, h);
    g.fillStyle = "#d5deef";
    g.font = "12px Segoe UI";
    const f = frames[i];
    g.fillText(`${f.number}  ${f.section}  ·  ${f.hold}`, x + 8, y + 17);
  }
  return canvas.toDataURL();
}

async function record(page, timing, { art, dark, light }) {
  const scratch = [];
  for (const name of ["dark", "light"]) await mkdir(join(dir, "shots", name), { recursive: true });
  await page.exposeFunction("saveShot", async (theme, frame, hold, url) => {
    const bytes = png(url);
    const files = Array.from({ length: hold }, (_, i) => join(dir, "shots", theme, `${number(frame + i + 1)}.png`));
    await Promise.all(files.map((file) => writeFile(file, bytes)));
    scratch.push(...files);
  });
  await page.addScriptTag({ content: `window.lightPass=(${render.toString()});` });
  await page.evaluate(
    async ({ art, dark, light, timing }) => {
      const stage = document.createElement("canvas");
      stage.width = 720;
      stage.height = 420;
      const ctx = stage.getContext("2d", { alpha: false });
      async function decode(url) {
        const pic = new Image();
        pic.src = url;
        await pic.decode();
        return pic;
      }
      const layers = [
        ["dark", await decode(dark)],
        ["light", await decode(light)],
      ];
      for (const cel of timing.frames) {
        const image = await decode(art[cel.number - 1]);
        const { firstFrame, hold } = cel;
        // The light has fully left the picture by this point. Only then may
        // consecutive exposures of a single cel share an encoded image.
        const step = firstFrame >= timing.contact + 27 ? hold : 1;
        for (let f = firstFrame; f < firstFrame + hold; f += step) {
          for (const [theme, bg] of layers) {
            window.lightPass(ctx, image, bg, timing, f, theme === "light");
            await window.saveShot(theme, f, step, stage.toDataURL());
          }
        }
      }
    },
    { art, dark, light, timing },
  );
  return scratch;
}

await mkdir(join(dir, "frames"), { recursive: true });
const sourceName = (n) => join(dir, "frames", `${number(n)}.png`);
let shots;
const runtime = await resolveBrowserRuntime();
const browser = await runtime.chromium.launch({ headless: true, executablePath: runtime.executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
  if (process.argv.includes("--stage")) await stage({ page, dir });
  const atlases = {};
  for (const key of Object.keys(sheets)) atlases[key] = await image(join(dir, "art", `${key}.png`));
  const art = await page.evaluate(assemble, { timing, atlases, held: await image(join(old, "frames", "01.png")) });
  assert.equal(art.length, timing.join - 1);
  for (const [i, src] of art.entries()) await writeFile(sourceName(i + 1), png(src));
  // Pad outside the original RGBA rectangle. The approved shot is never resampled.
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-start_number",
      "1",
      "-i",
      join(old, "frames", "%02d.png"),
      "-vf",
      `format=rgba,pad=1440:840:${offset[0]}:${offset[1]}:color=black@0`,
      "-start_number",
      String(timing.join),
      "-frames:v",
      "45",
      join(dir, "frames", "%03d.png"),
    ],
    { windowsHide: true },
  );
  for (let i = timing.join; i <= timing.frames.length; i++) art.push(await image(sourceName(i)));
  await writeFile(join(dir, "timing.json"), JSON.stringify(timing, null, 2));
  const dark = await image(join(dir, "dark.png")),
    light = await image(join(dir, "light.png"));
  const sheet = await page.evaluate(reviewSheet, {
    art: art.slice(0, timing.join + 2),
    bg: dark,
    frames: timing.frames,
    cols: 5,
  });
  await writeFile(join(dir, "sheet.png"), png(sheet));
  console.log(
    "All cels",
    timing.frames.length,
    "contact",
    timing.contact,
    "join at",
    timing.joinsAt,
    "total",
    timing.count,
  );
  if (!draft) {
    await writeFile(join(dir, "GLM.html"), player({ timing, art, dark, light, renderer: render }));
    shots = await record(page, timing, { art, dark, light });
  }
} finally {
  await browser.close();
}
if (!draft) {
  await encodePounce({ dir, timing });
  // Remove only intermediate exposures written by this run, after encoding succeeds.
  if (!process.argv.includes("--keep-shots")) for (const file of shots) await unlink(file);
}
