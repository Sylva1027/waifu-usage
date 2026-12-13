import assert from "node:assert/strict";
import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  createHistoryArchiveCandidate,
  loadHistoryArchiveImport,
  prepareHistoryArchiveCommit,
  publishHistoryArchiveBundle,
  publishHistoryArchiveImport,
} from "../src/history-archive.js";
import { createHistoryBackup, restoreHistoryBackup, verifyHistoryBackup } from "../src/history-backup.js";
import { REQUIRED_PRICING_MODELS } from "../src/pricing-catalog-format.js";
import { UsageQueries } from "../src/usage-reader.js";
import { STORE_SCHEMA_VERSION, UsageStore } from "../src/usage-store-lite.js";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";

const firstMinute = { startMs: Date.parse("2026-11-16T12:00:00Z"), endMs: Date.parse("2026-11-16T12:01:00Z") };

function historyFixture(t) {
  const fixture = createLiteEditionFixture();
  const stores = [];
  t.after(() => {
    try {
      for (const store of stores) store.close();
    } finally {
      fixture.close();
    }
  });
  return {
    ...fixture,
    file: (name) => path.join(fixture.root, name),
    store(databaseFile = fixture.options.databaseFile) {
      const store = new UsageStore({ ...fixture.options, onlyConfiguredSources: true, databaseFile });
      stores.push(store);
      return store;
    },
  };
}

async function checkDashboard(store, filters, expected) {
  const { summary, metadata, periodComparison } = await store.dashboardHistory(filters, { includeDetails: false });
  assert.deepEqual(summary.totals, expected.totals);
  for (const data of [summary, metadata]) {
    assert.equal(data.eventCount, expected.eventCount);
    assert.equal(data.sessionCount, expected.sessionCount);
  }
  assert.equal(summary.cacheHitRate, expected.cacheHitRate);
  assert.equal(summary.details.cacheRateInput, expected.cacheRateInput);
  assert.equal(summary.details.cacheRateCached, expected.cacheRateCached);
  assert.equal(periodComparison.totals.all.total, expected.totals.total);
  for (const key of ["costEstimate", "rangeMetrics", "records"]) assert.equal(key in summary, false);
}

for (const version of [25, 26]) {
  test(`Lite restores a schema ${version} backup to a new path and upgrades it with the original sources offline`, async (t) => {
    const f = historyFixture(t);
    const source = f.store();
    await source.sync();
    // Recreate the pre-27 shape in this private fixture, including the missing column and parser tables.
    source.database.exec(`
    ALTER TABLE events DROP COLUMN cache_write_1h_tokens;
    DROP TABLE usage_claude_replays;
    DROP TABLE usage_source_parser_upgrades;
    PRAGMA user_version = ${version};
  `);
    if (version === 25) {
      source.database.exec(
        "DROP TABLE omp_aliases; DROP TABLE omp_occurrences; DROP TABLE omp_calls; DROP TABLE omp_files",
      );
    }
    const backup = f.file("legacy.sqlite");
    await createHistoryBackup(source.database, backup, { pricingCatalog: null });
    source.close();
    const { manifest } = await verifyHistoryBackup(backup);
    assert.equal(manifest.schemaVersion, version);
    assert.equal(manifest.formatVersion, 3);
    for (const key of ["pricing", "pricingVersion", "pricingCheckedAt", "achievements"])
      assert.equal(manifest[key], null);
    await rename(f.codexHome, f.file("offline"));
    const target = f.file("restored.sqlite");
    const profile = `${target}.achievements.sqlite`;
    await writeFile(profile, "existing Waifu profile");
    await restoreHistoryBackup(backup, target);
    await assert.rejects(restoreHistoryBackup(backup, target), { code: "HISTORY_BACKUP_DESTINATION_EXISTS" });
    assert.deepEqual((await verifyHistoryBackup(target)).manifest.tables, manifest.tables);
    const upgraded = f.store(target);
    await upgraded.open();
    assert.equal(upgraded.database.prepare("PRAGMA user_version").get().user_version, STORE_SCHEMA_VERSION);
    assert.equal(upgraded.database.prepare("SELECT count(*) AS n FROM omp_calls").get().n, 0);
    assert.deepEqual(upgraded.database.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(upgraded.database.prepare("PRAGMA quick_check").get().quick_check, "ok");
    await checkDashboard(upgraded, f.filters, f.expected);
    await upgraded.sync();
    await checkDashboard(upgraded, f.filters, f.expected);
    assert.equal(await readFile(profile, "utf8"), "existing Waifu profile");
    assert.deepEqual((await verifyHistoryBackup(backup)).manifest, manifest);
  });
}

test("Lite imports a v3 bundle with a priced v1 segment and counts a split session exactly once", async (t) => {
  const f = historyFixture(t);
  const usage = {
    total_tokens: 30,
    input_tokens: 20,
    cached_input_tokens: 1,
    output_tokens: 10,
    reasoning_output_tokens: 2,
  };
  const tail = {
    type: "event_msg",
    timestamp: "2026-11-16T12:05:00Z",
    payload: { type: "token_count", info: { last_token_usage: usage } },
  };
  await appendFile(f.rolloutFiles[0], `${JSON.stringify(tail)}\n`);
  // A's first event goes cold, its tail stays hot. C and D still lack cache evidence.
  const expected = {
    eventCount: 5,
    sessionCount: 4,
    totals: { total: 340, input: 250, cached: 51, output: 60, reasoning: 9 },
    cacheRateInput: 170,
    cacheRateCached: 51,
    cacheHitRate: 51 / 170,
  };
  const source = f.store();
  await source.sync();
  await checkDashboard(source, f.filters, expected);
  const short = { input: 1, cachedInput: 2, cacheWrite: 3, output: 4 };
  const pricingCatalog = {
    checkedAt: "2026-11-16",
    version: "legacy",
    usdToCnyRate: 7,
    models: Object.fromEntries(REQUIRED_PRICING_MODELS.map((model) => [model, { short }])),
  };
  const serviceTierSnapshot = {
    formatVersion: 1,
    threads: [{ threadId: "lite-A", turns: [{ time: firstMinute.startMs, tier: "priority" }] }],
  };
  const segment = f.file("cold.sqlite");
  await createHistoryArchiveCandidate(source.database, segment, {
    ...firstMinute,
    edition: "lite",
    pricingCatalog,
    serviceTierSnapshot,
  });
  const plan = await prepareHistoryArchiveCommit(source.database, segment);
  const committed = await source.commitHistoryArchiveEvents(plan);
  assert.equal(committed.deletedEventCount, 1);
  await checkDashboard(source, f.filters, expected);
  await assert.rejects(createHistoryBackup(source.database, f.file("incomplete.sqlite"), { pricingCatalog: null }), {
    code: "HISTORY_BACKUP_ARCHIVES_UNSUPPORTED",
  });
  const bundle = f.file("bundle");
  await publishHistoryArchiveBundle(source.database, bundle, { pricingCatalog: null });
  source.close();
  await rename(segment, f.file("offline.sqlite"));
  const directory = f.file("imported");
  await publishHistoryArchiveImport(bundle, directory);
  const imported = await loadHistoryArchiveImport(directory, { serviceTierEvidenceFormat: "snapshot" });
  assert.equal(imported.manifest.formatVersion, 3);
  assert.equal(imported.context.pricingCatalog, null);
  assert.equal(imported.manifest.segments.length, 1);
  const copied = path.join(imported.bundleDirectory, imported.manifest.segments[0].databaseFile);
  const { manifest } = await verifyHistoryBackup(copied);
  assert.equal(manifest.formatVersion, 1);
  assert.deepEqual(manifest.pricing.catalog, pricingCatalog);
  assert.deepEqual(manifest.serviceTierEvidence.snapshot, serviceTierSnapshot);
  const invalid = f.file("v1-without-pricing.json");
  await writeFile(invalid, JSON.stringify({ ...manifest, pricing: null }));
  await assert.rejects(verifyHistoryBackup(copied, invalid), { code: "HISTORY_BACKUP_BAD_MANIFEST" });
  await checkDashboard(f.store(imported.runtimeFile), f.filters, expected);
});

test("Lite synchronous reads preserve full-day rollups outside the remaining hot bounds", async (t) => {
  const fixture = historyFixture(t);
  const store = fixture.store();
  await store.sync();
  const filters = {
    preset: "custom",
    startDate: "2026-11-16",
    endDate: "2026-11-16",
    bucket: "day",
    calendarZone: "utc",
    now: new Date("2026-11-19T12:00:00Z"),
  };
  const options = { includeDetails: false };
  const before = store.summarize(filters, options);
  assert.equal(before.totals.total, 310);
  const segment = fixture.file("cold-full-day.sqlite");
  await createHistoryArchiveCandidate(store.database, segment, {
    startMs: Date.parse("2026-11-16T00:00:00Z"),
    endMs: Date.parse("2026-11-17T00:00:00Z"),
    edition: "lite",
  });
  const commit = await store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(store.database, segment));
  assert.equal(commit.deletedEventCount, 4);
  const after = store.summarize(filters, options);
  assert.deepEqual(after.totals, before.totals);
  assert.deepEqual(after.details, before.details);
});

test("Lite reuses single-archive dashboard facts while verifying each read and advancing the clock", async (t) => {
  const f = historyFixture(t);
  const store = f.store();
  await store.sync();
  const segment = f.file("cold.sqlite");
  await createHistoryArchiveCandidate(store.database, segment, { ...firstMinute, edition: "lite" });
  const commit = await store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(store.database, segment));
  assert.equal(commit.deletedEventCount, 1);
  assert.equal(store.database.prepare("SELECT count(*) AS n FROM events").get().n, 3);
  assert.equal(
    store.database.prepare("SELECT 1 FROM store_meta WHERE key='history_archive_event_revisions'").get(),
    undefined,
  );

  const timeline = t.mock.method(UsageQueries.prototype, "timelineRange");
  const aggregate = t.mock.method(UsageQueries.prototype, "aggregateRange");
  const details = t.mock.method(UsageQueries.prototype, "rangeDetails");
  const groups = t.mock.method(UsageQueries.prototype, "groupedRange");
  const periods = t.mock.method(UsageQueries.prototype, "periodAggregateCore");
  const read = (overrides = {}) =>
    store.dashboardHistory({ ...f.filters, calendarZone: "utc", ...overrides }, { includeDetails: false });
  const snapshots = [];
  for (let i = 0; i < 4; i++) {
    const now = new Date(Date.parse(f.filters.now) + i * 1000);
    const dashboard = await read({ now });
    snapshots.push(structuredClone(dashboard));
    const { summary, periodComparison } = dashboard;
    for (const value of [summary.range, summary.quota, periodComparison]) assert.equal(value.asOf, now.toISOString());
    assert.deepEqual(summary.totals, f.expected.totals);
    assert.equal(summary.eventCount, f.expected.eventCount);
    assert.equal(summary.details.cacheRateInput, f.expected.cacheRateInput);
    assert.equal(periodComparison.totals.today.total, 310);
    // Callers can mutate both a fresh response and a cache hit.
    for (const item of [summary.timeline[0], summary.channels[0], summary.models[0]]) {
      assert.deepEqual(item.total, f.expected.totals);
      item.total.total = -1;
    }
    summary.totals.total = -1;
    summary.details.cacheRateInput = -1;
    periodComparison.totals.today.total = -1;
  }
  assert.equal(timeline.mock.callCount(), 1);
  assert.equal(aggregate.mock.callCount(), 1);
  assert.equal(details.mock.callCount(), 1);
  assert.equal(groups.mock.callCount(), 0, "model and channel groups come from the timeline pass");
  assert.equal(periods.mock.callCount(), 2, "one model and one repository comparison");

  const later = await read({ now: "2026-11-17T13:00:00.000Z" });
  assert.equal(later.periodComparison.totals.today.total, 0);
  assert.equal(later.periodComparison.totals.all.total, 310);
  assert.equal(timeline.mock.callCount(), 1, "a calendar change keeps the complete inventory");
  assert.equal(periods.mock.callCount(), 4, "a calendar change recomputes both period groups");
  const monthly = await read({ bucket: "month" });
  assert.equal(monthly.summary.timeline[0].key, "2026-11");
  const { home_id } = store.database.prepare("SELECT home_id FROM events LIMIT 1").get();
  const excluded = await read({ excludeHomes: [home_id] });
  assert.equal(excluded.summary.eventCount, 0);
  assert.equal(excluded.periodComparison.totals.all.total, 0);

  const intact = await read();
  assert.equal(intact.summary.timeline[0].key, "2026-11-16");
  assert.deepEqual(intact.summary.totals, f.expected.totals);
  const saved = f.file("saved.sqlite");
  await rename(segment, saved);
  await assert.rejects(read(), /ENOENT/);
  const damaged = await readFile(saved);
  damaged[damaged.length - 1] ^= 1;
  await writeFile(segment, damaged);
  await assert.rejects(read(), { code: "HISTORY_BACKUP_DIGEST_MISMATCH" });
  await copyFile(saved, segment);
  assert.deepEqual(await read(), intact);

  // Rebuild the verified reader at each clock value and compare every response field.
  for (const dashboard of [...snapshots, later]) {
    store.historySqlDashboardCache.store.close();
    store.historySqlDashboardCache = null;
    assert.deepEqual(await read({ now: dashboard.summary.range.asOf }), dashboard);
  }

  // The cold segment and calendar bounds stay fixed when an existing hot session grows.
  const event = {
    type: "event_msg",
    timestamp: "2026-11-16T12:05:00Z",
    payload: { type: "token_count", info: { last_token_usage: { total_tokens: 17, input_tokens: 17 } } },
  };
  await appendFile(f.rolloutFiles[1], `${JSON.stringify(event)}\n`);
  await store.sync();
  const updated = await read({ now: later.summary.range.asOf });
  assert.equal(updated.summary.eventCount, 5);
  assert.equal(updated.summary.timeline[0].total.total, 327);
  assert.equal(updated.periodComparison.totals.all.total, 327);
});

test("Lite source callers can omit pricing without resolving the installed Waifu runtime", async (t) => {
  const f = historyFixture(t);
  const source = f.store();
  await source.sync();
  const candidate = f.file("candidate.sqlite");
  const hook = registerHooks({
    resolve(specifier, context, next) {
      assert.notEqual(specifier, "./pricing.js", "Lite tried to load Waifu pricing");
      return next(specifier, context);
    },
  });
  try {
    await createHistoryArchiveCandidate(source.database, candidate, { ...firstMinute, edition: "lite" });
    await assert.rejects(
      createHistoryBackup(source.database, f.file("invalid.sqlite"), { edition: "lite", formatVersion: 1 }),
      /history format does not support/,
    );
  } finally {
    hook.deregister();
  }
  const { manifest } = await verifyHistoryBackup(candidate);
  assert.equal(manifest.formatVersion, 3);
  assert.equal(manifest.pricing, null);
  assert.equal(manifest.tables.events.rows, 1);
});

test("the documented range-only archive call defaults to v3 in a Lite package without pricing.js", async (t) => {
  const f = historyFixture(t);
  const source = f.store();
  await source.sync();
  const directory = f.file("Lite package");
  const src = path.join(directory, "src");
  await mkdir(src, { recursive: true });
  await writeFile(
    path.join(directory, "package.json"),
    JSON.stringify({ type: "module", edition: "lite", version: "1.2.3" }),
  );
  for (const file of [
    "history-archive.js",
    "history-backup.js",
    "history-compact.js",
    "pricing-catalog-format.js",
    "service-tier-evidence-format.js",
  ]) {
    await copyFile(new URL(`../src/${file}`, import.meta.url), path.join(src, file));
  }
  const lite = await import(pathToFileURL(path.join(src, "history-archive.js")).href);
  const candidate = f.file("candidate.sqlite");
  await lite.createHistoryArchiveCandidate(source.database, candidate, firstMinute);
  const { manifest } = await lite.verifyHistoryArchiveCandidate(candidate);
  assert.equal(manifest.programVersion, "1.2.3");
  assert.equal(manifest.formatVersion, 3);
  for (const key of ["pricing", "pricingVersion", "pricingCheckedAt", "achievements"])
    assert.equal(manifest[key], null);
  assert.equal(manifest.tables.events.rows, 1);
});
