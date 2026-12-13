import assert from "node:assert/strict";
import test from "node:test";
import { UsageStore } from "../src/usage-store-lite.js";
import { timelineBucketKey } from "../public/timeline-utils.js";

const day = (offset, hour = 12) => new Date(2026, 8, 30 + offset, hour);

async function fixture(t) {
  const store = new UsageStore({ databaseFile: ":memory:", liteActive: true, retentionNow: day(91, 23) });
  t.after(() => store.close());
  await store.open();
  const db = store.database;
  const source = db.prepare("INSERT INTO source_files VALUES (?,?,?,?,?,10,10,?)");
  store.homes = [
    { id: "A", label: "Alpha", kind: "codex", path: "/alpha" },
    { id: "B", label: "Beta", kind: "claude", path: "/beta" },
  ];
  for (const home of store.homes) source.run(home.id, home.kind, home.id, home.label, home.path, day(91).toISOString());
  const write = db.prepare(`INSERT INTO events
    (source_path,timestamp_ms,session_id,home_id,home_label,channel,project,model,
      hour_key,day_key,week_key,month_key,detail_mask,total,input,cached,output,reasoning)
    VALUES (?,?,?,?,?,?,'project',?,?,?,?,?,15,?, ?,1,2,1)`);
  function add(at, session, total, model = "gpt-5.6", id = "A") {
    const home = store.homes.find((h) => h.id === id);
    return write.run(
      id,
      +at,
      session,
      id,
      home.label,
      id === "A" ? "CLI" : "Claude Code",
      model,
      ...["hour", "day", "week", "month"].map((kind) => timelineBucketKey(at, kind)),
      total,
      total - 2,
    ).lastInsertRowid;
  }
  async function check(offset, expectedReads) {
    store.options.retentionNow = day(offset, 23);
    const filters = { preset: "all", now: store.options.retentionNow, bucket: "day" };
    const { summary, periodComparison } = await store.dashboardHistory(filters, { includeDetails: false });
    assert.equal(store.lastAllSummaryWork.readEvents, expectedReads);
    assert.equal(summary.totals.total, periodComparison.totals.all.total);
    // Full details bypass the stored summary and stream the facts independently.
    const reference = store.summarize(filters, { includeDetails: true });
    for (const key of ["totals", "sessionCount", "homeCount", "eventCount", "timeline"])
      assert.deepEqual(summary[key], reference[key], key);
    const byName = (a, b) => a.name.localeCompare(b.name);
    for (const key of ["channels", "models"])
      assert.deepEqual(summary[key].toSorted(byName), reference[key].toSorted(byName), key);
    return summary;
  }
  return { store, db, add, check };
}

test("rolling All expires by timestamp even across batches, homes, models and a shared week", async (t) => {
  const { db, add, check } = await fixture(t);
  db.exec("BEGIN");
  add(day(0, 23), "shared", 1000);
  add(day(0), "gone", 17, "gone-model");
  add(day(1, 0), "shared", 40, "gpt-daybreak-blue-latest");
  for (let i = 0; i < 2050; i++) add(day(10 + (i % 81)), `s${i % 5}`, 9 + (i % 9), `model-${i % 2}`);
  add(day(1), "shared", 15, "gpt-5.6", "B");
  add(day(67), "shared", 95);
  const tail = add(day(0), "shared", 23);
  db.exec("COMMIT");
  await check(91, 2056);
  const result = await check(92, 0);
  assert.equal(result.eventCount, 2053);
  assert.equal(result.sessionCount, 7);
  assert.equal(result.timeline[0].total.total, 55);
  assert.ok(!result.models.some((x) => x.name === "gone-model"));
  assert.equal(
    db.prepare("SELECT COUNT(*) n FROM usage_all_summary_usage_members WHERE last_ms<?").get(+day(1, 0)).n,
    0,
  );
  assert.equal(add(day(92), "more", 25), tail);
  await check(92, 1);
  await check(92, 0);
});

test("pending appends survive midnight, rollback, an old correction and a complete expiry", async (t) => {
  const { store, db, add, check } = await fixture(t);
  db.exec(`CREATE TRIGGER fail_expiry BEFORE DELETE ON store_meta WHEN OLD.key='lite_expiring'
    AND EXISTS(SELECT 1 FROM store_meta WHERE key='interrupt') BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  add(day(0), "shared", 12);
  add(day(1), "shared", 34);
  add(day(88), "other", 56);
  await check(91, 3);
  store.writeMeta("interrupt", "1");
  store.options.retentionNow = day(92);
  assert.throws(() => store.maintainRetention(), /interrupted/);
  db.exec("DELETE FROM store_meta WHERE key='interrupt'");
  await check(91, 0);
  add(day(0), "late-old", 12);
  add(day(90), "late", 98);
  await check(92, 1);
  db.exec("UPDATE events SET total=100,input=98 WHERE session_id='other'");
  await check(93, 2);
  store.options.retentionNow = day(185);
  store.maintainRetention();
  for (const table of ["checkpoints", "members", "dirty", "state"])
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM usage_all_summary_usage_${table}`).get().n, 0);
});

test("368 days keep bounded rollups and All only reads the appended tail after each shift", async (t) => {
  const { store, db, add, check } = await fixture(t);
  for (let i = 0; i < 92; i++) add(day(i), `s${i}`, 20);
  await check(91, 92);
  for (let i = 92; i < 368; i++) {
    add(day(i), `s${i}`, 20);
    store.options.retentionNow = day(i, 23);
    store.maintainRetention();
    store.prepareHotRollups();
    store.prepareAllSummaryProjection({ preset: "all", now: day(i, 23) }, { includeDetails: false });
    assert.equal(store.lastAllSummaryWork.readEvents, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM usage_all_summary_usage_checkpoints").get().n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM usage_all_summary_usage_members").get().n, 92 * 6 + 1);
    if ((i + 1) % 92 === 0) {
      assert.equal(db.prepare("SELECT COUNT(*) n FROM events").get().n, 92);
      // An overlapping UTC day may certify an adjacent empty day. Count the nonempty buckets separately.
      assert.equal(db.prepare("SELECT COUNT(*) n FROM usage_rollup_daily WHERE calendar_zone='local'").get().n, 92);
      assert.ok(db.prepare("SELECT COUNT(*) n FROM usage_rollup_progress_days").get().n <= 187);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM lite_prefixes").get().n, 1);
    }
  }
  const final = await check(367, 0);
  assert.equal(final.sessionCount, 92);
  assert.equal(final.eventCount, 92);
});

test("rolling summary seeks home and source identities without materializing historical paths", async (t) => {
  const { store, db, add, check } = await fixture(t);
  db.exec(`WITH RECURSIVE previous(n) AS (
    VALUES(1) UNION ALL SELECT n+1 FROM previous WHERE n<2190
  )
  INSERT INTO source_files SELECT 'legacy-'||n, 'codex', 'A','Alpha','/alpha',0,0,'old' FROM previous`);
  add(day(91), "one", 20);
  add(day(91), "two", 15, "model", "B");
  await check(91, 2);
  const prepare = db.prepare.bind(db);
  const calls = t.mock.method(db, "prepare");
  await check(91, 0);
  const today = () => store.dashboardHistory({ preset: "today", now: day(91, 23) }, { includeDetails: false });
  const { summary } = await today();
  assert.deepEqual(
    summary.channels.map((row) => row.name),
    ["Codex", "Claude"],
  );
  const queries = calls.mock.calls.map((item) => item.arguments[0]);
  const distinct = queries.find((sql) => sql.includes("WITH RECURSIVE homes"));
  assert.ok(distinct);
  assert.equal(prepare(distinct).all().length, 2);
  assert.ok(
    prepare(`EXPLAIN QUERY PLAN ${distinct}`)
      .all()
      .some((row) => row.detail.includes("lite_source_home")),
  );
  assert.ok(queries.every((sql) => !/^SELECT (?:path|home_id),kind FROM source_files$/.test(sql)));
  db.exec("UPDATE source_files SET kind='hermes' WHERE path='B'");
  assert.deepEqual(
    (await today()).summary.channels.map((row) => row.name),
    ["Codex", "Hermes"],
  );
});
