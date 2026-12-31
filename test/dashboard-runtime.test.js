import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";
import { createDashboardRuntime } from "../public/dashboard-runtime.js";
import { createDashboardState } from "../public/usage-dashboard-state.js";
import { createModuleBoundaryProbe } from "../test-support/module-boundary-probe.mjs";
import { createUsageContractFixture } from "../test-support/usage-contract-fixture.mjs";

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function usage(version = "v1", extra = {}) {
  return {
    metadata: { homes: [] },
    summary: { totals: { totalTokens: 123 } },
    fingerprint: `f-${version}`,
    usageVersion: version,
    checkedAt: "2026-11-17T01:00:00Z",
    ...extra,
  };
}

function fixture({ route, hooks = {}, paint = false, stored = null } = {}) {
  const state = createDashboardState();
  let time = Date.parse("2026-11-17T01:00:00Z");
  let sequence = 0;
  const nodes = new Map();
  const listeners = new Map();
  const timers = new Map();
  const frames = new Map();
  const events = [];
  const requests = [];
  const calls = { load: 0, check: 0, query: 0, render: 0, status: 0, imports: 0 };
  const writes = [];
  const document = {
    hidden: !paint,
    activeElement: null,
    querySelector(selector) {
      if (!nodes.has(selector)) {
        const classes = new Set();
        nodes.set(selector, {
          hidden: false,
          disabled: false,
          textContent: "",
          dataset: {},
          value: "",
          classList: {
            toggle(name, on) {
              if (on) classes.add(name);
              else classes.delete(name);
            },
            contains: (name) => classes.has(name),
          },
          attributes: {},
          setAttribute(name, value) {
            this.attributes[name] = value;
          },
          contains: () => false,
          focus() {
            document.activeElement = this;
          },
        });
      }
      return nodes.get(selector);
    },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn);
    },
  };
  const schedule = (callback, ms, interval = false) => {
    const id = ++sequence;
    timers.set(id, { callback, at: time + ms, ms, interval });
    return id;
  };
  const window = {
    setTimeout: (callback, ms) => schedule(callback, ms),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (callback, ms) => schedule(callback, ms, true),
    clearInterval: (id) => timers.delete(id),
    requestAnimationFrame(callback) {
      const id = ++sequence;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    EventSource: class {
      constructor(url) {
        this.url = url;
        this.listeners = new Map();
        events.push(this);
      }
      addEventListener(name, fn) {
        this.listeners.set(name, fn);
      }
      emit(name, data) {
        this.listeners.get(name)?.({ data: JSON.stringify(data) });
      }
      close() {
        this.closed = true;
      }
    },
  };
  let runtime;
  const context = {
    state,
    document,
    window,
    now: () => time,
    storage: { getItem: () => stored, setItem: (...args) => writes.push(args) },
    fetch: async (url, init) => {
      requests.push({ url, init });
      const result = await (route?.(url, init) ?? {
        payload: url.startsWith("/api/status")
          ? { changed: false, usageVersion: "v1", checkedAt: "2026-11-17T01:00:00Z" }
          : usage(),
      });
      const status = result.status ?? 200;
      return { ok: status >= 200 && status < 300, status, json: async () => result.payload };
    },
    render: () => {
      calls.render++;
    },
    loadUsage: (...args) => {
      calls.load++;
      return runtime.loadUsage(...args);
    },
    checkForUpdates: (...args) => {
      calls.check++;
      return runtime.checkForUpdates(...args);
    },
    usageQuery: (...args) => {
      calls.query++;
      return runtime.usageQuery(...args);
    },
    setAutoRefreshStatus: (...args) => {
      calls.status++;
      return runtime.setAutoRefreshStatus(...args);
    },
    clearQuotaNotice() {},
    reconcileQuotaSourceSelection() {},
    updateRangeControls() {},
    renderUnavailableQuota(reason) {
      context.unavailable = reason;
    },
    quotaWindowAvailability: () => ({ available: true }),
    isQuotaPreset: (value) => value.startsWith("quota_"),
    pollImportTask: () => {
      calls.imports++;
    },
  };
  runtime = createDashboardRuntime(context, hooks);
  return {
    state,
    runtime,
    context,
    calls,
    requests,
    nodes,
    events,
    timers,
    frames,
    listeners,
    writes,
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > time || !timers.has(id)) continue;
        if (timer.interval) timer.at += timer.ms;
        else timers.delete(id);
        timer.callback();
      }
    },
    paint() {
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        callback();
      }
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("manual refresh coalesces clicks and ends after painting even when later work remains", async (t) => {
  const visual = [];
  const optional = deferred();
  const h = fixture({
    paint: true,
    hooks: { onRefreshBusy: (active) => visual.push(active), afterUsage: () => optional.promise },
    route: () => ({ payload: usage("manual", { updatePending: true }) }),
  });
  t.after(h.runtime.dispose);
  const loading = h.runtime.requestManualRefresh();
  assert.equal(h.runtime.requestManualRefresh(), undefined);
  await flush();
  assert.deepEqual(visual, [true]);
  assert.equal(h.requests.length, 1);
  assert.equal(h.calls.render, 1);
  h.paint();
  assert.deepEqual(visual, [true]);
  h.paint();
  await h.runtime.activeUsageLoadDone;
  assert.deepEqual(visual, [true, false]);
  assert.equal(h.state.runtimeTasks.length, 0);
  assert.equal(h.state.lastSuccessfulCheck, null);
  optional.resolve();
  await loading;
});

test("manual refresh joins a strict read and ignores an older status reply after painting", async (t) => {
  const strict = deferred();
  const status = deferred();
  const visual = [];
  const h = fixture({
    hooks: { onRefreshBusy: (active) => visual.push(active) },
    route: (url) => (url.startsWith("/api/status") ? status.promise : strict.promise),
  });
  t.after(h.runtime.dispose);
  h.runtime.startUsageEventsStream();
  const importing = h.runtime.beginRuntimeTask("import", { user: true });
  const automatic = h.runtime.loadUsage({ preserveView: true });
  const checking = h.runtime.checkForUpdates();
  void h.runtime.reloadSyncedUsage("joined", {
    confirmation: { usageVersion: "joined", checkedAt: "2026-11-16T01:00:00Z" },
  });
  const refresh = h.runtime.requestManualRefresh();
  assert.equal(h.state.runtimeTasks.find((task) => task.user)?.priority, 0);
  h.events[0].emit("usage-synced", { usageVersion: "joined" });
  assert.equal(h.requests.length, 2);
  strict.resolve({ payload: usage("joined") });
  await refresh;
  await automatic;
  status.resolve({ payload: { changed: true, usageVersion: "older", checkedAt: "2026-11-16T01:00:00Z" } });
  await checking;
  assert.equal(h.requests.length, 2);
  assert.equal(h.state.fingerprint, "f-joined");
  assert.equal(h.state.lastSuccessfulCheck, usage().checkedAt);
  assert.deepEqual(visual, [true], "joining and finishing a manual read keeps the ongoing import visible");
  h.runtime.finishRuntimeTask(importing);
  assert.deepEqual(visual, [true, false]);
});

test("a queued manual refresh supplies the strict confirmation for an indexed first read", async (t) => {
  const indexed = deferred();
  const h = fixture({
    route: (url) => (url.includes("allowIndexed=1") ? indexed.promise : { payload: usage("confirmed") }),
  });
  t.after(h.runtime.dispose);
  void h.runtime.loadUsage({ allowIndexed: true });
  const refresh = h.runtime.requestManualRefresh();
  indexed.resolve({ payload: usage("indexed", { provisional: true, usageVersion: null }) });
  await refresh;
  await h.runtime.activeUsageLoadDone;
  assert.equal(h.requests.length, 2);
  assert.doesNotMatch(h.requests[1].url, /allowIndexed|skipCheck/);
  assert.equal(h.state.fingerprint, "f-confirmed");
});

test("manual refresh waits for proof through repeated 409s and stops a hung request at the click deadline", async (t) => {
  let attempts = 0;
  const visual = [];
  const h = fixture({
    hooks: { onRefreshBusy: (active) => visual.push(active) },
    route: (_url, { signal }) => {
      if (++attempts === 1)
        return { payload: usage("uncertain", { sourceVersion: "config", usageVersion: null, updatePending: false }) };
      if (attempts <= 32) return { status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } };
      if (attempts === 33) return { payload: usage("confirmed") };
      if (attempts === 34)
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        );
      return { payload: usage("archive", { usageVersion: null, updatePending: false }) };
    },
  });
  t.after(h.runtime.dispose);
  const refresh = h.runtime.requestManualRefresh();
  for (let i = 1; i <= 32; i++) {
    await flush();
    assert.equal(h.calls.render, 0);
    const delay = Math.min(i, 5) * 1_000;
    h.advance(delay - 1);
    assert.equal(h.requests.length, i);
    h.advance(1);
  }
  await refresh;
  assert.equal(h.state.fingerprint, "f-confirmed");
  const previousTime = h.state.lastSuccessfulCheck;
  const hung = h.runtime.requestManualRefresh();
  h.advance(299_999);
  assert.equal(h.runtime.requestManualRefresh(), undefined);
  assert.equal(h.requests.at(-1).init.signal.aborted, false);
  h.advance(1);
  await hung;
  assert.equal(h.requests.at(-1).init.signal.aborted, true);
  assert.equal(h.state.fingerprint, "f-confirmed");
  assert.equal(h.state.lastSuccessfulCheck, previousTime);
  assert.match(h.state.runtimeErrors[0].message, /刷新超时/);
  assert.deepEqual(visual, [true, false, true, false]);
  await h.runtime.requestManualRefresh();
  assert.equal(h.state.fingerprint, "f-archive");
});

test("paused manual refresh waits for initialization and reuses its new snapshot for quota reconciliation", async (t) => {
  const initial = deferred();
  const reconciled = deferred();
  let quotaUnavailable = false;
  const h = fixture({
    route: (url) => {
      if (quotaUnavailable) return { status: 409, payload: { code: "QUOTA_WINDOW_UNAVAILABLE" } };
      if (url.includes("skipCheck=1") && url.includes("freeze=1")) return initial.promise;
      if (url.includes("snapshot=fresh")) return reconciled.promise;
      return { payload: usage("fresh", { snapshotId: "fresh", usageVersion: null }) };
    },
  });
  t.after(h.runtime.dispose);
  h.state.preset = "quota_5h";
  h.context.reconcileQuotaSourceSelection = (_metadata, selection) => {
    if (selection) selection.preset = "today";
  };
  h.runtime.setAutoRefreshEnabled(false);
  const refresh = h.runtime.requestManualRefresh();
  assert.equal(h.requests.length, 1);
  initial.resolve({ payload: usage("initial", { snapshotId: "old", usageVersion: null }) });
  await flush();
  assert.equal(h.state.snapshotId, "old");
  assert.equal(h.state.preset, "quota_5h");
  assert.equal(h.requests.length, 3);
  const queries = h.requests.map(({ url }) => new URL(url, "http://localhost").searchParams);
  assert.equal(queries[1].get("freeze"), "1");
  assert.equal(queries[1].has("skipCheck"), false);
  assert.equal(queries[1].has("snapshot"), false);
  assert.equal(queries[2].get("snapshot"), "fresh");
  assert.equal(queries[2].has("freeze"), false);
  reconciled.resolve({ payload: usage("reconciled", { snapshotId: "fresh", usageVersion: null }) });
  await refresh;
  assert.equal(h.state.snapshotId, "fresh");
  assert.equal(h.state.preset, "today");
  assert.equal(h.state.autoRefreshTimer, null);
  assert.equal(h.events[0].url, "/api/usage-events?watch=0");
  assert.deepEqual(h.writes, [["codexUsageAutoRefresh", "off"]]);
  quotaUnavailable = true;
  await h.runtime.requestManualRefresh();
  assert.equal(h.requests.length, 4);
  assert.equal(h.state.snapshotId, "fresh");
  assert.equal(h.state.fingerprint, "f-reconciled");
  assert.equal(h.state.runtimeErrors.length, 1);
});

test("a newer filter aborts a manual request and rejects its late response", async (t) => {
  const late = deferred();
  const h = fixture({
    route: (url) => (url.includes("preset=today") ? late.promise : { payload: usage("new-filter") }),
  });
  t.after(h.runtime.dispose);
  const refresh = h.runtime.requestManualRefresh();
  h.state.preset = "all";
  h.runtime.refreshViewForFilters();
  await h.runtime.activeUsageLoadDone;
  late.resolve({ payload: usage("old-filter") });
  await refresh;
  await flush();
  assert.equal(h.requests[0].init.signal.aborted, true);
  assert.equal(h.state.fingerprint, "f-new-filter");
  assert.equal(h.calls.render, 1);
});

test("indexed first paint is visible before strict refresh, and a newer range wins even after a late ready event", async () => {
  const strict = new Map();
  const observed = [];
  const h = fixture({
    hooks: { onUsage: (data) => observed.push([data.summary.totals.totalTokens, Boolean(data.provisional)]) },
    route(url) {
      const params = new URL(url, "http://localhost").searchParams;
      const range = params.get("preset");
      if (params.has("allowIndexed"))
        return {
          payload: usage("old", {
            provisional: true,
            updatePending: true,
            usageVersion: null,
            summary: { totals: { totalTokens: range === "today" ? 11 : 22 } },
          }),
        };
      const gate = deferred();
      strict.set(range, gate);
      return gate.promise;
    },
  });
  h.runtime.initializeAutoRefresh();
  const first = h.runtime.loadUsage({ allowIndexed: true });
  await flush();
  assert.equal(h.state.summary?.totals.totalTokens, 11, "show existing facts while the live response is held");
  assert.equal(h.state.lastSuccessfulCheck, null);
  assert.equal(strict.has("today"), true);
  h.state.preset = "month";
  h.runtime.refreshViewForFilters();
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 22);
  h.events[0].emit("usage-synced", { usageVersion: "v2" });
  strict.get("today").resolve({ payload: usage("v1") });
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 22);
  strict.get("month").resolve({ payload: usage("v2") });
  await flush();
  await first;
  assert.equal(h.state.summary.totals.totalTokens, 123);
  assert.deepEqual(observed, [
    [11, true],
    [22, true],
    [123, false],
  ]);
  assert.equal(h.state.lastSuccessfulCheck, "2026-11-17T01:00:00Z");
  assert.equal(h.requests.filter((r) => r.url.includes("allowIndexed=1")).length, 2);
  h.runtime.dispose();
});

test("persistent 409s can paint newly indexed tokens while preserving strict backoff and confirmation", async () => {
  const refreshed = deferred();
  let authoritative = false,
    probes = 0,
    strict = 0;
  const indexed = (totalTokens) =>
    usage("index", {
      provisional: true,
      updatePending: true,
      usageVersion: null,
      summary: { totals: { totalTokens } },
    });
  const h = fixture({
    route(url) {
      const params = new URL(url, "http://localhost").searchParams;
      if (params.has("refreshIndexed")) {
        assert.equal(params.get("allowIndexed"), "1");
        assert.equal(params.get("preset"), "today");
        probes++;
        return probes === 1 ? { payload: indexed(22) } : refreshed.promise;
      }
      if (params.has("allowIndexed")) return { payload: indexed(11) };
      strict++;
      return authoritative
        ? { payload: usage("new", { usageVersion: null, updatePending: true }) }
        : { status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } };
    },
  });
  h.runtime.initializeAutoRefresh();
  await h.runtime.loadUsage({ allowIndexed: true });
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 11);
  for (let second = 1; second <= 14; second++) {
    h.advance(1000);
    await flush();
  }
  assert.equal(probes, 0);
  h.advance(1000);
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 22);
  assert.equal(h.state.provisional, true);
  assert.equal(h.state.lastSuccessfulCheck, null);
  for (let second = 16; second <= 34; second++) {
    h.advance(1000);
    await flush();
  }
  assert.equal(probes, 2);
  const before = strict;
  authoritative = true;
  h.advance(5000);
  await flush();
  assert.equal(strict, before + 1, "a slow secondary index read must not stall authoritative retries");
  assert.equal(h.state.provisional, false, "a full response can itself still be waiting for publication");
  assert.equal(h.state.summary.totals.totalTokens, 123);
  refreshed.resolve({ payload: indexed(33) });
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 123, "a late supplemental index cannot replace a full result");
  assert.equal(h.state.lastSuccessfulCheck, null);
  h.runtime.dispose();
});

for (const action of ["range", "pause"]) {
  test(`late indexed refresh cannot replace a subsequent ${action} selection`, async () => {
    const oldProbe = deferred();
    const indexed = (totalTokens) =>
      usage("index", {
        provisional: true,
        updatePending: true,
        usageVersion: null,
        summary: { totals: { totalTokens } },
      });
    let probes = 0;
    const h = fixture({
      route(url) {
        const params = new URL(url, "http://localhost").searchParams;
        if (params.has("refreshIndexed")) {
          probes++;
          return probes === 1 ? { status: 204 } : oldProbe.promise;
        }
        if (params.get("preset") === "month" || params.has("freeze")) {
          return { payload: usage("new", { snapshotId: params.has("freeze") ? "frozen" : null }) };
        }
        if (params.has("allowIndexed")) return { payload: indexed(11) };
        return { status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } };
      },
    });
    h.runtime.initializeAutoRefresh();
    await h.runtime.loadUsage({ allowIndexed: true });
    await flush();
    for (let second = 0; second < 30; second++) {
      h.advance(1000);
      await flush();
    }
    assert.equal(probes, 2);
    assert.equal(h.state.summary.totals.totalTokens, 11, "204 preserves the visible indexed facts");
    if (action === "pause") h.runtime.setAutoRefreshEnabled(false);
    else {
      h.state.preset = "month";
      h.runtime.refreshViewForFilters();
    }
    await flush();
    oldProbe.resolve({ payload: indexed(77) });
    await flush();
    assert.equal(h.state.provisional, false);
    assert.equal(h.state.summary.totals.totalTokens, 123);
    assert.equal(h.state.snapshotId, action === "pause" ? "frozen" : null);
    h.runtime.dispose();
  });
}

test("a paused page asks for a real frozen snapshot; a pending live result cannot replace it", async () => {
  const strict = deferred();
  const frozen = usage("frozen", { snapshotId: "snap", summary: { totals: { totalTokens: 99 } } });
  const h = fixture({
    route(url) {
      const params = new URL(url, "http://localhost").searchParams;
      if (params.has("freeze") || params.has("snapshot")) {
        assert.equal(params.has("allowIndexed"), false);
        return { payload: frozen };
      }
      if (params.has("allowIndexed"))
        return { payload: usage("index", { provisional: true, updatePending: true, usageVersion: null }) };
      return strict.promise;
    },
  });
  h.runtime.initializeAutoRefresh();
  const live = h.runtime.loadUsage({ allowIndexed: true });
  await flush();
  assert.equal(h.state.provisional, true);
  h.runtime.setAutoRefreshEnabled(false);
  await flush();
  strict.resolve({ payload: usage("late") });
  await live;
  await flush();
  assert.equal(h.state.provisional, false);
  assert.equal(h.state.snapshotId, "snap");
  h.runtime.refreshViewForFilters();
  await flush();
  assert.match(h.requests.at(-1).url, /snapshot=snap/);
  assert.equal(h.state.summary.totals.totalTokens, 99);
  h.runtime.dispose();
});

test("only the current freeze can unlock range selection, including failure and empty sources", async (t) => {
  const abandoned = deferred();
  const current = deferred();
  const reads = [abandoned.promise, current.promise, { payload: usage("empty", { snapshotId: "empty" }) }];
  const h = fixture({ stored: "off", route: () => reads.shift() });
  t.after(h.runtime.dispose);
  h.runtime.initializeAutoRefresh();
  const first = h.runtime.loadUsage();
  assert.equal(h.state.snapshotPending, true);
  h.runtime.setAutoRefreshEnabled(true, { checkNow: false });
  assert.equal(h.state.snapshotPending, false);
  h.runtime.setAutoRefreshEnabled(false);
  assert.equal(h.state.snapshotPending, true);
  abandoned.resolve({ payload: usage("old", { snapshotId: "discarded" }) });
  await first;
  assert.equal(h.state.snapshotPending, true);
  assert.equal(h.state.snapshotId, null);
  current.resolve({ status: 503, payload: { error: "store busy" } });
  await h.runtime.activeUsageLoadDone;
  assert.equal(h.state.snapshotPending, false);
  assert.ok(h.state.runtimeErrors.length);
  h.runtime.refreshViewForFilters();
  assert.equal(h.state.snapshotPending, true);
  await h.runtime.activeUsageLoadDone;
  assert.equal(h.state.snapshotId, "empty");
  assert.equal(h.state.snapshotPending, false);
});

test("a failed confirmation preserves the indexed range, timestamp and failure label until a strict retry", async () => {
  let confirmed = false;
  const h = fixture({
    route(url) {
      if (url.startsWith("/api/status")) return { payload: { changed: true, usageVersion: "current" } };
      if (url.includes("allowIndexed=1"))
        return {
          payload: usage("old", {
            provisional: true,
            updatePending: true,
            usageVersion: null,
            summary: { totals: { totalTokens: 11 } },
          }),
        };
      return confirmed ? { payload: usage("current") } : { status: 503, payload: { error: "store busy" } };
    },
  });
  h.runtime.initializeAutoRefresh();
  await h.runtime.loadUsage({ allowIndexed: true });
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 11);
  assert.equal(h.state.provisional, true);
  assert.equal(h.state.lastSuccessfulCheck, null);
  assert.equal(h.nodes.get("#autoRefreshError").textContent, "同步失败，仍显示索引数据 · 详情 ›");
  confirmed = true;
  await h.runtime.checkForUpdates();
  await flush();
  assert.equal(h.state.summary.totals.totalTokens, 123);
  assert.equal(h.state.provisional, false);
  assert.equal(h.nodes.get("#autoRefreshError").hidden, true);
  h.runtime.dispose();
});

test("pure runtime executes refresh, freeze, SSE and dispose with exclusive modules forbidden (positive control)", async (t) => {
  const isolated = createUsageContractFixture();
  t.after(isolated.close);
  const forbiddenModules = [
    "public/i18n.js",
    "public/waifu-locale.js",
    "public/app.js",
    "public/achievement-events.js",
    "public/pricing-models.js",
    "public/share-card-data.js",
    "public/cost-currency.js",
    "public/waifu-timeline.js",
  ];
  const probe = createModuleBoundaryProbe(isolated.root, { forbiddenModules });
  const url = (file) => new URL(`../public/${file}`, import.meta.url).href;
  const source = `
    import assert from 'node:assert/strict';
    import {createDashboardRuntime} from ${JSON.stringify(url("dashboard-runtime.js"))};
    import {createDashboardState} from ${JSON.stringify(url("usage-dashboard-state.js"))};
    ${usage.toString()}
    ${fixture.toString()}
    const h=fixture();
    h.runtime.initializeAutoRefresh();
    await h.runtime.loadUsage();
    h.runtime.startAutoRefresh();
    await h.runtime.checkForUpdates();
    h.events[0].emit('usage-synced',{usageVersion:'v1'});
    assert.equal(h.calls.render,1);
    h.runtime.setAutoRefreshEnabled(false);
    await h.runtime.activeUsageLoadDone;
    assert.equal(h.events.at(-1).url,'/api/usage-events?watch=0');
    assert.match(h.requests.at(-1).url,/freeze=1/);
    assert.equal(h.events.at(-1).listeners.has('achievement-state'),false);
    assert.deepEqual(Object.keys(h.state).filter(key=>/pricing|achievement|share|cost|usdToCny/i.test(key)),[]);
    h.runtime.dispose();
    assert.equal(h.timers.size,0);
    assert.equal(h.events.at(-1).closed,true);
    console.log('pure runtime passed');
  `;
  const run = promisify(execFile);
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", source], {
    env: probe.env,
    windowsHide: true,
  });
  assert.equal(stdout.trim(), "pure runtime passed");
  assert.equal(probe.read().filter((event) => event.forbidden).length, 0);
  for (const file of ["i18n.js", "pricing-models.js", "achievement-events.js"]) {
    await assert.rejects(
      run(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url(file))})`], {
        env: probe.env,
        windowsHide: true,
      }),
      (error) => error.stderr.includes("MODULE_BOUNDARY_MODULE"),
    );
  }
  const common = await readFile(new URL("../public/dashboard-runtime.js", import.meta.url), "utf8");
  assert.doesNotMatch(common, /pricing|achievement|preserveShare|costEstimate|usdToCny|shareSummary|更新价格|货币/iu);
});

test("latest filter wins across ABA and version confirmation waits for the matching paint", async (t) => {
  const replies = [deferred(), deferred(), deferred()];
  const committed = [];
  let request = 0;
  const h = fixture({
    paint: true,
    route: () => replies[request++].promise,
    hooks: { onUsage: (data) => committed.push(data.fingerprint) },
  });
  t.after(h.runtime.dispose);
  const pendingLoads = [];
  const loadUsage = h.context.loadUsage;
  h.context.loadUsage = (...args) => {
    const pending = loadUsage(...args);
    pendingLoads.push(pending);
    return pending;
  };
  h.state.bucket = "day";
  const completions = [];
  for (const preset of ["week", "month", "week"]) {
    h.state.preset = preset;
    h.runtime.refreshViewForFilters();
    completions.push(h.runtime.activeUsageLoadDone);
  }
  assert.deepEqual(
    h.requests.map(({ url }) => new URL(url, "http://localhost").searchParams.get("preset")),
    ["week", "month", "week"],
  );
  assert.equal(h.requests[0].url, h.requests[2].url);

  const [oldDone, , currentDone] = completions;
  let finished = false;
  currentDone.then(() => {
    finished = true;
  });
  replies[1].resolve({
    payload: usage("middle", { summary: { range: { preset: "month" }, totals: { totalTokens: 333 } } }),
  });
  await flush();
  assert.deepEqual(committed, [], "the superseded month cannot commit while the latest week is pending");
  await pendingLoads[1];

  const week = { preset: "week", start: "2026-11-16T00:00:00Z", end: "2026-11-22T23:59:59.999Z" };
  const latest = usage("v2", { summary: { range: week, totals: { totalTokens: 222 } } });
  replies[2].resolve({ payload: latest });
  await flush();
  assert.equal(finished, false);
  assert.equal(h.calls.render, 1);
  assert.equal(h.state.lastSuccessfulCheck, null);
  h.paint();
  h.paint();
  await currentDone;
  assert.equal(h.state.lastSuccessfulCheck, "2026-11-17T01:00:00Z");
  replies[0].resolve({ payload: usage("v1", { summary: { range: week, totals: { totalTokens: 111 } } }) });
  await flush();
  assert.deepEqual(committed, ["f-v2"], "the late week must be discarded even though its range matches");
  await pendingLoads[0];
  await oldDone;
  assert.deepEqual(h.state.summary, latest.summary);
  assert.equal(h.state.fingerprint, latest.fingerprint);
  assert.equal(h.calls.render, 1);
  assert.equal(h.calls.load, 3, "filter refresh passes through the controller load wrapper");
  assert.ok(h.calls.query >= 4);
  assert.ok(h.calls.status > 0);
});

test("pending retries wake once, retain completion and stop cleanly on dispose", async (t) => {
  let count = 0;
  const h = fixture({
    route: () =>
      ++count === 1 ? { status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } } : { payload: usage("v2") },
  });
  t.after(h.runtime.dispose);
  const load = h.runtime.loadUsage();
  const done = h.runtime.activeUsageLoadDone;
  await flush();
  assert.equal(h.state.runtimeTasks[0].phase, "source-pending");
  assert.equal(h.requests.length, 1);
  h.advance(1000);
  await done;
  await load;
  assert.equal(h.requests.length, 2);
  assert.equal(h.calls.render, 1);
  const waiting = fixture({ route: () => ({ status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } }) });
  const stopped = waiting.runtime.loadUsage();
  const stoppedDone = waiting.runtime.activeUsageLoadDone;
  await flush();
  waiting.runtime.dispose();
  waiting.runtime.dispose();
  await stoppedDone;
  await stopped;
  waiting.advance(60_000);
  await waiting.runtime.loadUsage();
  assert.equal(waiting.requests.length, 1);
  assert.equal(waiting.timers.size, 0);
  assert.equal(waiting.calls.render, 0);
  assert.equal(waiting.state.runtimeTasks.length, 0);
});

test("a pending status check keeps the displayed dashboard until the next publication", async (t) => {
  let locked = false;
  const h = fixture({
    route: () =>
      locked
        ? { status: 409, payload: { code: "SOURCE_UPDATE_PENDING" } }
        : { payload: usage(h.calls.render ? "v2" : "v1") },
  });
  t.after(h.runtime.dispose);
  await h.runtime.loadUsage();
  locked = true;
  const check = h.runtime.checkForUpdates();
  await flush();
  for (let attempt = 0; attempt < 32; attempt++) {
    h.advance(5000);
    await flush();
  }
  assert.equal(h.state.fingerprint, "f-v1");
  assert.deepEqual(h.state.runtimeErrors, []);
  locked = false;
  h.advance(5000);
  await check;
  assert.equal(h.state.fingerprint, "f-v2");
  assert.deepEqual(h.state.runtimeErrors, []);
});

test("SSE reconnect coalesces behind an active load and status confirmation cannot advance an unpainted version", async (t) => {
  const gate = deferred();
  let calls = 0;
  const h = fixture({
    route: (url) =>
      url.startsWith("/api/status")
        ? { payload: { changed: false, usageVersion: "v2", checkedAt: "2026-11-17T01:05:00Z" } }
        : ++calls === 1
          ? gate.promise
          : { payload: usage("v2", { checkedAt: "2026-11-17T01:05:00Z" }) },
  });
  t.after(h.runtime.dispose);
  h.runtime.initializeAutoRefresh();
  const load = h.runtime.loadUsage();
  h.events[0].onopen();
  h.events[0].emit("usage-synced", { usageVersion: "v2" });
  h.events[0].emit("usage-synced", { usageVersion: "v3" });
  gate.resolve({ payload: usage() });
  await load;
  await h.runtime.activeUsageLoadDone;
  assert.equal(calls, 2, "one coalesced follow-up read");
  assert.equal(h.calls.load, 1);
  const before = h.calls.render;
  await h.runtime.checkForUpdates();
  assert.equal(h.calls.render, before);
  assert.equal(h.state.lastSuccessfulCheck, "2026-11-17T01:05:00Z");
  h.runtime.startAutoRefresh();
  h.advance(60_000);
  await flush();
  assert.ok(h.calls.check > 0, "interval calls use the controller check wrapper");
});

test("extension hooks preserve order while completion excludes optional follow-up work", async (t) => {
  const order = [],
    optional = deferred();
  let h;
  h = fixture({
    hooks: {
      onLoadStart: () => order.push("start"),
      onUsage: () => order.push("usage"),
      onError: () => order.push("error"),
      afterUsage() {
        order.push(`after:${h.state.runtimeTasks.length}`);
        return optional.promise;
      },
      onStreamOpen: () => order.push("open"),
      bindStream: () => {
        order.push("bind");
        return () => order.push("unbind");
      },
    },
  });
  t.after(h.runtime.dispose);
  h.runtime.initializeAutoRefresh();
  const load = h.runtime.loadUsage();
  let returned = false;
  load.then(() => {
    returned = true;
  });
  await h.runtime.activeUsageLoadDone;
  assert.equal(returned, false);
  assert.deepEqual(order, ["bind", "start", "usage", "after:0"]);
  optional.resolve();
  await load;
  h.state.autoRefreshEnabled = false;
  h.events[0].onopen();
  assert.equal(order.at(-1), "open");
  h.runtime.closeUsageEventsStream();
  assert.equal(order.at(-1), "unbind");
});

test("dispose releases paint listeners and ignores late reads without loading any extension", async () => {
  const h = fixture({ paint: true });
  const load = h.runtime.loadUsage();
  await flush();
  assert.equal(h.frames.size, 1);
  assert.equal(h.listeners.get("visibilitychange").size, 1);
  h.runtime.dispose();
  await load;
  await h.runtime.activeUsageLoadDone;
  assert.equal(h.frames.size, 0);
  assert.equal(h.listeners.get("visibilitychange").size, 0);
  assert.equal(h.state.lastSuccessfulCheck, null);
  const gate = deferred();
  const late = fixture({ route: () => gate.promise });
  const pending = late.runtime.loadUsage();
  late.runtime.dispose();
  gate.resolve({ payload: usage("late") });
  await pending;
  assert.equal(late.calls.render, 0);
  assert.equal(late.state.summary, null);
});

test("expired snapshots refreeze, quota failures stay local and load errors use the explicit hook", async (t) => {
  const errors = [];
  let count = 0;
  const h = fixture({
    route: () =>
      ++count === 1
        ? { status: 410, payload: { code: "SNAPSHOT_EXPIRED" } }
        : { payload: usage("frozen", { snapshotId: "replacement" }) },
    hooks: { onError: (error, options) => errors.push({ error, options }) },
  });
  t.after(h.runtime.dispose);
  h.state.autoRefreshEnabled = false;
  h.state.snapshotId = "expired";
  await h.runtime.loadUsage({ skipCheck: true });
  await h.runtime.activeUsageLoadDone;
  assert.match(h.requests[0].url, /snapshot=expired/);
  assert.match(h.requests[1].url, /freeze=1/);
  assert.equal(h.state.snapshotId, "replacement");
  assert.equal(errors.length, 0, "automatic snapshot recovery does not report a failed range");
  const quota = fixture({
    route: () => ({ status: 413, payload: { quota: { marker: "latest" }, message: "too many" } }),
    hooks: { onError: (error, options) => errors.push({ error, options }) },
  });
  t.after(quota.runtime.dispose);
  quota.state.preset = "quota_5h";
  await quota.runtime.loadUsage({ preserveView: true });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error.status, 413);
  assert.equal(errors[0].options.preserveView, true);
  assert.equal(quota.state.summary, null);
  assert.equal(quota.state.quotaSnapshot.marker, "latest");
  assert.equal(quota.state.runtimeErrors[0].message, "限额统计暂不可用");
  assert.equal(quota.calls.render, 0);
  assert.ok(quota.context.unavailable);
});
