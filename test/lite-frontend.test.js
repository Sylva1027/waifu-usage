import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { renderDatePickerHtml, selectDateRange } from "../public/calendar.js";
import { createDashboardViewState } from "../public/dashboard-activity.js";
import { assignChartPatternSlots } from "../public/lite/app.js";
import { createLiteRuntime } from "../public/lite/runtime.js";
import {
  filterPeriodComparisonRows,
  nextComparisonSort,
  renderPeriodComparisonTableHtml,
} from "../public/dashboard-render.js";
import { homeRowsFromMetadata, renderHomesHtml, renderSourceOptionsHtml } from "../public/source-view.js";
import { resolveLiteBrowserRuntime } from "../test-support/lite-browser.mjs";
import { createUsageServer } from "../src/server-lite.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";

const root = fileURLToPath(new URL("../public/", import.meta.url));
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const html = read("lite/index.html");
const css = read("lite/styles.css");
const app = read("lite/app.js");

function moduleEdges(source, name) {
  const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const edges = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) edges.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      assert.equal(node.arguments.length, 1, `${name}: ambiguous dynamic import`);
      assert.ok(ts.isStringLiteralLike(node.arguments[0]), `${name}: computed dynamic import`);
      edges.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return edges;
}

function assertPureGraph(entry, sources = null) {
  const seen = new Set();
  const visit = (name) => {
    assert.doesNotMatch(
      name,
      /(?:^|\/)(?:app|app-state|dashboard-runtime|usage-dashboard-state|overview-trend[^/]*|i18n|waifu[^/]*|pricing[^/]*|achievements?[^/]*|share[^/]*|skin[^/]*)\.js$/i,
    );
    assert.ok(!name.startsWith("../"), `escaped public root: ${name}`);
    if (seen.has(name)) return;
    seen.add(name);
    for (const edge of moduleEdges(sources ? sources[name] : read(name), name)) {
      assert.ok(edge.startsWith("."), `${name}: external dependency ${edge}`);
      visit(path.posix.normalize(path.posix.join(path.posix.dirname(name), edge)));
    }
  };
  // Lite owns these two entry modules; their transitive dependencies must remain pure.
  seen.add(entry);
  for (const edge of moduleEdges(sources ? sources[entry] : read(entry), entry)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(entry), edge));
    if (target === "lite/app-state.js") {
      seen.add(target);
      for (const stateEdge of moduleEdges(sources ? sources[target] : read(target), target)) {
        visit(path.posix.normalize(path.posix.join("lite", stateEdge)));
      }
    } else visit(target);
  }
  return seen;
}

function assertFlatGray(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const declaration of text.matchAll(
    /(?:^|[;{])\s*(?:color|background-color|border(?:-(?:top|right|bottom|left))?-color|outline-color|accent-color)\s*:\s*([^;}]+)/gi,
  )) {
    assert.match(
      declaration[1].trim(),
      /^(?:var\(--[\w-]+\)|#[\da-f]+|rgba?\([^)]+\)|transparent|currentColor|black|white|inherit|initial|unset)(?:\s*!important)?$/i,
      declaration[0],
    );
  }
  assert.doesNotMatch(text, /@import|(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(|url\s*\(/i);
  assert.doesNotMatch(
    text,
    /(?:box-shadow|text-shadow|filter|backdrop-filter|mask-image)\s*:\s*(?!none\s*[;}])[^;}]+/i,
  );
  for (const match of text.matchAll(/#([\da-f]{3,8})\b/gi)) {
    const hex = match[1];
    assert.ok([3, 4, 6, 8].includes(hex.length), `invalid hex ${match[0]}`);
    const channels = hex.length < 5 ? hex.slice(0, 3).split("") : hex.slice(0, 6).match(/../g);
    assert.ok(
      channels.every((channel) => channel === channels[0]),
      `colored value ${match[0]}`,
    );
  }
  for (const match of text.matchAll(/rgba?\(([^)]+)\)/gi)) {
    const channels = match[1]
      .trim()
      .split(/[\s,/]+/)
      .slice(0, 3)
      .map(Number);
    assert.ok(channels.length === 3 && channels.every((v) => Number.isFinite(v) && v === channels[0]), match[0]);
  }
  assert.doesNotMatch(text, /\b(?:hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i);
}

test("Lite module graph reaches shared locale but no Waifu/cost/assets runtime", () => {
  const graph = assertPureGraph("lite/app.js");
  assert.ok(graph.has("locale.js"));
  assert.ok(graph.has("dashboard-view-utils.js"));
  assert.ok(graph.has("dashboard-activity.js"));
  assert.ok(graph.has("lite/runtime.js"));
  assert.ok(graph.has("calendar.js"));
  for (const name of graph) {
    assert.doesNotMatch(
      read(name),
      /\/api\/status|autoRefreshEnabled|snapshotId|snapshotPending|trendHistory|codexUsageAutoRefresh|manualOnly|usage-synced/,
      name,
    );
  }
});

test("graph guard rejects transitive re-exports, lazy Waifu imports and computed imports", () => {
  for (const injected of [
    'export * from "./i18n.js";',
    'import("./pricing-models.js");',
    'import "./dashboard-runtime.js";',
    'import "./usage-dashboard-state.js";',
    'import("./overview-trend-data.js");',
    "import(target);",
  ]) {
    assert.throws(() =>
      assertPureGraph("lite/app.js", { "lite/app.js": 'import "../shared.js";', "shared.js": injected }),
    );
  }
});

test("Lite builds six cards and two timeline modes, with no removed controls", () => {
  assert.equal([...html.matchAll(/<article class="metric">/g)].length, 6);
  for (const id of ["totalTokens", "inputTokens", "cachedTokens", "outputTokens", "reasoningTokens", "cacheHitRate"]) {
    assert.equal([...html.matchAll(new RegExp(`id="${id}"`, "g"))].length, 1);
  }
  assert.deepEqual(
    [...html.matchAll(/data-timeline-mode="([^"]+)"/g)].map((m) => m[1]),
    ["channel", "model"],
  );
  assert.doesNotMatch(
    html,
    /id="(?:themeToggle|calendarZone[^" ]*|share[^" ]*|pricing[^" ]*|achievement[^" ]*|cost[^" ]*)"/i,
  );
  assert.match(html, /href="\/lite\/styles\.css"/);
  assert.doesNotMatch(html, /href="\/styles\.css"/);
});

test("first frame fixes dark and preserves only the locale preference", () => {
  const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(bootstrap, /dataset\.theme = "dark"/);
  assert.deepEqual(
    [...bootstrap.matchAll(/localStorage\.getItem\("([^"]+)"\)/g)].map((m) => m[1]),
    ["codexUsageLocale"],
  );
  assert.doesNotMatch(
    app,
    /codexUsageTheme|codexUsageCalendarZone|calendarZone=(?:utc|local)|spotlight|materialmask|--mouse|--pointer/i,
  );
});

test("CSS and canvas palette are flat grayscale; pointer handling retains tooltip behavior", () => {
  assertFlatGray(css);
  assertFlatGray(app.match(/#[\da-f]{6}\b/gi).join(" "));
  assert.match(css, /-webkit-text-stroke:/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(app, /timelineChart\.addEventListener\("pointermove"/);
  assert.match(app, /showTimelineTooltip\(row, event\)/);
});

function liteController(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const requests = [];
  const state = createDashboardViewState();
  const rendered = [];
  class Events {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
    }
    addEventListener(name, handler) {
      this.listeners.set(name, handler);
    }
    snapshot(revision, tasks = []) {
      this.listeners.get("activity-state")({ data: JSON.stringify({ epoch: "a", revision, tasks, errors: [] }) });
    }
    close() {
      this.closed = true;
    }
  }
  const runtime = createLiteRuntime({
    state,
    window: { EventSource: Events, setInterval, clearInterval, setTimeout, clearTimeout },
    document: { querySelector: () => null, hidden: true },
    fetch(url, options) {
      const { promise, resolve } = Promise.withResolvers();
      requests.push({
        url: new URL(url, "http://localhost"),
        ...options,
        respond(data, status = 200) {
          resolve(Response.json(data, { status }));
        },
        resolve,
      });
      return promise;
    },
    render: () => rendered.push(state.summary),
    clearQuotaNotice() {},
    updateRangeControls() {},
    reconcileQuotaSourceSelection() {},
    isQuotaPreset: (preset) => preset.startsWith("quota_"),
    ...overrides,
  });
  runtime.initialize();
  t.after(runtime.dispose);
  return { state, runtime, requests, rendered };
}

const flushReads = () => new Promise((resolve) => setImmediate(resolve));
const published = (total, extra = {}) => ({
  metadata: { homes: [] },
  summary: { totals: { total } },
  usageVersion: "published",
  checkedAt: "2026-12-01T00:00:00Z",
  ...extra,
});

test("Lite controller observes passive activity across disconnects and never starts a read on reconnect", async (t) => {
  const { runtime, state, requests } = liteController(t);
  const events = state.usageEventsSource;
  assert.equal(events.url, "/api/usage-events?watch=0");
  assert.equal(events.listeners.has("usage-synced"), false);
  for (const key of ["autoRefreshTimer", "autoRefreshEnabled", "snapshotId", "snapshotPending", "fingerprint"])
    assert.equal(key in state, false, key);
  const reading = runtime.loadUsage();
  const task = state.runtimeTasks[0];
  assert.equal(requests[0].headers["X-Usage-Request-Id"], task.id);
  events.snapshot(8, [{ id: "http", requestId: task.id, state: "running", phase: "reading" }]);
  events.snapshot(7);
  assert.equal(state.runtimeRemoteTasks[0].id, "http");
  events.onerror();
  assert.equal(task.disconnected, true);
  assert.equal(state.runtimeRemoteTasks.length, 0);
  events.onopen();
  events.snapshot(1);
  assert.equal(task.disconnected, false);
  assert.equal(state.runtimeRevision, 1);
  requests[0].respond(published(1));
  await reading;
  t.mock.timers.tick(121_000);
  assert.equal(requests.length, 1);
  runtime.dispose();
  events.snapshot(4);
  assert.equal(state.runtimeRevision, 1);
  assert.ok(events.closed);
  assert.equal(state.relativeTimeTimer, null);
});

test("Lite controller drains late range responses without parsing and ignores late JSON from an earlier same range", async (t) => {
  const { runtime, state, requests, rendered } = liteController(t);
  const parsed = Promise.withResolvers();
  const first = runtime.loadUsage();
  requests[0].resolve({ ok: true, json: () => parsed.promise });
  await flushReads();
  state.preset = "all";
  const second = runtime.loadUsage();
  state.preset = "today";
  const latest = runtime.loadUsage();
  requests[2].respond(published(12));
  await latest;
  const stale = Response.json(published(7));
  const decode = t.mock.method(stale, "json");
  requests[1].resolve(stale);
  parsed.resolve(published(5));
  await Promise.all([first, second]);
  assert.equal(stale.bodyUsed, true);
  assert.equal(decode.mock.callCount(), 0);
  assert.deepEqual(rendered, [published(12).summary]);
  assert.deepEqual(state.runtimeTasks, []);
});

test("Lite controller follows one manual acquisition through range changes and verifies publication before paint", async (t) => {
  const { runtime, state, requests, rendered } = liteController(t);
  const done = runtime.requestManualRefresh();
  runtime.requestManualRefresh();
  state.preset = "all";
  await runtime.loadUsage();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  const checkedAt = "2026-12-02T12:00:00Z";
  requests[0].respond({ checkedAt });
  await flushReads();
  assert.equal(requests[1].url.searchParams.get("preset"), "all");
  Object.assign(state, {
    preset: "custom",
    startDate: "2026-11-30",
    endDate: "2026-12-01",
    excludedHomes: ["one", "two"],
  });
  const chosen = runtime.loadUsage();
  assert.ok(requests[1].signal.aborted);
  requests[1].respond(published(1));
  requests[2].respond({ code: "SOURCE_UPDATE_PENDING" }, 409);
  await flushReads();
  t.mock.timers.tick(1000);
  await flushReads();
  requests[3].respond(published(3, { usageVersion: null }));
  await flushReads();
  t.mock.timers.tick(2000);
  await flushReads();
  assert.equal(state.lastSuccessfulCheck, null);
  assert.equal(rendered.length, 0);
  requests[4].respond(published(4));
  await Promise.all([chosen, done]);
  assert.equal(state.lastSuccessfulCheck, checkedAt);
  assert.deepEqual(rendered, [published(4).summary]);
  assert.deepEqual(state.runtimeTasks, []);
  for (const read of requests.slice(2)) {
    assert.deepEqual(Object.fromEntries(read.url.searchParams), {
      preset: "custom",
      bucket: "hour",
      view: "dashboard",
      startDate: state.startDate,
      endDate: state.endDate,
      exclude: "one,two",
      published: "1",
    });
    assert.deepEqual(read.headers, requests[0].headers);
  }
});

test("Lite controller preserves the previous view on timeout and cancels pending publication retries on disposal", async (t) => {
  const { runtime, state, requests } = liteController(t);
  const previous = published(12);
  state.summary = previous.summary;
  state.lastSuccessfulCheck = previous.checkedAt;
  const timeout = runtime.requestManualRefresh();
  t.mock.timers.tick(300_000);
  await timeout;
  assert.ok(requests[0].signal.aborted);
  assert.equal(state.runtimeErrors.length, 1);
  assert.equal(state.runtimeTasks.length, 0);
  const next = runtime.requestManualRefresh();
  requests[0].respond({ checkedAt: "2026-12-02T12:00:00Z" });
  requests[1].respond({ checkedAt: "2026-12-03T12:00:00Z" });
  await flushReads();
  requests[2].respond({ code: "SOURCE_UPDATE_PENDING" }, 409);
  await flushReads();
  runtime.dispose();
  await next;
  t.mock.timers.tick(300_000);
  await flushReads();
  assert.equal(requests.length, 3);
  assert.equal(state.lastSuccessfulCheck, previous.checkedAt);
  assert.equal(state.summary, previous.summary);
  assert.deepEqual(state.runtimeTasks, []);
});

test("Lite controller keeps import completion tied to the required source version after an empty first read", async (t) => {
  const { runtime, state, requests, rendered } = liteController(t);
  const empty = runtime.loadUsage();
  requests[0].respond({ code: "USAGE_INDEX_UNAVAILABLE", error: "Refresh to load records." }, 409);
  await empty;
  assert.ok(state.emptySummaryMessage);
  assert.deepEqual(state.runtimeErrors, []);
  const activity = runtime.beginRuntimeTask("import", { user: true });
  const options = { activity, requiredSourceVersion: "new", confirmSync: true };
  const mismatch = runtime.loadUsage(options);
  requests[1].respond(published(5, { sourceVersion: "old" }));
  await assert.rejects(mismatch);
  assert.equal(state.metadata, null);
  const imported = runtime.loadUsage(options);
  requests[2].respond(published(9, { sourceVersion: "new" }));
  const result = await imported;
  assert.equal(result.sourceVersion, "new");
  assert.deepEqual(rendered, [null, result.summary]);
  assert.equal(state.emptySummaryMessage, null);
  assert.deepEqual(state.runtimeTasks, [activity]);
  runtime.finishRuntimeTask(activity);
});

test("Lite refreshes once and reads the range chosen during synchronization", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  const server = createUsageServer(fixture.options);
  const initial = Promise.withResolvers();
  const manual = Promise.withResolvers();
  let browser;
  t.after(async () => {
    initial.resolve();
    manual.resolve();
    await browser?.close();
    await server.close();
    fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: "en-US" });
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("codexUsageAutoRefresh", "on"));
  const reads = [];
  const events = [];
  let refreshes = 0;
  page.on("request", (request) => events.push(new URL(request.url()).pathname));
  await page.route("**/api/usage?*", async (route) => {
    reads.push(new URL(route.request().url()).searchParams);
    if (reads.length === 1) await initial.promise;
    await route.continue();
  });
  await page.route("**/api/usage/refresh", async (route) => {
    assert.equal(route.request().method(), "POST");
    refreshes++;
    await manual.promise;
    await route.continue();
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: "Refresh now" });
  const busy = page.locator('#manualRefreshButton[aria-busy="true"]');
  const idle = page.locator('#manualRefreshButton[aria-busy="false"]');
  await busy.waitFor();
  assert.equal(await busy.locator("svg").evaluate((svg) => svg.getAnimations().length), 1);
  initial.resolve();
  await idle.waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button.press("Enter");
  await busy.waitFor();
  await button.press("Space");
  await page.locator('[data-preset="all"]').click();
  assert.equal(await busy.locator("svg").evaluate((svg) => svg.getAnimations().length), 0);
  const response = page.waitForResponse((res) => new URL(res.url()).searchParams.get("preset") === "all");
  manual.resolve();
  const dashboard = await (await response).json();
  assert.equal(dashboard.summary.totals.total, 310);
  assert.equal(dashboard.snapshotId, undefined);
  await idle.waitFor();
  assert.equal(refreshes, 1);
  assert.equal(reads.length, 2);
  assert.ok(reads.every((params) => params.get("published") === "1" && !params.has("freeze")));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.clock.runFor(121_000);
  assert.equal(reads.length, 2);
  assert.equal(events.includes("/api/status"), false);
  assert.equal(await page.locator("#autoRefreshToggle").count(), 0);
});

test("Lite desktop imports, filters and removes an explicit source without a manual refresh or loss of history", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  const server = createUsageServer({ ...fixture.options, extraHomes: "" });
  let browser;
  t.after(async () => {
    await browser?.close();
    await server.close();
    fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: "zh-CN" });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(new URL(request.url())));
  await page.route("**/api/imports/discover", (route) =>
    route.fulfill({ json: { candidates: [{ kind: "codex", path: fixture.codexHome }] } }),
  );
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('[data-preset="all"]').click();
  await page.locator("#addImportButton").click();
  await page.locator("#submitImportButton").click();
  const waitForView = (total, sources) =>
    page.waitForFunction(
      async ([expected, count]) => {
        const { state } = await import("/lite/app-state.js");
        return (
          !state.runtimeTasks.length &&
          state.summary?.totals.total === expected &&
          state.metadata.imports.length === count
        );
      },
      [total, sources],
    );
  await waitForView(310, 1);
  const source = page.locator("#sourcePicker input[data-source-id]");
  await source.press("Space");
  await waitForView(0, 1);
  await source.press("Space");
  await waitForView(310, 1);
  await page.keyboard.press("Escape");
  await page.locator("#homeList [data-import-action='remove']").click();
  await waitForView(310, 0);
  assert.equal(
    requests.some((url) => url.pathname === "/api/usage/refresh"),
    false,
  );
  const reads = requests.filter((url) => url.pathname === "/api/usage");
  assert.ok(reads.every((url) => url.searchParams.get("published") === "1"));
  assert.equal(reads.filter((url) => url.searchParams.has("exclude")).length, 1);
  assert.deepEqual(errors, []);
});

test("visible series use distinct patterns even when filters bring back previously colliding names", () => {
  const slots = new Map();
  const names = Array.from({ length: 19 }, (_, i) => `model-${i}`);
  assignChartPatternSlots(names, slots);
  assert.equal(new Set(names.slice(0, 16).map((name) => slots.get(name))).size, 16);
  assert.equal(slots.get(names[0]), slots.get(names[16]));
  const active = ["new", names[16], names[0], names[12]];
  const remembered = slots.get(names[12]);
  assignChartPatternSlots(active, slots);
  assert.equal(new Set(active.map((name) => slots.get(name))).size, active.length);
  assert.equal(slots.get(names[12]), remembered);
  const previous = new Map(slots);
  assignChartPatternSlots([...active].reverse(), slots);
  assert.deepEqual(slots, previous);
});

test("Lite uses matching patterns in narrow stacked bars, legend and details and can trace one model", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  let browser;
  const server = createUsageServer(fixture.options);
  t.after(async () => {
    await browser?.close();
    await server.close();
    fixture.close();
  });
  for (const [index, file] of fixture.rolloutFiles.entries()) {
    const lines = fs.readFileSync(file, "utf8").trim().replace("gpt-6-sol", `model-${index}`).split("\n");
    const event = lines.pop();
    for (let day = 1; day <= 16; day++) lines.push(event.replace("11-16", `11-${String(day).padStart(2, "0")}`));
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
  }
  await listenOnFetchPort(server);
  const seed = await fetch(`http://127.0.0.1:${server.address().port}/api/usage/refresh`, { method: "POST" });
  assert.equal(seed.status, 200, await seed.text());
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('[data-preset="all"]').click();
  await page.locator('[data-timeline-mode="model"]').click();
  await page.waitForFunction(() => document.querySelectorAll("#timelineLegend button").length === 4);
  const { legend, details } = await page.evaluate(() => ({
    legend: Array.from(document.querySelectorAll(".timeline-legend-swatch"), (node) => node.style.background),
    details: Array.from(document.querySelectorAll(".bar-fill"), (node) => node.style.background),
  }));
  assert.equal(new Set(legend).size, 4);
  assert.deepEqual(legend, details);
  const canvas = page.locator("#timelineChart");
  const barShades = await canvas.evaluate((node) => {
    const ratio = node.width / node.clientWidth;
    const pixels = node
      .getContext("2d")
      .getImageData(66 * ratio, 20 * ratio, node.width - 86 * ratio, node.height - 64 * ratio).data;
    const shades = new Set();
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] === 255) shades.add(pixels[i]);
    return [...shades];
  });
  for (const shade of [0xde, 0x73, 0xf5, 0x40]) assert.ok(barShades.includes(shade), `missing fill/ink level ${shade}`);
  const pixels = () => canvas.evaluate((node) => node.toDataURL());
  const before = await pixels();
  const key = page.locator("#timelineLegend button").nth(1);
  await key.press("Enter");
  assert.equal(await key.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#detailList .series-muted").count(), 3);
  assert.notEqual(await pixels(), before);
  await key.press("Space");
  assert.equal(await pixels(), before);
  assert.equal(await page.locator("#detailList .series-muted").count(), 0);
});

test("style guard rejects color, shadow, gradient and material image counterexamples", () => {
  for (const injected of [
    "color:red",
    "color:#aabbcc",
    "color:rgba(1,2,3,.5)",
    "box-shadow:0 0 3px #fff",
    "filter:blur(1px)",
    "background:linear-gradient(#111,#222)",
    'background:url("skin.png")',
  ]) {
    assert.throws(() => assertFlatGray(`.bad{${injected}}`), injected);
  }
});

test("calendar keeps ordered cross-month endpoints and closes a same-day range", () => {
  assert.deepEqual(selectDateRange({ startDate: "2026-12-01", field: "end" }, "2026-11-30"), {
    startDate: "2026-11-30",
    endDate: "2026-12-01",
    field: "start",
    complete: true,
  });
  const same = selectDateRange({ startDate: "2026-11-30", field: "end" }, "2026-11-30");
  const sameHtml = renderDatePickerHtml({ ...same, viewDate: new Date(2026, 10, 1) });
  assert.match(sameHtml, /data-date="2026-11-30" class="[^"]*range-start range-end"/);
  const crossHtml = renderDatePickerHtml({
    viewDate: new Date(2026, 10, 1),
    startDate: "2026-11-30",
    endDate: "2026-12-01",
  });
  assert.match(crossHtml, /data-date="2026-12-01" class="date-picker-day outside-month selected range-end"/);
  assert.equal([...crossHtml.matchAll(/data-date="/g)].length, 42);
});

test("period search/sort/detail preserve escaped names, exact totals and missing-detail evidence", () => {
  const row = (key, total) => ({
    key,
    name: key,
    periods: { today: { total }, all: { total, inputUnavailableTokens: total } },
  });
  const rows = filterPeriodComparisonRows([row("zero", 0), row("ALPHA<script>", 9), row("beta", 20)]);
  assert.equal(rows.length, 2);
  const descending = nextComparisonSort(null, "all");
  const ascending = nextComparisonSort(descending, "all");
  const table = renderPeriodComparisonTableHtml(rows, { sort: ascending });
  assert.ok(table.indexOf("alpha&lt;script&gt;") < table.indexOf("beta"));
  assert.match(table, /aria-sort="ascending"/);
  const filtered = renderPeriodComparisonTableHtml(rows, {
    query: "ALPHA",
    expanded: { kind: "model", key: "ALPHA<script>", period: "all" },
    totals: { all: { total: 29 } },
  });
  assert.match(filtered, /comparison-detail-row/);
  assert.match(filtered, /明细未提供/);
  assert.match(filtered, /title="29"/);
  assert.doesNotMatch(filtered, /<script>|>beta</);
  assert.match(renderPeriodComparisonTableHtml(rows, { query: "missing" }), /没有匹配/);
});

test("scanned homes and explicit imports keep their removal policy with or without published statistics", () => {
  const imports = [
    { id: "agy", kind: "antigravity", path: "/default/antigravity" },
    { id: "claude", kind: "claude", path: "/default/claude" },
    { id: "custom", kind: "antigravity", path: "/custom/agy", imported: true },
    { id: "omp", kind: "omp", path: "/omp", approvedScanRoots: ["/omp/sessions"] },
  ];
  for (const homes of [[], imports.map(({ id, kind, path }) => ({ id, kind, path }))]) {
    const rows = homeRowsFromMetadata({ homes, imports });
    assert.equal(rows.length, 4);
    assert.deepEqual(
      rows.filter((home) => home.imported).map((home) => home.id),
      ["custom", "omp"],
    );
    const html = renderHomesHtml(rows, { canModify: true });
    assert.doesNotMatch(html, /data-import-path="\/default\//);
    assert.match(html, /data-import-path="\/custom\/agy"/);
    assert.match(html, /data-import-path="\/omp"/);
    assert.doesNotMatch(renderHomesHtml(rows), /data-import-action/);
  }
  const legacy = homeRowsFromMetadata({
    imports: [{ path: "/legacy" }, { id: "bad", path: "/missing", type: "unsupported" }],
  });
  assert.equal(renderHomesHtml(legacy, { canModify: true }).match(/data-import-action/g)?.length, 2);
});

test("source exclusions remain visible, escaped and keyboard-native", () => {
  const homes = [{ id: "own", label: "<fixture>", path: 'E:/fixture/"unsafe"', kind: "codex" }];
  const options = renderSourceOptionsHtml(homes, ["own"]);
  assert.match(options, /type="checkbox" data-source-id="own"/);
  assert.doesNotMatch(options, / checked|<fixture>/);
  assert.match(options, /&lt;fixture&gt;/);
  assert.match(options, /不计入统计/);
  assert.match(renderHomesHtml(homes, { excludedIds: ["own"] }), /home-row excluded/);
});
