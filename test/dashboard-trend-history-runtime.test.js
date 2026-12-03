import assert from "node:assert/strict";
import test from "node:test";
import { createDashboardRuntime } from "../public/dashboard-runtime.js";
import { createDashboardState } from "../public/usage-dashboard-state.js";
import { TREND_AS_OF, TREND_HISTORY, TREND_TOTAL } from "../test-support/trend-history-fixture.js";

function dashboard({ preset = "today", history = false, asOf = TREND_AS_OF, ...fields } = {}) {
  return {
    metadata: { homes: [] },
    sourceVersion: "sources",
    usageVersion: "published",
    fingerprint: "fingerprint",
    updatePending: false,
    snapshotId: null,
    ...fields,
    summary: {
      range: { preset, start: `${asOf.slice(0, 10)}T00:00:00.000Z`, asOf, timeZone: "UTC" },
      totals: { total: history ? TREND_TOTAL : 42 },
      ...(history ? { trendHistory: { ...TREND_HISTORY, asOf } } : {}),
    },
  };
}

function setup(t, options = {}) {
  const state = Object.assign(createDashboardState(), options.state);
  const requests = [];
  const notifications = [];
  const applied = [];
  const runtime = createDashboardRuntime(
    {
      state,
      document: {
        hidden: true,
        documentElement: { dataset: { edition: options.edition ?? "waifu" } },
        querySelector: () => null,
      },
      window: globalThis,
      storage: {},
      fetch: (url, init) => {
        const { promise, resolve } = Promise.withResolvers();
        requests.push({
          params: new URL(url, "http://localhost").searchParams,
          signal: init.signal,
          reply: (data, status = 200) => resolve({ status, ok: status >= 200 && status < 300, json: async () => data }),
        });
        return promise;
      },
      now: () => Date.parse(TREND_AS_OF),
      render() {},
      updateRangeControls() {},
      clearQuotaNotice() {},
      reconcileQuotaSourceSelection() {},
      isQuotaPreset: () => false,
    },
    {
      onUsage: (data) => applied.push(data),
      onTrendHistoryChange: () => notifications.push(runtime.getTrendHistoryState().status),
    },
  );
  t.after(runtime.dispose);

  async function load(data, options) {
    const pending = runtime.loadUsage(options);
    requests.at(-1).reply(data);
    return pending;
  }
  return { runtime, state, requests, notifications, applied, load };
}

test("opening requests one confirmed package, preserves usage on error, and allows explicit retry", async (t) => {
  const { runtime, state, requests, notifications, applied, load } = setup(t);
  await load(dashboard());
  assert.equal(requests[0].params.has("trendHistory"), false);
  const summary = state.summary;
  const opening = runtime.setTrendHistoryOpen(true);
  runtime.setTrendHistoryOpen(true);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].params.get("trendHistory"), "1");
  requests[1].reply({}, 503);
  await opening;
  assert.equal(state.summary, summary);
  assert.equal(applied.length, 1);
  assert.equal(runtime.getTrendHistoryState().status, "error");

  const badRetry = runtime.retryTrendHistory();
  const mismatched = dashboard({ history: true });
  mismatched.summary.trendHistory.asOf = "2026-12-03T11:00:00.000Z";
  requests[2].reply(mismatched);
  await badRetry;
  assert.equal(state.summary, summary);
  assert.equal(runtime.getTrendHistoryState().status, "error");

  const retry = runtime.retryTrendHistory();
  const confirmed = dashboard({ history: true, usageVersion: "new-publication" });
  requests[3].reply(confirmed);
  await retry;
  assert.equal(state.summary, confirmed.summary);
  assert.equal(state.summary.totals.total, TREND_TOTAL);
  assert.deepEqual(state.summary.trendHistory, TREND_HISTORY);
  assert.deepEqual(notifications, ["loading", "error", "loading", "error", "loading", "ready"]);
});

test("closing cancels an added read and leaves a combined regular refresh running", async (t) => {
  const { runtime, state, requests, load } = setup(t);
  await load(dashboard());
  const firstOpen = runtime.setTrendHistoryOpen(true);
  runtime.setTrendHistoryOpen(false);
  assert.equal(requests[1].signal.aborted, true);
  requests[1].reply(dashboard({ history: true }));
  await firstOpen;
  assert.equal(state.summary.totals.total, 42);

  const secondOpen = runtime.setTrendHistoryOpen(true);
  const refresh = runtime.loadUsage();
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(requests[3].params.get("trendHistory"), "1");
  runtime.setTrendHistoryOpen(false);
  assert.equal(requests[3].signal.aborted, false);
  requests[3].reply(dashboard({ history: true }));
  await refresh;
  requests[2].reply(dashboard({ history: true }));
  await secondOpen;
  assert.equal(state.summary.totals.total, TREND_TOTAL);
  assert.equal(runtime.getTrendHistoryState().status, "idle");
  assert.equal(requests.length, 4);
});

test("a changed source selection withdraws old history and supersedes an older enhanced reply", async (t) => {
  const { runtime, state, requests, load } = setup(t);
  await load(dashboard());
  const opening = runtime.setTrendHistoryOpen(true);
  requests[1].reply(dashboard({ history: true }));
  await opening;
  const oldScope = runtime.getTrendHistoryState().scopeKey;
  const slowRefresh = runtime.loadUsage();

  state.excludedHomes = ["other"];
  assert.equal(runtime.getTrendHistoryState().status, "idle");
  const newRefresh = runtime.loadUsage();
  assert.equal(requests[3].params.get("exclude"), "other");
  assert.equal(requests[3].params.get("trendHistory"), "1");
  const current = dashboard({ history: true, asOf: "2026-12-04T00:00:00.000Z" });
  requests[3].reply(current);
  await newRefresh;
  requests[2].reply(dashboard({ history: true }));
  await slowRefresh;
  assert.equal(state.summary, current.summary);
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  assert.notEqual(runtime.getTrendHistoryState().scopeKey, oldScope);
});

test("preview waits for confirmed history and a transient pending package can recover on the same version", async (t) => {
  const { runtime, state, requests } = setup(t);
  const boot = runtime.loadUsage({ allowIndexed: true });
  await runtime.setTrendHistoryOpen(true);
  assert.equal(requests[0].params.get("allowIndexed"), "1");
  assert.equal(requests[0].params.has("trendHistory"), false);
  requests[0].reply(dashboard({ history: true, provisional: true, updatePending: true, usageVersion: null }));
  await boot;
  assert.equal(state.summary.trendHistory, undefined);
  assert.equal(requests[1].params.get("trendHistory"), "1");
  requests[1].reply(dashboard({ history: true, updatePending: true }));
  await runtime.activeUsageLoadDone;
  assert.equal(state.summary.trendHistory, undefined);
  assert.equal(runtime.getTrendHistoryState().status, "loading");

  runtime.reloadSyncedUsage("published");
  assert.equal(requests[2].params.get("trendHistory"), "1");
  assert.equal(requests[2].params.get("skipCheck"), "1");
  requests[2].reply(dashboard({ history: true }));
  await new Promise(setImmediate);
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  assert.equal(requests.length, 3);
});

test("enhancement failure falls back to an ordinary regular response", async (t) => {
  const { runtime, state, requests } = setup(t);
  await runtime.setTrendHistoryOpen(true);
  const refresh = runtime.loadUsage();
  assert.equal(requests[0].params.get("trendHistory"), "1");
  requests[0].reply({}, 500);
  await new Promise(setImmediate);
  assert.equal(requests[1].params.has("trendHistory"), false);
  requests[1].reply(dashboard());
  await refresh;
  assert.equal(state.summary.totals.total, 42);
  assert.equal(runtime.getTrendHistoryState().status, "error");
  assert.equal(state.runtimeErrors.length, 0);
});

test("only the requested import publication applies, and immutable imported runtimes can open history", async (t) => {
  const { runtime, state, requests, load } = setup(t);
  await load(dashboard());
  const opening = runtime.setTrendHistoryOpen(true);
  requests[1].reply(dashboard({ history: true }));
  await opening;
  const beforeImport = state.summary;
  const rejected = runtime.loadUsage({ requiredSourceVersion: "imported" });
  requests[2].reply(dashboard({ history: true }));
  await assert.rejects(rejected);
  assert.equal(state.summary, beforeImport);

  const accepted = await load(dashboard({ history: true, sourceVersion: "imported" }), {
    requiredSourceVersion: "imported",
  });
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  assert.equal(state.summary, accepted.summary);

  runtime.setTrendHistoryOpen(false);
  const imported = dashboard({ history: true, usageVersion: null });
  delete imported.sourceVersion;
  const reopen = runtime.setTrendHistoryOpen(true);
  requests[4].reply(imported);
  await reopen;
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  assert.equal(state.summary, imported.summary);
});

test("an expired frozen read refreezes once and reopening reuses the confirmed snapshot", async (t) => {
  const { runtime, state, requests, load } = setup(t, { state: { autoRefreshEnabled: false } });
  await load(dashboard({ snapshotId: "old", usageVersion: null }));
  assert.equal(requests[0].params.get("freeze"), "1");
  const opening = runtime.setTrendHistoryOpen(true);
  assert.equal(requests[1].params.get("snapshot"), "old");
  assert.equal(requests[1].params.get("trendHistory"), "1");
  requests[1].reply({ code: "SNAPSHOT_EXPIRED" }, 410);
  await opening;
  assert.equal(requests[2].params.get("freeze"), "1");
  assert.equal(requests[2].params.get("trendHistory"), "1");
  requests[2].reply(dashboard({ history: true, snapshotId: "new", usageVersion: null }));
  await runtime.activeUsageLoadDone;
  assert.equal(state.snapshotId, "new");
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  const scope = runtime.getTrendHistoryState().scopeKey;
  await load(dashboard({ history: true, snapshotId: "fresh", usageVersion: null }), { freeze: true });
  assert.equal(requests[3].params.get("freeze"), "1");
  assert.equal(state.snapshotId, "fresh");
  assert.equal(runtime.getTrendHistoryState().scopeKey, scope);
  runtime.setTrendHistoryOpen(false);
  await runtime.setTrendHistoryOpen(true);
  assert.equal(runtime.getTrendHistoryState().status, "ready");
  assert.equal(requests.length, 4);
});

test("the logical scope stays stable as the clock advances within the displayed day", async (t) => {
  const { runtime, requests, load } = setup(t);
  await load(dashboard());
  const opening = runtime.setTrendHistoryOpen(true);
  requests[1].reply(dashboard({ history: true }));
  await opening;
  const { scopeKey } = runtime.getTrendHistoryState();
  await load(dashboard({ history: true, asOf: "2026-12-03T17:30:00.000Z" }));
  assert.equal(runtime.getTrendHistoryState().scopeKey, scopeKey);
  await load(dashboard({ history: true, asOf: "2026-12-04T00:00:00.000Z" }));
  assert.notEqual(runtime.getTrendHistoryState().scopeKey, scopeKey);
});

test("Lite and other periods continue to send ordinary requests", async (t) => {
  for (const options of [{ edition: "lite" }, { state: { preset: "week" } }]) {
    const { runtime, requests, load } = setup(t, options);
    await runtime.setTrendHistoryOpen(true);
    await load(dashboard({ preset: options.state?.preset }));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].params.has("trendHistory"), false);
    assert.equal(runtime.getTrendHistoryState().status, "idle");
  }
});
