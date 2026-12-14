import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SKIN_PREFERENCE, SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

async function switchTheme(page, theme) {
  await page.locator("#themeToggle").click();
  await page.locator('html[data-theme="' + theme + '"]:not([data-theme-transition])').waitFor();
}

function trackBandMotion() {
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const animation = animate.apply(this, args);
    if (this.matches("#glm-ambient .glm-band:first-child .glm-running-thread")) {
      // A busy runner can inspect the first thread after its 1.76-second pass has finished.
      window.glmBandMotion = { theme: document.documentElement.dataset.theme, animation, starts: {} };
    }
    if (this.matches("#glm-ambient .glm-running-thread")) {
      const { pattern, side } = this.closest(".glm-band").dataset;
      const { delay, duration } = animation.effect.getTiming();
      window.glmBandMotion.starts[pattern + ":" + side] = delay / (duration * 2);
    }
    return animation;
  };
}

async function waitForBandMotion(page, theme) {
  await page.waitForFunction(
    (expectedTheme) => {
      const pass = window.glmBandMotion;
      return (
        pass?.theme === expectedTheme &&
        pass.animation.startTime !== null &&
        pass.animation.currentTime > 0 &&
        ["running", "finished"].includes(pass.animation.playState)
      );
    },
    theme,
    { timeout: 5000 },
  );
}

test("GLM replays the woven lights after either dashboard theme change", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }

  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await server.close();
      } finally {
        await fixture.close();
      }
    }
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
  await page.addInitScript(trackBandMotion);
  await page.addInitScript(
    ([key, preference]) => {
      localStorage.setItem(key, JSON.stringify(preference));
      localStorage.setItem("codexUsageTheme", "light");
      localStorage.setItem("codexUsageAutoRefresh", "off");
    },
    [SKIN_PREFERENCE_KEY, DEFAULT_SKIN_PREFERENCE],
  );
  const devRequests = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/dev/")) devRequests.push(pathname);
  });
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  const layer = page.locator("#glm-ambient");
  assert.equal(await layer.count(), 0);
  await page.locator("#skinToggle").click();
  await page.locator('#skinDialog [data-skin-id="glm"]').click();
  await page.keyboard.press("Escape");
  await waitForBandMotion(page, "light");

  const field = await page.locator("#glm-drape feImage").elementHandle();
  const verifyCloth = async (theme) => {
    assert.deepEqual(await page.evaluate(() => window.glmBandMotion.starts), {
      "middle:left": 0,
      "upper:left": 0.25,
      "lower:left": 0.5,
      "middle:right": 0.5,
      "upper:right": 0.75,
      "right-lower:right": 1,
    });
    assert.ok(
      await layer.evaluate(
        (node) => node.hasAttribute("data-draped") && getComputedStyle(node).filter.includes("glm-drape"),
      ),
    );
    assert.ok(
      await field.evaluate((node) => node.isConnected && node.getAttribute("href").startsWith("data:image/png")),
    );
    assert.equal(await page.locator("#glm-drape").count(), 1);
    const light = Number(await page.locator("#glm-drape feComposite").getAttribute("k1"));
    assert.ok(theme === "dark" ? light > 1 : light < 1);
    assert.ok(Number(await page.locator("#glm-drape feDisplacementMap").getAttribute("scale")) > 0);
  };
  await verifyCloth("light");
  for (const theme of ["dark", "light"]) {
    await layer.evaluate((element) => {
      for (const animation of element.getAnimations({ subtree: true })) animation.finish();
    });
    await switchTheme(page, theme);
    await waitForBandMotion(page, theme);
    await verifyCloth(theme);
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  await switchTheme(page, "dark");
  assert.equal(await layer.evaluate((element) => element.getAnimations({ subtree: true }).length), 0);
  assert.equal(await page.evaluate(() => window.glmBandMotion.theme), "light");

  await page.locator("#skinToggle").click();
  await page.locator("#resetSkinClassicButton").click();
  await page.keyboard.press("Escape");
  await layer.waitFor({ state: "detached" });
  assert.equal(await page.locator("#glm-drape").count(), 0);
  assert.deepEqual(devRequests, []);
});
