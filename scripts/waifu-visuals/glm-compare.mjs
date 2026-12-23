import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { player } from "./glm-compare-player.mjs";
import { encode } from "./glm-compare-video.mjs";
const original = fileURLToPath(new URL("../../output/glm-recovery/", import.meta.url));
const corrected = fileURLToPath(new URL("../../output/glm-corrected/", import.meta.url));
const timing = JSON.parse(await readFile(join(original, "timing.json"), "utf8"));
assert.equal(timing.frames.length, 45);
assert.equal(timing.fps, 24);
assert.equal(
  timing.frames.reduce((sum, f) => sum + f.hold, 0),
  192,
);
const draft = process.argv.includes("--draft");
const untouched = new Set(timing.frames.map((f) => f.number));
assert.equal(timing.width, 864);
assert.equal(timing.height, 608);
let cursor = 0;
for (const [i, cel] of timing.frames.entries()) {
  assert.equal(cel.number, i + 1);
  assert.equal(cel.firstFrame, cursor);
  assert.equal(cel.file, `frames/${String(cel.number).padStart(2, "0")}.png`);
  cursor += cel.hold;
}
// Atlas grid, then in reading order: drawing, boot x, floor y, stage x and uniform scale.
const sheets = {
  lift: [639, 595, [[11, 325, 542, 520, 0.816], [12, 956, 541, 532, 0.819], [13, 327, 1210, 531, 0.79], null]],
  hem: [660, 612, [[22, 322, 595, 418, 0.864], [23, 940, 594, 411, 0.862], null, [24, 943, 1224, 406, 0.852]]],
  book: [635, 600, [null, null, [33, 316, 1232, 406, 0.719], [34, 933, 1235, 409, 0.735]]],
  settle: [
    627,
    611,
    [
      [38, 316, 586, 409, 0.863],
      [39, 943, 586, 411, 0.877],
      [40, 316, 1213, 412, 0.879],
      [41, 943, 1213, 413, 0.857],
    ],
  ],
};
// Register these intact originals to the floor. Each tuple is
// [drawing, pivot at the feet, horizontal offset, uniform camera scale].
const register = [
  [14, 520, 2, 1.01],
  [18, 501, 5, 1],
  [20, 429, -3, 1],
  [25, 413, 2, 0.989],
];
async function compose({ sheets, originals, register, atlases, width, height }) {
  async function decode(src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }
  function canvas(w, h) {
    const node = document.createElement("canvas");
    node.width = w;
    node.height = h;
    return node;
  }
  const base = await Promise.all(originals.map(decode));
  if (base.some((img) => img.width !== width || img.height !== height)) throw Error("Unexpected original size");
  const stage = canvas(width, height);
  const ctx = stage.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  const result = {};
  for (const [key, [splitX, splitY, entries]] of Object.entries(sheets)) {
    const img = await decode(atlases[key]);
    if (img.width !== 1254 || img.height !== 1254) throw Error(`Unexpected atlas dimensions for ${key}`);
    for (const [i, spec] of entries.entries()) {
      if (!spec) continue;
      const [n, boot, floor, x, k] = spec;
      const l = i % 2 ? splitX : 0,
        t = i > 1 ? splitY : 0;
      const w = (i % 2 ? img.width : splitX) - l,
        h = (i > 1 ? img.height : splitY) - t;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, l, t, w, h, x + (l - boot) * k, 544 + (t - floor) * k, w * k, h * k);
      const cel = ctx.getImageData(0, 0, width, height);
      const pixels = cel.data;
      for (let j = 3; j < pixels.length; j += 4) {
        const a = pixels[j];
        if (a < 152) pixels[j] = a < 58 ? 0 : (a * (a - 58)) / 94;
      }
      ctx.putImageData(cel, 0, 0);
      // The same book lies on the ground until contact.
      if (n < 28) ctx.drawImage(base[n - 1], 165, 516, 120, 72, 165, 516, 120, 72);
      result[n] = stage.toDataURL();
    }
  }
  const camera = canvas(width, height),
    layer = camera.getContext("2d");
  for (const [n, pivot, dx, k] of register) {
    const img = base[n - 1];
    layer.clearRect(0, 0, width, height);
    layer.drawImage(img, 0, 0);
    if (n < 28) layer.clearRect(165, 516, 120, 72);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(camera, pivot * (1 - k) + dx, 544 * (1 - k), width * k, height * k);
    if (n < 28) ctx.drawImage(img, 165, 516, 120, 72, 165, 516, 120, 72);
    result[n] = stage.toDataURL();
  }
  const after = await Promise.all(base.map((img, i) => (result[i + 1] ? decode(result[i + 1]) : img)));
  const checks = canvas(6 * 216, 8 * 152);
  const c = checks.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.fillStyle = "#f6f4ef";
  c.fillRect(0, 0, checks.width, checks.height);
  for (const [row, first] of [10, 21, 30, 37].entries()) {
    for (const [j, list] of [base, after].entries())
      for (let i = 0; i < 6; i++) {
        const n = first + i,
          y = (row * 2 + j) * 152;
        if (j) {
          c.fillStyle = "#ebe9e6";
          c.fillRect(i * 216, y, 216, 152);
        }
        c.drawImage(list[n - 1], i * 216, y, 216, 152);
        c.fillStyle = j && result[n] ? "#b04358" : "#67707e";
        c.font = "13px sans-serif";
        c.fillText((j ? "B" : "A") + n, i * 216 + 6, y + 18);
      }
  }
  return { result, checks: checks.toDataURL() };
}
const redraw = Object.values(sheets).flatMap(([, , slots]) => slots.filter(Boolean).map(([n]) => n));
for (const n of [...redraw, ...register.map(([n]) => n)])
  assert.ok(n > 6 && untouched.delete(n), `Duplicate or locked drawing ${n}`);
const url = async (file) => `data:image/png;base64,${(await readFile(file)).toString("base64")}`;
const png = (data) => Buffer.from(data.split(",")[1], "base64");
const originals = await Promise.all(timing.frames.map((f) => url(join(original, f.file))));
const atlases = {};
for (const key of Object.keys(sheets)) atlases[key] = await url(join(corrected, "art", `${key}.png`));
await mkdir(join(corrected, "frames"), { recursive: true });
const rt = await resolveBrowserRuntime();
const browser = await rt.chromium.launch({ executablePath: rt.executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 870 } });
  const { result, checks } = await page.evaluate(compose, {
    sheets,
    originals,
    register,
    atlases,
    width: timing.width,
    height: timing.height,
  });
  await writeFile(join(corrected, "checks.png"), png(checks));
  assert.equal(Object.keys(result).length + untouched.size, 45);
  const pairs = [];
  for (const f of timing.frames) {
    const before = originals[f.number - 1],
      after = result[f.number] ?? before;
    await writeFile(join(corrected, f.file), png(after));
    pairs.push({ ...f, before, after });
  }
  await writeFile(
    join(corrected, "selection.json"),
    `${JSON.stringify({ redraw, register, unchanged: [...untouched], sheets }, null, 2)}\n`,
  );
  await copyFile(join(original, "timing.json"), join(corrected, "timing.json"));
  console.log("Selected drawings", Object.keys(result).join(" "));
  if (!draft) {
    const html = join(corrected, "GLM.html");
    await writeFile(html, player(pairs));
    await page.goto(pathToFileURL(html).href);
    await page.waitForSelector("#before img");
    await page.click("#sections [data-start='10']");
    await page.click("#prev");
    await page.click("#sections [data-start='10']");
    await page.click("#next");
    await page.click("#next");
    assert.equal(await page.textContent("#number"), "12");
    await page.screenshot({ path: join(corrected, "preview.png") });
    const ids = await page.evaluate(() =>
      Array.from({ length: 192 }, (_, i) => {
        const seek = document.getElementById("seek");
        seek.value = i;
        seek.dispatchEvent(new Event("input"));
        return ["before", "after"].map((id) => Number(document.getElementById(id).dataset.number));
      }),
    );
    assert.deepEqual(
      ids,
      timing.frames.flatMap((f) => Array.from({ length: f.hold }, () => [f.number, f.number])),
    );
  }
} finally {
  await browser.close();
}
if (!draft) await encode({ original, corrected, out: corrected, timing });
