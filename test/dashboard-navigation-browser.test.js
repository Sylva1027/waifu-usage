import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { buildPreferenceSeedSource, resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { TREND_AS_OF, TREND_EVENTS } from "../test-support/trend-history-fixture.js";

test("today's trend loads both baselines from the displayed snapshot and switches locally", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  t.after(async () => {
    release();
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  const log = path.join(path.dirname(fixture.homeDir), "palette-workspace", ".codex-usage", "usage.jsonl");
  const template = JSON.parse((await readFile(log, "utf8")).split("\n")[0]);
  const today = new Date();
  const dayMs = 86_400_000;
  const rows = TREND_EVENTS.map(({ timestamp, total }, index) => {
    const offset = Math.floor(Date.parse(timestamp) / dayMs) - Math.floor(Date.parse(TREND_AS_OF) / dayMs);
    const event = new Date(today);
    event.setDate(event.getDate() + offset);
    if (timestamp.includes("T12:00")) event.setHours(23, 59, 59, 999);
    else event.setHours(0, 0, 0, 0);
    return JSON.stringify({
      ...template,
      timestamp: event.toISOString(),
      session_id: "trend-history",
      request_id: `trend-history-${index}`,
      usage: { total, input: total, cached: 0, output: 0 },
    });
  });
  await writeFile(log, `${rows.join("\n")}\n`);
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await page.addInitScript(buildPreferenceSeedSource({ skinId: "chatgpt", theme: "dark", autoRefresh: "off" }));
  await page.addInitScript(() => localStorage.setItem("codexUsageLocale", "zh-CN"));
  let historyRequests = 0;
  let usageRequests = 0;
  await page.route("**/api/usage?*", async (route) => {
    usageRequests++;
    const params = new URL(route.request().url()).searchParams;
    if (params.get("trendHistory") === "1") {
      historyRequests++;
      await held;
    }
    await route.continue();
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator("#shareToggle:enabled").waitFor();
  const todayRange = page.locator('button[data-preset="today"]');
  await todayRange.click();
  const trigger = page.locator('#comparisonSummary[data-status="ready"]');
  await trigger.and(page.getByRole("button", { name: "展开今日用量趋势" })).waitFor();
  assert.equal(historyRequests, 0);
  const dialog = page.locator("#overviewTrendDialog[open]");
  const confirmed = page.waitForResponse(
    (response) => new URL(response.url()).searchParams.get("trendHistory") === "1",
  );
  await trigger.press("Enter");
  assert.match(await dialog.locator("[data-overview-trend-summary-total]").textContent(), /478\.87/);
  release();
  const response = await confirmed;
  assert.equal(response.status(), 200);
  const data = await response.json();
  assert.ok(data.snapshotId);
  assert.equal(new URL(response.url()).searchParams.get("snapshot"), data.snapshotId);
  assert.equal(data.summary.trendHistory.asOf, data.summary.range.asOf);
  assert.equal(data.summary.trendHistory.days.length, 30);
  assert.equal(data.summary.trendHistory.days.at(-1).dayTotal, 679_780_000);
  assert.equal(
    data.summary.trendHistory.days.filter(({ atCutoff }) => atCutoff !== null && atCutoff < 478_870_000).length,
    27,
  );
  const history = dialog.locator("[data-overview-trend-history]");
  await history.and(dialog.locator('[data-status="ready"]')).waitFor({ timeout: 5000 });
  assert.equal(await dialog.locator("[data-overview-trend-history-percentile]").textContent(), "P90");
  assert.match(await dialog.locator("[data-overview-trend-history-count]").textContent(), /27\s*\/\s*30/);
  assert.equal(historyRequests, 1);

  const plot = dialog.locator("[data-overview-trend-dialog-plot]");
  const totalLine = plot.locator(".overview-trend-total-line");
  const averageLine = plot.locator(".overview-trend-baseline-line");
  await plot.press("Home");
  const axisBefore = await totalLine.getAttribute("d");
  const baselineBefore = await averageLine.getAttribute("d");
  const figureBefore = await plot.boundingBox();
  const requestCount = usageRequests;
  const selectedIndex = plot.locator("[data-selected-index]");
  const pointBefore = await selectedIndex.getAttribute("data-selected-index");
  const histogramBefore = await dialog
    .locator("[data-overview-trend-history-bin]")
    .evaluateAll((bins) =>
      bins.map((bin) => [bin.getAttribute("x"), bin.getAttribute("height"), bin.getAttribute("data-count")]),
    );
  const sevenDay = dialog.getByRole("radio", { name: /7\s*日平均/ });
  await sevenDay.click();
  assert.equal(await sevenDay.getAttribute("aria-checked"), "true");
  assert.equal(await totalLine.getAttribute("d"), axisBefore);
  assert.notEqual(await averageLine.getAttribute("d"), baselineBefore);
  assert.deepEqual(await plot.boundingBox(), figureBefore);
  assert.equal(await selectedIndex.getAttribute("data-selected-index"), pointBefore);
  assert.deepEqual(
    await dialog
      .locator("[data-overview-trend-history-bin]")
      .evaluateAll((bins) =>
        bins.map((bin) => [bin.getAttribute("x"), bin.getAttribute("height"), bin.getAttribute("data-count")]),
      ),
    histogramBefore,
  );
  assert.equal(await dialog.getByText("P90", { exact: true }).count(), 1);
  assert.equal(usageRequests, requestCount);

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  await trigger.press("Enter");
  await dialog.getByText("P90", { exact: true }).waitFor();
  assert.equal(await averageLine.getAttribute("d"), baselineBefore);
  assert.equal(usageRequests, requestCount);
});

test("manual refresh keeps the glass button fixed and settles the paired arrows after a real frozen read", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  let deliver;
  const held = new Promise((resolve) => {
    deliver = resolve;
  });
  t.after(async () => {
    deliver();
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: "no-preference" });
  await page.addInitScript(buildPreferenceSeedSource({ skinId: "gemini", theme: "dark", autoRefresh: "off" }));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator("#shareToggle:enabled").waitFor();
  const button = page.locator("#manualRefreshButton");
  await button.locator("svg").waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector("#manualRefreshButton");
    return button.getAttribute("aria-busy") === "false" && !button.getAnimations({ subtree: true }).length;
  });
  const box = await button.boundingBox();
  assert.equal(box.width, 40);
  assert.equal(box.height, 40);
  const actions = await page.locator(".topbar-actions > button").evaluateAll((buttons) =>
    buttons.map((control) => {
      const { width, height, y } = control.getBoundingClientRect();
      const glyph = control.querySelector("svg");
      const shape = glyph && glyph.getBoundingClientRect();
      return { id: control.id, width, height, y, glyph: shape && [shape.width, shape.height] };
    }),
  );
  assert.equal(actions.length, 5);
  for (const { id, width, height, y, glyph } of actions) {
    assert.deepEqual([width, height, y], [box.width, box.height, box.y], id);
    if (id !== "languageToggle") assert.deepEqual(glyph, [22, 22], id);
  }
  const well = await page.locator(".auto-refresh-well").boundingBox();
  assert.equal(well.height, box.height);
  assert.equal(well.y, box.y);
  const readArt = () =>
    button.evaluate((node) => {
      const rotor = node.querySelector(".manual-refresh-rotor");
      const pulse = node.querySelector(".manual-refresh-pulse");
      const heads = Array.from(node.querySelectorAll(".manual-refresh-head"), (head) => getComputedStyle(head));
      const arcs = Array.from(node.querySelectorAll(".manual-refresh-arc"), (arc) => getComputedStyle(arc));
      return {
        rotation: getComputedStyle(rotor).rotate,
        scale: getComputedStyle(pulse).scale,
        heads: heads.map((style) => style.fill),
        glow: heads.map((style) => style.filter),
        arcs: arcs.map((style) => style.stroke),
        animations: [rotor, pulse].map((element) => element.getAnimations()[0]?.playState),
      };
    });
  const idle = await readArt();
  assert.equal(idle.heads.length, 2);
  assert.deepEqual(idle.heads, idle.arcs);
  assert.deepEqual(idle.glow, ["none", "none"]);
  assert.deepEqual(idle.animations, [undefined, undefined]);
  let requests = 0;
  await page.route("**/api/usage?*", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    assert.equal(query.get("freeze"), "1");
    assert.equal(query.has("snapshot"), false);
    assert.equal(query.has("skipCheck"), false);
    requests++;
    await held;
    await route.continue();
  });
  await button.press("Enter");
  await page.locator('#manualRefreshButton[aria-busy="true"]').waitFor();
  assert.equal(await button.getAttribute("aria-busy"), "true");
  await button.press("Space");
  await page.waitForFunction(() => {
    const head = getComputedStyle(document.querySelector(".manual-refresh-head"));
    return (
      head.filter.startsWith("drop-shadow") && !document.querySelector(".manual-refresh-head").getAnimations().length
    );
  });
  const running = await readArt();
  assert.notDeepEqual(running.heads, idle.heads);
  assert.equal(running.heads[0], running.heads[1]);
  assert.equal(running.glow[0], running.glow[1]);
  assert.deepEqual(running.arcs, idle.arcs);
  assert.deepEqual(running.animations, ["running", "running"]);
  assert.equal(requests, 1);
  assert.deepEqual(await button.boundingBox(), box);

  const pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(pointer.x, pointer.y);
  await page.mouse.down();
  await page.waitForFunction(
    () =>
      Number(document.querySelector("#manualRefreshButton svg").style.scale) > 0 &&
      Number(document.querySelector("#manualRefreshButton svg").style.scale) < 0.95,
  );
  assert.deepEqual((await readArt()).animations, ["running", "running"]);
  assert.deepEqual(await button.boundingBox(), box);
  await page.mouse.up();

  await page.evaluate(async () => {
    window.dispatchEvent(new Event("blur"));
    const targets = document.querySelectorAll(".manual-refresh-rotor, .manual-refresh-pulse");
    await Promise.all(Array.from(targets).flatMap((target) => target.getAnimations().map(({ ready }) => ready)));
  });
  const paused = await readArt();
  assert.deepEqual(paused.animations, ["paused", "paused"]);
  await page.waitForTimeout(100);
  assert.equal((await readArt()).rotation, paused.rotation);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(
    () => document.querySelector(".manual-refresh-rotor").getAnimations()[0]?.playState === "running",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => document.querySelector(".manual-refresh-rotor").getAnimations().length === 0);
  assert.notDeepEqual((await readArt()).heads, idle.heads, "reduced motion retains the active arrowhead color");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(
    () => document.querySelector(".manual-refresh-rotor").getAnimations()[0]?.playState === "running",
  );

  const finishedParts = await button.evaluateHandle((node) => {
    const parts = [node.querySelector(".manual-refresh-rotor"), node.querySelector(".manual-refresh-pulse")];
    parts[0].getAnimations()[0].currentTime = 665;
    parts[1].getAnimations()[0].currentTime = 1390;
    // The rotor's finish handler cancels both animations and clears their playback times.
    const finished = new Set();
    for (const part of parts) {
      const animate = part.animate.bind(part);
      part.animate = (...args) => {
        const animation = animate(...args);
        if (node.getAttribute("aria-busy") === "false" && animation.effect.getTiming().iterations === 1) {
          animation.finished.then(
            () => {
              if (animation.startTime !== null && animation.currentTime > 0) finished.add(part);
            },
            () => {},
          );
        }
        return animation;
      };
    }
    return finished;
  });
  const frozenResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get("freeze") === "1");
  deliver();
  await page.waitForFunction((parts) => parts.size === 2, finishedParts);
  await page.waitForFunction(() => document.querySelector(".manual-refresh-rotor").getAnimations().length === 0);
  const settled = await readArt();
  assert.deepEqual(settled.animations, idle.animations);
  assert.equal(settled.rotation, idle.rotation);
  assert.equal(settled.scale, idle.scale);
  assert.deepEqual(settled.heads, idle.heads);
  assert.deepEqual(settled.glow, idle.glow);
  assert.equal(await button.getAttribute("aria-busy"), "false");
  assert.equal(await page.locator("#autoRefreshToggle").getAttribute("aria-pressed"), "false");
  assert.deepEqual(await button.boundingBox(), box);
  const { snapshotId } = await (await frozenResponse).json();
  assert.ok(snapshotId);
  await page.unroute("**/api/usage?*");
  const filtered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/usage" && url.searchParams.get("preset") === "week";
  });
  await page.locator('button[data-preset="week"]').click();
  const filteredResponse = await filtered;
  assert.equal(filteredResponse.status(), 200);
  const filteredQuery = new URL(filteredResponse.url()).searchParams;
  assert.equal(filteredQuery.get("snapshot"), snapshotId);
  assert.equal(filteredQuery.has("freeze"), false);
});

test("the initial dashboard paints indexed facts but only shares the confirmed response", {
  timeout: 30_000,
}, async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  let release;
  const live = new Promise((resolve) => {
    release = resolve;
  });
  t.after(async () => {
    release();
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const full = await (await fetch(base + "/api/usage?preset=today&bucket=hour&view=dashboard")).json();
  const old = structuredClone(full);
  Object.assign(old, { provisional: true, updatePending: true, usageVersion: null, checkedAt: null });
  old.summary.totals.total = 2_000_000;
  delete old.summary.costEstimate;
  delete old.achievementShareReceipt;
  for (const row of old.summary.timeline) delete row.costByModel;
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ locale: "zh-CN", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("codexUsageLocale", "zh-CN");
  });
  let indexedRequests = 0;
  let confirm = false;
  let sawLive;
  const liveRequest = new Promise((resolve) => {
    sawLive = resolve;
  });
  await page.route("**/api/usage?*", async (route) => {
    const indexed = new URL(route.request().url()).searchParams.has("allowIndexed");
    if (indexed) indexedRequests++;
    else {
      sawLive();
      await live;
    }
    if (!indexed && !confirm) await route.fulfill({ status: 503, json: { error: "store busy" } });
    else await route.fulfill({ json: indexed ? old : full });
  });
  await page.goto(base);
  await page.waitForFunction(() => /^2(\.0+)?M$/.test(document.querySelector("#totalTokens")?.textContent));
  assert.equal(indexedRequests, 1);
  await page.waitForFunction(() => document.querySelector("#runtimeStatusText").textContent.includes("已显示索引数据"));
  await liveRequest;
  assert.ok(await page.locator("#shareToggle").isDisabled());
  assert.equal(await page.locator("#lastSuccessfulCheck").textContent(), "上次：尚无");
  assert.equal(await page.locator("#totalCost").innerText(), "—");
  await page.locator("#comparisonSummary").press("Enter");
  const trendDialog = page.locator("#overviewTrendDialog[open]");
  assert.equal(await trendDialog.getByRole("status").innerText(), "趋势暂不可用");
  assert.equal(await trendDialog.locator("[data-overview-trend-summary-total]").textContent(), "2.00M");
  assert.equal(await trendDialog.locator("[data-overview-trend-summary-speed]").textContent(), "—");
  await page.keyboard.press("Escape");
  await page.locator('[data-timeline-mode="cost"]').click();
  assert.equal(await page.locator("#detailList").innerText(), "费用明细待同步。");
  assert.equal(await page.locator("#timelineChart").getAttribute("aria-label"), "费用明细待同步。");
  assert.equal(await page.locator("#detailList button").count(), 0);
  release();
  await page.locator("#autoRefreshError:not([hidden])").waitFor();
  assert.match(await page.locator("#autoRefreshError").innerText(), /同步失败，仍显示索引数据/);
  assert.ok(await page.locator("#shareToggle").isDisabled());
  assert.match(await page.locator("#totalTokens").innerText(), /^2(\.0+)?M$/);
  assert.equal(await page.locator("#totalCost").innerText(), "—");
  confirm = true;
  await page.locator('#presetButtons [data-preset="today"]').click();
  await page.waitForFunction(() => !document.querySelector("#shareToggle").disabled);
  assert.ok(!(await page.locator("#runtimeStatusText").innerText()).includes("已显示索引数据"));
  await page.waitForFunction(() => document.querySelector("#lastSuccessfulCheck").textContent !== "上次：尚无");
});

test("desktop range controls, reading tooltips and bilingual sharing support keyboard and pointer navigation", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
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
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  await page.addInitScript(buildPreferenceSeedSource({ theme: "dark", skinId: "classic" }));
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.__skinTestHook && document.querySelector("#totalTokens").textContent !== "-");
  async function tabTo(selector) {
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press("Tab");
      if (await page.evaluate((css) => document.activeElement.matches(css), selector)) return;
    }
    assert.fail(`Could not reach ${selector} by Tab`);
  }
  const presets = page.locator("#presetButtons button[data-preset]");
  async function assertPreset(name) {
    const selected = await presets.evaluateAll((buttons) => {
      for (const b of buttons) {
        if (b.classList.contains("active") !== (b.getAttribute("aria-pressed") === "true")) return "mismatch";
      }
      return buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.preset);
    });
    assert.deepEqual(selected, name ? [name] : []);
  }
  await assertPreset("today");
  for (const id of ["quotaFiveHours", "quotaWeek"]) {
    await tabTo("#" + id);
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("[data-quota-mode][aria-pressed=true]").getAttribute("id"), id);
    await assertPreset(null);
  }
  for (const name of ["today", "week", "month", "all"]) {
    await tabTo(`button[data-preset="${name}"]`);
    await page.keyboard.press("Enter");
    await assertPreset(name);
  }
  await tabTo("#recentMenuButton");
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "recentMenuButton");
  assert.ok(await page.locator(".recent-segment.active").count());
  await assertPreset(null);
  await tabTo("#dateRangeButton");
  await page.keyboard.press("Enter");
  await tabTo("#dateRangePicker [data-date]:not(.outside-month)");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.locator("#dateRangePicker").waitFor({ state: "hidden" });
  await assertPreset(null);
  await page.locator('button[data-preset="all"]').click();
  await page.locator("#detailList .bar-row").first().waitFor();
  const tooltip = page.locator("#usageTooltip");
  await tabTo("#timelineChart");
  await tooltip.waitFor();
  const first = await tooltip.innerText();
  await page.keyboard.press("End");
  assert.notEqual(await tooltip.innerText(), first);
  await page.keyboard.press("Escape");
  assert.ok(await tooltip.isHidden());
  assert.ok(await page.locator("#timelineChart:focus").count());
  await page.keyboard.press("Home");
  assert.equal(await tooltip.innerText(), first);

  const rows = page.locator("#detailList button[data-series]");
  await tabTo("#detailList button[data-series]");
  await tooltip.waitFor();
  const rowName = await rows.first().locator(".bar-name").innerText();
  assert.ok((await tooltip.innerText()).includes(rowName));
  const chart = page.locator("#timelineChart");
  const resizeHeight = await chart.evaluate((node) => {
    const nextHeight = node.clientHeight + 32;
    node.style.height = `${nextHeight}px`;
    return nextHeight;
  });
  await page.waitForFunction((height) => document.querySelector("#timelineChart").height === height, resizeHeight);
  assert.ok(await rows.first().evaluate((node) => document.activeElement === node));
  assert.ok(await tooltip.isVisible(), "redrawing the resized canvas preserves the active detail row");
  await chart.evaluate((node) => node.style.removeProperty("height"));
  await page.keyboard.press("Escape");
  assert.ok(await tooltip.isHidden());
  assert.ok(await rows.first().evaluate((node) => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await rows.nth(1).evaluate((node) => node === document.activeElement));
  assert.ok((await tooltip.innerText()).includes(await rows.nth(1).locator(".bar-name").innerText()));
  await page.keyboard.press("Tab");
  await rows.first().hover();
  const trigger = await page.locator("#detailList .bar-row").first().boundingBox();
  const box = await tooltip.boundingBox();
  assert.ok(box && (box.x >= trigger.x + trigger.width - 1 || box.x + box.width <= trigger.x + 1));
  const y = Math.max(trigger.y, box.y) + 5;
  const anchorX = box.x < trigger.x ? trigger.x + 3 : trigger.x + trigger.width - 3;
  const contentX = box.x < trigger.x ? box.x + box.width - 5 : box.x + 5;
  await page.mouse.move(anchorX, y, { steps: 4 });
  await page.mouse.move(contentX, y, { steps: 10 });
  assert.ok(
    await tooltip.evaluate((node) => node.matches(":hover")),
    await page.evaluate(
      ([x, y]) => `Pointer hit ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 150)}`,
      [contentX, y],
    ),
  );
  await page.keyboard.press("Escape");
  assert.ok(await tooltip.isHidden());
  await rows.first().hover();
  await rows.first().hover({ position: { x: 18, y: 10 } });
  await page.keyboard.press("Escape");
  await rows.first().hover({ position: { x: 20, y: 10 } });
  assert.ok(await tooltip.isHidden(), "Escape remains dismissed while moving within the trigger");
  await rows.nth(1).hover();
  assert.ok((await tooltip.innerText()).includes(await rows.nth(1).locator(".bar-name").innerText()));
  await rows.first().hover();
  assert.ok((await tooltip.innerText()).includes(rowName));

  await rows.first().focus();
  const focusedRow = await rows.first().elementHandle();
  const previousWidth = await chart.evaluate((canvas) => canvas.width);
  const resizedViewport = { width: 1280, height: 800 };
  await page.setViewportSize(resizedViewport);
  await page.waitForFunction((width) => {
    const canvas = document.querySelector("#timelineChart");
    return canvas.width !== width && canvas.width === Math.round(canvas.clientWidth * devicePixelRatio);
  }, previousWidth);
  assert.ok(await focusedRow.evaluate((node) => document.activeElement === node), "window resize preserves row focus");
  await focusedRow.dispose();
  // Make the tooltip scrollable without shrinking the desktop viewport.
  const tooltipHeight = await page.addStyleTag({ content: "#usageTooltip { max-height: 110px !important; }" });
  const scrollbar = (node) => [
    getComputedStyle(node, "::-webkit-scrollbar").width,
    getComputedStyle(node, "::-webkit-scrollbar-track").backgroundColor,
    getComputedStyle(node, "::-webkit-scrollbar-thumb").backgroundImage,
  ];
  // Chromium resolves the thumb's hover gradient when its scroll container is hovered.
  await page.mouse.move(8, 8);
  const idleScrollbar = await page.locator("#detailList").evaluate(scrollbar);
  await rows.first().focus();
  await rows.first().hover();
  await tooltip.waitFor();
  assert.ok(await tooltip.evaluate((node) => node.scrollHeight > node.clientHeight));
  assert.deepEqual(await tooltip.evaluate(scrollbar), idleScrollbar);
  await page.keyboard.press("PageDown");
  assert.ok(await tooltip.evaluate((node) => node.scrollTop > 0));
  await page.keyboard.press("PageUp");
  const long = await tooltip.boundingBox();
  await page.mouse.move(long.x + 12, long.y + 12);
  await page.mouse.wheel(0, 80);
  await page.waitForFunction(() => document.querySelector("#usageTooltip").scrollTop > 0);
  await tooltip.click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("Escape");
  assert.ok(await tooltip.isHidden());
  assert.ok(await rows.first().evaluate((node) => document.activeElement === node));
  await tooltipHeight.evaluate((style) => style.remove());

  await page.evaluate(() => window.scrollTo(0, 0));
  for (const language of ["zh-CN", "en-US"]) {
    if (language === "en-US") await page.locator("#languageToggle").click();
    await page.waitForFunction((lang) => document.documentElement.lang === lang, language);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), language);
    const share = page.locator("#shareToggle");
    await tabTo("#shareToggle");
    const area = await share.boundingBox();
    assert.ok(area.x >= 0 && area.x + area.width <= resizedViewport.width && area.width >= 36 && area.height >= 40);
    await page.keyboard.press("Enter");
    await page.locator("#shareDialog[open]").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#shareDialog").waitFor({ state: "hidden" });
    assert.ok(await share.evaluate((button) => document.activeElement === button), language);
  }
  assert.deepEqual(errors, []);
});

test("the open trend keeps a locked point when the same quota window refreshes", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const url = `http://127.0.0.1:${server.address().port}/trend-fixture`;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<button id="trend" type="button"><span data-overview-trend-plot></span></button>',
    }),
  );
  await page.goto(url);
  const renderAt = (asOf) =>
    page.evaluate(async (asOf) => {
      const { buildOverviewTrend } = await import("/overview-trend-data.js");
      const { createOverviewTrend } = await import("/overview-trend.js");
      const { generateQuotaTimelineSlots } = await import("/timeline-utils.js");
      const range = {
        preset: "quota_5h",
        bucket: "quota_30m",
        start: "2026-09-25T09:00:00.000Z",
        end: new Date(Date.parse(asOf) - 1).toISOString(),
        windowEndExclusive: "2026-09-25T14:00:00.000Z",
        calendarZone: "utc",
        asOf,
      };
      const timeline = generateQuotaTimelineSlots(range, range.bucket).map((slot, index) => ({
        ...slot,
        total: { total: index === 0 ? 54 : 0 },
      }));
      const averageBaselineTotal = Math.round((400 * (Date.parse(asOf) - Date.parse(range.start))) / 18_000_000);
      const averageDelta = 54 - averageBaselineTotal;
      const comparison = {
        previousRange: { start: "2026-09-25T04:00:00.000Z", end: "2026-09-25T08:59:59.999Z" },
        previousTotals: { total: 400 },
        previousEventCount: 1,
        averageBaselineTotal,
        averageDelta,
        averagePercentChange: Math.round((averageDelta / averageBaselineTotal) * 10_000) / 100,
      };
      const summary = { range, totals: { total: 54 }, eventCount: 1, timeline, comparison };
      createOverviewTrend(document.querySelector("#trend")).render(buildOverviewTrend(summary, null, "en-US"));
    }, asOf);

  await renderAt("2026-09-25T11:15:00.000Z");
  await page.locator("#trend").press("Enter");
  const plot = page.locator("[data-overview-trend-dialog-plot]");
  const selectedLabel = () => plot.getAttribute("aria-label");
  assert.match(await selectedLabel(), /11:15/);
  await plot.press("Home");
  const lockedLabel = await selectedLabel();
  assert.match(lockedLabel, /9:30/);
  await renderAt("2026-09-25T11:26:00.000Z");
  assert.equal(await selectedLabel(), lockedLabel);
  await plot.press("End");
  assert.match(await selectedLabel(), /11:26/);
  assert.match(
    await plot.locator(".overview-trend-baseline-line").getAttribute("d"),
    /^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/,
  );
  await renderAt("2026-09-25T11:31:00.000Z");
  assert.match(await selectedLabel(), /11:31/);
});
