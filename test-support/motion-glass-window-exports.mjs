import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createAchievementUiFixture } from "./achievement-ui-fixture.mjs";

const out = path.resolve(process.env.WAIFU_GLASS_OUTPUT || "output/mg-main/windows");
const root = process.env.WAIFU_GLASS_ROOT;
const baseline = process.env.WAIFU_GLASS_BASELINE === "1";
const only = process.env.WAIFU_GLASS_CASE;
const viewport = { width: 1440, height: 900 };
const skins = ["classic", "chatgpt", "claude", "deepseek", "gemini", "glm", "grok", "kimi", "qwen"];

const runtime = await resolveBrowserRuntime();
assert.ok(runtime, "Desktop Chromium is required");
const createServer = root
  ? (await import(pathToFileURL(path.resolve(root, "src/server.js")).href)).createUsageServer
  : undefined;
await mkdir(out, { recursive: true });
const fixture = await createAchievementUiFixture({ createServer });
let browser;
const report = [];

async function sampleWindow(page, id) {
  const window = page.locator(id);
  await window.waitFor();
  if (baseline) return;
  await page.waitForFunction((selector) => {
    const node = document.querySelector(selector);
    const optic = node?.querySelector(":scope > [data-glass-optical]");
    return optic && getComputedStyle(optic).backdropFilter.includes("#mg-frame-");
  }, id);
  assert.equal(await window.getAttribute("data-glass-frame-active"), null, id);
}

async function closeWindow(page, id, opener) {
  await page.keyboard.press("Escape");
  await page.locator(id).waitFor({ state: "hidden" });
  await page.waitForFunction((id) => document.activeElement?.id === id, opener);
}

async function switchAppearance(page, { skinId, theme, showCharacters }) {
  await page.evaluate(async ({ skinId, theme, showCharacters }) => {
    const { state } = await import("/app-state.js");
    state.skinRuntime.setSkin(skinId);
    state.skinRuntime.setShowCharacters(showCharacters);
    if (document.documentElement.dataset.theme !== theme) document.querySelector("#themeToggle").click();
  }, { skinId, theme, showCharacters });
  await page.waitForSelector(`html[data-skin="${skinId}"][data-theme="${theme}"]:not([data-theme-transition])`);
}

async function holdExport(page, module, opener, whileLoading) {
  const release = Promise.withResolvers();
  const route = `**/${module}`;
  await page.route(route, async (request) => {
    await release.promise;
    await request.continue();
  }, { times: 1 });
  const pending = page.waitForRequest(route);
  try {
    await page.locator(opener).click();
    await pending;
    await whileLoading();
  } finally {
    release.resolve();
  }
}

async function saveImage(page, file, size, transparentCorner) {
  await page.waitForFunction(() => !document.querySelector("#saveShareImage").disabled);
  const downloading = page.waitForEvent("download");
  await page.locator("#saveShareImage").click();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /\.png$/);
  const filePath = path.join(out, file);
  await download.saveAs(filePath);
  const png = await readFile(filePath);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  const decoded = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = `data:image/png;base64,${src}`;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const sample = (x, y) => [...ctx.getImageData(Math.floor(x * w), Math.floor(y * h), 1, 1).data];
    const pixels = Array.from({ length: 400 }, (_, i) =>
      sample(((i % 20) + 0.5) / 20, (Math.floor(i / 20) + 0.5) / 20),
    );
    return {
      size: [w, h],
      corner: sample(0, 0)[3],
      paletteSpread: new Set(pixels.map((pixel) => pixel.join(","))).size,
      samples: {
        room: sample(0.08, 0.31),
        figure: sample(0.25, 0.66),
        award: sample(0.71, 0.48),
        lowerCard: sample(0.63, 0.81),
        bottom: sample(0.92, 0.96),
      },
    };
  }, png.toString("base64"));
  assert.deepEqual(decoded.size, size, file);
  assert.equal(decoded.corner, transparentCorner ? 0 : 255, file);
  assert.ok(decoded.paletteSpread >= 14, `${file}: ${decoded.paletteSpread} distinct sampled colors`);
  return { file, bytes: png.length, sha256: createHash("sha256").update(png).digest("hex"), ...decoded };
}

try {
  await fixture.ready();
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
  });
  for (const [index, skinId] of skins.entries()) {
    for (const theme of ["light", "dark"]) {
      const name = `${skinId}-${theme}`;
      if (only && !name.includes(only)) continue;
      const showCharacters = !["gemini-light", "kimi-dark"].includes(name);
      const locale = index % 2 ? "en-US" : "zh-CN";
      const landscape = (index % 2 === 0) === (theme === "light");
      const layout = landscape ? "landscape" : "portrait";
      const chart = landscape ? ["trend", "harnesses", "composition"][index % 3] : null;
      const achievementId = ["chatgpt-dark", "qwen-light"].includes(name) ? "A10" : "A01";
      const proveSnapshot = !baseline && name === "deepseek-light";
      const page = await browser.newPage({ viewport, locale, acceptDownloads: true });
      page.setDefaultTimeout(15_000);
      const errors = [];
      const requests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => requests.push(new URL(request.url()).pathname));
      await page.addInitScript(({ key, skinId, theme, locale, showCharacters, layout }) => {
        localStorage.setItem("codexUsageAutoRefresh", "off");
        localStorage.setItem("codexUsageTheme", theme);
        localStorage.setItem("codexUsageLocale", locale);
        localStorage.setItem("codexUsageShareLayout", layout);
        localStorage.setItem(key, JSON.stringify({ version: 1, skinId, showCharacters, opacity: 0.5 }));
      }, { key: SKIN_PREFERENCE_KEY, skinId, theme, locale, showCharacters, layout });
      if (proveSnapshot) {
        await page.addInitScript(() => {
          const drawImage = CanvasRenderingContext2D.prototype.drawImage;
          CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
            if (image.src?.startsWith("data:image/svg+xml")) {
              const svg = decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1));
              const card = new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("article.skin-preview-scope");
              if (card) {
                const total = card.querySelector(".p-number strong,.s-total strong")?.textContent;
                window.waifuExportPaint = {
                  theme: card.getAttribute("data-preview-theme"),
                  skin: card.getAttribute("data-preview-skin") ?? card.getAttribute("data-skin"),
                  accent: card.style.getPropertyValue("--blue"),
                  surface: card.style.getPropertyValue(total ? "--glass-face" : "--glass-window"),
                  total,
                  figure: Boolean(card.querySelector(".p-character,.s-character,.character")),
                };
              }
            }
            return drawImage.call(this, image, ...args);
          };
        });
      }
      try {
        await page.goto(fixture.url);
        await page.waitForSelector(`html[data-skin="${skinId}"][data-theme="${theme}"]`);
        await page.locator('#presetButtons [data-preset="all"]').click();
        await page.waitForFunction(() => !document.querySelector("#shareToggle").disabled);
        let frozen;
        let usageSnapshot;
        let achievementSnapshot;
        const liveChange = { skinId: "classic", theme: "dark", showCharacters: false };
        if (proveSnapshot) {
          frozen = await page.evaluate(() => {
            const style = getComputedStyle(document.body);
            return {
              theme: document.documentElement.dataset.theme,
              accent: style.getPropertyValue("--blue").trim(),
              face: style.getPropertyValue("--glass-face").trim(),
              window: style.getPropertyValue("--glass-window").trim(),
              total: document.querySelector("#totalTokens").textContent.match(/\d+(?:\.\d+)?/)?.[0],
            };
          });
          await holdExport(page, "share-dialog.js", "#shareToggle", async () => {
            await switchAppearance(page, liveChange);
            await page.locator('#presetButtons [data-preset="today"]').click();
            await page.evaluate(async () => await (await import("/app.js")).activeUsageLoadDone);
          });
        } else {
          await page.locator("#shareToggle").click();
        }
        await sampleWindow(page, "#shareDialog");
        assert.equal(await page.locator("#shareDialog").getAttribute("data-layout"), layout);
        if (landscape) {
          await page.locator("#shareChart").click();
          await sampleWindow(page, "#shareChartMenu");
          await page.locator(`#shareChartMenu [data-chart="${chart}"]`).click();
        }
        await page.locator("#shareShowCost").check();
        const usage = await saveImage(page, `${name}-usage-${layout}.png`, landscape ? [1440, 1080] : [1080, 1440], false);
        if (proveSnapshot) {
          usageSnapshot = await page.evaluate(() => window.waifuExportPaint);
          assert.deepEqual(usageSnapshot, {
            theme: frozen.theme, skin: skinId, accent: frozen.accent, surface: frozen.face, total: frozen.total, figure: true,
          });
          await switchAppearance(page, { skinId, theme, showCharacters });
        }
        await page.screenshot({ path: path.join(out, `${name}-share-window.png`) });
        await page.locator("#openShareImage").click();
        await sampleWindow(page, "#shareOriginalDialog");
        assert.deepEqual(await page.locator("#shareOriginalDialog img").evaluate((image) => {
          const css = getComputedStyle(image);
          return [css.filter, css.backdropFilter];
        }), ["none", "none"]);
        await closeWindow(page, "#shareOriginalDialog", "openShareImage");
        if (proveSnapshot) {
          await page.keyboard.press("Escape");
          await page.locator("#shareDialog").waitFor({ state: "hidden" });
        } else {
          await closeWindow(page, "#shareDialog", "shareToggle");
        }

        await page.locator("#achievementToggle").click();
        await sampleWindow(page, "#achievementDialog");
        await page.locator("#achievementStatusFilter").click();
        await sampleWindow(page, "#achievementStatusMenu");
        await closeWindow(page, "#achievementStatusMenu", "achievementStatusFilter");
        const category = achievementId === "A10" ? "模型工具" : "用量规模";
        await page.locator(`[data-category="${category}"]`).click();
        await page.locator(`[data-achievement="${achievementId}"]`).click();
        await page.locator('[data-preview-grade="bronze"]').click();
        if (!baseline) {
          await sampleWindow(page, ".achievement-list-frame");
          await sampleWindow(page, "#achievementDetail .detail-panel");
        }
        if (proveSnapshot) {
          await holdExport(page, "achievement-share-card.js", "#achievementShareToggle", () =>
            switchAppearance(page, liveChange),
          );
        } else {
          await page.locator("#achievementShareToggle").click();
        }
        await sampleWindow(page, "#shareDialog");
        const achievement = await saveImage(page, `${name}-achievement.png`, [960, 1200], true);
        if (proveSnapshot) {
          achievementSnapshot = await page.evaluate(() => window.waifuExportPaint);
          assert.deepEqual(achievementSnapshot, {
            theme: frozen.theme, skin: skinId, accent: frozen.accent, surface: frozen.window, total: undefined, figure: true,
          });
        }
        await closeWindow(page, "#shareDialog", "achievementShareToggle");
        await closeWindow(page, "#achievementDialog", "achievementToggle");
        const roomAsset = `/assets/achievement-share/${skinId}/background-${theme}.webp`;
        const reliefAsset = `/assets/achievement-share/${skinId}/relief-${theme}.webp`;
        if (skinId !== "classic") {
          assert.ok(requests.includes(roomAsset), roomAsset);
          assert.equal(requests.includes(reliefAsset), showCharacters, reliefAsset);
        }
        assert.deepEqual(errors, []);
        report.push({ name, locale, layout, chart, showCharacters, usage, achievementId, achievement, usageSnapshot, achievementSnapshot });
        console.log(`${name} passed`);
      } catch (error) {
        await page.screenshot({ path: path.join(out, `${name}-failure.png`) }).catch(() => {});
        throw new Error(name, { cause: error });
      } finally {
        await page.close();
      }
    }
  }
  assert.ok(report.length > 0, "The case filter selected no skin and theme");
} finally {
  await writeFile(path.join(out, "downloads.json"), JSON.stringify({ viewport, root: root ?? null, baseline, cases: report }, null, 2));
  await browser?.close();
  await fixture.close();
}
