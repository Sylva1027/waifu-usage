import assert from "node:assert/strict";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import {
  createPaletteFixture,
  createPaletteServerOptions,
  fillPaletteDashboard,
  prepareFrozenPaletteDashboard,
  reuseFrozenPaletteSnapshot,
} from "../test-support/skin-palette-fixture.mjs";

test("dashboard windows sample the backdrop without responding to pointer and keyboard activation", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  const { url, snapshotId } = await prepareFrozenPaletteDashboard(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await reuseFrozenPaletteSnapshot(page, snapshotId);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("codexUsageAutoRefresh", "off");
    localStorage.setItem("codexUsageTheme", "light");
  });
  await page.goto(url);
  await page.waitForSelector("html[data-frame-refraction]", { state: "attached" });
  await fillPaletteDashboard(page);

  const selector = (id) => `#${id}[data-glass-window], #${id}.dialog-backdrop > .dialog[data-glass-window]`;
  async function optics(window) {
    await window.locator(":scope > [data-glass-optical]").waitFor({ state: "attached" });
    return window.evaluate((node) => {
      const style = getComputedStyle(node.querySelector(":scope > [data-glass-optical]"));
      return [style.backdropFilter, style.backgroundImage, style.opacity, node.hasAttribute("data-glass-frame-active")];
    });
  }

  async function visibleSurface(id) {
    const window = page.locator(selector(id));
    await window.waitFor({ state: "visible" });
    await page.waitForFunction((sel) => {
      const optic = document.querySelector(sel)?.querySelector(":scope > [data-glass-optical]");
      return optic && getComputedStyle(optic).backdropFilter.includes("#mg-frame-");
    }, selector(id));
    const initial = await optics(window);
    assert.match(initial[0], /#mg-frame-/, `${id} must sample the backdrop`);
    assert.equal(initial[3], false);
    return { window, initial };
  }

  async function open(opener, id) {
    await page.locator(opener).first().click();
    const { window, initial } = await visibleSurface(id);
    const box = await window.boundingBox();
    await window.hover({ position: { x: Math.floor(box.width / 2), y: 7 } });
    assert.deepEqual(await optics(window), initial, `${id} must have a stable rim on hover`);
    return window;
  }
  async function close(id, button) {
    if (button) await page.locator(button).click();
    else await page.keyboard.press("Escape");
    await page.locator(`#${id}`).waitFor({ state: "hidden" });
    await page.waitForFunction(
      (sel) => !document.querySelector(sel)?.hasAttribute("data-glass-frame-active"),
      selector(id),
    );
  }

  async function assertSolidRim(control, label = control) {
    const [rim, hitTest] = await control.evaluate((node) => {
      const style = getComputedStyle(node, "::after");
      return [style.backdropFilter, style.pointerEvents];
    });
    assert.match(rim, /preset-reflection\.svg#rim-reflection/);
    assert.equal(hitTest, "none");
    assert.equal(await label.evaluate((node) => getComputedStyle(node).textShadow), "none");
  }

  async function assertSelectedOption(id) {
    const menu = page.locator(`#${id}`);
    const option = menu.getByRole("option", { selected: true });
    await assertSolidRim(option);
    if (id === "recentRangeMenu") await menu.locator("button:enabled").first().press("Tab");
    else await option.press("ArrowDown");
    await assertSolidRim(menu.locator("button:focus-visible"));
  }

  await assertSolidRim(page.locator("#languageToggle"), page.locator("#languageToggle .is-selected"));
  await page.locator("#detailList .bar-row").first().hover();
  const usage = page.locator("#usageTooltip");
  await usage.waitFor();
  assert.equal(await usage.locator("[data-glass-optical]").count(), 0);
  assert.equal(await usage.evaluate((node) => getComputedStyle(node).backdropFilter), "none");
  assert.equal(await page.locator("#quotaPresetStatus[data-glass-window]").count(), 0);
  await page.mouse.move(8, 8);
  await page.locator("#usageTooltip").waitFor({ state: "hidden" });
  const recentValue = page.locator("#recentValue");
  await recentValue.click();
  assert.ok(await page.locator("#recentMenuButton:focus").count());
  assert.deepEqual(
    await recentValue.evaluate((node) => {
      const style = getComputedStyle(node);
      return [
        style.cursor,
        node.closest("button")?.id,
        node.closest(".recent-segment").querySelectorAll("input").length,
      ];
    }),
    ["pointer", "recentMenuButton", 0],
  );
  const menu = page.locator("#recentRangeMenu");
  await menu.waitFor({ state: "visible" });
  assert.equal(await menu.locator("[data-glass-optical]").count(), 0);
  assert.equal(await menu.evaluate((node) => getComputedStyle(node).backdropFilter), "none");
  const menuBox = await menu.boundingBox();
  const textClip = {
    x: Math.ceil(menuBox.x + 12),
    y: Math.ceil(menuBox.y + 2),
    width: Math.floor(menuBox.width - 24),
    height: Math.floor(menuBox.height - 4),
  };
  const backdrop = await page.addStyleTag({
    content: `
    .recent-segment:has(#recentRangeMenu:not([hidden]))::after {
      content: "1234 1234 1234 1234";
      position: absolute; inset: 100% 0 auto; height: 260px; z-index: 29;
      background: repeating-linear-gradient(45deg, #fff 0 5px, #000 5px 10px);
      font: bold 40px/1 sans-serif; color: #f0f; pointer-events: none;
    }
  `,
  });
  const striped = await page.screenshot({ clip: textClip });
  await backdrop.evaluate((node) => node.remove());
  assert.ok(striped.equals(await page.screenshot({ clip: textClip })), "menu text area must hide the page beneath");
  assert.equal(await recentValue.evaluate((node) => getComputedStyle(node).textShadow), "none");
  await assertSelectedOption("recentRangeMenu");
  await close("recentRangeMenu");
  assert.equal(await page.locator("#recentMenuButton").getAttribute("aria-expanded"), "false");
  const calendar = await open("#dateRangeButton", "dateRangePicker");
  const box = await calendar.boundingBox();
  const clip = { x: Math.ceil(box.x + 16), y: Math.ceil(box.y + 1), width: Math.floor(box.width - 32), height: 12 };
  const sample = async () => {
    await calendar.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    return page.screenshot({ clip });
  };
  const withGlass = await sample();
  const override = await page.addStyleTag({
    content: "#dateRangePicker > [data-glass-optical]{backdrop-filter:none!important}",
  });
  const blocked = await sample();
  await override.evaluate((node) => node.remove());
  assert.ok(!withGlass.equals(blocked), "the calendar's optical rim must change real pixels");
  assert.ok(withGlass.equals(await sample()), "restoring the filter must reproduce the same pixels");
  const clear = calendar.locator(".date-picker-clear");
  assert.equal(await clear.isDisabled(), true);
  assert.equal(await clear.evaluate((node) => getComputedStyle(node, "::after").content), "none");
  await calendar.locator(".date-picker-day[data-date]:enabled").first().click();
  await assertSolidRim(clear);
  await close("dateRangePicker");
  assert.ok(await page.locator("#dateRangeButton").evaluate((node) => node === document.activeElement));

  await open("#addImportButton", "importDialog");
  const importWindow = page.locator(selector("importDialog"));
  const [ridge, ridgeHeight, ridgeShadow] = await importWindow
    .locator(".source-option")
    .nth(1)
    .evaluate((node) => {
      const { backgroundImage, height, boxShadow } = getComputedStyle(node, "::before");
      return [backgroundImage, height, boxShadow];
    });
  assert.match(ridge, /linear-gradient\(to right/);
  assert.equal(ridgeHeight, "1px");
  assert.equal(ridgeShadow, "none");
  await close("importDialog");
  const pricing = await open("#updatePricingButton", "pricingDialog");
  const initial = await optics(pricing);
  const pricingBox = await pricing.boundingBox();
  const pricingRim = () =>
    page.screenshot({
      clip: { x: Math.ceil(pricingBox.x + 20), y: Math.ceil(pricingBox.y + 2), width: 120, height: 8 },
    });
  const restingRim = await pricingRim();
  await page.locator("#pricingSearch").focus();
  await page.keyboard.press("Tab");
  assert.deepEqual(await optics(pricing), initial, "focusing pricing fields must leave the rim static");
  assert.ok(restingRim.equals(await pricingRim()), "focusing pricing fields must preserve the resting rim pixels");
  await page.mouse.move(pricingBox.x + 5, pricingBox.y + 25);
  await page.mouse.down();
  assert.equal(await pricing.getAttribute("data-glass-frame-active"), null);
  await page.mouse.up();
  await page.locator("[data-pricing-provider]").first().click();
  assert.equal(await page.locator("[data-pricing-provider][aria-pressed=true]").count(), 1);
  assert.ok(await page.locator("#pricingRates").isVisible());
  assert.deepEqual(await optics(pricing), initial, "selecting a manufacturer leaves the directory in place");
  const model = await open("[data-pricing-model]", "modelPricingDialog");
  const [modelRidge, modelHeight, modelShadow] = await model
    .locator(".pricing-mode-heading")
    .first()
    .evaluate((node) => {
      const { backgroundImage, height, boxShadow } = getComputedStyle(node, "::after");
      return [backgroundImage, height, boxShadow];
    });
  assert.deepEqual([modelRidge, modelHeight, modelShadow], [ridge, ridgeHeight, ridgeShadow]);
  const modelBox = await model.boundingBox();
  const modelOptics = await optics(model);
  await page.mouse.move(modelBox.x + 5, modelBox.y + Math.round(modelBox.height / 2));
  await page.mouse.down();
  assert.deepEqual(await optics(model), modelOptics);
  await page.mouse.move(modelBox.x - 10, modelBox.y + Math.round(modelBox.height / 2));
  await page.mouse.up();
  assert.equal(await model.isVisible(), true, "a press beginning inside may end on the backdrop");
  await page.mouse.click(modelBox.x - 10, modelBox.y + Math.round(modelBox.height / 2));
  await model.waitFor({ state: "hidden" });
  assert.ok(await page.locator("[data-pricing-model]:focus").count());
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator("[data-pricing-provider]:focus").count());
  await close("pricingDialog");

  await open("#achievementToggle", "achievementDialog");
  const categories = page.locator("#achievementCategories > button");
  assert.equal(await categories.count(), 6);
  for (const category of await categories.all()) {
    await category.press("Enter");
    assert.equal(await category.getAttribute("aria-pressed"), "true");
    await assertSolidRim(category);
  }
  await assertSolidRim(page.locator("#achievementStatusFilter"));
  await open("#achievementStatusFilter", "achievementStatusMenu");
  await assertSelectedOption("achievementStatusMenu");
  await close("achievementStatusMenu");
  await close("achievementDialog");
  await open("#shareToggle", "shareDialog");
  await open("#shareLayout", "shareLayoutMenu");
  await assertSelectedOption("shareLayoutMenu");
  await close("shareLayoutMenu");
  await page.locator("#shareLayout").click();
  await page.locator('#shareLayoutMenu [data-share-layout="landscape"]').click();
  for (const id of ["shareChart", "shareMetricFirst", "shareMetricSecond", "shareMetricThird", "shareMetricFourth"]) {
    await open(`#${id}`, `${id}Menu`);
    await assertSelectedOption(`${id}Menu`);
    await close(`${id}Menu`);
    assert.equal(await page.evaluate(() => document.activeElement.id), id);
  }
  await page.evaluate(() => {
    navigator.clipboard.write = async () => {};
    // Keep the three-second share hints visible while sampling their glass.
    const schedule = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => (delay === 3000 ? 0 : schedule(callback, delay, ...args));
  });
  await page.locator("#copyShareImage").click();
  await visibleSurface("shareCopyHint");
  await open("#openShareImage", "shareOriginalDialog");
  await visibleSurface("shareOriginalHint");
  assert.deepEqual(
    await page.locator("#shareOriginalDialog img").evaluate((img) => {
      const style = getComputedStyle(img);
      return [style.filter, style.backdropFilter];
    }),
    ["none", "none"],
    "the glass belongs to the original-image window, preserving the image itself",
  );
  await close("shareOriginalDialog");
  assert.ok(await page.locator("#openShareImage").evaluate((node) => node === document.activeElement));
  await close("shareDialog");

  const picker = await open("#skinToggle", "skinDialog");
  await assertSolidRim(page.locator("#resetSkinClassicButton"));
  await page.locator('#skinGrid [data-skin-id="deepseek"]').click();
  await page.waitForSelector('html[data-skin="deepseek"][data-frame-refraction]');
  await picker.hover();
  assert.match((await optics(picker))[0], /#mg-frame-/);
  await close("skinDialog");
  assert.deepEqual(errors, []);
});
