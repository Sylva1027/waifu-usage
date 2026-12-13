import assert from "node:assert/strict";
import test from "node:test";
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import { UsageStore } from "../src/usage-store-lite.js";
import { retentionWindow } from "../src/usage-retention.js";
import { previousUsageRange, resolveDateRange } from "../src/usage-query.js";

function line(value) {
  return `${JSON.stringify(value)}\n`;
}

function usage(at, total) {
  return line({
    type: "event_msg",
    timestamp: new Date(at).toISOString(),
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          total_tokens: total,
          input_tokens: total,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_output_tokens: 0,
        },
      },
    },
  });
}
function file(id, data) {
  return line({ type: "session_meta", payload: { id, source: "cli" } }) + data;
}
function active(t) {
  const fixture = createLiteEditionFixture();
  t.after(fixture.close);
  const options = {
    ...fixture.options,
    databaseFile: ":memory:",
    liteActive: true,
    retentionNow: new Date(2026, 11, 30, 23, 59).toISOString(),
  };
  const store = new UsageStore(options);
  t.after(() => store.close());
  const read = (filters = {}) =>
    store.dashboardHistory(
      { preset: "all", bucket: "day", now: new Date(store.options.retentionNow), ...filters },
      { includeDetails: false },
    );
  return { store, read, files: fixture.rolloutFiles };
}

test("Lite retains both previous calendar months and compares whole local days across DST", () => {
  const prior = process.env.TZ;
  try {
    for (const zone of ["Asia/Shanghai", "America/New_York", "Europe/Berlin", "Australia/Lord_Howe"]) {
      process.env.TZ = zone;
      for (let d = 1; d <= 366; d++) {
        const date = new Date(2024, 0, d, 15);
        const window = retentionWindow(date);
        assert.ok(window.startMs <= +new Date(date.getFullYear(), date.getMonth() - 2, 1));
        assert.equal(+new Date(window.nextChangeAt), +new Date(2024, 0, d + 1));
        const range = resolveDateRange({ preset: "recent", recentValue: "30天", retention: window, now: date });
        assert.equal(+previousUsageRange(range).start, +new Date(2024, 0, d - 59));
      }
    }
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

test("active Lite carries an offline Codex prefix across expiry, replacement and resume", async (t) => {
  const {
    store,
    read,
    files: [a, b, c, d],
  } = active(t);
  const first = file("A", usage(new Date(2026, 8, 30, 23, 59), 1000));
  const second = file("A", usage(new Date(2026, 9, 1), 1040));
  writeFileSync(a, first);
  writeFileSync(b, second);
  writeFileSync(c, file("B", usage(new Date(2026, 10, 3), 80) + usage(new Date(2026, 11, 30), 100)));
  writeFileSync(d, "");
  await store.sync();
  assert.equal((await read()).summary.totals.total, 1140);
  const before = store.checkedAt;
  const db = store.database;
  const cursorCount = () => db.prepare("SELECT count(*) n FROM usage_source_progress").get().n;
  const cursors = cursorCount();
  renameSync(a, `${a}.offline`);
  store.options.retentionNow = new Date(2026, 11, 31, 0, 0).toISOString();
  const midnight = await read();
  assert.equal(midnight.metadata.retention.startDate, "2026-10-01");
  assert.equal(midnight.summary.eventCount, 3);
  assert.equal(midnight.summary.sessionCount, 2);
  assert.equal(midnight.summary.totals.total, 140);
  assert.equal(midnight.periodComparison.totals.all.total, 140);
  assert.equal(midnight.metadata.eventCount, 3);
  assert.equal(store.checkedAt, before);
  assert.equal(cursorCount(), cursors);
  assert.equal(db.prepare("SELECT total FROM lite_prefixes").get().total, 1000);
  const last = (await read({ preset: "recent", recentValue: "上个月" })).summary;
  assert.equal(last.totals.total, 80);
  assert.equal(last.comparison.previousTotals.total, 40);
  const partial = (await read({ preset: "custom", startDate: "2026-09-28", endDate: "2026-10-04" })).summary;
  assert.equal(partial.range.coverage, "partial");
  assert.equal(Date.parse(partial.range.start), +new Date(2026, 9, 1));
  assert.equal(partial.comparison.previousRange, null);
  assert.equal(partial.totals.total, 40);
  const outside = (await read({ preset: "custom", startDate: "1998-01-01", endDate: "2026-09-30" })).summary;
  assert.equal(outside.range.coverage, "outside");
  assert.equal(outside.eventCount, 0);
  assert.deepEqual(outside.timeline, []);
  writeFileSync(b, second.replace('"source":"cli"', '"source":"cli","new":true'));
  await store.sync();
  assert.equal((await read()).summary.totals.total, 140);
  renameSync(`${a}.offline`, a);
  await store.sync();
  store.options.retentionNow = new Date(2026, 11, 31, 14).toISOString();
  appendFileSync(b, usage(new Date(2026, 11, 31, 13), 1072));
  await store.sync();
  const result = await read();
  assert.equal(result.summary.totals.total, 172);
  assert.equal(result.summary.sessionCount, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM history_replaced_facts").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal((await store.publishedHistoryUsageReport()).events.length, 4);
});

test("a future timestamp is retried after it becomes due without a file change", async (t) => {
  const { store, read, files } = active(t);
  for (const p of files) writeFileSync(p, "");
  const now = Date.parse(store.options.retentionNow);
  writeFileSync(files[0], file("future", usage(now - 1, 10) + usage(now, 20) + usage(now + 1, 30)));
  await store.sync();
  const initial = await read();
  assert.equal(initial.summary.totals.total, 20);
  assert.equal(initial.periodComparison.totals.today.total, 20);
  store.options.retentionNow = new Date(now + 2).toISOString();
  assert.equal((await read()).summary.totals.total, 20);
  await store.sync();
  assert.equal((await read()).summary.totals.total, 30);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM lite_deferred_sources").get().n, 0);
});

test("initial scan folds an expired file and revalues its live dependent after correction", async (t) => {
  const { store, read, files } = active(t);
  for (const p of files) writeFileSync(p, "");
  const retired = (value) =>
    file("A", usage(new Date(2026, 8, 29, 23, 58), 600) + usage(new Date(2026, 8, 30, 23, 59), value));
  store.options.retentionNow = new Date(2026, 11, 31, 14);
  writeFileSync(files[0], retired(1000));
  await store.sync();
  assert.equal((await read()).summary.eventCount, 0);
  assert.equal(store.database.prepare("SELECT total FROM lite_prefixes").get().total, 1000);
  writeFileSync(files[1], file("A", usage(new Date(2026, 9, 1), 1040)));
  await store.sync();
  assert.equal((await read()).summary.totals.total, 40);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 1);
  writeFileSync(files[0], `${retired(1010)}\n`);
  await store.sync();
  assert.equal((await read()).summary.totals.total, 30);
  assert.equal(store.database.prepare("SELECT total FROM lite_prefixes").get().total, 1010);
});

test("a non-overlapping wall clock cannot clear the active window on a read", async (t) => {
  const { store, files } = active(t);
  const then = new Date(Date.now() - 180 * 86400000);
  store.options.retentionNow = then;
  for (const p of files) writeFileSync(p, "");
  writeFileSync(files[0], file("earlier", usage(+then - 60000, 50)));
  await store.sync();
  const db = store.database;
  const count = () => db.prepare("SELECT count(*) n FROM events").get().n;
  assert.equal(count(), 1);
  delete store.options.retentionNow;
  await assert.rejects(store.dashboardHistory(), { code: "USAGE_INDEX_UNAVAILABLE" });
  await assert.rejects(store.dashboardHistory(), { code: "USAGE_INDEX_UNAVAILABLE" });
  assert.equal(count(), 1);
  store.writeMeta("lite_clock_trial", Date.now() - 5000);
  await store.sync();
  assert.equal(count(), 0);
  assert.equal(store.readMetaRaw("lite_clock_trial"), undefined);
});

test("quota evidence retains the five-minute overlap and releases older observations", async (t) => {
  const { store } = active(t);
  await store.open();
  const cutoff = +new Date(2026, 9, 1);
  const entries = [-300001, -300000, 0].map((ms) => ({
    homeId: "h",
    sessionId: "s",
    time: cutoff + ms,
    source: "plan",
  }));
  store.writeMeta("quota_source_log_evidence", JSON.stringify({ formatVersion: 1, entries }));
  store.writeMeta(
    "official_quota_observations",
    JSON.stringify([{ observedAtMs: cutoff - 1 }, { observedAtMs: cutoff }]),
  );
  store.options.retentionNow = new Date(2026, 11, 31, 14);
  store.maintainRetention();
  assert.deepEqual(JSON.parse(store.readMetaRaw("quota_source_log_evidence")).entries, entries.slice(1));
  assert.deepEqual(JSON.parse(store.readMetaRaw("official_quota_observations")), [{ observedAtMs: cutoff }]);
});

test("a missing source retains its cursor while live, then retires with its last dependency", async (t) => {
  const { store, files } = active(t);
  for (const p of files) writeFileSync(p, "");
  writeFileSync(files[0], file("A", usage(new Date(2026, 11, 30, 12), 123)));
  await store.sync();
  const db = store.database;
  const stillIndexed = () => !!db.prepare("SELECT 1 FROM source_files WHERE path=?").get(files[0]);
  renameSync(files[0], `${files[0]}.offline`);
  await store.sync();
  assert.ok(stillIndexed());
  store.options.retentionNow = new Date(2027, 0, 1, 14);
  store.maintainRetention();
  assert.ok(stillIndexed());
  store.options.retentionNow = new Date(2027, 3, 4, 14);
  store.maintainRetention();
  assert.equal(stillIndexed(), false);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(store.sourceState().missingSources.length, 0);
});

test("only a day change releases spare pages, with a fixed daily budget", async (t) => {
  const { store } = active(t);
  await store.open();
  const db = store.database;
  assert.equal(db.prepare("PRAGMA auto_vacuum").get().auto_vacuum, 2);
  db.exec("CREATE TABLE spike(contents BLOB); INSERT INTO spike VALUES(zeroblob(2097152)); DELETE FROM spike");
  const pages = () => db.prepare("PRAGMA page_count").get().page_count;
  const before = pages();
  store.maintainRetention(true);
  assert.equal(pages(), before);
  store.options.retentionNow = new Date(2026, 11, 31, 14);
  store.maintainRetention();
  const after = pages();
  assert.ok(before > after && before - after <= 65);
  store.maintainRetention();
  assert.equal(pages(), after);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});
