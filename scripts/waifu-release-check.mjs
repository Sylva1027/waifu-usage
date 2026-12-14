import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { enumerateSourceAssets, skinAssetUrl, SKIN_PREFERENCE_KEY, SKINS } from "../public/skins.js";
import { sha256 } from "./package-release.mjs";

export const serverOptions = {
  pricingRefreshSchedulerEnabled: false,
  pricingFetcher: async () => new Response("Offline release fixture", { status: 503 }),
};

export function checkWaifuFiles(files) {
  assert.equal(Object.keys(files).filter((file) => file.startsWith("public/assets/achievements/")).length, 96);
  assert.deepEqual(
    Object.keys(files)
      .filter((file) => file.startsWith("public/assets/skins/"))
      .sort(),
    enumerateSourceAssets()
      .map(({ publicPath }) => publicPath)
      .sort(),
  );
  for (const { id, isClassic } of SKINS) {
    if (isClassic) continue;
    for (const mode of ["light", "dark"]) assert.ok(files[`public/assets/skin-previews/${id}-${mode}.webp`]);
  }
  for (const file of [
    "public/waifu-dashboard.css",
    "public/waifu-light.js",
    "public/waifu-inspection.js",
    "public/skin-ambient/glm/cloth.js",
    "src/achievement-runtime.js",
    "src/achievement-store.js",
    "src/usage-record-store.js",
    "src/waifu/cli-features.js",
    "public/share-card.js",
    "public/skin-ambient/kimi/paper-light.webp",
    "public/skin-ambient/kimi/dark/paper-dark.webp",
    "public/skin-ambient/kimi/dark/occlusion-side.webp",
  ])
    assert.ok(files[file], file);
}

export async function checkWaifuFeatures(html, get) {
  assert.match(html, /id="shareToggle"/);
  assert.match(html, /id="skinToggle"/);
  assert.match(html, /id="updatePricingButton"/);
  const achievements = await get("api/achievements");
  assert.equal(achievements.state, "ready");
  assert.equal(achievements.rows.length, 42);
  return { state: achievements.state, rows: achievements.rows.length };
}

export async function checkWaifuColdDashboard({ browser, cli, state, sessions, entry, totalTokens }) {
  const context = await browser.newContext({ locale: "zh-CN" });
  try {
    // Configure one source but leave the index and the browser profile completely cold.
    await cli(["dashboard", "--no-open", "--host", "127.0.0.1", "--port", "0", "--state-file", state], {
      CODEX_USAGE_IMPORT_DIRS: path.dirname(sessions),
    });
    const [service] = JSON.parse(await readFile(state, "utf8")).services;
    assert.equal(await realpath(service.entryFile), await realpath(entry));
    const page = await context.newPage();
    const [firstUsage] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/usage" && response.ok()),
      page.goto(service.url, { waitUntil: "domcontentloaded" }),
    ]);
    const query = new URL(firstUsage.url()).searchParams;
    assert.equal(query.get("preset"), "today");
    assert.equal(query.get("freeze"), null);
    assert.equal((await firstUsage.json()).summary.totals.total, totalTokens);
    await page.waitForFunction(() => document.querySelector("#totalTokens")?.textContent === "120.00K");
    assert.equal(await page.locator("#autoRefreshToggle").getAttribute("aria-pressed"), "true");
    return { preset: "today", autoRefresh: true, totalTokens, displayed: "120.00K" };
  } finally {
    try {
      await context.close();
    } finally {
      await cli(["stop", "--state-file", state]);
    }
  }
}

export async function checkWaifuPage(browser, url, locale, viewport) {
  const skinId = locale === "zh-CN" ? "kimi" : "deepseek";
  const context = await browser.newContext({ locale, viewport, timezoneId: "Asia/Shanghai" });
  const preference = { version: 1, skinId, showCharacters: true, opacity: 0.63 };
  await context.addInitScript(
    ({ key, preference, locale }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(preference));
      if (!localStorage.getItem("codexUsageTheme")) localStorage.setItem("codexUsageTheme", "light");
      if (!localStorage.getItem("codexUsageLocale")) localStorage.setItem("codexUsageLocale", locale);
      localStorage.setItem("codexUsageAutoRefresh", "off");
    },
    { key: SKIN_PREFERENCE_KEY, preference, locale },
  );
  const page = await context.newPage();
  const errors = [];
  const skinRequests = [];
  const shareImages = [];
  const portraitRequests = [];
  let shareRequestEnd = 0;
  const pendingOperations = new Set();
  const reloadRequests = new WeakSet();
  const reloadAbortedOperations = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${message.text()} ${message.location().url}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    pendingOperations.delete(request);
    const pathname = new URL(request.url()).pathname;
    const failure = request.failure()?.errorText;
    if (failure === "net::ERR_ABORTED" && reloadRequests.has(request)) {
      reloadAbortedOperations.push({ method: request.method(), url: request.url(), reason: "explicit-page-reload" });
      return;
    }
    if (pathname === "/api/usage-events") return;
    if (pathname === "/api/imports/discover" && failure === "net::ERR_ABORTED") return;
    errors.push(`${failure} ${request.url()}`);
  });
  context.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "POST" && pathname === "/api/achievements/operations") pendingOperations.add(request);
    if (/\/(?:skin[^/]*\.(?:js|css|json|html)|assets\/skins\/)/.test(pathname)) skinRequests.push(request.url());
    if (/^\/(?:assets\/skins\/|skin-ambient\/(?:glm|kimi)(?:\/dark)?\/occlusion-(?:front|side)\.webp$)/.test(pathname))
      portraitRequests.push(pathname);
  });
  page.on("requestfinished", (request) => pendingOperations.delete(request));
  await page.clock.setFixedTime(new Date("2026-10-04T13:00:00.000Z"));
  async function ready() {
    await page.waitForFunction(() => Number.parseFloat(document.querySelector("#totalTokens")?.textContent) > 0);
    assert.equal(await page.locator("html").getAttribute("data-edition"), "waifu");
    assert.equal(await page.title(), "Waifu Usage");
    const brand = page.locator(".topbar").getByRole("heading", { level: 1, name: "Waifu Usage", exact: true });
    assert.ok(await brand.locator("svg.brand-mark").isVisible());
    assert.ok(await brand.locator("svg.brand-type").isVisible());
  }
  async function dashboardBooted() {
    const state = await page.evaluateHandle(async () => (await import("/app-state.js")).state);
    try {
      await page.waitForFunction((state) => Boolean(state.usageEventsSource), state);
    } finally {
      await state.dispose();
    }
  }
  async function appearance(theme) {
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-theme-transition"));
    assert.equal(await page.locator("#skinToggle").count(), 1);
    assert.equal(await page.locator("html").getAttribute("data-skin"), skinId);
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
    await page.locator(`#${skinId}-ambient > *`).first().waitFor({ state: "attached" });
    const anchor = page.locator("#skinCharacters");
    assert.equal(await anchor.getAttribute("aria-hidden"), "true");
    assert.equal(await anchor.evaluate((element) => element.childElementCount), 0);
    assert.deepEqual(portraitRequests.slice(shareRequestEnd), [], "Dashboard or skin picker requested portrait art");
    assert.deepEqual(JSON.parse(await page.evaluate((key) => localStorage.getItem(key), SKIN_PREFERENCE_KEY)), {
      ...preference,
      opacity: 0.75,
      opacityLevel: "high",
    });
  }
  async function shareImage(preset, theme, layout = "portrait") {
    await page.locator(`[data-preset="${preset}"]`).click();
    await page.evaluate(async () => await (await import("/app.js")).activeUsageLoadDone);
    assert.deepEqual(portraitRequests.slice(shareRequestEnd), [], "Dashboard requested portrait art before share");
    const toggle = page.locator("#shareToggle");
    await toggle.click();
    const dialog = page.locator("#shareDialog");
    await dialog.waitFor({ state: "visible" });
    if ((await dialog.getAttribute("data-layout")) !== layout) {
      await dialog.locator("#shareLayout").click();
      await dialog.locator(`[data-share-layout="${layout}"]`).click();
    }
    const [width, height] = layout === "landscape" ? [1440, 1080] : [1080, 1440];
    const save = dialog.locator("#saveShareImage");
    await page.waitForFunction((button) => !button.disabled, await save.elementHandle());
    const preview = dialog.locator("#shareImage");
    await preview.evaluate(async (image) => await image.decode());
    const imageData = await preview.evaluate(async (image) => ({
      width: image.naturalWidth,
      height: image.naturalHeight,
      sha256: Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await fetch(image.src).then((response) => response.arrayBuffer())),
        ),
      )
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join(""),
    }));
    assert.equal(imageData.width, width);
    assert.equal(imageData.height, height);
    const characterPath = skinAssetUrl(skinId, theme, layout === "landscape" ? "side" : "front");
    assert.ok(portraitRequests.includes(characterPath), `${layout} share must request ${characterPath}`);
    if (skinId === "kimi" && layout === "landscape")
      assert.ok(portraitRequests.includes("/skin-ambient/kimi/dark/occlusion-side.webp"), "Kimi landscape mask");
    assert.equal(await dialog.locator(".dialog-actions button").count(), 2, "Share actions must remain copy/save only");
    const downloadStarted = page.waitForEvent("download");
    await save.click();
    const download = await downloadStarted;
    const filename = download.suggestedFilename();
    assert.match(filename, /^usage_\d{8}(?:-\d{8})?\.png$/);
    const bytes = await readFile(await download.path());
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);
    assert.equal(sha256(bytes), imageData.sha256, "Saved image differs from preview");
    shareImages.push({ preset, theme, layout, filename, bytes: bytes.length, ...imageData });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await toggle.evaluate((button) => button === document.activeElement), "Share close must restore focus");
    shareRequestEnd = portraitRequests.length;
    await appearance(theme);
  }
  try {
    // Achievement SSE stays connected; readiness below checks actual data and the ambient scene.
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await dashboardBooted();
    await page.locator('[data-preset="all"]').click();
    await ready();
    await appearance("light");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await page.locator("#addImportButton").click();
    await page.locator("#importDialog").waitFor({ state: "visible" });
    await page.keyboard.press("Shift+Tab");
    assert.ok(await page.locator("#importDialog").evaluate((dialog) => dialog.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await page.locator("#importDialog").waitFor({ state: "hidden" });
    await page.locator("#updatePricingButton").click();
    const provider = page.locator("#pricingProviderList [data-pricing-provider]").first();
    await provider.waitFor({ state: "visible" });
    const providerId = await provider.getAttribute("data-pricing-provider");
    await provider.click();
    await page.locator("[data-pricing-provider][aria-pressed=true]").waitFor({ state: "visible" });
    await page.locator("#pricingModelList [data-pricing-model]").first().click();
    await page.locator("#modelPricingDialog").waitFor({ state: "visible" });
    assert.ok(await page.locator("#modelPricingFields input[data-model]").count());
    await page.keyboard.press("Escape");
    await page.locator("#modelPricingDialog").waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await page.locator("#showAllRates[aria-pressed=true]").waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), providerId);
    await page.keyboard.press("Escape");
    await page.locator("#pricingDialog").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "updatePricingButton");
    await shareImage("week", "light");
    await shareImage("week", "light", "landscape");
    for (const theme of ["dark", "light"]) {
      await page.locator("#themeToggle").click();
      await page.waitForFunction(
        (theme) =>
          document.documentElement.dataset.theme === theme &&
          !document.documentElement.hasAttribute("data-theme-transition") &&
          !document.querySelector("#themeToggle").disabled,
        theme,
      );
      await appearance(theme);
      await shareImage(theme === "dark" ? "month" : "today", theme);
      await shareImage(theme === "dark" ? "month" : "today", theme, "landscape");
    }
    await page.locator("#skinToggle").click();
    await page.locator("#skinDialog").waitFor({ state: "visible" });
    const cards = page.locator("#skinDialog .skin-card[data-skin-id]");
    assert.equal(await cards.count(), SKINS.filter((skin) => !skin.isClassic).length);
    for (const card of await cards.all()) {
      await card.scrollIntoViewIfNeeded();
      assert.equal(await card.locator("[data-preview-theme]").count(), 2);
      assert.equal(await card.locator("img").count(), 0);
    }
    assert.deepEqual(portraitRequests.slice(shareRequestEnd), [], "Skin picker requested portrait art");
    await page.keyboard.press("Tab");
    assert.ok(await page.locator("#skinDialog").evaluate((dialog) => dialog.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await page.locator("#skinDialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#skinToggle").getAttribute("aria-expanded"), "false");
    await page.locator("#languageToggle").click();
    const switchedLocale = locale === "zh-CN" ? "en-US" : "zh-CN";
    assert.equal(await page.locator("html").getAttribute("lang"), switchedLocale);
    await appearance("light");
    // Only these exact old-document requests can be cancelled by this deliberate reload.
    for (const request of pendingOperations) reloadRequests.add(request);
    await page.reload({ waitUntil: "domcontentloaded" });
    await dashboardBooted();
    await page.locator('[data-preset="all"]').click();
    await ready();
    assert.equal(await page.locator("html").getAttribute("lang"), switchedLocale);
    await appearance("light");
    assert.deepEqual(errors, [], `Unexpected browser errors: ${JSON.stringify(errors)}`);
    return {
      locale,
      viewport,
      skinId,
      pricing: "passed",
      skinRequests: skinRequests.length,
      errors: errors.length,
      reloadAbortedOperations,
      shareImages,
    };
  } finally {
    await context.close();
  }
}
