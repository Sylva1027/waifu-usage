import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { startGlmHome } from "../glm-home-preview.mjs";
import { take, duration } from "../../public/dev/waifu-visuals/glm-home/route.js";
import { buildArt } from "./glm-home-art.mjs";
import { encodeHome } from "./glm-home-video.mjs";

const dir = fileURLToPath(new URL("../../output/glm-home/", import.meta.url));
const shots = join(dir, ".capture");
const themes = ["dark", "light"];
const manifest = process.argv.includes("--reuse")
  ? JSON.parse(await readFile(join(dir, "art", "manifest.json"), "utf8"))
  : await buildArt();
const order = take(manifest.frames, "peek");
const unique = [...new Map(order.map((p) => [p.key, p])).values()];
const clip = { x: 0, y: 860, width: 432, height: 220 };
async function capture() {
  const rt = await resolveBrowserRuntime();
  const browser = await rt.chromium.launch({ executablePath: rt.executablePath, headless: true });
  let home;
  try {
    home = await startGlmHome(0);
    const positions = [];
    for (const theme of themes) {
      const destination = join(shots, theme);
      await mkdir(destination, { recursive: true });
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 2,
        reducedMotion: "reduce",
      });
      page.on("pageerror", (error) => console.error(error.message));
      await page.goto(`${home.url}?capture=1&theme=${theme}`);
      await page.waitForSelector("#detailList .bar-row");
      await page.waitForSelector("#glm-ambient[data-draped] .glm-lamp", { state: "attached" });
      await page.waitForFunction(() => typeof window.glmHomeCapture === "function");
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        document.getElementById("glm-home").style.visibility = "hidden";
      });
      const pageInfo = await page.evaluate(() => {
        const actor = document.getElementById("glm-home").getBoundingClientRect();
        const pane = document.querySelector(".period-comparison-panel").getBoundingClientRect();
        const band = document.querySelector("[data-pattern=lower]").getBoundingClientRect();
        return {
          left: actor.left,
          top: actor.top,
          edge: pane.left,
          ground: Math.round(band.y + band.height / 2),
          theme: document.documentElement.dataset.theme,
        };
      });
      assert.equal(pageInfo.theme, theme);
      assert.equal(pageInfo.ground, pageInfo.top + 136);
      assert.ok(pageInfo.left > 0 && pageInfo.left + 216 < clip.width && pageInfo.top >= clip.y);
      const { left, top } = pageInfo;
      positions.push({ left, top });
      console.log(theme, pageInfo);
      await page.screenshot({ path: join(destination, "base.png"), scale: "css", animations: "disabled" });
      await page.evaluate(() => {
        document.getElementById("glm-home").style.visibility = "";
      });
      for (const entry of unique) {
        await page.evaluate((p) => window.glmHomeCapture(p), entry);
        await page.screenshot({
          clip,
          path: join(destination, `${entry.key}.png`),
          scale: "css",
          animations: "disabled",
        });
        await page.screenshot({
          clip,
          path: join(destination, `${entry.key}@2x.jpg`),
          type: "jpeg",
          quality: 96,
          animations: "disabled",
        });
      }
      await page.close();
    }
    assert.deepEqual(positions[0], positions[1]);
    await writeFile(join(shots, "placement.json"), JSON.stringify(positions[0]));
  } finally {
    await browser.close();
    await home?.close();
  }
}

async function portable() {
  const player = new URL("./", import.meta.url);
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("glm-home-player.mjs", player))],
    format: "iife",
    bundle: true,
    write: false,
    minify: true,
  });
  const html = await readFile(new URL("glm-home-player.html", player), "utf8");
  const assets = {};
  const image = async (path) =>
    `data:image/${path.endsWith(".png") ? "png" : "jpeg"};base64,${(await readFile(path)).toString("base64")}`;
  for (const theme of themes) {
    const themeDir = join(shots, theme);
    const art = { base: await image(join(themeDir, "base.png")) };
    for (const { key } of unique) art[key] = await image(join(themeDir, `${key}@2x.jpg`));
    assets[theme] = art;
  }
  const origin = JSON.parse(await readFile(join(shots, "placement.json"), "utf8"));
  const payload = JSON.stringify({ assets, manifest, origin, clip });
  const body = html.replace(
    "<!-- scene -->",
    () => `<script>window.sample=${payload}</script><script>${outputFiles[0].text}</script>`,
  );
  await writeFile(join(dir, "GLM.html"), body);
}

console.log("24 fps", duration(order), "frames;", unique.length, "poses");
if (!process.argv.includes("--reuse")) await capture();
if (!process.argv.includes("--html-only")) await encodeHome({ take: order, dir });
if (!process.argv.includes("--media-only")) await portable();
