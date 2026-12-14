import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import test from "node:test";
import { SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

test("theme changes immediately and only the sun and moon roll, respecting reduced motion", async (t) => {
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
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browserOptions = { executablePath: runtime.executablePath, headless: true };
  browser = await runtime.chromium.launch(browserOptions);

  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((key) => {
      localStorage.setItem("codexUsageTheme", "light");
      localStorage.setItem("codexUsageAutoRefresh", "off");
      localStorage.setItem(key, JSON.stringify({ version: 1, skinId: "deepseek", showCharacters: true, opacity: 0.5 }));
      document.startViewTransition = () => {
        throw new Error("Unexpected full-page fade");
      };
    }, SKIN_PREFERENCE_KEY);
    await page.goto(url);
    await page.locator("#shareToggle:enabled").waitFor();
    const toggle = page.locator("#themeToggle");
    for (const theme of ["dark", "light"]) {
      const frame = await toggle.evaluate((node) => {
        node.click();
        const animations = node.getAnimations({ subtree: true }).filter((a) => a.transitionProperty === "transform");
        for (const animation of animations) animation.pause();
        return {
          mode: document.documentElement.dataset.theme,
          blocked: node.disabled || document.documentElement.hasAttribute("data-theme-transition"),
          overlay: document.querySelectorAll("body > .shell[inert]").length,
          transforms: animations.map((a) => a.effect.target.getAttribute("class")).sort(),
          stored: localStorage.getItem("codexUsageTheme"),
        };
      });
      assert.equal(frame.mode, theme);
      assert.equal(frame.stored, theme);
      assert.equal(frame.blocked, false);
      assert.equal(frame.overlay, 0);
      assert.deepEqual(frame.transforms, reducedMotion === "reduce" ? [] : ["theme-moon", "theme-sun"]);
      await toggle.evaluate((node) => {
        for (const animation of node.getAnimations({ subtree: true })) animation.finish();
      });
    }
    await toggle.evaluate((node) => {
      node.click();
      node.click();
    });
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    assert.deepEqual(errors, []);
    await page.close();
  }
});
