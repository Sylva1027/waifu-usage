import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import test from "node:test";
import { UsageReader } from "../src/usage-reader.js";
import { listDirtyUsageRollupDays, queryUsageRollupsRange } from "../src/usage-rollups.js";
import { UsageStore } from "../src/usage-store-lite.js";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import { createLiteBoundaryProbe } from "../test-support/lite-boundary-probe.mjs";

const forbiddenModules = [
  "src/usage-store.js",
  "src/usage-core.js",
  "src/pricing.js",
  "src/pricing-store.js",
  "src/usage-record-store.js",
  "src/history-quote-inputs.js",
  "src/service-tier-evidence.js",
  "src/achievement-store.js",
  "src/achievement-runtime.js",
  "src/waifu/usage-reader.js",
  "public/range-metrics.js",
  "public/pricing-models.js",
  "public/waifu-timeline.js",
];

test("the Lite fact store scans and serves the independent four-event contract", async (t) => {
  const fixture = createLiteEditionFixture();
  const store = new UsageStore(fixture.options);
  t.after(() => {
    try {
      store.close();
    } finally {
      fixture.close();
    }
  });
  await store.sync();
  const before = store.database.prepare("SELECT revision FROM usage_business_revision").get().revision;
  const dashboard = await store.dashboardHistory(fixture.filters, { includeDetails: true });
  assert.deepEqual(dashboard.summary.totals, fixture.expected.totals);
  assert.equal(dashboard.summary.cacheHitRate, 1 / 3);
  for (const key of ["costEstimate", "rangeMetrics", "records"]) assert.equal(key in dashboard.summary, false);
  for (const key of ["eventCostMemo", "recordChampionCache", "rangeMetricsCache", "serviceTierEvidence"])
    assert.equal(key in store, false);
  assert.equal(store.database.prepare("SELECT revision FROM usage_business_revision").get().revision, before);
  assert.equal(
    store.database
      .prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='trigger' AND name LIKE 'usage_record_%'")
      .get().n,
    0,
  );
  const pinned = store.acquirePublishedHotReader();
  try {
    assert.equal(pinned instanceof UsageStore, false);
    assert.deepEqual((await pinned.dashboardHistory(fixture.filters)).summary.totals, fixture.expected.totals);
  } finally {
    pinned.close();
  }
});

async function publishedDashboardFixture(t) {
  const fixture = createLiteEditionFixture();
  const store = new UsageStore(fixture.options);
  t.after(() => {
    try {
      store.close();
    } finally {
      fixture.close();
    }
  });
  await store.sync();
  const databaseFile = fixture.options.databaseFile;
  const options = { includeDetails: false };
  async function read(now, excludeHomes = []) {
    const filters = { preset: "today", bucket: "hour", calendarZone: "utc", now: new Date(now), excludeHomes };
    // The worker reconstructs the visible homes for every published request.
    store.homes = store.publishedUsageHomes();
    const dashboard = await store.dashboardHistory(filters, options);
    const database = new DatabaseSync(databaseFile, { readOnly: true });
    const independent = new UsageReader({ ...store.usageReadContext(), database });
    try {
      assert.deepEqual(dashboard, independent.dashboard(filters, options));
    } finally {
      independent.close();
      database.close();
    }
    return dashboard;
  }
  return { store, databaseFile, read };
}

test("Lite reuses daily period aggregates across four reads while each summary observes its own cutoff", async (t) => {
  const { store, read } = await publishedDashboardFixture(t);
  const aggregate = t.mock.method(store, "periodAggregateCore");
  for (const [now, total] of [
    ["2026-11-16T12:00:59.999Z", 120],
    ["2026-11-16T12:01:00.000Z", 180],
    ["2026-11-16T12:02:00.000Z", 280],
    ["2026-11-16T12:03:00.000Z", 310],
  ]) {
    const { summary, periodComparison } = await read(now);
    assert.equal(summary.totals.total, total);
    assert.equal(summary.range.asOf, now);
    assert.equal(summary.quota.asOf, now);
    assert.equal(periodComparison.asOf, now);
    assert.equal(periodComparison.totals.all.total, 310);
    // A consumer can freely edit a response without corrupting the next cached result.
    periodComparison.models[0].periods.all.total = -1;
    periodComparison.repositories[0].periods.today.input = -1;
    periodComparison.totals.all.total = -1;
    periodComparison.periods.length = 0;
  }
  assert.deepEqual(aggregate.mock.calls.map((call) => call.arguments[0]).sort(), ["model", "repository_key"]);
});

test("Lite keeps SQL NULL exclusions distinct from a home named null", async (t) => {
  const { read } = await publishedDashboardFixture(t);
  const now = "2026-11-16T13:00:00.000Z";
  for (const id of ["null", null, "null", null]) {
    const { periodComparison } = await read(now, [id]);
    assert.equal(periodComparison.models.length, id === null ? 0 : 1);
  }
});

test("Lite skips disjoint event scans without changing slots, details or the inclusive cutoff", async (t) => {
  const { store, databaseFile } = await publishedDashboardFixture(t);
  const database = new DatabaseSync(databaseFile, { readOnly: true });
  const independent = new UsageReader({ ...store.usageReadContext(), database });
  const events = t.mock.method(store, "usageEventsForRange");
  const aggregate = t.mock.method(store, "aggregateRange");
  const details = t.mock.method(store, "rangeDetails");
  try {
    for (const [time, total, previous] of [
      ["2026-11-15T23:59:59.999Z", 0, 0],
      ["2026-11-16T11:59:59.999Z", 0, 0],
      ["2026-11-16T12:00:00.000Z", 120, 0],
      ["2026-11-17T12:00:00.000Z", 0, 310],
    ]) {
      const filters = { preset: "today", bucket: "hour", calendarZone: "utc", now: new Date(time) };
      const options = { includeDetails: true };
      const actual = await store.dashboardHistory(filters, options);
      // The independent reader has no pinned transaction and must use the full SQL paths.
      assert.deepEqual(actual, independent.dashboard(filters, options));
      assert.equal(actual.summary.totals.total, total);
      assert.equal(actual.summary.comparison.previousTotals.total, previous);
      assert.ok(actual.summary.timeline.length);
    }
    assert.equal(events.mock.callCount(), 1);
    assert.equal(details.mock.callCount(), 1);
    assert.equal(aggregate.mock.callCount(), 2);
  } finally {
    independent.close();
    database.close();
  }
});

test("bounded token queries seek the timestamp index and include both endpoints", async (t) => {
  const { store } = await publishedDashboardFixture(t);
  const reader = store.usageReadView();
  reader.registerReadFunctions();
  const prepare = store.database.prepare.bind(store.database);
  const calls = t.mock.method(store.database, "prepare");
  const start = new Date("2026-11-16T12:01:00.000Z");
  const end = new Date("2026-11-16T12:02:00.000Z");
  const range = { preset: "custom", start, end };
  const excluded = ["other"];
  assert.equal(reader.aggregateRange(range, excluded).total, 160);
  assert.equal(reader.rangeDetails(range, excluded).inputUnavailableTokens, 0);
  assert.equal(reader.groupedRange("model", range, "total DESC", excluded)[0].count, 2);
  assert.deepEqual(
    [...reader.usageEventsForRange(range, excluded)].map((event) => event.timestamp),
    [+start, +end],
  );
  const queries = calls.mock.calls.map((call) => call.arguments[0]).filter((sql) => /FROM events\s+WHERE/.test(sql));
  assert.equal(queries.length, 4);
  for (const sql of queries) {
    const plan = prepare(`EXPLAIN QUERY PLAN ${sql}`).all(+start, +end, ...excluded);
    assert.ok(
      plan.some(({ detail }) => /SEARCH events USING INDEX events_timestamp_idx/.test(detail)),
      sql,
    );
  }
  assert.equal(reader.aggregateRange({ start }).total, 190);
  assert.equal(reader.aggregateRange({ end }).total, 280);
  assert.equal(reader.aggregateRange({}).total, 310);
  assert.equal(
    reader.aggregateRange(
      range,
      store.homes.map((home) => home.id),
    ).total,
    0,
  );
});

test("Lite metadata reads per-home counts without loading daily token details", async (t) => {
  const { store } = await publishedDashboardFixture(t);
  const { homeCounts } = queryUsageRollupsRange(store.database, {
    startDay: "2026-11-16",
    endDay: "2026-11-16",
    includeHomeCounts: true,
  });
  assert.deepEqual(homeCounts, [{ homeId: store.homes[0].id, eventCount: 4, sessionCount: 4 }]);
  const calls = t.mock.method(store.database, "prepare");
  const metadata = store.metadata();
  assert.equal(metadata.eventCount, 4);
  assert.equal(metadata.sessionCount, 4);
  assert.equal(metadata.homes[0].sessionCount, 4);
  assert.equal(metadata.homes[0].totalTokens, 310);
  const queries = calls.mock.calls.map((call) => call.arguments[0]);
  assert.equal(queries.filter((sql) => sql.includes("FROM usage_rollup_daily")).length, 1);
  assert.ok(queries.every((sql) => !/FROM events GROUP BY home_id/.test(sql)));
  assert.ok(queries.every((sql) => !/input_known_tokens|json_array\(home_id,session_id\)/.test(sql)));
});

test("Lite directory totals survive exclusions, missing rollups and merged history", async (t) => {
  const { store, read } = await publishedDashboardFixture(t);
  const [source] = store.publishedUsageHomes();
  const dashboard = await read("2026-11-17T12:00:00Z", [source.id]);
  assert.equal(dashboard.summary.totals.total, 0);
  assert.equal(dashboard.metadata.homes[0].totalTokens, 310);

  store.database.exec("DELETE FROM usage_rollup_days WHERE calendar_zone = 'utc'");
  assert.equal(store.metadata().homes[0].totalTokens, 310);
  const events = [
    { homeId: source.id, sessionId: "shared", total: { total: 100 } },
    { homeId: "other", sessionId: "shared", total: { total: 5 } },
    { homeId: source.id, sessionId: "shared", total: { total: 210 } },
  ];
  const homes = [source, { ...source, id: "other" }, { id: "empty" }];
  const history = store.metadataFromHistoryEvents(events, { homes });
  assert.deepEqual(
    history.homes.map((home) => home.totalTokens),
    [310, 5, 0],
  );
});

test("publication checks still reject a configured database different from the open file", async (t) => {
  const { store, databaseFile } = await publishedDashboardFixture(t);
  const alternate = new DatabaseSync(`${databaseFile}.other`);
  alternate.close();
  assert.ok(store.dashboardPublication(null));
  store.databaseFile = `${databaseFile}.other`;
  assert.equal(store.dashboardPublication(null), null);
  store.databaseFile = databaseFile;
  assert.ok(store.dashboardPublication(null));
});

test("Lite serves oversized period groups without retaining them between requests", async (t) => {
  const { store } = await publishedDashboardFixture(t);
  const filters = { preset: "all", bucket: "day", now: new Date("2026-11-16T13:00:00Z") };
  const name = "x".repeat(1024 * 1024);
  const aggregate = store.periodAggregateCore.bind(store);
  const probe = t.mock.method(store, "periodAggregateCore", (dimension, ...args) => {
    const rows = aggregate(dimension, ...args);
    if (dimension === "model") rows[0].name = name;
    return rows;
  });
  for (let i = 0; i < 2; i++) {
    const result = await store.dashboardHistory(filters, { includeDetails: false });
    assert.equal(result.periodComparison.models[0].name, name);
    assert.equal(result.periodComparison.totals.all.total, 310);
    assert.equal(store.periodComparisonCache.size, 0);
  }
  assert.equal(probe.mock.callCount(), 4);
});

test("Lite period reuse respects source exclusions, calendar rollover and external and local commits", async (t) => {
  const { store, databaseFile, read } = await publishedDashboardFixture(t);
  const today = "2026-11-16T23:59:59.999Z";
  const tomorrow = "2026-11-17T00:00:00.000Z";
  const [source] = store.publishedUsageHomes();
  assert.equal((await read(today)).periodComparison.totals.today.total, 310);
  assert.equal((await read(today, [source.id])).periodComparison.totals.all.total, 0);
  assert.equal((await read(today)).periodComparison.totals.today.total, 310);
  const afterMidnight = await read(tomorrow);
  assert.equal(afterMidnight.periodComparison.totals.today.total, 0);
  assert.equal(afterMidnight.periodComparison.totals.all.total, 310);

  const change = "UPDATE events SET total=total+1,input=input+1 WHERE id=(SELECT MIN(id) FROM events)";
  const external = new DatabaseSync(databaseFile);
  try {
    external.exec(change);
  } finally {
    external.close();
  }
  assert.deepEqual(listDirtyUsageRollupDays(store.database), ["2026-11-16"]);
  assert.equal((await read(tomorrow)).periodComparison.totals.all.total, 311);
  assert.deepEqual(listDirtyUsageRollupDays(store.database), []);
  store.database.exec(change);
  store.commitStoreRevision("fixture");
  assert.deepEqual(listDirtyUsageRollupDays(store.database), ["2026-11-16"]);
  assert.equal((await read(tomorrow)).periodComparison.totals.all.total, 312);
  assert.deepEqual(listDirtyUsageRollupDays(store.database), []);
});

test("Lite dashboards inside a caller's transaction bypass period reuse and do not publish rolled-back changes", async (t) => {
  const { store, read } = await publishedDashboardFixture(t);
  const now = "2026-11-16T13:00:00.000Z";
  const baseline = await read(now);
  const aggregate = t.mock.method(store, "periodAggregateCore");
  const filters = { preset: "today", bucket: "hour", calendarZone: "utc", now: new Date(now) };
  store.database.exec("BEGIN IMMEDIATE");
  try {
    assert.deepEqual(await store.dashboardHistory(filters, { includeDetails: false }), baseline);
    assert.equal(aggregate.mock.callCount(), 2);
    store.database.exec("UPDATE events SET total=total+1,input=input+1 WHERE id=(SELECT MIN(id) FROM events)");
    const uncommitted = await store.dashboardHistory(filters, { includeDetails: false });
    assert.equal(uncommitted.summary.totals.total, 311);
    assert.equal(uncommitted.periodComparison.totals.all.total, 311);
  } finally {
    store.database.exec("ROLLBACK");
  }
  assert.deepEqual(await read(now), baseline);
});

test("the complete Lite fact and hot query entry runs with Waifu dependencies prohibited", async (t) => {
  const fixture = createLiteEditionFixture();
  t.after(fixture.close);
  const probe = createLiteBoundaryProbe(fixture.root, { forbiddenModules });
  const entry = new URL("../src/usage-store-lite.js", import.meta.url).href;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    const {UsageStore}=await import(${JSON.stringify(entry)});
    const store=new UsageStore(${JSON.stringify(fixture.options)});
    try { await store.sync(); console.log(JSON.stringify((await store.dashboardHistory(${JSON.stringify(fixture.filters)})).summary.totals)); }
    finally {store.close();}
  `,
    ],
    { env: probe.env, windowsHide: true },
  );
  assert.deepEqual(JSON.parse(stdout), fixture.expected.totals);
  assert.equal(probe.read().filter((row) => row.forbidden).length, 0);
});
