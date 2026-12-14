import { traceShareArtwork } from "../test-support/share-render-trace.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SKIN_PREFERENCE_KEY, skinAssetUrl } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import {
  FIXTURE_TOTAL_TOKENS,
  createPaletteFixture,
  createPaletteServerOptions,
} from "../test-support/skin-palette-fixture.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function usageReady(page) {
  await page.evaluate(async () => await (await import("/app.js")).activeUsageLoadDone);
}

async function imageReady(page) {
  await page.waitForFunction(() => !document.querySelector("#saveShareImage").disabled);
  await page.locator("#shareImage").evaluate((image) => image.decode());
  const result = await page.evaluate(async () => {
    const digest = async (bytes) =>
      Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    const hash = async (url) => digest(await fetch(url).then((r) => r.arrayBuffer()));
    const image = document.querySelector("#shareImage");
    const svg = window.shareCardSvg;
    const markup = new DOMParser().parseFromString(svg, "image/svg+xml");
    const card = markup.querySelector(".p-card");
    const character = card.querySelector(".p-character");
    return {
      sha256: await hash(image.src),
      // An identical SVG can differ by a few rasterized pixels across Chromium draws.
      svgSha256: await digest(new TextEncoder().encode(svg)),
      dimensions: [image.naturalWidth, image.naturalHeight],
      theme: card.getAttribute("data-preview-theme"),
      palette: card.getAttribute("style"),
      glassDivider: card.style.getPropertyValue("--glass-divider"),
      title: card.querySelector(".p-heading").textContent,
      period: card.querySelector(".p-period")?.textContent ?? null,
      total: card.querySelector(".p-number").textContent,
      metrics: [...card.querySelectorAll(".p-label")].map((label) => label.textContent),
      fee: card.querySelector(".p-fee")?.textContent ?? null,
      artwork: character ? await hash(character.getAttribute("src")) : null,
      classic: card.classList.contains("classic-hybrid"),
      watermark: card.querySelector(".share-watermark")?.textContent,
      watermarkCount: card.querySelectorAll(".share-watermark").length,
    };
  });
  assert.equal(result.watermark, "waifu-usage");
  assert.equal(result.watermarkCount, 1);
  return result;
}

async function openShare(page) {
  await page.locator("#shareToggle").click();
  await page.locator("#shareDialog").waitFor({ state: "visible" });
  return imageReady(page);
}

async function closeShare(page) {
  await page.keyboard.press("Escape");
  await page.locator("#shareDialog").waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.id === "shareToggle");
}

async function checkPngLayout(page, layout) {
  const width = layout === "portrait" ? 1080 : 1440;
  await page.waitForFunction(
    (width) =>
      !document.querySelector("#saveShareImage").disabled &&
      document.querySelector("#shareImage").naturalWidth === width,
    width,
  );
  const { dividers, metricRatios, watermark } = await page.locator("#shareImage").evaluate(async (png, layout) => {
    // Compare the published PNG with an identical rendering in which only the header marks are hidden.
    const control = new Image();
    const style = ".v05 .p-hero-display::before,.s-heading::after,.s-chart-title::after{visibility:hidden}";
    const source = window.shareCardSvg.replace("</style>", `${style}</style>`);
    control.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await control.decode();
    const raster = (image) => {
      const context = new OffscreenCanvas(png.naturalWidth, png.naturalHeight).getContext("2d");
      context.drawImage(image, 0, 0);
      return context;
    };
    const actual = raster(png);
    const hidden = raster(control);
    const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-10000px;top:0";
    host.attachShadow({ mode: "closed" }).append(svg);
    document.body.append(host);
    const origin = svg.getBoundingClientRect();
    const dividers = [...svg.querySelectorAll(".p-hero-display,.s-heading,.s-chart-title")].map((heading) => {
      const bounds = heading.getBoundingClientRect();
      const panel = heading.closest("section").getBoundingClientRect();
      const divider = getComputedStyle(heading, layout === "portrait" ? "::before" : "::after");
      const left = Math.floor(bounds.left - origin.left + parseFloat(divider.left));
      const top = Math.floor(panel.top - origin.top);
      const width = Math.floor(parseFloat(divider.width));
      const height = Math.ceil(panel.height);
      const visible = actual.getImageData(left, top, width, height).data;
      const baseline = hidden.getImageData(left, top, width, height).data;
      const changed = (x, y) => {
        const i = (y * width + x) * 4;
        return [0, 1, 2].some((channel) => Math.abs(visible[i + channel] - baseline[i + channel]) >= 3);
      };
      // Locate the painted row in the raster. Font fallback can shift a centered card's panels.
      // Sample both gradient stops because their midpoint can blend into the panel.
      const stops = [Math.floor(width / 3), Math.floor((2 * width) / 3)];
      const rows = [];
      for (let y = 0; y < height; y++) {
        if (stops.some((x) => [-2, -1, 0, 1, 2].every((offset) => changed(x + offset, y)))) rows.push(y);
      }
      return { paintedRows: rows.length, fadedTip: rows.every((y) => !changed(1, y)) };
    });
    const metricRatios = [...svg.querySelectorAll(".no-character .p-metric")].map((metric) => {
      const { width, height } = metric.getBoundingClientRect();
      return width / height;
    });
    const marks = svg.querySelectorAll(".share-watermark");
    const mark = marks[0];
    const icon = mark.querySelector("svg");
    const label = mark.querySelector("span");
    const iconBox = icon.getBoundingClientRect();
    const labelBox = label.getBoundingClientRect();
    const markBox = mark.getBoundingClientRect();
    const watermark = {
      count: marks.length,
      text: label.textContent,
      projectIcon:
        icon.querySelector("path").getAttribute("d") ===
        document.querySelector("#shareDialog .project-link path").getAttribute("d"),
      inline:
        iconBox.right < labelBox.left &&
        Math.abs(iconBox.top + iconBox.height / 2 - labelBox.top - labelBox.height / 2) < 1,
      centerOffset: (iconBox.left + labelBox.right) / 2 - origin.left - origin.width / 2,
      top: markBox.top - origin.top,
      clearance:
        Math.min(...[...svg.querySelectorAll(".p-panel,.s-panel")].map((panel) => panel.getBoundingClientRect().top)) -
        markBox.bottom,
    };
    host.remove();
    return { dividers, metricRatios, watermark };
  }, layout);
  assert.equal(dividers.length, layout === "portrait" ? 1 : 2);
  for (const divider of dividers) {
    assert.deepEqual(divider, { paintedRows: 1, fadedTip: true }, "Each heading fades from a one-pixel line");
  }
  assert.equal(watermark.count, 1);
  assert.equal(watermark.text, "waifu-usage");
  assert.ok(watermark.projectIcon && watermark.inline, "The GitHub project icon and name share a row");
  assert.ok(Math.abs(watermark.centerOffset) < 1, "The watermark is centered as a group");
  assert.equal(watermark.top, 18);
  assert.ok(watermark.clearance > 0, "The watermark sits above the first panel");
  if (layout === "portrait") {
    assert.equal(metricRatios.length, 2);
    assert.ok(
      metricRatios.every((ratio) => ratio >= 1.5),
      "Hidden-character portrait metrics are wide tiles",
    );
  }
}

const geometry = (page) =>
  page.locator("#shareDialog").evaluate((dialog) => {
    const { x, y, width, height } = dialog.getBoundingClientRect();
    return { x, y, width, height };
  });

async function withPausedClock(page, check) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now()));
  try {
    await check();
  } finally {
    await page.clock.resume();
  }
}

async function checkOriginalHint(page, text, screenshot) {
  const dialog = page.locator("#shareOriginalDialog");
  const hint = page.locator("#shareOriginalHint");
  const bounds = () =>
    dialog.evaluate((node) =>
      [node, node.querySelector("img")].map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  // Advance the hint timer separately from image decoding and screenshot work.
  await withPausedClock(page, async () => {
    await page.locator("#openShareImage").click();
    await dialog.waitFor({ state: "visible" });
    await dialog.locator("img").evaluate((image) => image.decode());
    assert.ok(await hint.isVisible());
    assert.equal(await hint.textContent(), text);
    const initial = await bounds();
    if (screenshot) await page.screenshot({ path: screenshot });
    await page.clock.fastForward(5000);
    assert.ok(await hint.isHidden());
    assert.deepEqual(await bounds(), initial, "The temporary hint does not move or resize the image viewer");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await page.locator("#shareDialog").isVisible(), "Escape only closes the original image viewer");
    assert.ok(await page.locator("#openShareImage").evaluate((button) => button === document.activeElement));
    await page.locator("#openShareImage").click();
    await dialog.waitFor({ state: "visible" });
    assert.ok(await hint.isVisible(), "Reopening the image shows the hint again");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await hint.isHidden());
  });
}

test("production share dialog preserves the PNG, layout, snapshot and skin across its controls", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const fixtureNow = new Date();
  const imports = JSON.parse(await readFile(fixture.importStoreFile, "utf8"));
  const log = `${imports.imports.find((entry) => entry.kind === "project-log").path}/.codex-usage/usage.jsonl`;
  const rows = (await readFile(log, "utf8")).trim().split("\n").map(JSON.parse);
  const shift = fixtureNow.getTime() - 60_000 - Math.max(...rows.map((row) => Date.parse(row.timestamp)));
  await writeFile(
    log,
    `${rows.map((row) => JSON.stringify({ ...row, timestamp: new Date(Date.parse(row.timestamp) + shift).toISOString() })).join("\n")}\n`,
  );
  const server = createUsageServer(createPaletteServerOptions(fixture));
  const refreshed = Promise.withResolvers();
  const moduleLoaded = Promise.withResolvers();
  const rangeLoaded = Promise.withResolvers();
  let browser;
  t.after(async () => {
    refreshed.resolve();
    moduleLoaded.resolve();
    rangeLoaded.resolve();
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1080 },
    timezoneId: "Asia/Shanghai",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(traceShareArtwork);
  await page.addInitScript((key) => {
    // Exercise the minute timer without an independent server-push refresh racing it.
    window.EventSource = undefined;
    localStorage.setItem("codexUsageAutoRefresh", "off");
    localStorage.setItem("codexUsageTheme", "light");
    localStorage.setItem("codexUsageLocale", "zh-CN");
    localStorage.setItem("codexUsageDisplayCurrency", "CNY");
    localStorage.setItem(key, JSON.stringify({ version: 1, skinId: "classic", showCharacters: true, opacity: 0.5 }));
    // Capture the ClipboardItem delivered to the browser API without overwriting the user's clipboard.
    navigator.clipboard.write = async (items) => {
      const blob = await items[0].getType("image/png");
      window.copiedShareImage = {
        type: blob.type,
        sha256: Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      };
    };
  }, SKIN_PREFERENCE_KEY);
  await page.clock.install({ time: fixtureNow });
  await page.clock.setFixedTime(fixtureNow);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await usageReady(page);
  const appState = await page.evaluateHandle(async () => (await import("/app-state.js")).state);
  t.after(() => appState.dispose());
  const selectPreset = async (preset) => {
    await page.locator(`[data-preset="${preset}"]`).click();
    await usageReady(page);
    await page.waitForFunction(({ state, preset }) => state.summary?.range.preset === preset, {
      state: appState,
      preset,
    });
  };

  await page.locator("#autoRefreshToggle").click();
  await usageReady(page);
  const shareToggle = page.locator("#shareToggle");
  const matchesUsage = (url, preset) => url.pathname === "/api/usage" && url.searchParams.get("preset") === preset;
  const waitForUsage = (preset) => page.waitForRequest((request) => matchesUsage(new URL(request.url()), preset));
  const clickedCost = 101;
  const allCost = 303;
  const allTotal = `${(FIXTURE_TOTAL_TOKENS / 1e3).toFixed(2)}K`;
  const matchesStatus = (url) => url.pathname === "/api/status";
  let refreshDue = true;
  await page.route(matchesStatus, (route) => {
    const changed = refreshDue;
    refreshDue = false;
    return route.fulfill({ json: { changed } });
  });
  for (const [preset, release, cost] of [
    ["today", refreshed, clickedCost],
    ["all", rangeLoaded, allCost],
  ]) {
    await page.route(
      (url) => matchesUsage(url, preset),
      async (route) => {
        await release.promise;
        const response = await route.fetch();
        assert.ok(response.ok(), `The ${preset} fixture must return a successful response`);
        const data = await response.json();
        assert.equal(data.summary.range.preset, preset);
        assert.ok(!data.provisional && !data.updatePending);
        Object.assign(data.summary.costEstimate, { totalUsd: 0, totalCny: cost });
        await route.fulfill({ response, json: data });
      },
      { times: 1 },
    );
  }
  const refreshRequested = waitForUsage("today");
  await page.clock.fastForward(60_000);
  await refreshRequested;
  assert.ok(await shareToggle.isEnabled(), "The minute refresh keeps the displayed data shareable");
  refreshed.resolve();
  await usageReady(page);
  assert.equal(await appState.evaluate((state) => state.summary.costEstimate.totalCny), clickedCost);
  const clickedTotal = (await page.locator("#totalTokens").textContent()).replaceAll(/\s/g, "");
  assert.notEqual(clickedTotal, allTotal, "The fixture must distinguish the two totals after formatting");

  await page.evaluate(() => localStorage.setItem("codexUsageShareShowCost", "true"));
  await page.route(
    "**/share-dialog.js",
    async (route) => {
      await moduleLoaded.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const moduleRequested = page.waitForRequest("**/share-dialog.js");
  await shareToggle.click();
  await moduleRequested;
  assert.ok(await page.locator("#shareDialog").isHidden());
  const rangeRequested = waitForUsage("all");
  await page.locator('[data-preset="all"]').click();
  await rangeRequested;
  assert.ok(await shareToggle.isDisabled(), "A different range still waits for its own data");
  rangeLoaded.resolve();
  await usageReady(page);
  assert.ok(await shareToggle.isEnabled());
  assert.equal((await page.locator("#totalTokens").textContent()).replaceAll(/\s/g, ""), allTotal);

  moduleLoaded.resolve();
  await page.locator("#shareDialog").waitFor({ state: "visible" });
  const clicked = await imageReady(page);
  assert.deepEqual(
    [clicked.period, clicked.total, clicked.fee],
    ["今日", clickedTotal, `API 估算¥${clickedCost}`],
    "The first card uses the data at click time",
  );
  await closeShare(page);
  const reopened = await openShare(page);
  assert.deepEqual(
    [reopened.period, reopened.total, reopened.fee],
    ["全部", allTotal, `API 估算¥${allCost}`],
    "Reopening uses the completed range change",
  );
  await page.locator("#shareShowCost").uncheck();
  await imageReady(page);
  await closeShare(page);
  await page.unroute(matchesStatus);
  await page.locator("#autoRefreshToggle").click();
  await usageReady(page);

  for (const [preset, period] of [
    ["today", "今日"],
    ["week", "本周"],
    ["month", "本月"],
  ]) {
    await selectPreset(preset);
    assert.ok(await page.locator("#shareToggle").isEnabled());
    const image = await openShare(page);
    assert.equal(image.title, "模型用量");
    assert.equal(image.period, period);
    assert.deepEqual(image.dimensions, [1080, 1440]);
    assert.equal(image.classic, true);
    assert.match(image.glassDivider, /linear-gradient/);
    assert.equal(image.artwork, null);
    const started = page.waitForEvent("download");
    await page.locator("#saveShareImage").click();
    const download = await started;
    const range = await appState.evaluate((state) => state.summary.range);
    const stamp = (value) =>
      new Date(value).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" }).replaceAll("-", "");
    const first = stamp(range.start),
      last = stamp(range.end);
    const filename = `usage_${first}${first === last ? "" : `-${last}`}.png`;
    assert.equal(download.suggestedFilename(), filename);
    assert.equal(sha256(await readFile(await download.path())), image.sha256);
    await closeShare(page);
  }
  await selectPreset("all");
  assert.ok(await page.locator("#shareToggle").isEnabled());
  assert.equal((await openShare(page)).period, "全部");
  await closeShare(page);
  const selectCustom = async () => {
    await page.locator("#dateRangeButton").click();
    const day = page.locator("#dateRangePicker [data-date]:not(.outside-month)").first();
    await day.click();
    await day.click();
  };
  for (const [preset, selectRange] of [
    ["custom", selectCustom],
    ["recent", () => page.locator("#recentValue").press("Enter")],
    ["quota_5h", () => page.locator("#quotaFiveHours").click()],
    ["quota_week", () => page.locator("#quotaWeek").click()],
  ]) {
    const matchesRange = (url) => url.pathname === "/api/usage" && url.searchParams.get("preset") === preset;
    const responseReleased = Promise.withResolvers();
    await page.route(
      matchesRange,
      async (route) => {
        await responseReleased.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      const requested = page.waitForRequest((request) => matchesRange(new URL(request.url())));
      await selectRange();
      await requested;
      assert.ok(await page.locator("#shareToggle").isDisabled(), `${preset} waits for its own data`);
    } finally {
      responseReleased.resolve();
    }
    await usageReady(page);
    assert.equal(await page.locator("#shareToggle").isDisabled(), preset.startsWith("quota_"), preset);
  }

  await selectPreset("week");
  const baseline = await openShare(page);
  await checkPngLayout(page, "portrait");
  const availableMetrics = await appState.evaluate(async (state) => {
    const { createShareCardData } = await import("/share-card-data.js");
    return createShareCardData(state.summary).availableMetrics;
  });
  await checkOriginalHint(page, "按 Esc 退出");
  const bounds = await geometry(page);
  assert.equal(
    await page.locator(".share-metrics-label").evaluate((label) => getComputedStyle(label).fontSize),
    "14px",
  );
  assert.equal(await page.locator("#shareDialog .share-footer button").count(), 2);
  assert.equal(await page.locator("#shareDialog [data-platform], #shareDialog #systemShare").count(), 0);
  assert.equal(await page.locator("#shareShowCost").isChecked(), false);
  assert.equal(baseline.fee, null);
  assert.equal(await page.locator("#skinCharactersToggle").isVisible(), false, "no artwork switch on Classic");
  const copyHint = page.locator("#shareCopyHint");
  assert.ok(await copyHint.isHidden());
  await withPausedClock(page, async () => {
    await page.locator("#copyShareImage").click();
    await copyHint.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await copyHint.getAttribute("role"), "status");
    assert.equal(await copyHint.textContent(), "图片已复制");
    assert.deepEqual(await page.evaluate(() => window.copiedShareImage), {
      type: "image/png",
      sha256: baseline.sha256,
    });
    assert.deepEqual(await geometry(page), bounds);
    await page.clock.fastForward(3000);
    assert.ok(await copyHint.isHidden(), "The copy hint disappears after three seconds");
  });

  for (const [id, excluded] of [
    ["shareMetricFirst", "output"],
    ["shareMetricSecond", "cacheHit"],
  ]) {
    await page.locator(`#${id}`).press("ArrowDown");
    const menu = page.locator(`#${id}Menu`);
    assert.equal(await menu.locator('[role="option"]').count(), availableMetrics.length - 1);
    for (const removed of ["topModel", "topThree", "free", "freeShare", "review"])
      assert.equal(await menu.locator(`[data-metric="${removed}"]`).count(), 0);
    assert.equal(await menu.locator(`[data-metric="${excluded}"]`).count(), 0);
    await page.keyboard.press("Escape");
    assert.ok(await menu.isHidden());
    assert.ok(await page.locator("#shareDialog").isVisible(), "Escape closes only the metric menu");
    assert.ok(await page.locator(`#${id}`).evaluate((button) => button === document.activeElement));
    assert.deepEqual(await geometry(page), bounds);
  }
  let usageRequests = 0;
  const countUsage = (request) => {
    if (/\/api\/(usage|summary)(?:\?|$)/.test(request.url())) usageRequests++;
  };
  page.on("request", countUsage);
  const expanded = [
    "harnesses",
    "providers",
    "repositories",
    "previous",
    "delta",
    "growth",
    "activeDays",
    "dailyAverage",
    "activeAverage",
    "peakDay",
    "peakHour",
    "maxSession",
  ];
  for (const metric of expanded.filter((id) => availableMetrics.includes(id))) {
    await page.locator("#shareMetricFirst").click();
    await page.locator(`#shareMetricFirstMenu [data-metric="${metric}"]`).click();
    const rendered = await imageReady(page);
    assert.equal(rendered.metrics.length, 2);
    assert.deepEqual(await geometry(page), bounds);
  }
  await page.locator("#shareMetricFirst").press("End");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.metric), "maxSession");
  await page.keyboard.press("Enter");
  await imageReady(page);
  const evidence = new URL("../output/share-metrics-production/", import.meta.url);
  await mkdir(evidence, { recursive: true });
  const png = await page
    .locator("#shareImage")
    .evaluate(async (image) => Array.from(new Uint8Array(await fetch(image.src).then((r) => r.arrayBuffer()))));
  await writeFile(new URL("max-session.png", evidence), Buffer.from(png));
  await page.locator("#shareDialog").screenshot({ path: fileURLToPath(new URL("menu-dialog.png", evidence)) });
  assert.equal(usageRequests, 0, "Changing share metrics uses the captured aggregates without querying usage again");
  page.off("request", countUsage);
  await page.locator("#shareMetricFirst").click();
  await page.locator('#shareMetricFirstMenu [data-metric="cacheHit"]').click();
  await imageReady(page);
  await page.locator("#shareMetricFirst").click();
  await page.locator('#shareMetricFirstMenu [data-metric="sessions"]').click();
  assert.deepEqual((await imageReady(page)).metrics, ["会话", "输出"]);
  assert.deepEqual(await geometry(page), bounds);
  await page.locator("#shareMetricSecond").click();
  assert.equal(await page.locator('#shareMetricSecondMenu [data-metric="sessions"]').count(), 0);
  await page.keyboard.press("Escape");
  await page.locator("#shareMetricFirst").click();
  await page.locator('#shareMetricFirstMenu [data-metric="cacheHit"]').click();
  assert.equal((await imageReady(page)).svgSha256, baseline.svgSha256);
  await page.locator("#shareShowCost").check();
  const expectedCny = await appState.evaluate((state) =>
    (state.summary.costEstimate.totalUsd * state.usdToCnyRate + state.summary.costEstimate.totalCny).toFixed(0),
  );
  assert.equal((await imageReady(page)).fee, `API 估算¥${expectedCny}`);
  assert.deepEqual(await geometry(page), bounds);
  await page.locator("#shareShowCost").uncheck();
  assert.equal((await imageReady(page)).svgSha256, baseline.svgSha256);
  assert.deepEqual(await geometry(page), bounds);

  // Mutating the live aggregate must not leak into the frozen card on a control rerender.
  await page.evaluate(async () => {
    const { state } = await import("/app-state.js");
    state.summary.totals.total += 5_000_000;
    state.summary.models[0].total.total += 5_000_000;
    window.dispatchEvent(new Event("resize"));
    await new Promise(requestAnimationFrame);
  });
  await page.locator("#shareShowCost").check();
  assert.equal((await imageReady(page)).total, baseline.total);
  await page.locator("#shareShowCost").uncheck();
  assert.equal((await imageReady(page)).svgSha256, baseline.svgSha256);
  await closeShare(page);
  const changed = await openShare(page);
  assert.notEqual(changed.total, baseline.total);
  assert.notEqual(changed.sha256, baseline.sha256);
  // A real server refresh replaces summary while the native modal stays open.
  await page.evaluate(() => document.querySelector('[data-preset="week"]').click());
  await usageReady(page);
  await page.locator("#shareShowCost").check();
  assert.equal((await imageReady(page)).total, changed.total);
  await page.locator("#shareShowCost").uncheck();
  assert.equal((await imageReady(page)).svgSha256, changed.svgSha256);
  await closeShare(page);
  assert.equal((await openShare(page)).svgSha256, baseline.svgSha256);
  await closeShare(page);

  const screenshots = new URL("../output/share-dialog-production/", import.meta.url);
  await mkdir(screenshots, { recursive: true });
  await page.locator("#languageToggle").click();
  for (const [preset, period] of [
    ["today", "Today"],
    ["week", "This Week"],
    ["month", "This Month"],
  ]) {
    await selectPreset(preset);
    const image = await openShare(page);
    assert.equal(image.title, "Model Usage");
    assert.equal(image.period, period);
    await closeShare(page);
  }
  await selectPreset("week");
  await openShare(page);
  await page.locator("#shareShowCost").check();
  assert.equal((await imageReady(page)).fee, `API estimate¥${expectedCny}`);
  await page.locator("#shareDialog").screenshot({ path: fileURLToPath(new URL("classic-light-en.png", screenshots)) });
  await checkOriginalHint(page, "Press Esc to exit", fileURLToPath(new URL("original-hint-en.png", screenshots)));
  await withPausedClock(page, async () => {
    await page.locator("#copyShareImage").click();
    await copyHint.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await copyHint.textContent(), "Image copied");
    await closeShare(page);
    await page.locator("#shareCopyHint[hidden]").waitFor({ state: "attached" });
  });
  const expectedUsd = await appState.evaluate((state) => {
    state.costScaleTarget = "USD";
    return (state.summary.costEstimate.totalUsd + state.summary.costEstimate.totalCny / state.usdToCnyRate).toFixed(0);
  });
  await openShare(page);
  assert.ok(await copyHint.isHidden(), "Reopening clears the previous copy notification");
  await page.locator("#shareShowCost").check();
  assert.equal((await imageReady(page)).fee, `API estimate$${expectedUsd}`);
  await closeShare(page);
  await page.locator("#languageToggle").click();
  await page.locator("#themeToggle").click();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === "dark" && !document.querySelector("#themeToggle").disabled,
  );
  await openShare(page);
  await checkPngLayout(page, "portrait");
  const portraitUrl = await page.locator("#shareImage").getAttribute("src");
  await page.route("**/share-landscape.css", (route) => route.fulfill({ status: 503, body: "" }), { times: 1 });
  await page.locator("#shareLayout").click();
  await page.locator('[data-share-layout="landscape"]').click();
  await page.getByText("图片加载失败，请重新打开。", { exact: true }).waitFor();
  assert.equal(await page.locator("#shareImage").getAttribute("src"), null);
  assert.equal(await page.locator("#shareImage").getAttribute("aria-busy"), "false");
  for (const id of ["openShareImage", "saveShareImage", "copyShareImage"]) {
    assert.ok(await page.locator(`#${id}`).isDisabled());
  }
  assert.ok(
    await page.evaluate(
      (url) =>
        fetch(url).then(
          () => false,
          () => true,
        ),
      portraitUrl,
    ),
    "Old preview revoked",
  );
  await closeShare(page);
  await page.locator("#shareToggle").click();
  await checkPngLayout(page, "landscape");
  await page.locator("#shareLayout").click();
  await page.locator('[data-share-layout="portrait"]').click();
  await imageReady(page);
  await closeShare(page);
  await page.locator("#skinToggle").click();
  await page.locator('.skin-card[data-skin-id="deepseek"]').click();
  await page.keyboard.press("Escape");
  const character = await openShare(page);
  assert.equal(character.theme, "dark");
  assert.equal(character.classic, false);
  const skinDivider = await page.evaluate(() =>
    getComputedStyle(document.body).getPropertyValue("--glass-divider").trim(),
  );
  assert.match(skinDivider, /linear-gradient/);
  assert.equal(character.glassDivider, skinDivider);
  assert.equal(character.fee, `API 估算$${expectedUsd}`, "A new share remembers that fees were enabled");
  assert.equal(await page.locator("#shareShowCost").isChecked(), true);
  const art = await readFile(new URL(`../public${skinAssetUrl("deepseek", "dark", "front")}`, import.meta.url));
  assert.equal(character.artwork, sha256(art));
  await page.locator("#shareDialog").screenshot({ path: fileURLToPath(new URL("waifu-dark-zh.png", screenshots)) });
  const preference = () => page.evaluate(() => window.__skinTestHook.getPreference());
  const currentSkin = await preference();
  const previewSource = () => page.locator("#shareImage").getAttribute("src");
  const characterUrl = await previewSource();
  await page.locator("#skinCharactersToggle").uncheck();
  assert.deepEqual(await preference(), { ...currentSkin, showCharacters: false });
  const hidden = await imageReady(page);
  const hiddenUrl = await previewSource();
  assert.notEqual(hiddenUrl, characterUrl);
  assert.equal(hidden.artwork, null);
  assert.equal(hidden.classic, true);
  assert.equal(hidden.glassDivider, skinDivider);
  assert.equal(hidden.palette, character.palette, "Hiding characters preserves the selected skin palette");
  assert.notEqual(hidden.sha256, character.sha256);
  assert.equal(await page.locator("#skinCharactersToggle").count(), 1, "one character control");
  await page.locator("#skinCharactersToggle").check();
  assert.equal(await previewSource(), characterUrl, "restore the existing character PNG without encoding it again");
  assert.equal((await imageReady(page)).artwork, character.artwork);
  assert.deepEqual(await preference(), currentSkin);
  await page.locator("#skinCharactersToggle").uncheck();
  assert.equal(await previewSource(), hiddenUrl, "reuse both directions of the character toggle");
  await closeShare(page);
  assert.equal((await openShare(page)).artwork, null, "remember the hidden character across previews");

  for (const [picker, metric] of [
    ["shareMetricFirst", "sessions"],
    ["shareMetricSecond", "input"],
  ]) {
    await page.locator(`#${picker}`).click();
    await page.locator(`#${picker}Menu [data-metric="${metric}"]`).click();
    await imageReady(page);
  }
  assert.deepEqual((await imageReady(page)).metrics, ["会话", "输入"]);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("codexUsageShareMetrics"))), [
    "sessions",
    "input",
  ]);
  await page.locator("#shareShowCost").check();
  await imageReady(page);
  await closeShare(page);
  const remembered = await openShare(page);
  assert.deepEqual(remembered.metrics, ["会话", "输入"]);
  assert.equal(remembered.fee, hidden.fee, "Reopening preserves the enabled cost toggle");
  assert.equal(await page.locator("#shareShowCost").isChecked(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem("codexUsageShareShowCost")), "true");
  await closeShare(page);
  await page.reload();
  await usageReady(page);
  const reloaded = await openShare(page);
  assert.deepEqual(reloaded.metrics, ["会话", "输入"], "A reload preserves metric order");
  assert.notEqual(reloaded.fee, null, "A reload preserves enabled fees in the actual PNG");
  assert.equal(await page.locator("#shareShowCost").isChecked(), true);
  await page.locator("#shareShowCost").uncheck();
  assert.equal((await imageReady(page)).fee, null);
  assert.equal(await page.evaluate(() => localStorage.getItem("codexUsageShareShowCost")), "false");
  await closeShare(page);
  assert.equal((await openShare(page)).fee, null, "Reopening also remembers disabled fees");
  assert.equal(await page.locator("#shareShowCost").isChecked(), false);
  await closeShare(page);
  await page.reload();
  await usageReady(page);
  assert.equal((await openShare(page)).fee, null, "A reload also remembers disabled fees");
  assert.equal(await page.locator("#shareShowCost").isChecked(), false);
  await closeShare(page);

  for (const saved of ['["cacheHit","cacheHit"]', '["retired","output"]', "invalid JSON"]) {
    await page.evaluate((saved) => localStorage.setItem("codexUsageShareMetrics", saved), saved);
    await page.reload();
    await usageReady(page);
    assert.deepEqual((await openShare(page)).metrics, ["缓存命中", "输出"], `Invalid preference: ${saved}`);
    await closeShare(page);
  }
  assert.deepEqual(errors, []);
});
