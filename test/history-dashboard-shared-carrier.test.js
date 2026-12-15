import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { mkdtemp, rm, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { UsageStore } from "../src/usage-store.js";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../src/history-archive.js";
import { createUsageServer } from "../src/server.js";
import test from "node:test";
import { TREND_AS_OF, TREND_EVENTS, TREND_HISTORY, TREND_TOTAL } from "../test-support/trend-history-fixture.js";
test("cold dashboard shares one verified carrier and preserves existing component contracts", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ret-dashboard-carrier-"));
  const start = Date.parse("2026-01-02T03:04:05Z");
  const file = path.join(dir, "usage.sqlite"),
    segment = path.join(dir, "segment.sqlite");
  const options = { homeDir: dir, databaseFile: file, env: {}, importDirs: [], pricingRefreshSchedulerEnabled: false };
  const store = new UsageStore(options);
  let server;
  const filters = { preset: "all", bucket: "day", calendarZone: "utc", now: new Date("2026-01-03T12:00:00Z") };
  let calls = 0;
  try {
    await store.open();
    store.database
      .prepare("INSERT INTO source_files VALUES(?,?,?,?,?,?,?,?)")
      .run("/fixture/source", "codex", "h", "Home", "/fixture/home", 1, 1, "now");
    for (const [offset, total] of [
      [0, 100],
      [60000, 30],
    ])
      store.database
        .prepare(
          `INSERT INTO events(source_path,timestamp_ms,session_id,home_id,home_label,channel,project,model,hour_key,day_key,week_key,month_key,total,input,cached,output,reasoning) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          "/fixture/source",
          start + offset,
          "session",
          "h",
          "Home",
          "CLI",
          "fixture",
          "gpt-6-sol",
          "2026-01-02 03",
          "2026-01-02",
          "2025-12-29",
          "2026-01",
          total,
          total,
          0,
          0,
          0,
        );
    store.homes = [{ id: "h", label: "Home", path: "/fixture/home", kind: "codex" }];
    store.generatedAt = "2026-01-03T00:00:00Z";
    const original = store.historyArchiveEventUnionForRange;
    store.historyArchiveEventUnionForRange = function (...args) {
      calls++;
      return original.apply(this, args);
    };
    const hot = await store.dashboardHistory(filters);
    assert.equal(hot.summary.totals.total, 130);
    assert.equal(calls, 0, "all-hot retains existing SQL path");
    await createHistoryArchiveCandidate(store.database, segment, { startMs: start, endMs: start + 60000 });
    const plan = await prepareHistoryArchiveCommit(store.database, segment);
    await store.commitHistoryArchiveEvents(plan);
    const originalDiskReader = store.withSqlHistoryReader;
    let diskReads = 0;
    store.withSqlHistoryReader = function (read) {
      diskReads += 1;
      return originalDiskReader.call(this, read);
    };
    const individual = {
      summary: await store.summarizeHistory(filters),
      metadata: await store.metadataHistory(filters.now),
      periodComparison: await store.periodComparisonHistory({ now: filters.now, calendarZone: "utc" }),
    };
    assert.equal(calls, 0, "standalone history readers must avoid the full union carrier");
    assert.equal(diskReads, 3, "each standalone reader must execute the bounded disk route once");
    calls = 0;
    const combined = await store.dashboardHistory(filters);
    assert.equal(calls, 0, "the combined dashboard must avoid the full carrier");
    assert.equal(diskReads, 3, "single-all must retain its optimized SQL projection");
    store.withSqlHistoryReader = originalDiskReader;
    assert.deepEqual(combined, individual, "all fields including cost, metadata and period must be unchanged");
    const noNow = await store.dashboardHistory({ preset: "all", calendarZone: "utc" });
    assert.equal(noNow.summary.totals.total, 130);
    assert.equal(noNow.metadata.eventCount, 2);
    assert(Number.isFinite(Date.parse(noNow.metadata.modelUsageAsOf)), "omitted now retains the metadata default");
    const excludedFilters = { ...filters, excludeHomes: ["h"] };
    const excluded = await store.dashboardHistory(excludedFilters);
    assert.deepEqual(excluded, {
      summary: await store.summarizeHistory(excludedFilters),
      metadata: await store.metadataHistory(filters.now),
      periodComparison: await store.periodComparisonHistory({
        now: filters.now,
        calendarZone: "utc",
        excludeHomes: ["h"],
      }),
    });
    assert.equal(excluded.summary.totals.total, 0);
    assert.equal(excluded.metadata.eventCount, 2, "metadata inventory stays unfiltered");
    const weekFilters = { ...filters, preset: "week" };
    assert.deepEqual(await store.dashboardHistory(weekFilters, { includeDetails: false }), {
      summary: await store.summarizeHistory(weekFilters, { includeDetails: false }),
      metadata: await store.metadataHistory(filters.now),
      periodComparison: await store.periodComparisonHistory({ now: filters.now, calendarZone: "utc" }),
    });
    await rename(segment, `${segment}.moved`);
    await assert.rejects(store.dashboardHistory(filters), /ENOENT/);
    await rename(`${segment}.moved`, segment);
    assert.deepEqual(await store.dashboardHistory(filters), individual);
    store.close();
    server = createUsageServer(options);
    await listenOnFetchPort(server);
    const url = `http://127.0.0.1:${server.address().port}/api/summary?preset=all`;
    const response = await fetch(url);
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.summary.totals.total, 130);
    assert.equal(payload.metadata.eventCount, 2);
    await rename(segment, `${segment}.moved`);
    const missing = await fetch(`${url}&skipCheck=1`);
    assert.equal(missing.status, 500, "missing segment must not return cached/partial dashboard");
    await rename(`${segment}.moved`, segment);
    await server.close();
    server = null;
  } finally {
    if (server) await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

const trendFilters = { preset: "today", calendarZone: "utc", now: new Date(TREND_AS_OF) };
const trendOptions = { includeDetails: false, includeTrendHistory: true };

async function openTrendStore(t, events) {
  const dir = await mkdtemp(path.join(tmpdir(), "waifu-trend-history-"));
  const store = new UsageStore({ homeDir: dir, databaseFile: path.join(dir, "usage.sqlite"), env: {}, importDirs: [] });
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  await store.open();
  const sources = store.database.prepare("INSERT INTO source_files VALUES(?,?,?,?,?,?,?,?)");
  store.homes = [
    { id: "included", path: path.join(dir, "included"), kind: "codex" },
    { id: "excluded", path: path.join(dir, "excluded"), kind: "project-log" },
  ];
  for (const home of store.homes) {
    home.label = home.id;
    sources.run(path.join(home.path, "events.jsonl"), home.kind, home.id, home.label, home.path, 1, 1, "now");
  }
  const insert = store.database.prepare(`
    INSERT INTO events(source_path,timestamp_ms,session_id,home_id,home_label,channel,project,model,
      hour_key,day_key,week_key,month_key,total,input,cached,output,reasoning) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  const add = ({ timestamp, total, homeId = "included", sessionId = "fixture" }) => {
    const home = store.homes.find(({ id }) => id === homeId);
    const day = timestamp.slice(0, 10);
    insert.run(
      path.join(home.path, "events.jsonl"),
      Date.parse(timestamp),
      sessionId,
      home.id,
      home.label,
      "CLI",
      "fixture",
      "gpt-6-sol",
      `${day} ${timestamp.slice(11, 13)}:00`,
      day,
      day,
      day.slice(0, 7),
      total,
      total,
      0,
      0,
      0,
    );
  };
  store.database.exec("BEGIN");
  for (const event of events) add(event);
  store.database.exec("COMMIT");
  return { store, add, dir };
}

test("calendar prefixes extend in row order and reject corrections, cursor reuse and source relabelling", async (t) => {
  const { store, add } = await openTrendStore(
    t,
    Array.from({ length: 2112 }, (_, i) => ({
      timestamp: new Date(Date.UTC(2026, 5, 1 + (i % 8), 5, i % 60)).toISOString(),
      total: i * 17 + 13,
      sessionId: `thread-${i % 151}`,
    })),
  );
  const filters = { preset: "month", calendarZone: "utc", now: new Date("2026-06-20T05:20:00Z") };
  const read = () => store.dashboardHistory(filters, { includeDetails: false });
  const original = store.costEventsForRange.bind(store);
  let visited = 0;
  store.costEventsForRange = function* (...args) {
    for (const row of original(...args)) {
      visited++;
      yield row;
    }
  };
  const initial = await read();
  initial.summary.timeline[0].count = -1;
  const compare = async (expectedRows) => {
    visited = 0;
    const result = await read();
    assert.equal(visited, expectedRows);
    store.rangeCache = store.calendarPrefixes = null;
    const rebuilt = await read();
    assert.deepEqual(result, rebuilt);
    return result.summary;
  };
  add({ timestamp: "2026-06-01T03:00:00Z", total: 233, sessionId: "thread-10" });
  add({ timestamp: "2026-06-03T04:00:00Z", total: 100, homeId: "excluded", sessionId: "thread-10" });
  add({ timestamp: "2026-06-03T04:00:01Z", total: 32, homeId: "excluded", sessionId: "thread-10" });
  add({ timestamp: "2026-05-31T04:00:00Z", total: 38 });
  const extended = await compare(3);
  assert.equal(extended.sessionCount, 152);
  assert.equal(extended.homeCount, 2);
  assert.equal(extended.comparison.previousTotals.total, 38);
  store.database.exec("UPDATE events SET total=total+1,input=input+1 WHERE id=1");
  await compare(2115);
  store.database.exec("DELETE FROM events WHERE id=(SELECT max(id) FROM events)");
  add({ timestamp: "2026-06-09T05:00:00Z", total: 119 });
  await compare(2116);
  store.database.exec("UPDATE source_files SET kind='claude' WHERE home_id='included'");
  await compare(2116);
  add({ timestamp: "2026-06-20T05:20:00.001Z", total: 97 });
  const before = await compare(2116);
  filters.now = new Date("2026-06-20T05:20:00.001Z");
  const after = await compare(2117);
  assert.equal(after.totals.total - before.totals.total, 97);

  // SQLite can reuse the same max(id) and trigger revision after ROLLBACK.
  store.database.exec("BEGIN");
  try {
    add({ timestamp: "2026-06-02T05:00:00Z", total: 7589, sessionId: "temporary" });
    assert.equal((await read()).summary.totals.total, after.totals.total + 7589);
  } finally {
    store.database.exec("ROLLBACK");
  }
  add({ timestamp: "2026-06-03T05:00:00Z", total: 421, sessionId: "committed" });
  const committed = await compare(1);
  assert.equal(committed.totals.total, after.totals.total + 421);

  const other = new DatabaseSync(store.databaseFile);
  try {
    other.exec("UPDATE events SET total=total+2,input=input+2 WHERE id=1");
  } finally {
    other.close();
  }
  const external = await compare(2118);
  assert.equal(external.totals.total, committed.totals.total + 2);
  // A moved row can look like a single append even with a correct trigger
  // revision delta. The old occurrence must disappear from every aggregate.
  store.database.exec("UPDATE events SET id=(SELECT max(id)+1 FROM events),total=total+3,input=input+3 WHERE id=1");
  const rekeyed = await compare(2118);
  assert.equal(rekeyed.totals.total, external.totals.total + 3);
  assert.equal(rekeyed.eventCount, external.eventCount);
  assert.ok(store.calendarPrefixes);
  store.close();
  assert.equal(store.calendarPrefixes, null);
});

function trendMeta(store, key, value) {
  store.database.prepare("INSERT OR REPLACE INTO store_meta(key,value) VALUES(?,?)").run(key, JSON.stringify(value));
}

function recordTrendQueries(database, queries) {
  const prepare = database.prepare.bind(database);
  database.prepare = (sql) => {
    const read = prepare(sql);
    if (!/WITH (windows|scans)\(day,/.test(sql)) return read;
    return {
      all(...params) {
        queries.push({ sql, params, plan: prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) });
        return read.all(...params);
      },
    };
  };
  return prepare;
}

function assertTimestampRangePlan(query) {
  assert.match(
    query.plan.map(({ detail }) => detail).join("\n"),
    /SEARCH e USING INDEX (?:events_timestamp_idx|history_query_order) \(timestamp_ms>\? AND timestamp_ms<\?\)/,
  );
}

test("today trend uses matching daily rollups, bounded SQLite ranges and a pinned published reader", async (t) => {
  const { store, add } = await openTrendStore(t, TREND_EVENTS);
  const { database } = store;
  const queries = [];
  const prepare = recordTrendQueries(database, queries);
  const plain = await store.dashboardHistory(trendFilters, { includeDetails: false });
  assert.equal(plain.summary.trendHistory, undefined);
  assert.equal(
    (await store.dashboardHistory({ ...trendFilters, preset: "week" }, trendOptions)).summary.trendHistory,
    undefined,
  );
  assert.equal(queries.length, 0);

  const { summary } = await store.dashboardHistory(trendFilters, trendOptions);
  assert.deepEqual(summary.trendHistory, TREND_HISTORY);
  assert.equal(summary.range.asOf, summary.trendHistory.asOf);
  assert.equal(summary.totals.total, TREND_TOTAL);
  assert.equal(summary.comparison.previousTotals.total, TREND_HISTORY.days.at(-1).dayTotal);
  assert.equal(queries.length, 2);
  assert.match(queries[0].sql, /SUM\(r\.total\)/);
  assertTimestampRangePlan(queries[1]);
  assert.doesNotMatch(queries[1].plan.map(({ detail }) => detail).join("\n"), /USE TEMP B-TREE FOR GROUP BY/);
  const yesterday = TREND_HISTORY.days.at(-1).day;
  assert.deepEqual(queries[1].params.slice(-4), [
    yesterday,
    Date.parse(`${yesterday}T00:00:00Z`),
    Date.parse(`${yesterday}T12:00:00Z`),
    Date.parse(`${yesterday}T12:00:00Z`),
  ]);

  const late = { ...trendFilters, now: new Date("2026-12-03T20:36:24.507Z") };
  queries.length = 0;
  const { summary: lateSummary } = await store.dashboardHistory(late, trendOptions);
  assert.equal(lateSummary.trendHistory.days.at(-1).atCutoff, TREND_HISTORY.days.at(-1).dayTotal);
  assert.equal(queries.length, 2);
  assertTimestampRangePlan(queries[1]);
  assert.deepEqual(queries[1].params.slice(-4), [
    yesterday,
    Date.parse(`${yesterday}T20:36:24.508Z`),
    Date.parse("2026-12-03T00:00:00Z"),
    Date.parse(`${yesterday}T20:36:24.508Z`),
  ]);

  const pinned = store.acquirePublishedHotReader();
  try {
    add({ timestamp: `${yesterday}T11:59:59.998Z`, total: 7 });
    add({ timestamp: "2026-12-03T11:59:59.999Z", total: 11 });
    add({ timestamp: "2026-12-03T12:00:00.000Z", total: 13 });
    const frozen = (await pinned.dashboardHistory(trendFilters, trendOptions)).summary;
    assert.deepEqual(frozen.trendHistory, TREND_HISTORY);
    assert.equal(frozen.totals.total, TREND_TOTAL);
  } finally {
    pinned.close();
  }
  queries.length = 0;
  const dirty = store.summarizeInReadTransaction(trendFilters, trendOptions);
  assert.equal(dirty.totals.total, TREND_TOTAL + 11);
  assert.deepEqual(dirty.trendHistory.days.at(-1), {
    ...TREND_HISTORY.days.at(-1),
    atCutoff: TREND_HISTORY.days.at(-1).atCutoff + 7,
    dayTotal: TREND_HISTORY.days.at(-1).dayTotal + 7,
  });
  assert.match(queries[1].sql, /GROUP BY w\.day/);
  assert.deepEqual(queries[1].params.slice(-4), [
    yesterday,
    Date.parse(`${yesterday}T00:00:00Z`),
    Date.parse("2026-12-03T00:00:00Z"),
    Date.parse(`${yesterday}T12:00:00Z`),
  ]);

  database.exec("SAVEPOINT fixture_missing_rollup_format; DELETE FROM usage_rollup_format");
  try {
    queries.length = 0;
    const unbuilt = store.readTrendHistory(trendFilters.now, "utc", []);
    assert.deepEqual(unbuilt, dirty.trendHistory);
    assert.equal(queries.length, 1, "bounded fact query is sufficient for old rollups");
    assertTimestampRangePlan(queries[0]);
  } finally {
    database.exec("ROLLBACK TO fixture_missing_rollup_format; RELEASE fixture_missing_rollup_format");
  }

  database.prepare = (sql) => {
    if (sql.includes("WITH scans(day,")) throw new Error("simulated optional read failure");
    return prepare(sql);
  };
  const degraded = (await store.dashboardHistory(trendFilters, trendOptions)).summary;
  assert.equal(degraded.trendHistory, undefined);
  assert.equal(degraded.totals.total, dirty.totals.total);
  assert.deepEqual(degraded.timeline, dirty.timeline);
});

test("warm trend cutoffs advance and rewind exactly, isolated by scope and publication", async (t) => {
  const { store, add } = await openTrendStore(t, [
    { timestamp: "2026-12-02T11:59:59.999Z", total: 11 },
    { timestamp: "2026-12-02T12:00:00.000Z", total: 13 },
    { timestamp: "2026-12-02T12:00:00.001Z", total: 17 },
    { timestamp: "2026-12-02T12:00:00.000Z", homeId: "excluded", total: 19 },
    { timestamp: "2026-12-03T12:00:00.000Z", total: 23 },
    { timestamp: "2026-12-03T12:00:00.001Z", total: 29 },
  ]);
  const prepare = store.database.prepare.bind(store.database);
  let deltaReads = 0;
  store.database.prepare = (sql) => {
    if (sql.includes("WITH windows(i,start_ms,end_ms)")) deltaReads++;
    return prepare(sql);
  };
  const origin = Date.parse("2026-12-03T12:00:00.000Z");
  async function check(offset, excludeHomes, atCutoff, today) {
    const now = new Date(origin + offset);
    const { summary } = await store.dashboardHistory({ ...trendFilters, now, excludeHomes }, trendOptions);
    assert.deepEqual(summary.trendHistory, store.readTrendHistory(now, "utc", excludeHomes));
    assert.equal(summary.trendHistory.days.at(-1).atCutoff, atCutoff);
    assert.equal(summary.totals.total, today);
    summary.trendHistory.days.at(-1).atCutoff = 999;
  }
  await check(-1, [], 11, 0);
  await check(-1, ["excluded"], 11, 0);
  await check(0, [], 43, 23);
  await check(1, ["excluded"], 41, 52);
  await check(-1, [], 11, 0);
  assert.ok(deltaReads >= 3);
  add({ timestamp: "2026-12-02T11:59:59.999Z", total: 7 });
  await check(0, [], 50, 23);
});

test("scoped evidence distinguishes observed zero, empty markers and published source failures", async (t) => {
  const { store } = await openTrendStore(t, [
    { timestamp: "2026-11-28T05:00:00.000Z", total: 0 },
    { timestamp: "2026-11-30T11:00:00.000Z", total: 80, homeId: "excluded" },
    { timestamp: "2026-12-01T12:00:00.000Z", total: 23 },
    { timestamp: "2026-12-02T08:00:00.000Z", total: 11 },
  ]);
  const filters = { ...trendFilters, excludeHomes: ["excluded", "excluded"] };
  const scoped = async () => (await store.dashboardHistory(filters, trendOptions)).summary.trendHistory;
  const history = await scoped();
  const byDay = (day) => history.days.find((entry) => entry.day === day);
  assert.deepEqual(byDay("2026-11-28"), { day: "2026-11-28", atCutoff: 0, dayTotal: 0, evidence: "observed" });
  assert.deepEqual(byDay("2026-11-29"), { day: "2026-11-29", atCutoff: null, dayTotal: null, evidence: "unknown" });
  assert.equal(byDay("2026-11-30").evidence, "unknown");
  assert.deepEqual(byDay("2026-12-01"), { day: "2026-12-01", atCutoff: 0, dayTotal: 23, evidence: "observed" });
  assert.equal(byDay("2026-12-02").dayTotal, 11);
  const file = path.join(store.homes[1].path, "events.jsonl");
  trendMeta(store, "perf_file_warnings", {
    [file]: [{ sourceKind: "project-log", homeId: "excluded", code: "PROJECT_LOG_MALFORMED_JSONL", count: 1 }],
  });
  assert.deepEqual(await scoped(), history);
  const all = await store.dashboardHistory(trendFilters, trendOptions);
  assert.equal(all.summary.trendHistory.days.length, 30);
  assert(
    all.summary.trendHistory.days.every(
      ({ evidence, dayTotal, atCutoff }) => evidence === "incomplete" && dayTotal === null && atCutoff === null,
    ),
  );

  store.warnings = [`无法读取 ${store.homes[0].path}: denied`];
  assert.equal((await scoped()).days.at(-1).evidence, "incomplete");
  store.warnings = [`无法索引 ${path.join(store.homes[1].path, "not-yet-indexed.jsonl")}: denied`];
  assert.deepEqual(await scoped(), history);
  trendMeta(store, "perf_missing_sources", [{ path: file, homeId: "excluded", kind: "project-log" }]);
  trendMeta(store, "perf_file_warnings", {});
  store.warnings = [];
  assert.equal(
    (await store.dashboardHistory(trendFilters, trendOptions)).summary.trendHistory.days.at(-3).dayTotal,
    80,
  );
});

test("local trend matches wall time across DST gaps and folds", async (t) => {
  const savedZone = process.env.TZ;
  process.env.TZ = "America/New_York";
  t.after(() => {
    if (savedZone === undefined) delete process.env.TZ;
    else process.env.TZ = savedZone;
  });
  const { store } = await openTrendStore(t, [
    { timestamp: "2026-03-08T05:00:00.000Z", total: 10 },
    { timestamp: "2026-03-08T07:00:00.000Z", total: 20 },
    { timestamp: "2026-03-09T03:59:59.999Z", total: 30 },
    { timestamp: "2026-10-31T05:15:41.249Z", total: 1 },
    { timestamp: "2026-10-31T05:15:41.250Z", total: 2 },
    { timestamp: "2026-11-01T05:15:41.250Z", total: 3 },
    { timestamp: "2026-11-01T05:15:41.251Z", total: 5 },
    { timestamp: "2026-11-01T06:15:41.250Z", total: 7 },
    { timestamp: "2026-11-02T04:59:59.999Z", total: 11 },
  ]);
  const historyAt = async (now) =>
    (await store.dashboardHistory({ preset: "today", calendarZone: "local", now: new Date(now) }, trendOptions)).summary
      .trendHistory;
  const spring = await historyAt("2026-03-09T06:30:00.250Z");
  assert.equal(spring.timeZone, "America/New_York");
  assert.deepEqual(spring.days.at(-1), { day: "2026-03-08", atCutoff: null, dayTotal: 60, evidence: "observed" });
  const afterSpringGap = await historyAt("2026-03-09T07:30:00.250Z");
  assert.equal(afterSpringGap.days.at(-1).atCutoff, 30);
  const fold = await historyAt("2026-11-02T06:15:41.250Z");
  assert.deepEqual(fold.days.at(-1), { day: "2026-11-01", atCutoff: 3, dayTotal: 26, evidence: "observed" });
  const secondOccurrence = await historyAt("2026-11-01T06:15:41.249Z");
  assert.deepEqual(secondOccurrence.days.at(-1), { day: "2026-10-31", atCutoff: 1, dayTotal: 3, evidence: "observed" });
});

test("today trend consumes the verified revision overlay and keeps both sides of a hot/cold day", async (t) => {
  const { store, dir } = await openTrendStore(t, TREND_EVENTS);
  const queries = [];
  const measured = new WeakSet();
  const createQueryOwner = store.createQueryOwner.bind(store);
  store.createQueryOwner = (view, context) => {
    const reader = createQueryOwner(view, context);
    if (reader.database && !measured.has(reader.database)) {
      recordTrendQueries(reader.database, queries);
      measured.add(reader.database);
    }
    return reader;
  };
  const day = TREND_HISTORY.days.at(-1).day;
  const startMs = Date.parse(`${day}T00:00:00Z`);
  const endMs = Date.parse(`${day}T12:00:00Z`);
  const candidate = path.join(dir, "trend-cold.sqlite");
  await createHistoryArchiveCandidate(store.database, candidate, { startMs, endMs });
  await store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(store.database, candidate));
  assert.deepEqual((await store.dashboardHistory(trendFilters, trendOptions)).summary.trendHistory, TREND_HISTORY);
  assertTimestampRangePlan(queries.find(({ sql }) => sql.includes("WITH scans(day,")));
  const record = store.database.prepare("SELECT * FROM archive_segments").get();
  const [{ id: _id, ...payload }] = await store.readHistoryArchiveEvents(record.segment_id);
  const sourceIdentity = store.database
    .prepare("SELECT path, kind, home_id, home_label, home_path FROM source_files WHERE path=?")
    .get(payload.source_path);
  trendMeta(store, "history_archive_event_revisions", {
    formatVersion: 1,
    revisions: [
      {
        segmentId: record.segment_id,
        databaseSha256: record.database_sha256,
        sourceIdentity,
        removed: [{ payload, count: 1 }],
        added: [{ payload: { ...payload, total: payload.total + 14, input: payload.input + 14 }, count: 1 }],
      },
    ],
  });
  queries.length = 0;
  const revised = (await store.dashboardHistory(trendFilters, trendOptions)).summary;
  assertTimestampRangePlan(queries.find(({ sql }) => sql.includes("WITH scans(day,")));
  const expected = structuredClone(TREND_HISTORY);
  expected.days.at(-1).dayTotal += 14;
  expected.days.at(-1).atCutoff += 14;
  assert.deepEqual(revised.trendHistory, expected);
  assert.equal(revised.totals.total, TREND_TOTAL);
  assert.equal(revised.comparison.previousTotals.total, expected.days.at(-1).dayTotal);
});
