import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { renderDatePickerHtml, selectDateRange } from "../public/calendar.js";
import { createDashboardViewState } from "../public/dashboard-activity.js";
import { assignChartPatternSlots, axisScale, formatAmount, visibleTimelineRows } from "../public/lite/timeline.js";
import { createLiteRuntime } from "../public/lite/runtime.js";
import {
  filterPeriodComparisonRows,
  formatUsageTooltip,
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

function assertFlatPalette(source) {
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
      channels.every((channel) => channel === channels[0]) ||
        (hex.length === 6 &&
          /--[a-z-]+:\s*$/i.test(text.slice(0, match.index)) &&
          (["c5c1ff", "212034", "38374e"].includes(hex) ||
            (Math.abs(parseInt(channels[0], 16) - parseInt(channels[1], 16)) <= 2 &&
              Math.abs(parseInt(channels[0], 16) - parseInt(channels[2], 16)) <= 20))),
      `unexpected colour or literal outside the palette: ${match[0]}`,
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
  assert.ok(graph.has("lite/timeline-view.js"));
  assert.ok(graph.has("lite/timeline.js"));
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

test("Lite keeps its flat ink palette and one selection accent, with no theme or material layer", () => {
  assertFlatPalette(css);
  assert.match(css, /--canvas:\s*#16161d;/);
  assert.match(css, /--accent:\s*#c5c1ff;/);
  const view = read("lite/timeline-view.js");
  assert.doesNotMatch(app + view, /#[\da-f]{6}\b/i);
  const timeline = read("lite/timeline.js");
  assert.deepEqual(new Set(timeline.match(/#[\da-f]{6}\b/gi)), new Set(["#757588", "#d8d8e5", "#d5d5e7", "#555568"]));
  assert.match(html, /class="brand-mark"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(view, /timelineChart\.addEventListener\("pointermove"/);
  assert.match(view, /showTimelineTooltip\(barAt\(timelineChart, event\), event\)/);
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

test("Lite rolls the visible published view once per service day, including on wake, without checking sources", async (t) => {
  const document = Object.assign(new EventTarget(), { hidden: true, querySelector: () => null });
  const { runtime, state, requests } = liteController(t, { document });
  const boundary = { asOf: "2026-12-30T23:59:58+08:00", nextChangeAt: "2026-12-31T00:00:00+08:00" };
  const start = runtime.loadUsage();
  requests[0].respond(published(1140, { metadata: { retention: boundary } }));
  await start;
  const original = state.lastSuccessfulCheck;
  document.hidden = false;
  t.mock.timers.tick(1999);
  assert.equal(requests.length, 1);
  t.mock.timers.tick(1);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 2);
  document.hidden = true;
  requests[1].respond(
    published(140, {
      metadata: { retention: { asOf: boundary.nextChangeAt, nextChangeAt: "2027-01-01T00:00:00+08:00" } },
      checkedAt: boundary.nextChangeAt,
    }),
  );
  await flushReads();
  assert.equal(state.summary.totals.total, 140);
  assert.equal(state.lastSuccessfulCheck, original);
  t.mock.timers.tick(86_400_001);
  assert.equal(requests.length, 2);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.url.searchParams.get("published") === "1" && !request.method));
  document.hidden = true;
  requests[2].respond(published(100));
  await flushReads();
  assert.equal(state.summary.totals.total, 100);
  assert.equal(state.lastSuccessfulCheck, original);
});

test("Lite merges a day boundary into the pending manual refresh and cancels its timer on exit", async (t) => {
  const document = Object.assign(new EventTarget(), { hidden: true, querySelector: () => null });
  const { runtime, requests } = liteController(t, { document });
  const response = published(50, {
    metadata: { retention: { asOf: "2026-12-30T23:59:58+08:00", nextChangeAt: "2026-12-31T00:00:00+08:00" } },
  });
  const start = runtime.loadUsage();
  requests[0].respond(response);
  await start;
  document.hidden = false;
  const done = runtime.requestManualRefresh();
  t.mock.timers.tick(2000);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, "POST");
  requests[1].respond({ checkedAt: "2026-12-31T00:00:00+08:00" });
  await flushReads();
  document.hidden = true;
  requests[2].respond(
    published(50, {
      metadata: { retention: { asOf: "2026-12-31T00:00:00+08:00", nextChangeAt: "2027-01-01T00:00:00+08:00" } },
    }),
  );
  await done;
  runtime.dispose();
  document.hidden = false;
  t.mock.timers.tick(86_400_001);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 3);
});

test("a late response for yesterday never postpones the new day's published read", async (t) => {
  const document = Object.assign(new EventTarget(), { hidden: true, querySelector: () => null });
  const { runtime, state, requests } = liteController(t, { document });
  const yesterday = published(100, {
    metadata: { retention: { asOf: "2026-12-30T23:59:58+08:00", nextChangeAt: "2026-12-31T00:00:00+08:00" } },
  });
  const start = runtime.loadUsage();
  requests[0].respond(yesterday);
  await start;
  document.hidden = false;
  state.preset = "all";
  const range = runtime.loadUsage();
  t.mock.timers.tick(2001);
  assert.equal(requests.length, 2);
  document.hidden = true;
  requests[1].respond(yesterday);
  await range;
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 3);
  assert.equal(requests[2].url.searchParams.get("preset"), "all");
  document.hidden = true;
  requests[2].respond(published(80));
  await flushReads();
  assert.equal(state.summary.totals.total, 80);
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
  const dashboard = await page.evaluateHandle(async () => (await import("/lite/app-state.js")).state);
  const waitForView = (total, sources) =>
    page.waitForFunction(
      ([state, expected, count]) => {
        return (
          !state.runtimeTasks.length &&
          state.summary?.totals.total === expected &&
          state.metadata.imports.length === count
        );
      },
      [dashboard, total, sources],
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

test("Lite restores the last displayed custom range after another range fails", async (t) => {
  let updates = 0;
  const { runtime, state, requests } = liteController(t, { updateRangeControls: () => updates++ });
  const selection = { preset: "custom", bucket: "day", startDate: "2026-11-02", endDate: "2026-11-05" };
  Object.assign(state, selection);
  const first = runtime.loadUsage();
  requests[0].respond(published(19));
  await first;
  Object.assign(state, { preset: "month", startDate: "", endDate: "" });
  const next = runtime.loadUsage();
  requests[1].respond({ error: "unavailable" }, 500);
  await next;
  assert.equal(updates, 2);
  for (const [field, value] of Object.entries(selection)) assert.equal(state[field], value);
  assert.equal(state.summary.totals.total, 19);
  assert.match(state.runtimeErrors.at(-1).message, /本月加载失败，仍显示/);
});

test("Lite desktop first read, composition, period drilldown and keyboard range controls stay usable in both languages", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  const server = createUsageServer(fixture.options);
  let browser;
  t.after(async () => {
    await browser?.close();
    await server.close();
    fixture.close();
  });
  for (const [index, file] of fixture.rolloutFiles.entries()) {
    const name = `reasoning-with-a-very-long-name-suffix${index}`;
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("gpt-6-sol", name));
  }
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: "zh-CN" });
  page.setDefaultTimeout(8_000);
  const find = (selector) => page.locator(selector);
  const errors = [];
  let refreshes = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/usage/refresh") refreshes++;
  });
  const waitPreset = (preset) =>
    page.waitForFunction(
      (expected) =>
        document.querySelector(".period-comparison-grid").dataset.period === expected &&
        document.querySelector("#manualRefreshButton").ariaBusy === "false",
      preset,
    );

  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await find("#initialPanel").waitFor();
  assert.equal(refreshes, 0);
  assert.equal(await find(".topbar h1").textContent(), "Agent Usage");
  await find("#initialReadButton").press("Enter");
  await waitPreset("today");
  assert.equal(refreshes, 1);
  assert.equal(await find("#initialPanel").isVisible(), false);
  await find('[data-preset="all"]').click();
  await waitPreset("all");
  assert.equal(await find("#totalTokens").textContent(), "310");
  assert.equal(await find("#comparisonSummary").isVisible(), false);
  assert.equal(await find(".single-interval #timelineLegend button").count(), 4);
  assert.equal(await find("#timelineLegend .bar-percent").first().textContent(), "38.7%");
  assert.equal(await find("#modelComparisonTable .name-tail").first().textContent(), "suffix0");
  await find("#timelineChart").focus();
  await find("#timelineChart").press("Home");
  assert.match(await find("#usageTooltip").innerText(), /310/);
  await page.keyboard.press("Escape");
  assert.equal(await find("#usageTooltip").isVisible(), false);
  await find('[data-timeline-mode="channel"]').click();
  assert.equal(await find(".single-series #timelineLegend button").count(), 1);
  await find('[data-timeline-mode="model"]').click();

  const modelTable = find("#modelComparisonTable");
  const sort = modelTable.locator('[data-comparison-sort][data-period="all"]');
  assert.equal(await sort.locator("..").getAttribute("aria-sort"), "descending");
  await sort.click();
  assert.equal(await sort.locator("..").getAttribute("aria-sort"), "ascending");
  const first = modelTable.locator('[data-period-expand][data-period="all"]').first();
  assert.equal(await first.textContent(), "30");
  await first.press("Enter");
  assert.match(await modelTable.locator(".comparison-detail-row").innerText(), /明细未提供/);
  assert.equal(await first.evaluate((node) => node === document.activeElement), true);
  await page.keyboard.press("Escape");
  assert.equal(await modelTable.locator(".comparison-detail-row").count(), 0);
  const search = find("#modelComparisonSearch");
  await search.click();
  await search.fill("suffix2");
  assert.equal(await modelTable.locator(".comparison-row-name").count(), 1);
  await search.press("Escape");
  assert.equal(await modelTable.locator(".comparison-row-name").count(), 4);

  const more = find("#recentMenuButton");
  await more.press("ArrowDown");
  assert.equal(await find("#recentRangeMenu [role=option]:focus").count(), 1);
  await page.keyboard.press("End");
  assert.equal(await find("#recentRangeMenu :focus").getAttribute("data-recent-option"), "去年");
  await page.keyboard.press("Escape");
  assert.equal(await more.evaluate((node) => node === document.activeElement), true);

  await find("#dateRangeButton").press("Enter");
  const day = find("#dateRangePicker [data-date]:focus");
  assert.equal(await day.count(), 1);
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.equal(await find("#dateRangePicker .preview").count(), 1);
  await page.keyboard.press("Enter");
  await waitPreset("custom");
  assert.equal(await find("#dateRangeButton").getAttribute("aria-expanded"), "false");
  assert.equal(await find(".period-comparison-grid").getAttribute("data-period"), "custom");
  await find('[data-quota-mode="quota_5h"]').click();
  await find(".metrics").waitFor({ state: "hidden" });
  await find("#languageToggle").click();
  assert.equal(await find("html").getAttribute("lang"), "en-US");
  assert.match(await find("#timelineRangeWarning").textContent(), /Codex/i);
  await find('[data-preset="all"]').click();
  await waitPreset("all");
  assert.equal(await find("#timelinePanelTitle").textContent(), "By model");
  assert.equal(await more.innerText(), "More");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await find("#addImportButton").click();
  await find("#closeImportButton").click();
  assert.equal(await find("#importDialog").isVisible(), false);
  assert.equal(refreshes, 1);
  assert.deepEqual(errors, []);
});

test("Lite tooltips compact totals, details, counts and channels without changing the shared default", () => {
  const row = {
    total: { total: 1_763_714_901, input: 1_005_000, output: 310 },
    unavailableTokensByField: { input: 0, output: 0 },
    count: 22_484,
    sessions: 1_984,
    channels: [{ name: "Codex", total: { total: 347_500_771 } }],
  };
  const html = formatUsageTooltip(row, null, { formatAmount });
  for (const amount of ["1.76B", "1.01M", "310", "22.48K", "1.98K", "347.50M"]) {
    assert.ok(html.includes(`>${amount}</span>`), amount);
  }
  assert.match(formatUsageTooltip(row), /1,763,714,901/);
});

test("Lite opens a retained week from a real 92-day published profile without re-reading its source files", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const firstMs = Date.parse("2025-09-30T12:00:00+08:00");
  const fixture = createLiteEditionFixture({ firstMs });
  const server = createUsageServer({
    ...fixture.options,
    databaseFile: undefined,
    importStoreFile: undefined,
    calendarTimeZone: "Asia/Shanghai",
    retentionNow: "2025-12-31T13:00:00+08:00",
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    await server.close();
    fixture.close();
  });
  // 93 consecutive service days. The first one must never reach the published dashboard.
  for (const [index, file] of fixture.rolloutFiles.entries()) {
    const lines = fs.readFileSync(file, "utf8").trim().split("\n");
    const event = JSON.parse(lines.pop());
    for (let i = 0; i < 93; i++) {
      event.timestamp = new Date(firstMs + i * 86_400_000 + index * 60_000).toISOString();
      lines.push(JSON.stringify(event));
    }
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
  }
  await listenOnFetchPort(server);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const seed = await fetch(`${origin}/api/usage/refresh`, { method: "POST" });
  assert.equal(seed.status, 200, await seed.text());
  fs.renameSync(fixture.codexHome, path.join(fixture.root, "offline"));
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.method() !== "GET") errors.push(request.url());
  });
  const read = async (preset, action) => {
    const [response] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).searchParams.get("preset") === preset),
      action(),
    ]);
    assert.equal(new URL(response.url()).searchParams.get("published"), "1");
    const payload = await response.json();
    assert.equal(response.status(), 200, payload.error);
    await page.locator(`.period-comparison-grid[data-period="${preset}"]`).waitFor();
    return payload;
  };
  await page.goto(origin);
  await page.locator('[data-recent-option="7天"]').waitFor({ state: "attached" });
  const { summary, metadata, checkedAt } = await read("all", () => page.locator('[data-preset="all"]').click());
  assert.equal(metadata.retention.startDate, "2025-10-01");
  assert.equal(summary.totals.total, 92 * 310);
  assert.equal(summary.timeline.length, 14);
  const chart = page.locator("#timelineChart");
  const initialWidth = await chart.evaluate((canvas) => canvas.width);
  await chart.press("Home");
  // A queued layout change can repaint the canvas after the keyboard selection.
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction((width) => document.querySelector("#timelineChart").width !== width, initialWidth);
  assert.match(await chart.getAttribute("aria-label"), /2025-10-01 to 2025-10-05/);
  const week = await read("custom", () => chart.press("Enter"));
  assert.equal(week.summary.timeline.length, 5);
  assert.equal(week.summary.totals.total, 5 * 310);
  assert.equal(week.summary.totals.total, summary.timeline[0].total.total);
  assert.equal(week.checkedAt, checkedAt);
  assert.deepEqual(errors, []);
});

test("Lite limits calendar navigation to service days and opens clipped weeks with the keyboard and mouse", async (t) => {
  const runtime = await resolveLiteBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  const server = createUsageServer(fixture.options);
  let browser;
  t.after(async () => {
    await browser?.close();
    await server.close();
    fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    timezoneId: "America/Los_Angeles",
  });
  page.setDefaultTimeout(6000);
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("codexUsageExcludedHomes", '["excluded"]'));
  const reads = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.method() !== "GET") errors.push(request.url());
  });
  let offset = 0;
  const day = (index) => new Date(Date.UTC(2026, 9, 1 + offset + index)).toISOString().slice(0, 10);
  const groups = [
    { name: "alpha", total: { total: 10 } },
    { name: "beta", total: { total: 20 } },
  ];
  await page.route("**/api/usage?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    reads.push(Object.fromEntries(params));
    const preset = params.get("preset");
    const all = preset === "all";
    const startDate = day(0);
    const requestedEnd = params.get("endDate") || "2026-12-31";
    const first = params.get("startDate") || startDate;
    const coverage = requestedEnd < startDate ? "outside" : first < startDate ? "partial" : "full";
    const effective = first < startDate ? startDate : first;
    const range = {
      preset,
      coverage,
      bucket: all ? "week" : "day",
      timeZone: "Asia/Shanghai",
      start: `${effective}T00:00:00+08:00`,
      end: `${requestedEnd}T23:59:59+08:00`,
    };
    const dates = all ? [offset < 4 ? "2026-09-28" : "2026-10-05", "2026-12-28"] : [effective, requestedEnd];
    const timeline = dates.map((key) => ({ key, models: groups, channels: groups, total: { total: 30 } }));
    const retention = {
      days: 92,
      startDate,
      endDate: day(91),
      asOf: `${day(91)}T23:00:00+08:00`,
      nextChangeAt: `${day(92)}T00:00:00+08:00`,
    };
    return route.fulfill({
      json: published(60, {
        metadata: { retention, homes: [], calendarContext: { timeZone: "Asia/Shanghai" } },
        summary: { range, timeline, models: groups, channels: groups, totals: { total: 60 } },
      }),
    });
  });
  const find = (selector) => page.locator(selector);
  const canvas = find("#timelineChart");
  const all = find('[data-preset="all"]');
  const waitForRange = (name) => find(`.period-comparison-grid[data-period="${name}"]`).waitFor();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await waitForRange("today");
  assert.match(await all.getAttribute("title"), /2026-10-01/);
  await find("#recentMenuButton").click();
  await find('[data-recent-option="7天"]').click();
  await waitForRange("recent");
  assert.equal(reads.at(-1).recentValue, "7天");
  assert.equal(await find("#recentLabel").textContent(), "近 7 天");

  await all.click();
  await waitForRange("all");
  await find("#timelineLegend button").first().press("Enter");
  await canvas.press("Home");
  assert.match(await canvas.getAttribute("aria-label"), /2026-10-01 至 2026-10-04.*Enter/);
  await canvas.press("Enter");
  await waitForRange("custom");
  assert.equal(reads.at(-1).startDate, "2026-10-01");
  assert.equal(reads.at(-1).endDate, "2026-10-04");
  assert.equal(await find("#clearSeries span").textContent(), "alpha");
  await find("#dateRangeButton").press("Enter");
  assert.ok(await find('[data-date="2026-09-30"]').isDisabled());
  assert.ok(await find('[data-date-picker-action="prev"]').isDisabled());
  await page.keyboard.press("ArrowLeft");
  assert.equal(await find("[data-date]:focus").getAttribute("data-date"), "2026-10-01");
  await page.keyboard.press("Escape");
  await find("#manualRefreshButton[aria-busy=false]").waitFor();
  offset = 1;
  await page.clock.fastForward(3601000);
  await find('#dateRangeText:text("2026.10.02")').waitFor();
  assert.match(await find("#dateRangeButton").getAttribute("title"), /2026.10.01/);
  offset = 4;
  await page.clock.fastForward(3601000);
  await find("#viewAllButton").waitFor();
  assert.ok(await find(".metrics").isHidden());
  assert.match(await find("#timelineRangeWarning").textContent(), /超出保留范围/);
  await find("#viewAllButton").click();
  await waitForRange("all");
  await find("#languageToggle").click();
  assert.equal(await find('[data-recent-option="30天"]').textContent(), "Last 30 days");
  await canvas.press("End");
  assert.match(await canvas.getAttribute("aria-label"), /2026-12-28 to 2026-12-31/);
  const cursor = await find("#timelineCursor").boundingBox();
  await page.mouse.click(cursor.x + cursor.width / 2, cursor.y + cursor.height / 2);
  await waitForRange("custom");
  assert.equal(reads.at(-1).startDate, "2026-12-28");
  assert.equal(reads.at(-1).endDate, "2026-12-31");
  await find("#dateRangeButton").press("Enter");
  await page.keyboard.press("PageDown");
  assert.equal(await find("[data-date]:focus").getAttribute("data-date"), "2027-01-04");
  assert.ok(await find('[data-date-picker-action="next"]').isDisabled());
  assert.ok(await find('[data-date="2027-01-05"]').isDisabled());
  assert.ok(reads.every((read) => read.published === "1" && read.exclude === "excluded"));
  assert.deepEqual(errors, []);
});

test("Lite amounts retain small records and carry compact units at rounding boundaries", () => {
  assert.deepEqual([0, 7, -29, 310, 999, 1_000, -12_641, 999_999, 1e6, 1e9, 1e12].map(formatAmount), [
    "0",
    "7",
    "-29",
    "310",
    "999",
    "1.00K",
    "-12.64K",
    "1.00M",
    "1.00M",
    "1.00B",
    "1.00T",
  ]);
  const row = { key: "small", name: "small", periods: { today: { total: 310, input: 290, output: 20 } } };
  const table = renderPeriodComparisonTableHtml([row], {
    formatAmount,
    totals: row.periods,
    expanded: { kind: "model", key: row.key, period: "today" },
  });
  assert.equal(table.match(/title="310">310</g)?.length, 3);
  assert.match(table, /title="20">20</);
  assert.doesNotMatch(table, /0\.00M/);
  assert.match(renderPeriodComparisonTableHtml([row]), /title="310">0\.00M</);
});

test("Lite axes use whole counts and only remove calendar padding outside the reported dates", () => {
  for (const max of [0, 1, 2, 11, 17, 88, 360, 11730, 201_000, 8_720_300, 1e12]) {
    const { count, step, ceiling } = axisScale(max);
    assert.ok(count <= 5 && count >= 1);
    assert.ok(Number.isInteger(step) && step > 0);
    assert.equal(ceiling, step * count);
    assert.ok(ceiling >= max);
  }
  const rows = [20, 0, 11, 0, 0, 0, 0].map((total, index) => ({ key: `2026-11-0${index + 1}`, total: { total } }));
  const range = { timeZone: "Asia/Shanghai", preset: "month", bucket: "day", end: "2026-11-03T16:10:00Z" };
  assert.deepEqual(visibleTimelineRows(rows, range), rows.slice(0, 4));
  assert.deepEqual(visibleTimelineRows(rows, { ...range, preset: "week" }), rows.slice(0, 4));
  assert.equal(visibleTimelineRows(rows, { ...range, preset: "custom" }), rows);
  assert.equal(visibleTimelineRows(rows, { ...range, bucket: "quota_24h" }), rows);
  const hours = ["00:00", "01:00", "02:00", "03:00"].map((time) => ({ key: `2026-11-04 ${time}` }));
  const clock = { preset: "today", bucket: "hour", timeZone: "Asia/Shanghai", asOf: "2026-11-03T17:05:00Z" };
  assert.deepEqual(visibleTimelineRows(hours, clock), hours.slice(0, 2));
  rows[5].total.total = 1;
  assert.deepEqual(visibleTimelineRows(rows, range), rows.slice(0, 6));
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  // Repeated pixel reads can cause Chromium to change rasterizers mid-test.
  // Request the readback context from the outset for an exact pixel comparison.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive")
        document.querySelector("#timelineChart")?.getContext("2d", { willReadFrequently: true });
    });
  });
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
  // Stress narrow stacked bars independently of the desktop viewport.
  await canvas.evaluate((node) => {
    node.style.width = "320px";
  });
  await page.waitForFunction(() => document.querySelector("#timelineChart").width === 640);
  const barShades = await canvas.evaluate((node) => {
    const ratio = node.width / node.clientWidth;
    const pixels = node
      .getContext("2d")
      .getImageData(66 * ratio, 20 * ratio, node.width - 86 * ratio, node.height - 64 * ratio).data;
    const shades = new Set();
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] === 255) shades.add(pixels[i]);
    return [...shades];
  });
  for (const shade of [0xd8, 0x75, 0xd5, 0x55]) assert.ok(barShades.includes(shade), `missing fill/ink level ${shade}`);
  const pixels = () => canvas.evaluate((node) => node.toDataURL());
  const before = await pixels();
  const key = page.locator("#timelineLegend button").nth(1);
  await key.press("Enter");
  assert.equal(await key.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#detailList .series-muted").count(), 3);
  assert.notEqual(await pixels(), before);
  const name = await key.getAttribute("data-series");
  assert.equal(await page.locator("#clearSeries span").textContent(), name);
  assert.ok((await canvas.getAttribute("aria-label")).includes(name));
  assert.equal(await page.locator("#clearSeries").isVisible(), true);
  const tooltip = page.locator("#usageTooltip");
  await canvas.press("Home");
  assert.equal((await tooltip.locator(".tooltip-series").textContent()).trim(), name);
  const selected = await tooltip.locator(".tooltip-selection strong").textContent();
  const total = await tooltip.locator(".usage-tooltip-grid span").last().textContent();
  const share = await tooltip.locator(".tooltip-selection div span").textContent();
  assert.equal(
    share,
    `${((100 * Number(selected.replaceAll(",", ""))) / Number(total.replaceAll(",", ""))).toFixed(1)}%`,
  );
  assert.ok((await canvas.getAttribute("aria-label")).includes(`${name} ${selected} tokens, ${share}`));
  const cursor = await page.locator("#timelineCursor").boundingBox();
  const readout = await tooltip.boundingBox();
  assert.ok(readout.x > cursor.x + cursor.width || readout.x + readout.width < cursor.x);
  await canvas.press("End");
  assert.equal((await tooltip.locator(".tooltip-series").textContent()).trim(), name);
  await key.press("Space");
  assert.equal(await pixels(), before);
  assert.ok(!(await canvas.getAttribute("aria-label")).includes(name));
  assert.equal(await page.locator("#detailList .series-muted").count(), 0);
  await canvas.press("Home");
  assert.equal(await tooltip.locator(".tooltip-series").count(), 4);
  await key.press("Enter");
  await page.keyboard.press("Escape");
  assert.equal(await key.getAttribute("aria-pressed"), "false");
  assert.equal(await tooltip.isVisible(), false);
  assert.equal(await page.locator("#clearSeries").isVisible(), false);
  await key.press("Enter");
  await page.locator("#clearSeries").press("Enter");
  assert.equal(await key.getAttribute("aria-pressed"), "false");
  assert.equal(await canvas.evaluate((node) => node === document.activeElement), true);
});

test("style guard rejects color, shadow, gradient and material image counterexamples", () => {
  for (const injected of [
    "color:red",
    "color:#c5c1ff",
    "--ink:#d5a5c0",
    "color:#aabbcc",
    "color:rgba(1,2,3,.5)",
    "box-shadow:0 0 3px #fff",
    "filter:blur(1px)",
    "background:linear-gradient(#111,#222)",
    'background:url("skin.png")',
  ]) {
    assert.throws(() => assertFlatPalette(`.bad{${injected}}`), injected);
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

test("Lite ranks included directories first, then excluded ones, by lifetime tokens within each group", () => {
  const homes = homeRowsFromMetadata({
    homes: [
      { id: "off", path: "/off", totalTokens: 800 },
      { id: "first", path: "/first", kind: "codex", totalTokens: 50, eventCount: 90 },
      { id: "second", path: "/second", kind: "codex", totalTokens: 50 },
      { id: "big", path: "/big", kind: "codex", totalTokens: 500, eventCount: 1 },
      { id: "hidden", path: "/hidden", totalTokens: 900 },
    ],
    imports: [{ id: "new", path: "/new", imported: true }],
  });
  const excludedIds = ["off", "hidden"];
  const html = renderHomesHtml(homes, { excludedIds, sortByUsage: true });
  assert.deepEqual(
    Array.from(html.matchAll(/class="home-path" title="([^"]+)"/g), (match) => match[1]),
    ["/big", "/first", "/second", "/new", "/hidden", "/off"],
  );
  assert.deepEqual(
    homes.map((home) => home.id),
    ["off", "first", "second", "big", "hidden", "new"],
  );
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
