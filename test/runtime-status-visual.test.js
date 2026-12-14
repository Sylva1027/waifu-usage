import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createUsageServer } from "../src/server.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { SKIN_PREFERENCE_KEY } from "../public/skins.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FRAMES = [
  ".toolbar",
  "#autoRefreshStatus",
  ".auto-refresh-heading",
  ".auto-refresh-well",
  ".auto-refresh-info",
  "#dateRangeButton",
  ".date-range-controls",
  ".range-controls",
];
const MATERIAL = [
  "background",
  "boxShadow",
  "border",
  "borderRadius",
  "padding",
  "gap",
  "fontFamily",
  "fontSize",
  "lineHeight",
  "fontWeight",
  "color",
];

async function geometry(page) {
  return page.evaluate(
    ({ frames, material }) =>
      Object.fromEntries(
        frames.map((selector) => {
          const el = document.querySelector(selector),
            rect = el.getBoundingClientRect(),
            css = getComputedStyle(el);
          return [
            selector,
            {
              box: {
                x: rect.x + window.scrollX,
                y: rect.y + window.scrollY,
                width: rect.width,
                height: rect.height,
              },
              style: Object.fromEntries(material.map((prop) => [prop, css[prop]])),
            },
          ];
        }),
      ),
    { frames: FRAMES, material: MATERIAL },
  );
}

function compare(before, after, label) {
  let maxDelta = 0;
  for (const selector of FRAMES) {
    for (const dimension of ["x", "y", "width", "height"]) {
      const delta = Math.abs(before[selector].box[dimension] - after[selector].box[dimension]);
      maxDelta = Math.max(maxDelta, delta);
      assert.ok(delta <= 1, `${label} ${selector} ${dimension}: ${delta}px`);
    }
    assert.deepEqual(after[selector].style, before[selector].style, `${label} ${selector} material/type`);
  }
  return maxDelta;
}

async function runtimeDOM(page) {
  return page.evaluate(() => {
    const status = document.querySelector("#runtimeStatusText");
    const button = document.querySelector("#manualRefreshButton");
    const box = button.getBoundingClientRect();
    return {
      text: status.textContent,
      title: status.title,
      statusHidden: status.hidden,
      last: document.querySelector("#lastSuccessfulCheck").textContent,
      busy: button.getAttribute("aria-busy") === "true",
      buttonPosition: { x: box.x, y: box.y },
      rotorActive: button.querySelector(".manual-refresh-rotor").getAnimations().length > 0,
      error: document.querySelector("#autoRefreshError").textContent,
      errorHidden: document.querySelector("#autoRefreshError").hidden,
      pressed: document.querySelector("#autoRefreshToggle").getAttribute("aria-pressed"),
    };
  });
}

test("runtime status preserves real dashboard frames, live feedback and keyboard interactions", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    t.skip("No local browser runtime");
    return;
  }
  const evidence = process.env.RUNTIME_STATUS_EVIDENCE_DIR;
  const baselineDir = process.env.RUNTIME_STATUS_BASELINE_DIR;
  const fixture = await createPaletteFixture();
  const server = createUsageServer({ ...createPaletteServerOptions(fixture), executorIdleTimeoutMs: 60_000 });
  let browser;
  t.after(async () => {
    await browser?.close();
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  const snapshots = [];
  if (evidence) await mkdir(evidence, { recursive: true });
  const files = [
    "public/index.html",
    "public/styles.css",
    "public/app.js",
    "public/app-state.js",
    "public/i18n.js",
    "src/server.js",
    "src/usage-executor.js",
    "scripts/skin-palette/roles.mjs",
    "scripts/skin-palette/browser-measure.mjs",
  ];
  const hashes = await Promise.all(
    files.map(async (file) => ({
      file,
      sha256: createHash("sha256")
        .update(await readFile(path.join(ROOT, file)))
        .digest("hex"),
    })),
  );
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const capture = async (page, key) => {
    if (!evidence) return;
    await page.screenshot({ path: path.join(evidence, `${key}.png`) });
    await page.locator(".toolbar").screenshot({ path: path.join(evidence, `${key}-toolbar.png`) });
  };
  const session = async (viewport, locale, theme, skin, before = false) => {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      timezoneId: "Asia/Shanghai",
      // The ambient browser suite exercises ChatGPT's WebGL animation separately.
      reducedMotion: skin === "chatgpt" ? "reduce" : "no-preference",
    });
    await context.addInitScript(
      ({ locale, theme, skin, skinKey }) => {
        localStorage.setItem("codexUsageLocale", locale);
        localStorage.setItem("codexUsageTheme", theme);
        localStorage.setItem("codexUsageAutoRefresh", "off");
        localStorage.setItem(skinKey, JSON.stringify({ version: 1, skinId: skin, showCharacters: true, opacity: 0.5 }));
        window.__visualActivity = [];
        const NativeEventSource = window.EventSource;
        window.EventSource = class extends NativeEventSource {
          constructor(url, options) {
            super(url, options);
            this.addEventListener("activity-state", (event) =>
              window.__visualActivity.push({ url: String(url), snapshot: JSON.parse(event.data) }),
            );
          }
        };
      },
      { locale, theme, skin, skinKey: SKIN_PREFERENCE_KEY },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (before)
      await page.route("**/*", async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        const file = pathname === "/" ? "index.html" : pathname.slice(1);
        if (!file.includes("/") && /\.(html|css|js)$/.test(file)) {
          const contentType = file.endsWith(".html")
            ? "text/html"
            : file.endsWith(".css")
              ? "text/css"
              : "text/javascript";
          return route.fulfill({ body: await readFile(path.join(baselineDir, "public", file)), contentType });
        }
        return route.continue();
      });
    await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === "/api/usage" && response.ok()),
      page.goto(url, { waitUntil: "domcontentloaded" }),
    ]);
    await page.waitForFunction(async () => {
      const { state } = await import("/app-state.js");
      return state.metadata && !state.runtimeTasks?.length;
    });
    assert.equal(await page.locator("html").getAttribute("data-skin"), skin);
    await page.locator('#presetButtons button[data-preset="all"]').click();
    await page.waitForFunction(() => Number.parseFloat(document.querySelector("#totalTokens")?.textContent) > 0);
    await page.waitForFunction(async () => !(await import("/app-state.js")).state.runtimeTasks?.length);
    await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors };
  };

  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
    { width: 960, height: 1080 },
  ]) {
    for (const locale of ["zh-CN", "en-US"])
      for (const theme of ["light", "dark"])
        for (const skin of ["classic", "chatgpt"]) {
          await t.test(`${viewport.width} ${locale} ${theme} ${skin}`, async () => {
            const key = `${viewport.width}x${viewport.height}-${locale}-${theme}-${skin}`;
            let before;
            if (baselineDir) {
              const baseline = await session(viewport, locale, theme, skin, true);
              try {
                before = await geometry(baseline.page);
                await capture(baseline.page, `${key}-before`);
                assert.deepEqual(baseline.errors, []);
              } finally {
                await baseline.context.close();
              }
            }
            const current = await session(viewport, locale, theme, skin);
            const { page } = current;
            try {
              const normal = await geometry(page);
              const record = {
                key,
                viewport,
                locale,
                theme,
                skin,
                before,
                normal,
                states: [],
                maxDelta: before ? compare(before, normal, key) : 0,
              };
              snapshots.push(record);
              assert.equal(
                await page.locator("#autoRefreshToggle").textContent(),
                locale === "en-US" ? "Auto Refresh" : "自动刷新",
              );
              assert.match((await runtimeDOM(page)).text, locale === "en-US" ? /paused/i : /已暂停/);
              await capture(page, `${key}-after`);
              if (viewport.width === 960) await page.emulateMedia({ reducedMotion: "reduce" });
              const checked = async (label) => {
                const measured = await geometry(page);
                record.maxDelta = Math.max(record.maxDelta, compare(normal, measured, `${key} ${label}`));
                record.states.push({ label, geometry: measured, dom: await runtimeDOM(page) });
              };
              // Gate the real HTTP response; every payload still comes from the isolated production service.
              const release = Promise.withResolvers(),
                arrived = Promise.withResolvers();
              let requestFinished = Promise.resolve();
              await page.route(
                "**/api/usage?**",
                (route) => {
                  requestFinished = (async () => {
                    const response = await route.fetch();
                    arrived.resolve();
                    await release.promise;
                    await route.fulfill({ response });
                  })();
                  return requestFinished;
                },
                { times: 1 },
              );
              try {
                await page.locator('#presetButtons button[data-preset="today"]').click();
                const immediate = await runtimeDOM(page);
                assert.equal(immediate.busy, true, "filter must register busy before its HTTP response");
                assert.ok(immediate.text.trim());
                assert.equal(immediate.rotorActive, skin !== "chatgpt" && viewport.width !== 960);
                await arrived.promise;
                await checked("busy-real-filter-response-held");
                if (viewport.width === 1920) await capture(page, `${key}-busy`);
              } finally {
                release.resolve();
                await requestFinished;
              }
              await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
              await checked("filter-finished");
              assert.match((await runtimeDOM(page)).text, locale === "en-US" ? /paused/i : /已暂停/);
              assert.equal((await runtimeDOM(page)).errorHidden, true);
              await page.waitForFunction(() => window.__visualActivity.length > 0);
              record.activity = await page.evaluate(() => window.__visualActivity);
              assert.ok(
                record.activity.some((event) => event.url.includes("watch=0")),
                "paused page observes real SSE passively",
              );

              await page.evaluate(() => {
                const status = document.querySelector("#runtimeStatusText");
                status.textContent = "正在计算统计… Calculating statistics… ".repeat(12);
                status.title = status.textContent;
              });
              await checked("long-status");
              const overflow = await page.locator("#runtimeStatusText").evaluate((node) => ({
                overflow: getComputedStyle(node).textOverflow,
                right: node.getBoundingClientRect().right,
                zoneLeft: document.querySelector(".auto-refresh-well").getBoundingClientRect().right,
                title: node.title,
              }));
              assert.equal(overflow.overflow, "ellipsis");
              assert.ok(overflow.right <= overflow.zoneLeft, "long status remains inside the recessed refresh well");
              assert.ok(overflow.title.length > 200);
              const buttonPosition = (await runtimeDOM(page)).buttonPosition;
              for (const text of locale === "en-US"
                ? ["Last: never", "Last: just now", "Last: 59 min ago", "Last: 23 h ago", "Last: >1 day"]
                : ["上次：尚无", "上次：刚刚", "上次：59分钟前", "上次：23小时前", "上次：大于1天"]) {
                await page.locator("#lastSuccessfulCheck").evaluate((node, text) => {
                  node.textContent = text;
                }, text);
                assert.deepEqual(
                  (await runtimeDOM(page)).buttonPosition,
                  buttonPosition,
                  "relative time never moves the refresh button",
                );
                await checked(`relative-time:${text}`);
              }

              if (viewport.width === 1920 && skin === "classic") {
                const toggle = page.locator("#autoRefreshToggle");
                assert.equal(await toggle.getAttribute("data-glass-control"), null);
                const toggleStyle = () =>
                  toggle.evaluate((node) => {
                    const css = getComputedStyle(node);
                    return {
                      background: css.backgroundColor,
                      image: css.backgroundImage,
                      refraction: css.backdropFilter,
                      decoration: css.textDecorationLine,
                    };
                  });
                const textOnly = { background: "rgba(0, 0, 0, 0)", image: "none", refraction: "none" };
                await toggle.focus();
                await page.keyboard.press("Enter");
                await page.waitForFunction(
                  () => document.querySelector("#autoRefreshToggle").getAttribute("aria-pressed") === "true",
                );
                await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
                assert.deepEqual(await toggleStyle(), { ...textOnly, decoration: "underline" });
                await checked("ready-enabled");
                await page.keyboard.press("Space");
                await page.waitForFunction(
                  () => document.querySelector("#autoRefreshToggle").getAttribute("aria-pressed") === "false",
                );
                await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
                assert.deepEqual(await toggleStyle(), { ...textOnly, decoration: "underline" });
                const pause = await toggle.evaluate((node) => {
                  const indicator = getComputedStyle(node, "::before");
                  return [indicator.borderLeftWidth, indicator.borderRightWidth];
                });
                assert.deepEqual(pause, ["2px", "2px"]);
                await page.locator("#achievementNotice").waitFor({ state: "visible" });
                await page.keyboard.press("Shift+Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "achievementNotice");
                await page.keyboard.press("Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "autoRefreshToggle");
                await page.keyboard.press("Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "manualRefreshButton");
                const actions = await page
                  .locator(".topbar-actions button:enabled")
                  .evaluateAll((buttons) => buttons.map((btn) => btn.id));
                for (const id of [...actions, "comparisonSummary"]) {
                  await page.keyboard.press("Tab");
                  assert.equal(await page.evaluate(() => document.activeElement.id), id);
                }
                await page.keyboard.press("Tab");
                assert.equal(
                  await page.evaluate(() => document.activeElement.closest("#timelineModes") !== null),
                  true,
                );
                await page.keyboard.press("Shift+Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "comparisonSummary");
                for (const id of [...actions.reverse(), "manualRefreshButton"]) {
                  await page.keyboard.press("Shift+Tab");
                  assert.equal(await page.evaluate(() => document.activeElement.id), id);
                }
                await page.keyboard.press("Shift+Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "autoRefreshToggle");
                await page.keyboard.press("Shift+Tab");
                assert.equal(await page.evaluate(() => document.activeElement.id), "achievementNotice");
                await page.locator("#recentMenuButton").focus();
                await page.keyboard.press("ArrowDown");
                assert.equal(await page.locator("#recentRangeMenu").isVisible(), true);
                await page.keyboard.press("Escape");
                assert.equal(await page.locator("#recentRangeMenu").isVisible(), false);
                assert.equal(await page.evaluate(() => document.activeElement.id), "recentMenuButton");

                await current.context.setOffline(true);
                await page.locator('#presetButtons button[data-preset="all"]').click();
                await page.locator("#autoRefreshError.is-error").waitFor({ state: "visible" });
                // Focus navigation can scroll the viewport while the dashboard geometry stays fixed.
                const errorScrollY = await page.evaluate(() => {
                  window.scrollTo({ top: 40, behavior: "instant" });
                  return window.scrollY;
                });
                assert.equal(errorScrollY, 40);
                await checked("real-network-error");
                await capture(page, `${key}-error`);
                await page.locator("#autoRefreshError").focus();
                await page.keyboard.press("Enter");
                await checked("error-details-open");
                await capture(page, `${key}-error-details`);
                assert.equal(await page.evaluate(() => document.activeElement.id), "autoRefreshErrorText");
                await page.locator("#autoRefreshErrorBack").click();
                assert.equal(await page.evaluate(() => document.activeElement.id), "autoRefreshError");
                await current.context.setOffline(false);
                await page.locator('#presetButtons button[data-preset="today"]').click();
                await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
                assert.equal(await page.locator("#autoRefreshError").isVisible(), false);
                await checked("recovered");
              }
              assert.deepEqual(current.errors, []);
            } finally {
              await current.context.close();
            }
          });
        }
  }
  if (evidence) {
    await writeFile(path.join(evidence, "measurements.json"), `${JSON.stringify(snapshots, null, 2)}\n`);
    await writeFile(path.join(evidence, "source-hashes.json"), `${JSON.stringify(hashes, null, 2)}\n`);
  }
});
