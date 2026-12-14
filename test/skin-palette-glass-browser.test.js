import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { measureBrowserRoles } from "../scripts/skin-palette/browser-measure.mjs";
import {
  applyStateStep,
  buildPreferenceSeedSource,
  resolveBrowserRuntime,
  waitStateReady,
} from "../scripts/skin-palette/capture.mjs";
import { ROLE_CATALOG, STATE_CATALOG } from "../scripts/skin-palette/roles.mjs";
import { paletteDeclarations } from "../public/skins.js";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

test("desktop restores the glass palette before app startup, switches both tracks, and previews both modes", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  await listenOnFetchPort(server);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  t.after(() => browser.close());
  const url = `http://127.0.0.1:${server.address().port}/`;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
  const appReady = Promise.withResolvers();
  await page.route("**/app.js", async (route) => {
    await appReady.promise;
    await route.continue();
  });
  try {
    await page.addInitScript(buildPreferenceSeedSource({ theme: "dark", skinId: "deepseek" }));
    await page.goto(url, { waitUntil: "commit" });
    const expected = Object.fromEntries(paletteDeclarations("deepseek", "dark"));
    await page.waitForFunction(() => {
      const root = document.documentElement;
      return root.dataset.skinBootstrap && getComputedStyle(root).getPropertyValue("--glass-face").trim();
    });
    const readPalette = () =>
      page.evaluate(() => {
        const root = document.documentElement;
        return {
          skin: root.dataset.skin,
          theme: root.dataset.theme,
          tint: root.style.getPropertyValue("--glass-tint"),
          controlTint: root.style.getPropertyValue("--glass-control-tint"),
          face: getComputedStyle(root).getPropertyValue("--glass-face").trim(),
        };
      });
    const prepaint = await readPalette();
    assert.equal(prepaint.skin, "deepseek");
    assert.equal(prepaint.theme, "dark");
    assert.equal(prepaint.tint, expected["--glass-tint"]);
    assert.equal(prepaint.controlTint, expected["--glass-control-tint"]);
    assert.match(prepaint.face, /linear-gradient/);
    appReady.resolve();
    await page.waitForFunction(() => Boolean(window.__skinTestHook));
    assert.deepEqual(await readPalette(), prepaint);

    const range = page.locator('#presetButtons [data-preset="all"]');
    const timeline = page.locator('#timelineModes [data-timeline-mode="model"]');
    await page.waitForSelector("#homeList .home-row");
    await range.click();
    await timeline.press("Enter");
    await page.waitForSelector("#detailList .bar-row");
    assert.match(await range.getAttribute("class"), /\bactive\b/);
    assert.equal(await timeline.getAttribute("aria-pressed"), "true");
    for (const id of ["presetButtons", "timelineModes"]) {
      await page.waitForFunction((id) => {
        const host = document.querySelector(`#${id}[data-motion-ready] > [data-motion-indicator]`);
        const optics =
          host && (document.getElementById(host.dataset.glassMounted) || host.querySelector("[data-glass-optical]"));
        return optics && getComputedStyle(optics).backdropFilter.includes("mg-frame-");
      }, id);
    }
    assert.equal(
      await page.locator('#timelineModes [data-timeline-mode="channel"]').getAttribute("aria-pressed"),
      "false",
    );

    const probe = STATE_CATALOG.find((state) => state.id === "glass-hover-on");
    await applyStateStep(page, probe.restore[0]);
    assert.equal(await page.locator(".shell [data-glass-mounted]:hover").count(), 0);
    await applyStateStep(page, probe.steps[0]);
    assert.equal((await waitStateReady(page, probe.ready, 3000)).ok, true);
    await page.waitForSelector("#comparisonSummary[data-glass-frame-active]", { state: "attached" });
    await applyStateStep(page, probe.restore[0]);
    assert.equal((await waitStateReady(page, probe.ready, 150)).ok, false);
    await page.waitForFunction(() => !document.querySelector("[data-glass-frame-active]"));

    await page.locator("#skinToggle").click();
    const gallery = page.locator("#skinGrid");
    assert.equal(await gallery.locator(".skin-card").count(), 8);
    const previews = await gallery.locator('[data-skin-id="deepseek"] .skin-preview').evaluateAll((nodes) =>
      nodes.map((node) => {
        const scope = node.closest(".skin-preview-scope");
        const swatch = getComputedStyle(node);
        return {
          mode: scope.dataset.previewTheme,
          panelTint: node.style.getPropertyValue("--skin-preview-panel"),
          lensTint: node.style.getPropertyValue("--skin-preview-control"),
          accent: node.style.getPropertyValue("--skin-preview-accent"),
          fill: swatch.backgroundColor,
          edge: swatch.boxShadow,
          size: [node.offsetWidth, node.offsetHeight],
        };
      }),
    );
    assert.deepEqual(
      previews.map((preview) => preview.mode),
      ["light", "dark"],
    );
    for (const preview of previews) {
      const palette = Object.fromEntries(paletteDeclarations("deepseek", preview.mode));
      assert.equal(preview.panelTint, palette["--glass-tint"]);
      assert.equal(preview.lensTint, palette["--glass-control-tint"]);
      assert.equal(preview.accent, palette["--blue"]);
      assert.notEqual(preview.fill, "rgba(0, 0, 0, 0)");
      assert.match(preview.edge, /inset/);
      assert.ok(preview.size.every((v) => v > 0));
    }
    assert.notEqual(previews[0].fill, previews[1].fill);
    const tiles = await gallery
      .locator(".skin-card-previews")
      .evaluateAll((nodes) =>
        nodes.map((node) => [
          node.offsetWidth,
          node.offsetHeight,
          getComputedStyle(node, "::before").backgroundImage,
          getComputedStyle(node).backgroundImage,
        ]),
      );
    assert.equal(tiles.length, 8);
    for (const [width, height, day, night] of tiles) {
      assert.equal(width, height);
      assert.ok(width >= 160, "The expanded desktop picker should expose the scene details");
      assert.match(day, /-light\.webp/);
      assert.match(night, /-dark\.webp/);
    }
    for (const height of [540, 480]) {
      await page.setViewportSize({ width: 1440, height });
      const fits = await gallery.evaluate(
        (grid) =>
          grid.scrollHeight === grid.clientHeight &&
          grid.scrollWidth === grid.clientWidth &&
          [...grid.querySelectorAll(".skin-card-name")].every((name) => name.scrollWidth <= name.clientWidth),
      );
      assert.ok(fits, `The two rows and all brand names fit at ${height}px high`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await gallery.locator('[data-skin-id="grok"]').click();
    await page.waitForSelector('html[data-skin="grok"]');
    assert.equal((await readPalette()).tint, Object.fromEntries(paletteDeclarations("grok", "dark"))["--glass-tint"]);
    await page.locator("#resetSkinClassicButton").click();
    assert.equal((await readPalette()).skin, "classic");
    assert.equal((await readPalette()).tint, "");
    assert.equal((await readPalette()).controlTint, "");
    assert.match((await readPalette()).face, /linear-gradient/);
  } finally {
    appReady.resolve();
    await page.close();
  }
});

test("pixel probe detects a layered background dropping below the existing text threshold", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const [role] = ROLE_CATALOG.filter((role) => role.id === "panel.metric-label");
  const policy = JSON.parse(await readFile(new URL("../scripts/skin-palette/policy.json", import.meta.url), "utf8"));
  const ratios = [];
  for (const layerOpacity of [0, 0.48]) {
    await page.setContent(`
      <style>
        body { background: #fff; }
        article { width: 280px; display: grid; padding: 20px; background: rgb(0 0 0 / ${layerOpacity}); }
        span { color: #333; font: 16px/1.5 sans-serif; }
      </style>
      <article class="metric"><span>Total tokens</span></article>
    `);
    const { records } = await measureBrowserRoles({
      page,
      candidate: null,
      mode: "light",
      stateId: "dashboard-default",
      roleCatalog: [role],
      policy,
    });
    ratios.push(records[0]);
  }
  assert.equal(ratios[0].result, "pass");
  assert.equal(ratios[1].result, "fail");
  assert.equal(ratios[0].threshold, 4.5);
  assert.equal(ratios[1].threshold, 4.5);
  assert.ok(ratios[0].ratio > 4.5 && ratios[1].ratio < 4.5);
});
