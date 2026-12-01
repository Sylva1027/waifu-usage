import assert from "node:assert/strict";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer as createLiteServer } from "../src/server-lite.js";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

const desktop = { width: 1440, height: 900 };
const active = "[data-glass-frame-active]";
const optics = "[data-glass-optical]";
const ready = "#timelineModes[data-motion-ready]";
const garment = '#skinToggle[data-glass-optical-control][style*="mg-frame-"]';
const filters = "[data-glass-filters]";
const topbarIds = ["achievementToggle", "languageToggle", "shareToggle", "skinToggle", "themeToggle"];
const skins = ["classic", "chatgpt", "claude", "deepseek", "gemini", "glm", "grok", "kimi", "qwen"];

async function mountPage(browser, url, { skin = "classic", theme = "light", fallback = false, reduced = false } = {}) {
  const page = await browser.newPage({ viewport: desktop, reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.addInitScript(
    ({ skin, theme, fallback }) => {
      localStorage.setItem("codexUsageAutoRefresh", "off");
      localStorage.setItem("codexUsageTheme", theme);
      localStorage.setItem("codexUsageSkinV1", JSON.stringify({ version: 1, skinId: skin }));
      if (fallback) delete Navigator.prototype.userAgentData;
    },
    { skin, theme, fallback },
  );
  await page.goto(url);
  await page.waitForFunction(
    ({ skin, theme }) => {
      const current = document.documentElement.dataset;
      return window.__skinTestHook && current.skin === skin && current.theme === theme;
    },
    { skin, theme },
  );
  return page;
}

async function fillDashboard(page) {
  await page.waitForSelector("#homeList .home-row");
  await page.locator('#presetButtons [data-preset="all"]').click();
  await page.waitForSelector("#detailList .bar-row");
}

async function addTexture(page) {
  await page.addStyleTag({
    content: `
    #opticalTexture {
      position: fixed;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background: repeating-conic-gradient(#09172c 0 25%, #ffb659 0 50%) 0 0 / 18px 18px;
    }
  `,
  });
  await page.evaluate(() => {
    const texture = document.createElement("div");
    texture.id = "opticalTexture";
    document.body.prepend(texture);
  });
}

async function changedPixels(page, a, b, regions) {
  return page.evaluate(
    async ({ a, b, regions }) => {
      async function decode(png) {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        return { width: img.width, height: img.height, data: ctx.getImageData(0, 0, img.width, img.height).data };
      }
      const [{ width, height, data: first }, { data: second }] = await Promise.all([decode(a), decode(b)]);
      return Object.fromEntries(
        Object.entries(regions).map(([name, [left, top, right, bottom]]) => {
          let changed = 0;
          let count = 0;
          for (let y = Math.ceil(top * height); y < Math.floor(bottom * height); y++) {
            for (let x = Math.ceil(left * width); x < Math.floor(right * width); x++) {
              const index = 4 * (y * width + x);
              const difference = Math.max(
                Math.abs(first[index] - second[index]),
                Math.abs(first[index + 1] - second[index + 1]),
                Math.abs(first[index + 2] - second[index + 2]),
              );
              changed += Number(difference > 4);
              count++;
            }
          }
          return [name, changed / count];
        }),
      );
    },
    { a: a.toString("base64"), b: b.toString("base64"), regions },
  );
}

const face = { face: [0.24, 0.27, 0.76, 0.73] };
const sides = {
  top: [0.16, 0.01, 0.84, 0.12],
  right: [0.88, 0.15, 0.99, 0.85],
  bottom: [0.16, 0.88, 0.84, 0.99],
  left: [0.01, 0.15, 0.12, 0.85],
};
const corners = {
  topLeft: [0.015, 0.015, 0.12, 0.13],
  topRight: [0.88, 0.015, 0.985, 0.13],
  bottomLeft: [0.015, 0.87, 0.12, 0.985],
  bottomRight: [0.88, 0.87, 0.985, 0.985],
};

async function readOptics(page, target) {
  await target.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const direct = await target.evaluate((node) => node.matches("[data-glass-optical-control]"));
  const optical = direct ? target : target.locator(`:scope > ${optics}`);
  await page.waitForFunction(
    (layer) => getComputedStyle(layer).backdropFilter.includes("#mg-frame-"),
    await optical.elementHandle(),
  );
  await page.waitForFunction((selector) => !document.querySelector(selector), active);
  const id = await optical.evaluate((layer) => getComputedStyle(layer).backdropFilter.match(/#(mg-frame-[\w-]+)/)?.[1]);
  assert.ok(id && id !== "mg-frame-active");
  const displacement = page.locator(`#${id} feDisplacementMap`);
  const scale = await displacement.getAttribute("scale");
  return { displacement, scale };
}

async function checkPixels(page, target, regions) {
  const { displacement, scale } = await readOptics(page, target);
  assert.ok(Number(scale) > 0);
  const bent = await target.screenshot();
  try {
    await displacement.evaluate((element) => element.setAttribute("scale", "0"));
    const neutral = await target.screenshot();
    const changes = await changedPixels(page, bent, neutral, regions);
    for (const [region, fraction] of Object.entries(changes))
      assert.ok(fraction > 0.01, `Expected displacement in ${region}, sampled ${JSON.stringify(changes)}`);
  } finally {
    await displacement.evaluate((element, scale) => element.setAttribute("scale", scale), scale);
  }
  return bent;
}

test("desktop Waifu Motion Glass bends the live backdrop across the face, sides and corners", async (t) => {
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
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const url = `http://127.0.0.1:${server.address().port}`;

  await t.test("inactive peers, trend redraw and a large lower panel", async () => {
    const page = await mountPage(browser, url);
    try {
      await fillDashboard(page);
      await addTexture(page);
      assert.deepEqual(
        await page
          .locator(".topbar-actions > button[data-glass-control]")
          .evaluateAll((buttons) => buttons.map((button) => button.id).sort()),
        topbarIds,
      );
      const metrics = page.locator(".metric");
      const a = metrics.nth(0);
      const b = metrics.nth(1);
      const regions = { ...face, ...sides, ...corners };
      const before = await checkPixels(page, a, regions);
      await checkPixels(page, b, regions);
      await checkPixels(page, page.locator("#skinToggle"), regions);
      assert.equal(await page.locator(active).count(), 0);
      await page.locator("#opticalTexture").evaluate((node) => {
        node.style.backgroundPosition = "5px 6px";
      });
      const moved = await checkPixels(page, a, regions);
      assert.ok((await changedPixels(page, before, moved, face)).face > 0.1);
      await checkPixels(page, b, regions);

      await a.hover();
      const shared = page.locator("#mg-frame-active feDisplacementMap");
      await a.locator(`:scope > ${optics}[style*="mg-frame-active"]`).waitFor({ state: "attached" });
      await page.waitForFunction(
        () => Number(document.querySelector("#mg-frame-active feDisplacementMap").getAttribute("scale")) > 90,
      );
      const hovering = Number(await shared.getAttribute("scale"));
      await page.mouse.down();
      await page.waitForFunction(
        (previous) =>
          Number(document.querySelector("#mg-frame-active feDisplacementMap").getAttribute("scale")) > previous + 4,
        hovering,
      );
      await page.mouse.up();
      await b.hover();
      await b.locator(`:scope > ${optics}[style*="mg-frame-active"]`).waitFor({ state: "attached" });
      assert.equal(await page.locator(active).count(), 1);

      const trend = page.locator("#comparisonSummary");
      await checkPixels(page, page.locator(".chart-panel"), regions);
      await checkPixels(page, page.locator(".homes-panel"), { ...face, ...sides });
      await checkPixels(page, page.locator(".period-comparison-panel").first(), { ...face, ...sides });
      await checkPixels(page, page.locator("#modelComparisonSearch"), { ...face, ...sides });

      const previousPlot = await trend.locator(".overview-trend-svg").elementHandle();
      await page.locator('#presetButtons [data-preset="today"]').click();
      await page.waitForFunction(async (plot) => {
        const { state } = await import("/app-state.js");
        return state.summary?.range.preset === "today" && !plot.isConnected;
      }, previousPlot);
      await checkPixels(page, trend, regions);
      assert.equal(await page.locator(".overview-trends .metric[data-glass-mounted]").count(), 6);
      assert.notEqual(await trend.getAttribute("data-glass-mounted"), null);
      assert.equal(await page.locator(".panel[data-glass-mounted]").count(), 6);
      assert.equal(await page.locator(filters).count(), 1);
    } finally {
      await page.close();
    }
  });

  await t.test("actual custom and stacked native windows sample the backdrop without a shell press", async () => {
    const page = await mountPage(browser, url);
    try {
      await fillDashboard(page);
      await addTexture(page);
      await page.locator("#addImportButton").click();
      const custom = page.locator("#importDialog .dialog");
      const before = await checkPixels(page, custom, { ...face, ...sides });
      const box = await custom.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + 8);
      await page.keyboard.press("Tab");
      assert.equal(await page.locator(`[data-glass-window]${active}, .shell ${active}`).count(), 0);
      const after = await custom.screenshot();
      assert.equal((await changedPixels(page, before, after, { rim: [0.2, 0, 0.8, 0.02] })).rim, 0);
      await page.locator("#opticalTexture").evaluate((node) => {
        node.style.backgroundPosition = "3px 7px";
      });
      const moved = await checkPixels(page, custom, face);
      assert.ok((await changedPixels(page, before, moved, face)).face > 0.01);
      await page.keyboard.press("Escape");

      await page.locator("#updatePricingButton").click();
      await page.locator(".pricing-provider-card").first().click();
      const native = page.locator("#providerPricingDialog[open]");
      await native.evaluate(async (node) => {
        await Promise.all(node.getAnimations().map((animation) => animation.finished));
      });
      await checkPixels(page, native, { ...face, ...sides, ...corners });
      await page.keyboard.press("Escape");
      await native.waitFor({ state: "hidden" });
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("#providerPricingDialog > [data-glass-optical]")).backdropFilter ===
          "none",
      );
      assert.equal(await page.locator("#pricingDialog").isVisible(), true);
    } finally {
      await page.close();
    }
  });

  await t.test("all nine skins and two themes share the dashboard runtime", async () => {
    for (const skin of skins) {
      for (const theme of ["light", "dark"]) {
        const page = await mountPage(browser, url, { skin, theme });
        try {
          await page.locator(garment).waitFor({ state: "attached" });
          await page.locator(ready).waitFor({ state: "attached" });
          if (skin !== "classic") {
            const glow = await page
              .locator("#skinToggle .skin-icon-accent")
              .evaluate((node) => getComputedStyle(node).filter);
            assert.match(glow, /drop-shadow\(/);
          }
          assert.equal(
            await page.evaluate(() =>
              performance.getEntriesByType("resource").some(({ name }) => name.includes("/waifu-liquid-glass")),
            ),
            false,
          );
          const metric = page.locator(".metric").first();
          await readOptics(page, metric);
          await metric.hover();
          await metric.locator(`:scope > ${optics}[style*="mg-frame-active"]`).waitFor({ state: "attached" });
          assert.equal(await page.locator(filters).count(), 1);
        } finally {
          await page.close();
        }
      }
    }
  });

  await t.test("keyboard slide, reduced motion, capability fallback and page restoration", async () => {
    const page = await mountPage(browser, url, { reduced: true });
    const fallback = await mountPage(browser, url, { fallback: true });
    try {
      await readOptics(page, page.locator(".metric").first());
      await page.locator(".metric").first().hover();
      assert.equal(await page.locator(active).count(), 0);
      assert.equal(await page.locator(ready).count(), 0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.locator(ready).waitFor({ state: "attached" });
      await page.locator(garment).waitFor({ state: "attached" });
      await page.locator("#skinToggle").focus();
      await page.keyboard.down("Space");
      await page.waitForFunction(() => {
        const button = document.querySelector("#skinToggle[data-glass-frame-active]");
        const content = button?.querySelector("[data-motion-content]");
        return button && Number(content?.style.scale || 1) < 0.98;
      });
      await page.keyboard.up("Space");
      await page.locator("#skinDialog").waitFor({ state: "visible" });
      assert.equal(await page.locator(`.shell ${active}`).count(), 0);
      await page.keyboard.press("Escape");
      const model = page.locator('#timelineModes [data-timeline-mode="model"]');
      await model.press("Enter");
      assert.equal(await model.getAttribute("aria-pressed"), "true");
      await page.waitForFunction(() => {
        const rail = document.querySelector("#timelineModes");
        const indicator = rail.querySelector("[data-motion-indicator]").getBoundingClientRect();
        const target = rail.querySelector('[aria-pressed="true"]').getBoundingClientRect();
        return Math.abs(indicator.left - target.left) < 1 && Math.abs(indicator.width - target.width) < 1;
      });
      await page.keyboard.press("Tab");
      assert.equal(
        await page
          .locator('#timelineModes [data-timeline-mode="cost"]')
          .evaluate((node) => node.matches(":focus-visible")),
        true,
      );
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      await page.locator(filters).waitFor({ state: "detached" });
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await readOptics(page, page.locator(".metric").first());
      assert.equal(await page.locator(filters).count(), 1);
      await fallback.locator(ready).waitFor({ state: "attached" });
      assert.equal(await fallback.locator(`${filters}, ${optics}`).count(), 0);
      assert.match(
        await fallback.locator("[data-glass-surface]").evaluate((node) => getComputedStyle(node).backdropFilter),
        /blur\(/,
      );
    } finally {
      await page.close();
      await fallback.close();
    }
  });

  await t.test("Lite requests no Waifu motion or glass assets", async () => {
    const lite = createLiteEditionFixture();
    const liteServer = createLiteServer(lite.options);
    const page = await browser.newPage({ viewport: desktop });
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    try {
      await listenOnFetchPort(liteServer);
      await page.goto(`http://127.0.0.1:${liteServer.address().port}`);
      assert.equal(await page.title(), "Agent Usage");
      await page.locator('[data-preset="all"]').click();
      await page.locator('[data-timeline-mode="model"]').press("Enter");
      assert.equal(
        requests.some((address) => /\/waifu-(?:motion|frame-glass|liquid-glass)/.test(address)),
        false,
      );
      assert.equal(await page.locator(`${filters}, ${optics}, [data-glass-frame], [data-motion-indicator]`).count(), 0);
    } finally {
      await page.close();
      if (liteServer.listening) await new Promise((resolve) => liteServer.close(resolve));
      lite.close();
    }
  });
});
