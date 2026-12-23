import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveBrowserRuntime, buildPreferenceSeedSource } from "../skin-palette/capture.mjs";
import { fillPaletteDashboard } from "../../test-support/skin-palette-fixture.mjs";
import { exportMedia } from "./glm-diorama-media.mjs";

const assets = new URL("../../public/skin-ambient/glm/", import.meta.url);
const stage = new URL("../../public/dev/waifu-visuals/glm-diorama/", import.meta.url);
const destination = new URL("../../output/glm-diorama/", import.meta.url);

async function capture(video) {
  const { startGlmPreview } = await import("../glm-diorama-preview.mjs");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) throw new Error("Set AGENT_USAGE_PLAYWRIGHT_MODULE and AGENT_USAGE_EDGE_PATH for the preview.");
  const { chromium, executablePath } = runtime;
  const preview = await startGlmPreview(0);
  const browser = await chromium.launch({ headless: true, executablePath }).catch(async (error) => {
    await preview.close();
    throw error;
  });
  const backgrounds = [];
  try {
    for (const theme of ["dark", "light"]) {
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
      });
      await page.addInitScript({ content: buildPreferenceSeedSource({ theme, skinId: "glm", showCharacters: false }) });
      await page.goto(`${preview.url}?scene=still`);
      await fillPaletteDashboard(page);
      await page.waitForSelector("#glm-ambient[data-draped] .glm-lamp", { state: "attached" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      backgrounds.push(await page.screenshot({ animations: "disabled", type: "jpeg", quality: 96 }));
      await page.close();
    }
    const stagePage = await browser.newPage({ reducedMotion: "reduce" });
    await stagePage.goto(`${preview.stage}#compare`);
    await exportMedia(stagePage, destination, video);
    return backgrounds;
  } finally {
    await browser.close();
    await preview.close();
  }
}

export async function portable({ video = false } = {}) {
  await mkdir(destination, { recursive: true });
  const [dark, light] = await capture(video);
  const image = (type, data) => `data:image/${type};base64,${data.toString("base64")}`;
  const files = {
    art: image("png", await readFile(new URL("glm-chibi-v1.png", stage))),
    dark: image("webp", await readFile(new URL("jacquard-dark.webp", assets))),
    light: image("webp", await readFile(new URL("jacquard-light.webp", assets))),
    homeDark: image("jpeg", dark),
    homeLight: image("jpeg", light),
  };
  const source = await readFile(new URL("index.html", stage), "utf8");
  const css = await readFile(new URL("stage.css", stage), "utf8");
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("stage.js", stage))],
    format: "iife",
    bundle: true,
    write: false,
    minify: true,
  });
  const body = source
    .replace(/<link rel="stylesheet" href="\.\/stage\.css"\s*\/?>/, () => `<style>${css}</style>`)
    .replace(
      '<script type="module" src="./stage.js"></script>',
      () => `<script>window.glmFiles=${JSON.stringify(files)}</script><script>${bundle.outputFiles[0].text}</script>`,
    );
  const html = new URL("GLM.html", destination);
  await writeFile(html, body);
  return fileURLToPath(html);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(await portable({ video: process.argv.includes("--video") }));
