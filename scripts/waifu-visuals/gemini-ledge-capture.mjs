// Capture the two directions at the same scale and on the same live chart.
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { startGeminiHome } from "../gemini-home-preview.mjs";
const proof = process.argv.includes("--proof");
const reuse = process.argv.includes("--reuse") || process.argv.includes("--page-only");
function inspect({ n, name, draw }) {
  window[draw](n);
  const layer = document.querySelector(`#gemini-${name}`);
  const c = document.querySelector(".chart-panel").getBoundingClientRect();
  const node = layer.style.visibility === "hidden" ? document.querySelector("#gemini-home") : layer;
  const b = node.getBoundingClientRect();
  const g = node.getContext("2d");
  const rgba = g.getImageData(0, 0, node.width, node.height).data;
  const corners = [Infinity, Infinity, 0, 0];
  let metric = 0,
    title = 0;
  for (let j = 3; j < rgba.length; j += 4) {
    if (rgba[j] < 96) continue;
    const u = (j - 3) / 4,
      x = b.x + ((u % node.width) * b.width) / node.width,
      y = b.y + (Math.floor(u / node.width) * b.height) / node.height;
    corners[0] = Math.min(corners[0], x);
    corners[1] = Math.min(corners[1], y);
    corners[2] = Math.max(corners[2], x);
    corners[3] = Math.max(corners[3], y);
    if (x >= 268 && y <= 202) metric++;
    if (x >= 269 && y >= 278 && y <= 294) title++;
  }
  const at = (x, y) => {
    const i = Math.round(((x - b.x) * node.width) / b.width),
      j = Math.round(((y - b.y) * node.height) / b.height);
    if (i < 0 || j < 0 || i >= node.width || j >= node.height) return 0;
    return rgba[4 * (j * node.width + i) + 3] ?? 0;
  };
  const row = [];
  for (let x = 240; x < 316; x++) {
    const y = c.top + (x >= 259 ? 0 : 19 - Math.sqrt(19 ** 2 - (259 - x) ** 2));
    if (Math.max(at(x, y - 1), at(x, y), at(x, y + 1)) > 128) row.push(x);
  }
  const samples = [],
    shoe = [],
    grip = [];
  const tex = document.querySelector("#gemini-ambient .gemini-ambient-scene--left [data-strand=long] img");
  const art = document.createElement("canvas");
  art.width = 214;
  art.height = 724;
  const ctx = art.getContext("2d");
  ctx.drawImage(tex, 0, 0);
  const alpha = ctx.getImageData(0, 0, art.width, art.height).data;
  for (let y = 260; y <= 360; y++)
    for (let x = 337; x <= 396; x++) {
      const key = 4 * (y * 214 + x - 296) + 3;
      const px = 101.078125 + ((x + 0.5 - 296) * 221.859375) / 214;
      const py = -43.1875 + ((y + 0.5) * 750.578125) / 724;
      if (alpha[key] <= 110 || at(px, py) <= 128) continue;
      samples.push(y);
      if (name === "wake" && py >= 242 && py <= 286) grip.push(Math.round(py));
      // Limit to the supporting shoe on the upper branch, before she folds her knees.
      if (py >= 306 && py <= 326 && Math.abs(py - corners[3]) <= 6) shoe.push(Math.round(px));
    }
  return {
    n,
    grip: grip.length ? [grip[0], grip.at(-1)] : [],
    shoe: shoe.length ? [Math.min(...shoe), Math.max(...shoe)] : [],
    cel: layer.dataset.cel,
    corner: [c.x, c.y],
    bounds: corners.map(Math.round),
    wind: +document.querySelector("#gemini-ambient").dataset.frame,
    metric,
    title,
    rim: row.length ? [row[0], row.at(-1)] : [],
    strand: samples.length ? [samples[0], samples.at(-1)] : [],
  };
}
async function shoot(browser, url, theme, dpr, route) {
  const { name, dir, draw, timing, close, validate } = route;
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: dpr,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    reducedMotion: "no-preference",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  page.setDefaultTimeout(15000);
  await page.goto(`${url}?capture&theme=${theme}`);
  await page.waitForFunction((key) => !!window[key], draw);
  await page.waitForSelector("#detailList .bar-row");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(850);
  const folder = join(dir, ".capture", theme + (dpr === 2 ? "-close" : ""));
  await mkdir(folder, { recursive: true });
  const seen = new Map(),
    stats = [];
  for (const [n, f] of timing.frames.entries()) {
    if (proof && n < (route.firstProof ?? 0)) continue;
    const k = route.key(n, f);
    if (proof && seen.has(k)) continue;
    const file = join(folder, `${(proof ? "check-" : "") + String(n).padStart(3, "0")}.png`);
    if (seen.has(k)) {
      await copyFile(seen.get(k), file);
      continue;
    }
    if (f.sheet || f.take === "rest-a") {
      const row = await page.evaluate(inspect, { n, name, draw });
      assert(Math.abs(row.corner[1] - 247.22) < 0.2 && Math.abs(row.corner[0] - 240) < 0.2);
      assert(
        row.bounds[0] > close.x &&
          row.bounds[2] < close.x + close.width &&
          row.bounds[1] > close.y &&
          row.bounds[3] < close.y + close.height,
      );
      validate(row, f, proof);
      stats.push(row);
    } else await page.evaluate(({ n, draw }) => window[draw](n), { n, draw });
    await page.screenshot({ path: file, clip: dpr === 2 ? close : undefined });
    seen.set(k, file);
  }
  assert.deepEqual(errors, []);
  await writeFile(join(folder, proof ? "proof.json" : "contact.json"), JSON.stringify(stats, null, 2));
  console.log(
    theme,
    dpr,
    seen.size,
    "photographed",
    stats.filter((s) => s.metric || s.title).map((s) => s.n),
    "at text bounds",
  );
  await page.close();
}
async function collect(route) {
  const runtime = await resolveBrowserRuntime();
  const server = await startGeminiHome(0, route.name);
  let browser;
  try {
    browser = await runtime.chromium.launch({ headless: true, executablePath: runtime.executablePath });
    const runs = await Promise.allSettled(
      (proof ? [2] : [2, 1]).flatMap((dpr) =>
        ["light", "dark"].map((theme) => shoot(browser, server.url, theme, dpr, route)),
      ),
    );
    for (const r of runs) if (r.status === "rejected") throw r.reason;
  } finally {
    await browser?.close();
    await server.close();
  }
}
export async function captureRoute(route) {
  const { dir, timing } = route;
  await mkdir(dir, { recursive: true });
  if (!reuse) await collect(route);
  if (!proof) {
    const path = join(dir, "timing.json");
    if (!reuse) await writeFile(path, JSON.stringify(timing, null, 2));
    else assert.deepEqual(JSON.parse(await readFile(path, "utf8")), JSON.parse(JSON.stringify(timing)));
    await route.render({ dir, timing });
  }
}
