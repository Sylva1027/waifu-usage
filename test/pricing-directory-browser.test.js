import assert from "node:assert/strict";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

test("pricing directory filters rates in place and preserves manufacturer and model navigation", async (t) => {
  const desktopOnly = process.env.WAIFU_GLASS_DESKTOP_ONLY;
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const imports = JSON.parse(await readFile(fixture.importStoreFile, "utf8"));
  const log = path.join(imports.imports[0].path, ".codex-usage", "usage.jsonl");
  const seed = JSON.parse((await readFile(log, "utf8")).trim().split("\n")[0]);
  const models = [
    "gemini-ui",
    "deepseek-ui-a",
    "deepseek-ui-b",
    "deepseek-ui-c",
    "deepseek-ui-d",
    "minimax-ui-a",
    "minimax-ui-b",
    "qwen-ui",
    "kimi-ui",
    "grok-ui",
    "mimo-ui",
    "step-ui",
    "llama-ui",
    "hunyuan-ui",
    "mistral-ui",
    "command-ui",
    "ernie-ui",
    "longcat-ui",
    "mercury-ui",
  ];
  await appendFile(
    log,
    `${models
      .map((model, index) =>
        JSON.stringify({
          ...seed,
          model,
          timestamp: new Date().toISOString(),
          source: "codex",
          channel: "Codex",
          session_id: `pricing-scroll-${index}`,
          request_id: `pricing-scroll-${index}`,
        }),
      )
      .join("\n")}\n`,
  );
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("codexUsageAutoRefresh", "off");
    localStorage.setItem("codexUsageLocale", "zh-CN");
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator("#homeList .home-row").first().waitFor();
  const pageFrame = () =>
    page.evaluate(() => {
      const shell = document.querySelector("main.shell").getBoundingClientRect();
      return {
        scrollX,
        scrollY,
        gutter: innerWidth - document.documentElement.clientWidth,
        left: shell.left,
        width: shell.width,
      };
    });
  await page.locator("#updatePricingButton").click();
  await page.locator('[data-pricing-provider="other"]').click();
  assert.equal(
    await page.locator("[data-pricing-provider][aria-pressed=true]").getAttribute("data-pricing-provider"),
    "other",
  );
  await page.locator("#showAllRates").click();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), "other");
  await page.locator("#pricingDialog").click({ position: { x: 2, y: 2 } });

  // The compact footer may now fit the viewport. Exercise the scroll lock on a genuinely tall page.
  await page.addStyleTag({ content: "body { min-height: calc(100vh + 100px); }" });
  const lightWidth = desktopOnly ? 1100 : 620;
  for (const [width, height, theme, locale] of [
    [1440, 1000, "dark", "zh-CN"],
    [lightWidth, 900, "light", "zh-CN"],
    [1440, 680, "dark", "zh-CN"],
    [lightWidth, 900, "light", "en-US"],
  ]) {
    await page.setViewportSize({ width, height });
    if ((await page.locator("html").getAttribute("lang")) !== locale) await page.locator("#languageToggle").click();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page.locator("#updatePricingButton").scrollIntoViewIfNeeded();
    const background = await pageFrame();
    assert.ok(background.gutter > 0, "exercise a real page scrollbar that consumes layout width");
    await page.locator("#updatePricingButton").click();
    await page.waitForFunction(() => document.activeElement?.id === "pricingDialogTitle");
    assert.deepEqual(await pageFrame(), background, "manufacturer dialog keeps the page scrollbar and position");
    assert.equal(await page.locator("[data-pricing-provider]").count(), 19);
    const boxes = await page
      .locator("#pricingSearch, #pricingCurrency, #usdToCnyRate, #refreshPricingButton")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            height: rect.height,
            top: rect.top,
            left: rect.left,
            right: rect.right,
            raised: node.classList.contains("panel-action"),
          };
        }),
      );
    const toolbar = await page.locator(".pricing-toolbar").boundingBox();
    for (const box of boxes) {
      assert.equal(box.height + (box.raised ? 2 : 0), 36);
      assert.ok(Math.abs(box.top - boxes[0].top) < 1, JSON.stringify(boxes));
      assert.ok(box.left >= toolbar.x - 1 && box.right <= toolbar.x + toolbar.width + 1, JSON.stringify(boxes));
    }
    assert.equal(
      await page.locator("#refreshPricingButton").evaluate((node) => getComputedStyle(node).boxShadow),
      await page.locator("#rescanImportsButton").evaluate((node) => getComputedStyle(node).boxShadow),
      "refresh keeps the shared button shadow",
    );
    const geometry = await page.locator("#pricingProviderList").evaluate((node) => {
      const cards = [...node.children].map((child) => child.getBoundingClientRect());
      return {
        aligned: cards.every(
          (card, i) =>
            card.left === cards[0].left && card.width === cards[0].width && (!i || card.top >= cards[i - 1].bottom),
        ),
        overflowY: getComputedStyle(node).overflowY,
        client: node.clientHeight,
        scroll: node.scrollHeight,
      };
    });
    assert.equal(geometry.aligned, true);
    assert.equal(geometry.overflowY, "auto");
    assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
    assert.ok((await page.locator("#pricingModelList [data-pricing-model]").count()) > 10);
    assert.ok(geometry.scroll > geometry.client);
    const found = await page
      .locator("[data-pricing-provider]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.pricingProvider));
    assert.equal(found.length, 19, found.join(", "));
    assert.equal(new Set(found).size, 19);
    assert.equal(found[0], "deepseek");
    const counts = await page
      .locator("[data-pricing-provider] .rate-count")
      .evaluateAll((nodes) => nodes.map((node) => Number(node.textContent)));
    assert.deepEqual(
      counts,
      counts.toSorted((a, b) => b - a),
    );
    const dot = page.locator('[data-pricing-provider="deepseek"] .metric-new');
    assert.ok(await dot.isVisible());
    assert.equal(await dot.evaluate((node) => getComputedStyle(node).borderRadius), "50%");
    const gallery = page.locator("#pricingProviderList");
    await gallery.hover();
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => document.querySelector("#pricingProviderList").scrollTop > 0);
    const partial = await gallery.evaluate((node) => node.scrollTop);
    assert.ok(partial < geometry.scroll - geometry.client, "wheel scrolls continuously, not by pages");
    await page.mouse.wheel(0, 10000);
    await page.waitForFunction(() => {
      const node = document.querySelector("#pricingProviderList");
      return Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) <= 1;
    });
    const last = page.locator('[data-pricing-provider="other"]');
    const bottomGap = await gallery.evaluate(
      (node) => node.getBoundingClientRect().bottom - node.lastElementChild.getBoundingClientRect().bottom,
    );
    assert.ok(Math.abs(bottomGap - 6) < 1, `last row padding: ${bottomGap}`);
    await last.click();
    assert.deepEqual(await pageFrame(), background, "model list keeps the same page scrollbar and position");
    assert.equal(await last.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#pricingDialog dialog[open]").count(), 0);
    await page.locator("#pricingModelList [data-pricing-model]").first().click();
    await page.locator("#modelPricingDialog").waitFor({ state: "visible" });
    assert.deepEqual(await pageFrame(), background, "price editor keeps the same page scrollbar and position");
    await page.keyboard.press("Escape");
    await page.locator("#modelPricingDialog").waitFor({ state: "hidden" });
    assert.deepEqual(await pageFrame(), background, "returning to the model list keeps the page in place");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.dataset.pricingProvider === "other");
    assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), "other");
    assert.deepEqual(await pageFrame(), background, "returning to manufacturers keeps the page in place");
    await page.locator("#pricingSearch").fill("深度求索");
    assert.equal(await page.locator("[data-pricing-provider]").count(), 1);
    assert.equal(await gallery.evaluate((node) => node.scrollTop), 0);
    await page.locator("#pricingSearch").fill("");
    assert.equal(await gallery.evaluate((node) => node.scrollTop), 0);
    await page.locator('[data-pricing-provider="deepseek"]').focus();
    for (let index = 1; index < found.length; index++) await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), found.at(-1));
    assert.ok(await gallery.evaluate((node) => node.scrollTop > 0), "keyboard focus reveals the last card");
    await page.keyboard.press("Escape");
    assert.deepEqual(await pageFrame(), background, "closing pricing keeps the page in place");
  }

  if ((await page.locator("html").getAttribute("lang")) !== "zh-CN") await page.locator("#languageToggle").click();
  const openGallery = async () => {
    await page.locator("#updatePricingButton").click();
    await page.waitForFunction(() => document.activeElement?.id === "pricingDialogTitle");
  };
  const deepseek = page.locator('[data-pricing-provider="deepseek"]');
  const order = () =>
    page.locator("[data-pricing-provider]").evaluateAll((nodes) => nodes.map((node) => node.dataset.pricingProvider));
  await openGallery();
  const initialOrder = await order();
  await page.locator("#pricingSearch").fill("deepseek-ui-a");
  await deepseek.click();
  assert.equal(await page.locator("#providerPricingTitle").innerText(), "深度求索");
  assert.equal(await page.locator("#pricingModelList .pricing-model-row").count(), 1);
  const filteredHeight = await page.locator("#pricingRates").evaluate((node) => node.offsetHeight);
  await page.locator("#showAllRates").click();
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  assert.equal(await deepseek.locator(".metric-new").isVisible(), false);
  await page.locator("#pricingSearch").fill("");
  assert.equal(await deepseek.locator(".metric-new").isVisible(), true, "unseen models hidden by search remain unread");
  await deepseek.click();
  assert.equal(await page.locator("#pricingModelList .pricing-model-row").count(), 4);
  assert.equal(await page.locator("#pricingRates").evaluate((node) => node.offsetHeight), filteredHeight);
  await page.locator("#showAllRates").click();
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  assert.equal(await deepseek.locator(".metric-new").isVisible(), false);
  assert.deepEqual(await order(), initialOrder, "visiting a provider never reorders the directory");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), "deepseek");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("#homeList .home-row").first().waitFor();
  await openGallery();
  assert.equal(
    await deepseek.locator(".metric-new").isVisible(),
    false,
    "acknowledgement survives cancelling and reloading",
  );
  assert.deepEqual(await order(), initialOrder);
  await page.keyboard.press("Escape");

  await appendFile(
    log,
    `${["route/DEEPSEEK-UI-A", "deepseek-ui-new"]
      .map((model, index) =>
        JSON.stringify({
          ...seed,
          model,
          timestamp: new Date().toISOString(),
          source: "codex",
          channel: "Codex",
          session_id: `pricing-new-model-${index}`,
          request_id: `pricing-new-model-${index}`,
        }),
      )
      .join("\n")}\n`,
  );
  await page.reload();
  await page.locator("#homeList .home-row").first().waitFor();
  await openGallery();
  assert.equal((await order())[0], "deepseek", "largest provider stays first");
  assert.equal(await deepseek.locator(".metric-new").isVisible(), true);
  assert.equal(await deepseek.locator(".rate-count").innerText(), "5", "routed duplicates do not count twice");
  await deepseek.click();
  await page.setViewportSize({ width: desktopOnly ? 1100 : 320, height: 480 });
  const modelList = page.locator("#pricingModelList");
  const modelScroll = await modelList.evaluate((node) => ({
    scrollbar: getComputedStyle(node).scrollbarWidth,
    client: node.clientHeight,
    scroll: node.scrollHeight,
  }));
  assert.notEqual(modelScroll.scrollbar, "none");
  assert.ok(modelScroll.scroll > modelScroll.client);
  const title = page.locator("#providerPricingTitle");
  assert.equal(await title.evaluate((node) => getComputedStyle(node).overflowY), "visible");
  await modelList.focus();
  const titleTop = (await title.boundingBox()).y;
  await modelList.press("End");
  await page.waitForFunction(() => document.querySelector("#pricingModelList").scrollTop > 0);
  assert.equal((await title.boundingBox()).y, titleTop, "scrolling models leaves the manufacturer heading in place");
  await page.locator("#showAllRates").click();
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  assert.equal(await deepseek.locator(".metric-new").isVisible(), false);
  assert.deepEqual(await order(), initialOrder);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addStyleTag({ content: "body { min-height: calc(100vh + 100px); }" });
  for (const [opener, dialog] of [
    ["#skinToggle", "#skinDialog"],
    ["#shareToggle", "#shareDialog"],
    ["#addImportButton", "#importDialog"],
  ]) {
    await page.locator(opener).scrollIntoViewIfNeeded();
    const background = await pageFrame();
    assert.ok(background.gutter > 0);
    await page.locator(opener).click();
    await page.locator(dialog).waitFor({ state: "visible" });
    assert.deepEqual(await pageFrame(), background, `${dialog} keeps the page scrollbar and position`);
    await page.keyboard.press("Escape");
    await page.locator(dialog).waitFor({ state: "hidden" });
    assert.deepEqual(await pageFrame(), background, `closing ${dialog} keeps the page in place`);
  }
  assert.deepEqual(errors, []);
});
