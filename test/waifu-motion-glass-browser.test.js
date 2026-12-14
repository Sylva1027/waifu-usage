import assert from "node:assert/strict";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer as createLiteServer } from "../src/server-lite.js";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import {
  createPaletteFixture,
  createPaletteServerOptions,
  fillPaletteDashboard as fillDashboard,
  prepareFrozenPaletteDashboard,
  reuseFrozenPaletteSnapshot,
} from "../test-support/skin-palette-fixture.mjs";
import { TREND_AS_OF, TREND_HISTORY, TREND_TOTAL } from "../test-support/trend-history-fixture.js";

const desktop = { width: 1440, height: 900 };
const active = "[data-glass-frame-active]";
const optics = "[data-glass-optical]";
const ready = "#timelineModes[data-motion-ready]";
const garment =
  '[data-glass-optical="skinToggle"][style*="mg-frame-"], #skinToggle[data-glass-optical-control][style*="mg-frame-"]';
const filters = "[data-glass-filters]";
const topbarIds = ["achievementToggle", "languageToggle", "shareToggle", "skinToggle", "themeToggle"];
const skins = ["classic", "chatgpt", "claude", "deepseek", "gemini", "glm", "grok", "kimi", "qwen"];

test("today trend history keeps the desktop layout, axis and keyboard point through baseline switches", async (t) => {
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
  const dashboard = await prepareFrozenPaletteDashboard(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });

  for (const { width, skin, theme, locale } of [
    { width: 1440, skin: "gemini", theme: "dark", locale: "zh-CN" },
    { width: 1000, skin: "classic", theme: "light", locale: "en-US" },
  ]) {
    await t.test(`${width}px ${skin} ${theme} ${locale}`, async () => {
      const page = await mountPage(browser, dashboard, { skin, theme, reduced: theme === "light" });
      try {
        await page.setViewportSize({ width, height: 900 });
        if (process.env.TREND_SCREENSHOT_DIR) await fillDashboard(page);
        await page.evaluate(
          async ({ locale, asOf, trendHistory, total }) => {
            const { setLocale } = await import("/locale.js");
            const { buildOverviewTrend } = await import("/overview-trend-data.js");
            const { createOverviewTrend } = await import("/overview-trend.js");
            setLocale(locale, { persist: false });
            const trigger = document.createElement("button");
            trigger.id = "historyTestTrigger";
            trigger.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;overflow:hidden";
            trigger.innerHTML = "<span data-overview-trend-plot></span>";
            document.body.prepend(trigger);
            const changes = [];
            const controller = createOverviewTrend(trigger, {
              onOpenChange: (open) => changes.push(open),
              onRetryHistory: () => changes.push("retry"),
            });
            const start = "2026-12-03T00:00:00.000Z";
            const end = "2026-12-03T23:59:59.999Z";
            const atEight = Date.parse("2026-12-03T08:00:00.000Z");
            const summary = {
              range: { preset: "today", start, end, asOf, bucket: "hour", timeZone: "UTC" },
              totals: { total },
              eventCount: 2,
              timeline: [
                { slotStartMs: Date.parse(start), slotEndExclusiveMs: atEight, total: { total: 300_000_000 } },
                {
                  slotStartMs: atEight,
                  slotEndExclusiveMs: Date.parse(asOf) + 1,
                  total: { total: total - 300_000_000 },
                },
              ],
              comparison: {
                previousRange: { start: "2026-12-02T00:00:00.000Z", end: "2026-12-02T23:59:59.999Z" },
                previousTotals: { total: 600_000_000 },
                averageBaselineTotal: 300_000_000,
                averageDelta: total - 300_000_000,
              },
              trendHistory,
            };
            const render = (status = "ready", scope = "all", days = trendHistory.days, previousTotal = 600_000_000) => {
              controller.render({
                ...buildOverviewTrend(
                  {
                    ...summary,
                    comparison: { ...summary.comparison, previousTotals: { total: previousTotal } },
                    trendHistory: { ...trendHistory, days },
                  },
                  null,
                  locale,
                ),
                trendHistoryEnabled: true,
                trendHistoryStatus: status,
                trendScopeKey: scope,
              });
            };
            const renderEmpty = () =>
              render(
                "ready",
                "filtered",
                trendHistory.days.map(({ day }) => ({
                  day,
                  atCutoff: null,
                  dayTotal: null,
                  evidence: "unknown",
                })),
              );
            window.trendDialogTest = { changes, render, renderEmpty };
            render();
          },
          { locale, asOf: TREND_AS_OF, trendHistory: TREND_HISTORY, total: TREND_TOTAL },
        );

        const trigger = page.locator("#historyTestTrigger");
        const dialog = page.locator('dialog[aria-labelledby^="overviewTrendDialog"][open]');
        const plot = dialog.locator("[data-overview-trend-dialog-plot]");
        const yesterday = dialog.locator('[data-overview-trend-baseline="yesterday"]');
        const sevenDay = dialog.locator('[data-overview-trend-baseline="sevenDay"]');
        const histogram = dialog.locator("[data-overview-trend-history-plot]");
        const count = dialog.locator("[data-overview-trend-history-count]");
        const rank = dialog.locator(".overview-trend-history-rank");
        const speed = dialog.locator("[data-overview-trend-summary-speed]");
        const selected = plot.locator("[data-selected-index]");
        const baselineMarker = histogram.locator('[data-overview-trend-history-marker="baseline"]');
        const totalLine = plot.locator(".overview-trend-total-line");
        const baselineLine = plot.locator(".overview-trend-baseline-line");

        await trigger.press("Enter");
        assert.ok(await rank.isVisible());
        assert.equal(await rank.evaluate((element) => element.tabIndex), -1);
        const rim = await rank.evaluate((element) => {
          const probe = document.createElement("span");
          probe.hidden = true;
          probe.style.color = "color-mix(in srgb, var(--overview-trend-accent) 45%, transparent)";
          element.append(probe);
          const css = getComputedStyle(element);
          const paint = {
            width: css.borderTopWidth,
            actual: css.borderTopColor,
            expected: getComputedStyle(probe).color,
          };
          probe.remove();
          return paint;
        });
        assert.equal(rim.width, "1px");
        assert.equal(rim.actual, rim.expected);
        assert.equal(await yesterday.getAttribute("aria-checked"), "true");
        assert.equal(await speed.textContent(), "+40.89%");
        assert.equal(await dialog.locator("[data-overview-trend-history-percentile]").textContent(), "P90");
        assert.equal(await count.getAttribute("data-higher-count"), "27");
        assert.equal(await count.getAttribute("data-sample-count"), "30");
        assert.equal(await baselineMarker.getAttribute("data-value"), "339890000");
        const bins = histogram.locator("[data-overview-trend-history-bin]");
        assert.deepEqual(
          await bins.evaluateAll((bars) => bars.map((bar) => Number(bar.dataset.count))),
          [1, 4, 7, 10, 6, 1, 1],
        );
        await plot.press("Home");
        assert.equal(
          await dialog
            .locator(".overview-trend-tooltip.is-visible .overview-trend-comparison > :first-child")
            .textContent(),
          "(+32.40%)",
        );
        const index = await selected.getAttribute("data-selected-index");
        const totalPath = await totalLine.getAttribute("d");
        const baselinePath = await baselineLine.getAttribute("d");
        const axis = await histogram.getAttribute("data-axis-max");
        const geometry = () =>
          dialog.evaluate((node) => {
            const box = (element) => element.getBoundingClientRect().toJSON();
            return [...node.querySelectorAll(".overview-trend-reading, .overview-trend-figure")].map(box);
          });
        const initialGeometry = await geometry();
        if (process.env.TREND_SCREENSHOT_DIR) {
          await dialog.screenshot({
            path: `${process.env.TREND_SCREENSHOT_DIR}/${width}-yesterday.png`,
            animations: "disabled",
          });
        }

        await yesterday.press("ArrowRight");
        assert.equal(await sevenDay.getAttribute("aria-checked"), "true");
        assert.ok(await sevenDay.evaluate((node) => node === document.activeElement));
        assert.equal(await selected.getAttribute("data-selected-index"), index);
        assert.equal(await speed.textContent(), "+27.22%");
        assert.equal(await baselineMarker.getAttribute("data-value"), "376420000");
        assert.equal(await histogram.getAttribute("data-axis-max"), axis);
        assert.equal(await totalLine.getAttribute("d"), totalPath);
        assert.notEqual(await baselineLine.getAttribute("d"), baselinePath);
        assert.deepEqual(await geometry(), initialGeometry);
        assert.equal(
          await page.evaluate(() => document.querySelector("dialog[open]").scrollWidth),
          await page.evaluate(() => document.querySelector("dialog[open]").clientWidth),
        );
        if (process.env.TREND_SCREENSHOT_DIR) {
          await plot.press("End");
          await sevenDay.click();
          await dialog.screenshot({
            path: `${process.env.TREND_SCREENSHOT_DIR}/${width}-seven-day.png`,
            animations: "disabled",
          });
          await page.screenshot({
            path: `${process.env.TREND_SCREENSHOT_DIR}/${width}-seven-day-full.png`,
            animations: "disabled",
          });
          await plot.press("Home");
          await sevenDay.focus();
          console.log(
            `${width}px ${locale} cards / plot`,
            initialGeometry.map(({ x, y, width, height }) => [x, y, width, height]),
          );
        }

        await page.evaluate(() => window.trendDialogTest.render());
        assert.ok(await sevenDay.evaluate((node) => node === document.activeElement));
        assert.equal(await selected.getAttribute("data-selected-index"), index);
        await rank.click();
        assert.equal(await dialog.locator("[data-overview-trend-history] details").count(), 0);
        assert.equal(await rank.locator(":scope > *").count(), 2);

        await page.evaluate(() => window.trendDialogTest.render("loading", "filtered"));
        assert.ok(await histogram.isHidden());
        assert.equal(await sevenDay.getAttribute("aria-disabled"), "true");
        assert.notEqual(await selected.getAttribute("data-selected-index"), index);
        assert.equal(await speed.textContent(), "+59.62%");
        await page.evaluate(() => window.trendDialogTest.render("error", "filtered"));
        await dialog.locator("[data-overview-trend-history-retry]").click();
        await page.evaluate(() => window.trendDialogTest.renderEmpty());
        assert.equal(await speed.textContent(), "—");
        assert.equal(await baselineLine.count(), 0);
        assert.equal(await dialog.locator("[data-overview-trend-history-percentile]").textContent(), "");
        await page.evaluate(() => window.trendDialogTest.render("loading", "filtered", undefined, 1_000));
        assert.equal(await speed.textContent(), "+95,773,900.00%");
        assert.ok(await speed.evaluate((node) => node.scrollWidth <= node.clientWidth));
        await page.evaluate(() => window.trendDialogTest.render("ready", "filtered"));
        assert.equal(await yesterday.getAttribute("aria-checked"), "true");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => window.trendDialogTest.changes.length === 3);
        assert.deepEqual(await page.evaluate(() => window.trendDialogTest.changes), [true, "retry", false]);
        assert.ok(await trigger.evaluate((node) => node === document.activeElement));
      } finally {
        await page.close();
      }
    });
  }
});

async function mountPage(
  browser,
  { url, snapshotId },
  { skin = "classic", theme = "light", fallback = false, reduced = false, deviceScaleFactor = 1 } = {},
) {
  const page = await browser.newPage({
    viewport: desktop,
    reducedMotion: reduced ? "reduce" : "no-preference",
    deviceScaleFactor,
  });
  await reuseFrozenPaletteSnapshot(page, snapshotId);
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

async function assertLiveRim(page, target, source, rimSelector) {
  const { x, y, width, height } = await target.boundingBox();
  const region = (top, bottom) => [
    (x + 0.2 * width) / desktop.width,
    (y + top * height) / desktop.height,
    (x + 0.8 * width) / desktop.width,
    (y + bottom * height) / desktop.height,
  ];
  const regions = { face: region(0.35, 0.65), top: region(0.04, 0.23), bottom: region(0.77, 0.96) };
  async function capture(color) {
    await source.evaluate((node, value) => node.style.setProperty("--surround", value), color);
    // A full viewport capture keeps the surroundings that supply the reflection.
    return page.screenshot();
  }
  const changes = await changedPixels(page, await capture("#ff2020"), await capture("#00faff"), regions);
  const off = await page.addStyleTag({ content: `${rimSelector} { content: none !important; }` });
  const neutral = await changedPixels(page, await capture("#ff2020"), await capture("#00faff"), regions);
  await off.evaluate((node) => node.remove());
  assert.equal(changes.face, 0);
  assert.ok(
    Math.max(changes.top - neutral.top, changes.bottom - neutral.bottom) > 0.05,
    JSON.stringify({ rimSelector, changes, neutral }),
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
  await target.and(page.locator("[data-glass-mounted]")).waitFor({ state: "attached" });
  const direct = await target.evaluate((node) => node.matches("[data-glass-optical-control]"));
  const layerId = await target.getAttribute("data-glass-mounted");
  const optical = layerId ? page.locator(`#${layerId}`) : direct ? target : target.locator(`:scope > ${optics}`);
  await page.waitForFunction(
    (layer) => getComputedStyle(layer).backdropFilter.includes("#mg-frame-"),
    await optical.elementHandle(),
  );
  await page.waitForFunction((selector) => !document.querySelector(selector), active);
  const id = await optical.evaluate((layer) => getComputedStyle(layer).backdropFilter.match(/#(mg-frame-[\w-]+)/)?.[1]);
  assert.ok(id);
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
  const dashboard = await prepareFrozenPaletteDashboard(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });

  for (const [theme, group, selector] of [
    ["light", "#presetButtons", '[data-preset="week"]'],
    ["dark", "#timelineModes", '[data-timeline-mode="model"]'],
  ]) {
    await t.test(`${theme} ${group} reflects live color at the selected rim`, async () => {
      const page = await mountPage(browser, dashboard, { theme });
      try {
        await fillDashboard(page);
        await page.addStyleTag({
          content: `${group}::before {
            content: ""; position: absolute; inset: -85px; pointer-events: none;
            background: linear-gradient(to bottom, var(--surround) calc(50% - 19px),
              #aaa calc(50% - 19px) calc(50% + 19px), var(--surround) calc(50% + 19px));
          }`,
        });
        const rail = page.locator(group);
        const target = rail.locator(selector);
        await rail.and(page.locator("[data-motion-ready]")).waitFor({ state: "attached" });
        if (group === "#presetButtons") {
          await rail.locator("#quotaFiveHours:enabled").press("Enter");
          assert.equal(
            await rail.locator("[data-quota-mode].active").evaluate((node) => getComputedStyle(node).textShadow),
            "none",
          );
        }
        await target.press("Enter");
        await target.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          (node) => {
            const lens = node.parentElement.querySelector("[data-motion-indicator]");
            return node.classList.contains("active") && lens.style.transform === `translateX(${node.offsetLeft}px)`;
          },
          await target.elementHandle(),
        );
        assert.equal(await target.evaluate((node) => getComputedStyle(node).textShadow), "none");

        await assertLiveRim(page, target, rail, `${group} > [data-motion-indicator]::after`);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await rail.and(page.locator("[data-motion-ready]")).waitFor({ state: "detached" });
        await assertLiveRim(page, target, rail, `${group} > .active::after`);
      } finally {
        await page.close();
      }
    });
  }

  await t.test("calendar and share buttons reflect their local backdrop", async () => {
    const page = await mountPage(browser, dashboard);
    try {
      await fillDashboard(page);
      await page.locator("#dateRangeButton").click();
      await page.locator("#dateRangePicker .date-picker-day:enabled").first().click();
      await page.locator("#dateRangePicker .date-picker-clear:enabled").waitFor();

      async function checkLocalRim(selector) {
        const target = page.locator(selector);
        await target.scrollIntoViewIfNeeded();
        const texture = await target.evaluateHandle((node) => {
          const host = node.parentElement;
          host.style.position = "relative";
          const { offsetTop, offsetHeight } = node;
          const texture = document.createElement("div");
          texture.style.cssText = `position:absolute;left:0;right:0;top:${offsetTop - 60}px;
            height:${offsetHeight + 120}px;pointer-events:none;
            background:linear-gradient(var(--surround) 59px,#aaa 59px ${61 + offsetHeight}px,
              var(--surround) ${61 + offsetHeight}px)`;
          node.before(texture);
          return texture;
        });
        await assertLiveRim(page, target, texture, `${selector}::after`);
        await texture.evaluate((node) => node.remove());
      }

      await checkLocalRim("#dateRangePicker .date-picker-clear");
      await page.keyboard.press("Escape");
      await page.locator("#shareToggle").click();
      await page.locator("#shareLayout").click();
      await checkLocalRim('#shareLayoutMenu [aria-selected="true"]');
    } finally {
      await page.close();
    }
  });

  await t.test("crossing a title button leaves sibling frames and their lettering stable", async () => {
    const page = await mountPage(browser, dashboard, { skin: "gemini", theme: "dark", deviceScaleFactor: 1.5 });
    try {
      await page.locator(garment).waitFor({ state: "attached" });
      await page.locator("#rangeLabel[title]").waitFor({ state: "attached" });
      // A fixed-size tile keeps the sampled texture independent of the height of the dashboard.
      await page.addStyleTag({
        content: `
        .shell {
          background: repeating-linear-gradient(55deg, #2b202c, #332733 10px, #2b202c 20px);
          background-size: 64px 64px;
        }
        #runtimeStatusText, #lastSuccessfulCheck, .manual-refresh-icon { visibility: hidden; }
        #achievementNotice, .achievement-notice-effect { display: none; }
      `,
      });
      const header = page.locator(".topbar");
      const toolbar = await page.locator(".toolbar").boundingBox();
      const button = await page.locator("#skinToggle").boundingBox();
      await page.locator("#autoRefreshStatus").hover({ position: { x: 5, y: 20 } });
      const before = await header.screenshot();
      const hideButtons = await page.addStyleTag({ content: ".topbar-actions { visibility: hidden; }" });
      const withoutButtons = await header.screenshot();
      const edge = { bottom: [0.72, 0.94, 0.98, 0.99] };
      assert.equal((await changedPixels(page, before, withoutButtons, edge)).bottom, 0);
      await hideButtons.evaluate((node) => node.remove());

      await page.mouse.move(button.x + 2, button.y + button.height / 2);
      await page.locator(`#skinToggle${active}`).waitFor({ state: "attached" });
      const baseline = await page.screenshot({ clip: toolbar });
      for (let i = 0; i < 8; i++) {
        await page.mouse.move(button.x + (i % 2 ? 2 : -2), button.y + button.height / 2);
        assert.ok(
          baseline.equals(await page.screenshot({ clip: toolbar })),
          "Title button hover repainted the toolbar",
        );
      }
    } finally {
      await page.close();
    }
  });

  await t.test("timeline buttons and panel edges leave the Gemini trend and range controls intact", async () => {
    const page = await mountPage(browser, dashboard, {
      skin: "gemini",
      theme: "dark",
      reduced: true,
      deviceScaleFactor: 1.5,
    });
    try {
      await page.setViewportSize({ width: 1440, height: 1200 });
      await fillDashboard(page);
      await page.locator('#gemini-ambient[data-ready="true"]').waitFor({ state: "attached" });
      // Keep the actual wallpaper at rest, with pointer optics enabled for the sweeps.
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.locator(ready).waitFor({ state: "attached" });
      await page.mouse.move(0, 0);
      await page.waitForFunction((selector) => !document.querySelector(selector), active);
      const chart = page.locator("#comparisonSummary .overview-trend-svg");
      const markup = await chart.evaluate((svg) => svg.outerHTML);
      const regions = await page.evaluate(() =>
        Object.fromEntries(
          [".range-controls", ".date-range-controls", "#comparisonSummary"].map((selector) => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return [selector, [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight]];
          }),
        ),
      );
      // The preset indicator has just been re-enabled. Compare settled frames.
      await page.waitForFunction(async () => {
        const indicator = document.querySelector("#presetButtons [data-motion-indicator]");
        if (!indicator) return false;
        const frame = () => {
          const { x, y, width, height } = indicator.getBoundingClientRect();
          return [x, y, width, height, indicator.style.cssText].join();
        };
        const initial = frame();
        for (let i = 0; i < 5; i++) {
          await new Promise(requestAnimationFrame);
          if (!indicator.isConnected || frame() !== initial) return false;
        }
        return Number(getComputedStyle(indicator).getPropertyValue("--lens-speed")) === 0;
      });
      // The indicator can be at rest while its text and rim finish their CSS
      // transitions after the media change. Take the reference after both.
      await page.locator(".range-controls").evaluate(async (rail) => {
        const transitions = rail
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getComputedTiming().endTime < Infinity);
        await Promise.allSettled(transitions.map((animation) => animation.finished));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const before = await page.screenshot();
      const targets = page.locator(
        "#timelineModes button, .overview-trends .metric, .main-grid .panel, .period-comparison-panel",
      );
      for (const target of await targets.all()) {
        const box = await target.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y - 2);
        await page.mouse.move(box.x + box.width / 2, box.y + 3);
        const opticId = await page.locator(active).getAttribute("data-glass-mounted");
        assert.ok(
          await page.locator(`[data-glass-plane] > #${opticId}`).count(),
          "hover must reach the background optics",
        );
        assert.equal(await chart.evaluate((svg) => svg.outerHTML), markup);
        const changes = await changedPixels(page, before, await page.screenshot(), regions);
        assert.ok(
          Object.values(changes).every((fraction) => fraction === 0),
          JSON.stringify(changes),
        );
      }
    } finally {
      await page.close();
    }
  });

  await t.test("inactive peers, trend redraw and a large lower panel", async () => {
    const page = await mountPage(browser, dashboard);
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
      // The compact toolbar has round shoulders. Sample just inside the silhouette.
      await checkPixels(page, page.locator("#skinToggle"), {
        ...face,
        ...sides,
        topLeft: [0.05, 0.05, 0.2, 0.2],
        topRight: [0.8, 0.05, 0.95, 0.2],
        bottomLeft: [0.05, 0.8, 0.2, 0.95],
        bottomRight: [0.8, 0.8, 0.95, 0.95],
      });
      assert.equal(await page.locator(active).count(), 0);
      await page.locator("#opticalTexture").evaluate((node) => {
        node.style.backgroundPosition = "5px 6px";
      });
      const moved = await checkPixels(page, a, regions);
      assert.ok((await changedPixels(page, before, moved, face)).face > 0.1);
      await checkPixels(page, b, regions);

      const first = await readOptics(page, a);
      const peer = await readOptics(page, b);
      const displacement = await first.displacement.elementHandle();
      await a.hover();
      await page.waitForFunction(({ node, rest }) => Number(node.getAttribute("scale")) > Number(rest) * 1.15, {
        node: displacement,
        rest: first.scale,
      });
      await page.mouse.down();
      await page.waitForFunction(({ node, rest }) => Number(node.getAttribute("scale")) > Number(rest) * 1.3, {
        node: displacement,
        rest: first.scale,
      });
      assert.equal(await peer.displacement.getAttribute("scale"), peer.scale);
      await page.mouse.up();
      await b.hover();
      assert.notEqual(await b.getAttribute("data-glass-frame-active"), null);
      assert.equal(await first.displacement.getAttribute("scale"), first.scale);
      assert.equal(await page.locator(active).count(), 1);

      const trend = page.locator("#comparisonSummary");
      await checkPixels(page, page.locator(".chart-panel"), regions);
      await checkPixels(page, page.locator("#detailPanel"), { ...face, ...sides });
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
      assert.equal(await page.locator(".panel[data-glass-mounted]").count(), 4);
      assert.equal(await page.locator(filters).count(), 1);
    } finally {
      await page.close();
    }
  });

  await t.test("actual custom and stacked native windows sample the backdrop without a shell press", async () => {
    const page = await mountPage(browser, dashboard);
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
      await page.locator("#pricingModelList [data-pricing-model]").first().click();
      const native = page.locator("#modelPricingDialog[open]");
      await native.evaluate(async (node) => {
        await Promise.all(node.getAnimations().map((animation) => animation.finished));
      });
      // The nested editor samples the pricing window. Guarantee detail at
      // every corner regardless of the first provider's row count or rates.
      await page.addStyleTag({
        content: `
        #pricingDialog .pricing-dialog::after {
          content: "";
          position: absolute;
          inset: 0;
          background: repeating-conic-gradient(#09172c 0 25%, #ffb659 0 50%) 0 0 / 18px 18px;
          pointer-events: none;
          z-index: 5;
        }`,
      });
      await checkPixels(page, native, { ...face, ...sides, ...corners });
      await page.keyboard.press("Escape");
      await native.waitFor({ state: "hidden" });
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("#modelPricingDialog > [data-glass-optical]")).backdropFilter ===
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
        const page = await mountPage(browser, dashboard, { skin, theme });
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
          assert.notEqual(await metric.getAttribute("data-glass-frame-active"), null);
          assert.equal(await page.locator(filters).count(), 1);
        } finally {
          await page.close();
        }
      }
    }
  });

  await t.test("keyboard slide, reduced motion, capability fallback and page restoration", async () => {
    const page = await mountPage(browser, dashboard, { reduced: true });
    const fallback = await mountPage(browser, dashboard, { fallback: true });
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
      await page.locator("#manualRefreshButton").click();
      await page.waitForFunction(
        (total) => document.querySelector("#totalTokens")?.title === total,
        String(lite.expected.totals.total),
      );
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
