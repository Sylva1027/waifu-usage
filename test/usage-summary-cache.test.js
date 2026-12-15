import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { appendFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createCodexIntegrationFixture } from "../test-support/usage-fixture.mjs";
import { UsageStore } from "../src/usage-store.js";
import { createUsageServer } from "../src/server.js";
import { createUsageServer as createLiteServer } from "../src/server-lite.js";
import { getPricingCatalog } from "../src/pricing.js";
import { refreshSummaryClock, summaryCacheKey, UsageSummaryCache } from "../src/usage-summary-cache.js";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

test("concurrent cache opens share one connection and close releases it", async () => {
  const fixture = createCodexIntegrationFixture();
  const cache = new UsageSummaryCache(fixture.serverOptions);
  const connections = new Set();
  let database = null;
  Object.defineProperty(cache, "database", {
    get: () => database,
    set: (value) => {
      if (value) connections.add(value);
      database = value;
    },
  });
  try {
    await Promise.all(Array.from({ length: 8 }, () => cache.open()));
    assert.equal(connections.size, 1, "concurrent clients must not leak overwritten SQLite connections");
    cache.close();
    for (const connection of connections) assert.throws(() => connection.prepare("SELECT 1"));
  } finally {
    for (const connection of connections) {
      try {
        connection.close();
      } catch {}
    }
    fixture.close();
  }
});

test("a complete cached server response survives restart and a later append still refreshes", async () => {
  const fixture = createCodexIntegrationFixture();
  let server;
  const query = "/api/usage?preset=all&bucket=day&calendarZone=utc&view=dashboard";
  async function start() {
    server = createUsageServer(fixture.serverOptions);
    await listenOnFetchPort(server);
    return `http://127.0.0.1:${server.address().port}`;
  }
  try {
    let base = await start();
    let first;
    for (let n = 0; n < 3; n++) {
      const response = await fetch(base + (n ? `${query}&skipCheck=1` : query));
      assert.equal(response.status, 200);
      first = await response.json();
      if (n === 2) assert.equal(response.headers.get("x-summary-cache"), "hit");
    }
    await server.close();
    server = null;
    base = await start();
    const reopened = await fetch(base + query);
    assert.equal(reopened.status, 200);
    assert.equal(reopened.headers.get("x-summary-cache"), "hit");
    assert.deepEqual((await reopened.json()).summary.totals, first.summary.totals);
    // The first uncached range must see the same sources even when achievements
    // started the worker before the gateway restored the previous publication.
    const uncached = await fetch(base + "/api/usage?preset=today&view=dashboard&trendHistory=1&skipCheck=1");
    assert.equal(uncached.status, 200);
    assert.equal(uncached.headers.get("x-summary-cache"), "miss");
    const { metadata } = await uncached.json();
    assert.ok(first.metadata.homes.length > 0);
    assert.deepEqual(metadata.homes, first.metadata.homes);
    await appendFile(
      fixture.rolloutFiles.at(-1),
      `${JSON.stringify({
        type: "event_msg",
        timestamp: new Date().toISOString(),
        payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, total_tokens: 1000 } } },
      })}\n`,
    );
    const changed = await fetch(base + query);
    assert.equal(changed.status, 200);
    assert.equal(changed.headers.get("x-summary-cache"), "miss");
    const fresh = await changed.json();
    assert.equal(fresh.summary.totals.total, first.summary.totals.total + 1000);
    assert.equal(fresh.summary.eventCount, first.summary.eventCount + 1);
  } finally {
    await server?.close();
    fixture.close();
  }
});

test("today trend history uses confirmed Waifu dashboard reads without touching the ordinary cache", async (t) => {
  const fixture = await createPaletteFixture();
  const options = { ...createPaletteServerOptions(fixture), achievementsEnabled: false };
  const today = "/api/usage?view=dashboard&preset=today&bucket=hour";
  const enhanced = `${today}&trendHistory=1`;
  let server;
  const calls = { get: 0, publish: 0 };
  const originalMethods = { get: UsageSummaryCache.prototype.get, publish: UsageSummaryCache.prototype.publish };
  for (const name of Object.keys(originalMethods)) {
    UsageSummaryCache.prototype[name] = function (...args) {
      calls[name]++;
      return originalMethods[name].apply(this, args);
    };
  }
  t.after(async () => {
    Object.assign(UsageSummaryCache.prototype, originalMethods);
    try {
      await server?.close();
    } finally {
      await fixture.close();
    }
  });

  async function start(launch = createUsageServer) {
    await server?.close();
    server = launch(options);
    await listenOnFetchPort(server);
  }
  async function get(route) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload).slice(0, 400));
    return { ...payload, cache: response.headers.get("x-summary-cache") };
  }

  await start();
  await get(today);
  await get(`${today}&skipCheck=1`);
  const ordinary = await get(`${today}&skipCheck=1`);
  assert.equal(ordinary.cache, "hit");
  assert.equal(ordinary.summary.trendHistory, undefined);
  const beforeEnhancement = { ...calls };
  const live = await get(`${enhanced}&skipCheck=1`);
  assert.ok(live.usageVersion);
  assert.equal(live.summary.trendHistory.days.length, 30);
  assert.equal(live.summary.trendHistory.asOf, live.summary.range.asOf);
  assert.equal(live.summary.trendHistory.timeZone, live.summary.range.timeZone);
  assert.deepEqual(calls, beforeEnhancement);

  const sameOrdinary = await get(`${today}&skipCheck=1`);
  assert.equal(sameOrdinary.cache, "hit");
  assert.equal(sameOrdinary.summary.trendHistory, undefined);
  assert.equal(
    (await get(`${enhanced.replace("preset=today", "preset=week")}&skipCheck=1`)).summary.trendHistory,
    undefined,
  );
  assert.equal((await get(`${enhanced.replace("/usage?", "/summary?")}&skipCheck=1`)).summary.trendHistory, undefined);
  assert.equal(
    (await get("/api/usage?preset=today&bucket=hour&trendHistory=1&skipCheck=1")).summary.trendHistory,
    undefined,
  );
  assert.equal((await get(`${enhanced}&detail=full&skipCheck=1`)).summary.trendHistory, undefined);

  const frozen = await get(`${enhanced}&freeze=1&skipCheck=1`);
  assert.ok(frozen.snapshotId);
  assert.equal(frozen.summary.trendHistory.asOf, frozen.summary.range.asOf);
  const retained = await get(`${enhanced}&snapshot=${frozen.snapshotId}`);
  assert.deepEqual(retained.summary.trendHistory, frozen.summary.trendHistory);
  assert.deepEqual(retained.summary.totals, frozen.summary.totals);
  assert.equal((await get(`${today}&snapshot=${frozen.snapshotId}`)).summary.trendHistory, undefined);

  await start();
  const preview = await get(`${enhanced}&allowIndexed=1`);
  assert.equal(preview.provisional, true);
  assert.equal(preview.summary.trendHistory, undefined);
  const afterPreview = await get(enhanced);
  assert.ok(afterPreview.usageVersion);
  assert.equal(afterPreview.summary.trendHistory.asOf, afterPreview.summary.range.asOf);

  await start(createLiteServer);
  assert.equal((await get(enhanced)).summary.trendHistory, undefined);
});

test("cached aggregates update trend, quota flags and model activity with the clock", () => {
  const payload = {
    summary: {
      range: {
        preset: "quota_5h",
        quotaWindow: true,
        start: "2026-01-02T00:00:00Z",
        end: "2026-01-02T23:59:59.999Z",
        windowEndExclusive: "2026-01-03T00:00:00Z",
        observedAt: "2026-01-02T11:55:00Z",
      },
      totals: { total: 50 },
      comparison: {
        previousRange: { start: "2026-01-01T00:00:00Z", end: "2026-01-01T23:59:59.999Z" },
        previousTotals: { total: 86400 },
        previousEventCount: 2,
        previousSessionCount: 1,
      },
      quota: { windows: { quota_week: { state: "available", observedAt: "2026-01-02T11:55:00Z" } } },
      timeline: [{ slotStartMs: Date.parse("2026-01-02T12:30:00Z"), future: true }],
    },
    metadata: { modelLastSeen: { Codex: { "gpt-6": Date.parse("2025-12-02T12:30:00Z") } } },
    periodComparison: {},
  };
  refreshSummaryClock(payload, new Date("2026-01-02T12:00:00Z"));
  assert.equal(payload.summary.comparison.averageBaselineTotal, 43200);
  assert.equal(payload.summary.quota.windows.quota_week.percentStale, false);
  assert.deepEqual(payload.metadata.activeHarnessModels.Codex, ["gpt-6"]);
  refreshSummaryClock(payload, new Date("2026-01-02T13:00:00Z"));
  assert.equal(payload.summary.comparison.averageBaselineTotal, 46800);
  assert.equal(payload.summary.comparison.averageDelta, -46750);
  assert.equal(payload.summary.quota.windows.quota_week.percentStale, true);
  assert.equal(payload.summary.timeline[0].future, false);
  assert.equal(payload.summary.range.end, "2026-01-02T12:59:59.999Z");
  assert.deepEqual(payload.metadata.activeHarnessModels.Codex, []);
});

test("rolling day bypasses summaries; obsolete state and malformed payload rebuild", async () => {
  const fixture = createCodexIntegrationFixture();
  const store = new UsageStore(fixture.serverOptions);
  let cache = new UsageSummaryCache(fixture.serverOptions);
  try {
    await store.sync({ options: fixture.serverOptions });
    const now = new Date("2026-10-04T13:00:00Z");
    const filters = { preset: "all", bucket: "day", calendarZone: "utc", now };
    const payload = await store.dashboardHistory(filters, { includeDetails: false });
    const source = await cache.readSourceState();
    const key = summaryCacheKey(filters, false, getPricingCatalog());
    assert.equal(
      summaryCacheKey({ ...filters, preset: "recent", recentValue: "1 天" }, false, getPricingCatalog()),
      null,
    );
    payload.completion = "process-local-completion";
    await cache.publish(key, payload, {}, source, now);
    assert.equal(
      (await cache.get(key, source, now)).completion,
      undefined,
      "live completion credentials are never persisted",
    );
    cache.database.prepare("UPDATE summaries SET payload = 'broken'").run();
    assert.equal(await cache.get(key, source, now), null);
    await cache.publish(key, payload, {}, source, now);
    cache.database.prepare("UPDATE summary_state SET state = ?").run(JSON.stringify({ version: -1, executor: {} }));
    cache.close();
    cache = new UsageSummaryCache(fixture.serverOptions);
    const reopened = await cache.readSourceState();
    assert.equal(await cache.get(key, reopened, now), null);
    assert.equal(await cache.stateFor(reopened), null);
  } finally {
    cache.close();
    store.close();
    fixture.close();
  }
});

test("publication changed during a request is never attached to its cached result", async () => {
  const fixture = createCodexIntegrationFixture();
  const store = new UsageStore(fixture.serverOptions);
  const originalGet = UsageSummaryCache.prototype.get;
  const originalPublish = UsageSummaryCache.prototype.publish;
  let server;
  let changed = false;
  let publications = 0;
  try {
    await store.sync({ options: fixture.serverOptions });
    UsageSummaryCache.prototype.get = async function (...args) {
      const result = await originalGet.apply(this, args);
      if (!changed) {
        changed = true;
        store.database
          .prepare("INSERT OR REPLACE INTO store_meta (key,value) VALUES ('cache-race-fixture','new')")
          .run();
      }
      return result;
    };
    UsageSummaryCache.prototype.publish = async function (...args) {
      publications += 1;
      return originalPublish.apply(this, args);
    };
    server = createUsageServer({ ...fixture.serverOptions, pricingRefreshSchedulerEnabled: false });
    await listenOnFetchPort(server);
    const url = `http://127.0.0.1:${server.address().port}/api/usage?preset=all&view=dashboard`;
    const first = await fetch(url);
    assert.equal(first.status, 200);
    await first.json();
    assert.equal(publications, 0);
    const second = await fetch(url);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("x-summary-cache"), "miss");
    await second.json();
    assert.equal(publications, 1);
    const third = await fetch(url);
    assert.equal(third.headers.get("x-summary-cache"), "hit");
    await third.json();
  } finally {
    UsageSummaryCache.prototype.get = originalGet;
    UsageSummaryCache.prototype.publish = originalPublish;
    await server?.close();
    store.close();
    fixture.close();
  }
});

test("persisted dashboard matches a fresh query as time advances and survives restart", async () => {
  const fixture = createCodexIntegrationFixture();
  const options = fixture.serverOptions;
  const store = new UsageStore(options);
  let cache = new UsageSummaryCache(options);
  try {
    await store.sync({ options });
    const now = new Date("2026-10-04T13:00:00Z");
    const filters = { preset: "today", bucket: "hour", calendarZone: "utc", now };
    const payload = {
      ...(await store.dashboardHistory(filters, { includeDetails: false })),
      pricingCatalog: getPricingCatalog(),
    };
    const source = await cache.readSourceState(options);
    const key = summaryCacheKey(filters, false, getPricingCatalog());
    await cache.publish(key, payload, { status: { fingerprint: store.fingerprint } }, source, now);
    const later = new Date("2026-10-04T14:00:00Z");
    const fresh = {
      ...(await store.dashboardHistory({ ...filters, now: later }, { includeDetails: false })),
      pricingCatalog: getPricingCatalog(),
    };
    assert.deepEqual(await cache.get(key, await cache.readSourceState(options), later), fresh);
    cache.close();
    cache = new UsageSummaryCache(options);
    const reopened = await cache.readSourceState(options);
    assert.deepEqual(await cache.get(key, reopened, later), fresh);
    assert.equal((await cache.stateFor(reopened)).status.fingerprint, store.fingerprint);
    assert.equal(await cache.get(key, reopened, new Date("2026-10-05T00:00:00Z")), null);
    assert.notEqual(
      summaryCacheKey({ ...filters, now: new Date("2026-10-05T00:00:00Z") }, false, getPricingCatalog()),
      key,
    );
    assert.notEqual(summaryCacheKey({ ...filters, excludeHomes: ["other-home"] }, false, getPricingCatalog()), key);
    await writeFile(path.join(fixture.codexHome, "config.toml"), 'model_provider = "api"\n');
    assert.equal(await cache.get(key, await cache.readSourceState(options), later), null);
  } finally {
    cache.close();
    store.close();
    fixture.close();
  }
});

test("new future facts expire cached results at the correct instant", async () => {
  const fixture = createCodexIntegrationFixture();
  const store = new UsageStore(fixture.serverOptions);
  const cache = new UsageSummaryCache(fixture.serverOptions);
  try {
    await appendFile(
      fixture.rolloutFiles[0],
      `${JSON.stringify({
        type: "event_msg",
        timestamp: "2026-10-04T12:00:12.500Z",
        payload: {
          type: "token_count",
          info: { last_token_usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 } },
        },
      })}\n`,
    );
    await store.sync({ options: fixture.serverOptions });
    const now = new Date("2026-10-04T12:00:00Z");
    const filters = { preset: "all", now, bucket: "day", calendarZone: "utc" };
    const payload = await store.dashboardHistory(filters, { includeDetails: false });
    const source = await cache.readSourceState();
    const key = summaryCacheKey(filters, false, getPricingCatalog());
    await cache.publish(key, payload, {}, source, now);
    assert(await cache.get(key, source, new Date("2026-10-04T12:00:01Z")));
    assert(await cache.get(key, source, new Date("2026-10-04T12:00:12.499Z")));
    assert.equal(await cache.get(key, source, new Date("2026-10-04T12:00:12.500Z")), null);
  } finally {
    cache.close();
    store.close();
    fixture.close();
  }
});

test("recovered quota metadata expires summaries at reset without a rollout row", async () => {
  const fixture = createCodexIntegrationFixture();
  const store = new UsageStore(fixture.serverOptions);
  const cache = new UsageSummaryCache(fixture.serverOptions);
  try {
    await store.sync({ options: fixture.serverOptions });
    const now = new Date("2026-10-04T12:00:00Z");
    const filters = { preset: "all", now, bucket: "day", calendarZone: "utc" };
    const payload = await store.dashboardHistory(filters, { includeDetails: false });
    payload.summary.quota.windows.quota_week = {
      state: "available",
      observedAt: now.toISOString(),
      windowEndExclusive: "2026-10-04T12:00:05Z",
    };
    const source = await cache.readSourceState();
    const key = summaryCacheKey(filters, false, getPricingCatalog());
    await cache.publish(key, payload, {}, source, now);
    assert(await cache.get(key, source, new Date("2026-10-04T12:00:04.999Z")));
    assert.equal(await cache.get(key, source, new Date("2026-10-04T12:00:05Z")), null);
  } finally {
    cache.close();
    store.close();
    fixture.close();
  }
});
