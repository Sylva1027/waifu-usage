// Take low-DPI stills of the actual resting scenes for the skin picker.
// Run with node scripts/waifu-visuals/capture-skin-previews.mjs after changing scene artwork.
import { mkdir, writeFile } from "node:fs/promises";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { createUsageServer } from "../../src/server.js";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../../test-support/skin-palette-fixture.mjs";
import { DEFAULT_SKIN_PREFERENCE, SKIN_PREFERENCE_KEY } from "../../public/skins.js";

// Crop toward the scene's focal point, leaving the bottom for the palette sample.
const views = {
  chatgpt: [700, 900],
  claude: [0, 800],
  gemini: [0, 880],
  grok: [960, 640],
  kimi: [0, 800],
  deepseek: [0, 900],
  qwen: [0, 900],
  glm: [0, 904],
};
const destination = new URL("../../public/assets/skin-previews/", import.meta.url);
const runtime = await resolveBrowserRuntime();
if (!runtime) throw new Error("Chromium is required to capture skin previews.");
const fixture = await createPaletteFixture();
const server = createUsageServer(createPaletteServerOptions(fixture));
let browser;
try {
  await mkdir(destination, { recursive: true });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  for (const [skinId, [x, width]] of Object.entries(views)) {
    if (process.argv[2] && process.argv[2] !== skinId) continue;
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 1600, height: 1000 },
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
      });
      await page.addInitScript(
        ({ key, preference, theme }) => {
          localStorage.setItem("codexUsageTheme", theme);
          localStorage.setItem("codexUsageAutoRefresh", "off");
          localStorage.setItem(key, JSON.stringify(preference));
        },
        { key: SKIN_PREFERENCE_KEY, preference: { ...DEFAULT_SKIN_PREFERENCE, skinId }, theme },
      );
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.addStyleTag({ content: ".shell { visibility: hidden; }" });
      await page.locator(`#${skinId}-ambient`).waitFor({ state: "attached" });
      // Some scenes paint from an atlas after the CSS and fonts are ready.
      await page.waitForTimeout(1600);
      const session = await page.context().newCDPSession(page);
      const { data } = await session.send("Page.captureScreenshot", {
        format: "webp",
        quality: 93,
        clip: { x, y: 0, width, height: Math.min(1000, width * 1.125), scale: 0.25 },
      });
      await writeFile(new URL(`${skinId}-${theme}.webp`, destination), Buffer.from(data, "base64"));
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
  await fixture.close();
}
