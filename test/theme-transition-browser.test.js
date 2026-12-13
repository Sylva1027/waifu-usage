import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import test from "node:test";
import { SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

// Background, panel and both fixed characters must all follow the same fade.
const scenePoints = [
  [5, 5],
  [960, 350],
  [200, 700],
  [1720, 700],
];

async function sampleFrame(page, points = scenePoints) {
  // The screenshot can still see the previous paint after a scroll or a playhead change.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const png = await page.screenshot();
  return page.evaluate(
    async ({ base64, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return points.flatMap(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3));
    },
    { base64: png.toString("base64"), points },
  );
}

function pauseFallbackFade() {
  document.startViewTransition = undefined;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const animation = animate.apply(this, args);
    if (this.getAttribute("aria-hidden") === "true" && animation.effect.getTiming().duration > 0) {
      animation.pause();
      window.themeAnimations = [animation];
    }
    return animation;
  };
}

test("theme frames preserve the old scene and fade in both directions, including the fallback", async (t) => {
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

  for (const fallback of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(
      ({ key, fallback }) => {
        localStorage.setItem("codexUsageTheme", "light");
        localStorage.setItem("codexUsageAutoRefresh", "off");
        localStorage.setItem(
          key,
          JSON.stringify({ version: 1, skinId: "deepseek", showCharacters: true, opacity: 0.5 }),
        );
        if (!fallback) {
          const start = document.startViewTransition.bind(document);
          document.startViewTransition = (...args) => {
            const transition = start(...args);
            transition.ready.then(() => {
              window.themeAnimations = document
                .getAnimations()
                .filter((a) => a.effect?.pseudoElement?.startsWith("::view-transition"));
              for (const animation of window.themeAnimations) animation.pause();
            });
            return transition;
          };
        }
      },
      { key: SKIN_PREFERENCE_KEY, fallback },
    );
    if (fallback) await page.addInitScript(pauseFallbackFade);
    await page.goto(url);
    await page.waitForSelector("#homeList .home-row");
    await page.locator('#presetButtons button[data-preset="all"]').click();
    // A stationary pointer can hover a different glass surface after scrolling.
    await page.mouse.move(0, 0);
    await page.waitForSelector("#detailList .bar-row");
    await page.waitForFunction(() => window.__skinTestHook && document.getElementById("deepseek-ambient"));
    assert.equal(await page.locator("#skinCharacters > *").count(), 0);
    await page.evaluate(() => document.fonts.ready);

    const bottom = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    assert.ok(bottom > 0, "the source list must provide a second scrolled position");
    for (const scrollY of [0, Math.min(500, bottom)]) {
      await page.evaluate((y) => window.scrollTo(0, y), scrollY);
      for (const target of ["dark", "light"]) {
        const before = await sampleFrame(page);
        await page.evaluate(() => {
          window.themeAnimations = null;
          document.querySelector("#themeToggle").click();
        });
        await page.waitForFunction(() => window.themeAnimations?.length);
        assert.equal(await page.locator("#themeToggle").isDisabled(), true);
        const frames = [];
        for (const time of [0, 250, 500, 750]) {
          await page.evaluate((time) => {
            for (const animation of window.themeAnimations) animation.currentTime = time;
          }, time);
          frames.push(await sampleFrame(page));
        }
        await page.evaluate(() => {
          document.querySelector("#themeToggle").click();
          for (const animation of window.themeAnimations) animation.finish();
        });
        await page.waitForFunction(() => !document.documentElement.dataset.themeTransition);
        const after = await sampleFrame(page);
        for (const [index, frame] of frames.entries()) {
          for (const [channel, value] of frame.entries()) {
            const expected = before[channel] + ((after[channel] - before[channel]) * index) / 4;
            assert.ok(
              Math.abs(value - expected) <= 3,
              `${fallback ? "fallback" : "native"} → ${target}, scroll ${scrollY}, frame ${index}, channel ${channel}: ${value} vs ${expected}`,
            );
          }
        }
        assert.equal(await page.locator("html").getAttribute("data-theme"), target);
        assert.equal(await page.evaluate(() => window.scrollY), scrollY);
        assert.equal(await page.locator("#themeToggle").isEnabled(), true);
      }
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const target of ["dark", "light"]) {
      await page.evaluate(() => document.querySelector("#themeToggle").click());
      await page.waitForFunction(() => !document.documentElement.dataset.themeTransition);
      assert.equal(await page.locator("html").getAttribute("data-theme"), target);
      assert.equal(await page.locator("#themeToggle").isEnabled(), true);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }

  await t.test("the fallback preserves an active ChatGPT WebGL frame", async () => {
    await browser.close();
    browser = await runtime.chromium.launch({
      ...browserOptions,
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    const page = await browser.newPage({ viewport: { width: 960, height: 720 }, reducedMotion: "no-preference" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(pauseFallbackFade);
    await page.addInitScript((key) => {
      localStorage.setItem("codexUsageTheme", "light");
      localStorage.setItem("codexUsageAutoRefresh", "off");
      localStorage.setItem(key, JSON.stringify({ version: 1, skinId: "chatgpt", showCharacters: false, opacity: 0.5 }));
      // Catch the first visible draw even if the runner would miss the sweep while polling.
      const observer = new MutationObserver(() => {
        const scene = document.querySelector("#chatgpt-ambient");
        if (!scene?.querySelector('.left[data-silk="ready"] canvas:not([hidden])')) return;
        for (const animation of scene.getAnimations({ subtree: true })) animation.pause();
        window.silkFrameReady = true;
        observer.disconnect();
      });
      observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
    }, SKIN_PREFERENCE_KEY);
    await page.bringToFront();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.silkFrameReady);
    const webglPoints = [
      [5, 5],
      [100, 200],
      [10, 600],
    ];
    const silk = page.locator('#chatgpt-ambient .left[data-silk="ready"] canvas:not([hidden])');
    // Keep the surrounding plate styles while verifying the sampled pixels depend on the WebGL canvas.
    await silk.evaluate((canvas) => canvas.style.setProperty("visibility", "hidden"));
    const withoutWebGL = await sampleFrame(page, webglPoints);
    await silk.evaluate((canvas) => canvas.style.removeProperty("visibility"));
    const before = await sampleFrame(page, webglPoints);
    assert.notDeepEqual(before, withoutWebGL, "The live frame samples visible WebGL pixels");
    await page.locator("#themeToggle").click();
    await page.waitForFunction(() => window.themeAnimations?.length);
    await page.evaluate(() => {
      window.themeAnimations[0].currentTime = 0;
    });
    assert.deepEqual(await sampleFrame(page, webglPoints), before, "The WebGL plate survives the fade");
    await page.evaluate(() => window.themeAnimations[0].finish());
    await page.waitForFunction(() => !document.documentElement.dataset.themeTransition);
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    assert.deepEqual(errors, []);
    await page.close();
  });
});
