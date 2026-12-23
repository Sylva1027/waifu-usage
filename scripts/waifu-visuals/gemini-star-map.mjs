// Offline field study. Only the fixture browser sees the clock probe.
// Run at the repository root. No live profile, source data or production assets are changed.
import { createUsageServer } from "../../src/server.js";
import { capturePerch, perchDir } from "./gemini-perch-a.mjs";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../../test-support/skin-palette-fixture.mjs";
import { resolveBrowserRuntime, buildPreferenceSeedSource } from "../skin-palette/capture.mjs";
import { writeFile, readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const out = "output/playwright/gemini-perches";
const dest = "output/gemini-star-map";
const modes = ["dark", "light"];
async function selectTake() {
  if (process.argv.includes("--home-art")) {
    return import("./gemini-home-art.mjs");
  }
  if (process.argv.includes("--idle-c")) {
    const { captureIdleC, finishIdleC } = await import("./gemini-idle-c.mjs");
    return { capture: captureIdleC, finish: finishIdleC };
  }
  if (process.argv.includes("--climb")) {
    const { captureClimb, finishClimb } = await import("./gemini-climb.mjs");
    return { capture: captureClimb, finish: finishClimb };
  }
  if (process.argv.includes("--slide")) {
    const { captureSlide, finishSlide } = await import("./gemini-slide.mjs");
    return { capture: captureSlide, finish: finishSlide };
  }
  if (process.argv.includes("--swing")) {
    const { captureSwing, finishSwing } = await import("./gemini-swing.mjs");
    return { capture: captureSwing, finish: finishSwing };
  }
}
const take = await selectTake();
const sizes = [
  [1920, 1080],
  [1920, 1200],
  [1680, 1050],
  [2560, 1440],
  [2560, 1080],
];
// Each position lands on the opaque metal, not the negative space of the star.
// Points in the original 1000x960 plane. First = perch, second = handhold.
const sites = {
  upper: ["long", [355, 347], [364, 310]],
  slide: ["long", [403, 475], [396, 449], [385, 408], [411, 502], [414, 516]],
  lower: ["long", [388, 608], [417, 575]],
  fine: ["slender", [255, 797], [232, 758]],
  right: ["short", [648, 130], [626, 100], [617, 134]],
  small: ["slender", [224, 597]],
  rimHigh: ["edge", [89, 342], [45, 296]],
  rimLow: ["edge", [120, 605], [91, 559]],
  rimTip: ["edge", [37, 198]],
  behind: ["inner", [439, 217], [504, 426]],
  top: ["short", [617, 134]],
};

function ffmpeg(...args) {
  return execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
}
function validateArt(art) {
  for (const [key, spec] of Object.entries(art)) {
    const alpha = (mode) =>
      ffmpeg(
        "-i",
        `public/skin-ambient/gemini/art/${key}-${mode}.webp`,
        "-vf",
        "alphaextract",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "pipe:1",
      );
    const data = alpha("dark");
    assert(data.equals(alpha("light")), `${key} mode silhouettes changed`);
    assert.equal(data.length, spec.width * spec.height);
    for (const [name, ...points] of Object.values(sites)) {
      if (name !== key) continue;
      for (const [x, y] of points)
        assert(data[(y - (spec.top ?? 0)) * spec.width + x - spec.left] > 127, `No metal at ${key} ${x},${y}`);
    }
  }
}

// Place zero-size probes inside the actual articulated elements. Chromium applies
// all ancestor transforms including the carrier's pivot and delayed lower joints.
function measure(sites) {
  const { art, paint, lastFrame, frameDuration } = window.probeGems;
  const round = (n) => Math.round(n * 100) / 100;
  const box = (s) => {
    const { left, top, right, bottom } = document.querySelector(s).getBoundingClientRect();
    return [left, top, right, bottom].map(round);
  };
  const bounds = () => ({
    scroll: scrollY,
    chart: box(".main-grid"),
    model: box(".period-comparison-panel"),
    repo: box(".period-comparison-panel:last-child"),
    trend: box("#comparisonSummary"),
    metric: box(".metric"),
    toolbar: box(".topbar"),
    footer: box(".bottom-grid"),
  });
  const nodes = {};
  const start = bounds();
  for (const [name, [key, ...points]] of Object.entries(sites)) {
    const { left, top = 0, width, height, joints } = art[key];
    const side = name === "right" ? "right" : "left";
    const parent = document.querySelector(`#gemini-ambient .gemini-ambient-scene--${side} [data-strand="${key}"]`);
    nodes[name] = points.map(([x, y]) => {
      const i = joints.filter((j) => j.y <= y).length;
      const node = document.createElement("i");
      node.style.cssText = `position:absolute;pointer-events:none;width:0;height:0;left:${((x - left) * 100) / width}%;top:${((y - top) * 100) / height}%`;
      (i === 0 ? parent : parent.querySelector(`[data-joint="${i}"]`)).append(node);
      return node;
    });
  }
  const positions = () =>
    Object.fromEntries(
      Object.entries(nodes).map(([name, marks]) => [
        name,
        marks.map((node) => {
          const { left, top } = node.getBoundingClientRect();
          return [round(left), round(top)];
        }),
      ]),
    );
  const frames = [];
  for (let frame = 0; frame <= lastFrame; frame++) {
    paint(frame);
    frames.push(positions());
  }
  paint(0);
  for (const node of Object.values(nodes).flat()) node.remove();
  return { start, frames, art, frameDuration };
}

async function record(browser, url, theme, deviceScaleFactor = 1) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    reducedMotion: "no-preference",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript({ content: buildPreferenceSeedSource({ theme, skinId: "gemini", showCharacters: false }) });
  await page.route("**/skin-ambient/gemini/scene.js", async (route) => {
    const response = await route.fetch();
    const src = (await response.text()).replace(
      "  function canPlay() {",
      "  window.probeGems={art,paint,stop,frameDuration,lastFrame};\n  function canPlay() {",
    );
    await route.fulfill({ response, body: src });
  });
  await page.route(url, async (route) => {
    const response = await route.fetch();
    const src = (await response.text()).replace(
      "<head>",
      `<head><script type="module">import {state} from "/app-state.js";import {nextPresetState} from "/dashboard-view-utils.js"; Object.assign(state,nextPresetState(state,"all"));</script>`,
    );
    await route.fulfill({ response, body: src });
  });
  await page.goto(url);
  await page.waitForSelector('#gemini-ambient[data-ready="true"]');
  await page.waitForSelector("#detailList .bar-row");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('[class="gemini-ambient-part"]')].map((i) => i.decode()));
    window.probeGems.stop();
  });
  await page.waitForTimeout(850);
  if (take) {
    await take.capture(page, theme, deviceScaleFactor);
    assert.deepEqual(errors, []);
    await page.close();
    return;
  }
  if (process.argv.includes("--perch")) {
    await capturePerch(page, theme);
    assert.deepEqual(errors, []);
    await page.close();
    return;
  }
  const result = {};
  await mkdir(join(out, theme), { recursive: true });
  for (const [width, height] of sizes) {
    const size = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(450);
    const data = await page.evaluate(measure, sites);
    const { frames, art, frameDuration } = data;
    assert.deepEqual(frames[0], frames.at(-1));
    assert.equal(frames.length, 109);
    assert(Math.abs(frameDuration - 1000 / 12) < 0.001);
    if (size === "1920x1080" && theme === "dark") validateArt(art);
    const capture = async (n, file) => {
      await page.evaluate((n) => window.probeGems.paint(n), n);
      await page.screenshot({ path: file });
    };
    const shot = join(out, `${theme}-${size}`);
    await capture(0, `${shot}.png`);
    if (size === "1920x1080") {
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await page.waitForTimeout(400);
      data.end = await page.evaluate(measure, sites);
      assert.deepEqual(data.end.frames[0], frames[0]);
      data.end = data.end.start;
      await capture(0, `${shot}-scroll.png`);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
    delete data.art;
    result[size] = data;
    console.log(theme, size, "chart", data.start.chart, "lower", frames[0].lower[0], "scroll", data.end?.scroll);
  }
  await writeFile(join(out, `${theme}.json`), JSON.stringify(result));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(600);
  for (let i = 0; i < 108; i++) {
    const file = join(out, theme, `${String(i).padStart(3, "0")}.png`);
    await page.evaluate((n) => window.probeGems.paint(n), i);
    await page.screenshot({ path: file });
    if (i % 36 === 0) console.log(theme, "wind", i);
  }
  assert.deepEqual(errors, []);
  await page.close();
}
async function collect() {
  const rt = await resolveBrowserRuntime();
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  try {
    await listenOnFetchPort(server);
    const url = `http://127.0.0.1:${server.address().port}/`;
    browser = await rt.chromium.launch({ headless: true, executablePath: rt.executablePath });
    for (const dpr of take?.scales ?? (take || process.argv.includes("--perch") ? [1, 3] : [1])) {
      const pages = await Promise.allSettled(modes.map((theme) => record(browser, url, theme, dpr)));
      for (const page of pages) if (page.status === "rejected") throw page.reason;
    }
  } finally {
    await browser?.close();
    await server.close();
    await fixture.close();
  }
}
await mkdir(out, { recursive: true });
await mkdir(dest, { recursive: true });
if (!process.argv.includes("--reuse") && !process.argv.includes("--page-only")) await collect();

// The two themes share one video timeline. Keep complete screenshot stills for
// other desktop sizes and the bottom-of-page check on the reference viewport.
async function pack() {
  const raw = await readFile(join(out, "dark.json"), "utf8");
  assert.equal(raw, await readFile(join(out, "light.json"), "utf8"), "Paths differ between themes");
  const screens = JSON.parse(raw);
  const report = { sites, screens };
  await writeFile(join(dest, "anchors.json"), JSON.stringify(report));
  const movie = join(dest, "wind.mp4");
  if (!process.argv.includes("--page-only")) {
    ffmpeg(
      ...modes.flatMap((t) => ["-framerate", "12", "-i", join(out, t, "%03d.png")]),
      "-filter_complex",
      "[0:v][1:v]hstack=inputs=2,scale=out_color_matrix=bt709,format=yuv420p",
      "-frames:v",
      "108",
      "-c:v",
      "libx264",
      "-g",
      "12",
      "-preset",
      "fast",
      "-crf",
      "15",
      "-colorspace",
      "bt709",
      "-movflags",
      "+faststart",
      movie,
    );
  }
  const pictures = {};
  for (const key of [...Object.keys(screens), "1920x1080-scroll"]) {
    pictures[key] = [];
    for (const mode of modes) {
      const path = join(out, `${mode}-${key}`);
      if (!process.argv.includes("--page-only"))
        ffmpeg("-i", `${path}.png`, "-c:v", "libwebp", "-quality", "94", "-compression_level", "5", `${path}.webp`);
      pictures[key].push(`data:image/webp;base64,${(await readFile(`${path}.webp`)).toString("base64")}`);
    }
  }
  const sprite = "docs/plans/2026-12-15-waifu-diorama/concepts/gemini-chibi-v2.png";
  const cat =
    "data:image/png;base64," +
    ffmpeg("-i", sprite, "-vf", "scale=288:384:flags=lanczos", "-f", "image2pipe", "-vcodec", "png", "pipe:1").toString(
      "base64",
    );
  const film = `data:video/mp4;base64,${(await readFile(movie)).toString("base64")}`;
  const template = await readFile(new URL("./gemini-star-map.html", import.meta.url), "utf8");
  // The field study is usable independently of the optional A-pose art.
  let perch = null;
  try {
    const pair = (name) =>
      Promise.all(
        modes.map(
          async (theme) =>
            `data:image/png;base64,${(await readFile(join(perchDir, `${name}-${theme}.png`))).toString("base64")}`,
        ),
      );
    perch = { home: await pair("home"), region: await pair("region") };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const data = JSON.stringify({ screens, pictures, cat, film, perch });
  assert(template.includes('"__GEMINI_MAP_DATA__"'));
  await writeFile(
    join(dest, "Gemini.html"),
    template.replace('"__GEMINI_MAP_DATA__"', () => data),
  );
  console.log("Wrote", dest);
}
if (take) await take.finish();
else if (process.argv.includes("--perch")) {
  for (const name of ["detail", "native"]) {
    ffmpeg(
      ...modes.flatMap((t) => ["-i", join(perchDir, `${name}-${t}.png`)]),
      "-filter_complex",
      "[0:v][1:v]hstack",
      "-frames:v",
      "1",
      join(perchDir, `Gemini-${name}.png`),
    );
  }
} else await pack();
