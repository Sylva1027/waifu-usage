import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, copyFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { startGlmHome } from "../glm-home-preview.mjs";
import { buildArt } from "./glm-home-art.mjs";
import { writePlayer } from "./glm-pounce-home-player.mjs";
import { encode } from "./glm-pounce-home-video.mjs";

const dir = fileURLToPath(new URL("../../output/glm-pounce-home/", import.meta.url));
const args = new Set(process.argv.slice(2));
const manifest =
  args.has("--reuse-art") || args.has("--reuse") || args.has("--player-only")
    ? JSON.parse(await readFile(join(dir, "art", "manifest.json"), "utf8"))
    : await buildArt("pounce");
// Older atlases without cue bounds can still be sampled frame by frame.
const { count, fps, frames, contact, reveal, joinsAt, lightStart = 0, lightEnd = count } = manifest;
assert.equal(fps, 24);
assert.equal(
  frames.reduce((sum, cel) => sum + cel.hold, 0),
  count,
);
const poster = contact - 2;
const checkpoints = new Set([reveal, poster, joinsAt, frames.at(-1).firstFrame]);
const order = [];
for (const cel of frames) {
  // When any of the six bands is moving, sample the whole viewport on
  // every exposure. Outside that interval the page can hold the same PNG.
  const { firstFrame, number, hold } = cel;
  const overlapsLight = firstFrame < lightEnd && firstFrame + hold > lightStart;
  const step = overlapsLight ? 1 : hold;
  for (let i = 0; i < hold; i += step) {
    const f = firstFrame + i;
    order.push({ key: String(f).padStart(3, "0"), frame: f, number, hold: step });
  }
}
const themes = ["dark", "light"];
const shots = join(dir, ".capture");
async function capture() {
  const rt = await resolveBrowserRuntime();
  const browser = await rt.chromium.launch({ headless: true, executablePath: rt.executablePath });
  const home = await startGlmHome(0, "pounce");
  async function record(theme) {
    const folder = join(shots, theme);
    await mkdir(folder, { recursive: true });
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      reducedMotion: "no-preference",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${home.url}?capture=1&theme=${theme}`);
    await page.waitForFunction(() => typeof window.glmHomeCapture === "function");
    await page.waitForSelector("#detailList .bar-row");
    await page.evaluate(() => document.fonts.ready);
    // Let the dashboard's initial range change settle before the first frame.
    await page.waitForTimeout(1000);
    const place = await page.evaluate(() => {
      const stage = document.querySelector("#glm-home");
      const actor = stage.getBoundingClientRect();
      const pane = document.querySelector(".period-comparison-panel").getBoundingClientRect();
      const band = document.querySelector("[data-pattern=lower]").getBoundingClientRect();
      return {
        theme: document.documentElement.dataset.theme,
        mode: stage.dataset.view,
        edge: pane.left,
        left: actor.x,
        top: actor.y,
        ground: Math.round(band.y + band.height / 2),
        lamps: document.querySelector("#glm-ambient").getAnimations({ subtree: true }).length,
      };
    });
    assert.equal(place.theme, theme);
    assert.equal(place.mode, "pounce");
    assert.equal(place.top + 180, place.ground);
    assert.ok(place.lamps > 6);
    console.log(theme, place);
    for (const { key, frame, number, hold } of order) {
      const cel = await page.evaluate((f) => {
        window.glmHomeCapture(f);
        return Number(document.getElementById("glm-home").dataset.cel);
      }, frame);
      assert.equal(cel, number);
      const file = join(folder, `${key}.png`);
      await page.screenshot({ path: file });
      if (frame <= poster && poster < frame + hold) await copyFile(file, join(dir, `GLM-${theme}.png`));
      if (checkpoints.has(frame)) console.log(theme, "frame", frame, "cel", number);
    }
    await page.close();
    assert.deepEqual(errors, []);
    return place;
  }
  try {
    const pages = await Promise.all(themes.map(record));
    assert.deepEqual({ ...pages[0], theme: "light" }, pages[1]);
    await writeFile(join(dir, "capture.json"), JSON.stringify({ pages, count, fps, order }, null, 2));
  } finally {
    await browser.close();
    await home.close();
  }
}
const fresh = !args.has("--reuse") && !args.has("--player-only");
if (fresh) await capture();
if (!args.has("--player-only")) await encode({ dir, order });
console.log("Building synchronized desktop player");
await writePlayer({ dir, manifest });
if (fresh && !args.has("--keep-shots")) {
  for (const theme of themes) for (const { key } of order) await unlink(join(shots, theme, `${key}.png`));
}
console.log("Done", dir);
