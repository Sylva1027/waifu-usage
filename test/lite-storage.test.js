import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, copyFile, link, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import {
  createHistoryArchiveCandidate,
  prepareHistoryArchiveCommit,
  publishHistoryArchiveImport,
} from "../src/history-archive.js";
import { createHistoryBackup, verifyHistoryBackup } from "../src/history-backup.js";
import { liteStorageOptions } from "../src/lite-storage.js";
import { createUsageServer } from "../src/server-lite.js";
import { UsageStore } from "../src/usage-store-lite.js";
import { UsageSummaryCache } from "../src/usage-summary-cache-lite.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";

function fixture(t) {
  const f = createLiteEditionFixture();
  const options = {
    ...f.options,
    databaseFile: undefined,
    importStoreFile: undefined,
    retentionNow: f.filters.now,
  };
  const profile = liteStorageOptions(options);
  const stores = [];
  function openStore(overrides = {}) {
    const store = new UsageStore({ ...options, ...overrides });
    stores.push(store);
    return store;
  }
  const previous = openStore({ databaseFile: profile.liteLegacyFile });
  t.after(() => {
    for (const store of stores) store.close();
    f.close();
  });
  return { ...f, options, profile, previous, openStore };
}

test("Agent Usage carries over only recent facts from a live WAL and owns its own settings", async (t) => {
  const f = fixture(t);
  const { previous, profile } = f;
  const extra = {
    type: "event_msg",
    timestamp: "2025-11-01T12:04:00Z",
    payload: { type: "token_count", info: { last_token_usage: { total_tokens: 37 } } },
  };
  await appendFile(f.rolloutFiles[0], `${JSON.stringify(extra)}\n`);
  await previous.sync();
  const directory = path.dirname(profile.liteLegacyFile);
  const manifest = JSON.stringify({ version: 2, imports: previous.publishedUsageHomes() });
  const quota = JSON.stringify({ formatVersion: 1, snapshots: [], lastAttemptAtMs: 0, recoveryEnabled: true });
  await writeFile(path.join(directory, "imports.json"), manifest);
  await writeFile(path.join(directory, "codex-quota.json"), quota);
  await rename(f.codexHome, path.join(f.root, "offline"));
  previous.writeMeta("wal_probe", "committed");
  assert.ok((await stat(`${profile.liteLegacyFile}-wal`)).size > 32);
  const lite = f.openStore();
  const active = path.join(directory, "agent", "active.sqlite");
  assert.equal(lite.databaseFile, active);
  assert.equal(new UsageSummaryCache(f.options).databaseFile, active);
  await lite.open();
  assert.equal(lite.readMetaRaw("wal_probe"), "committed");
  assert.equal(lite.database.prepare("PRAGMA auto_vacuum").get().auto_vacuum, 2);
  assert.equal(previous.database.prepare("PRAGMA auto_vacuum").get().auto_vacuum, 0);
  assert.equal(lite.generatedAt, previous.generatedAt);
  assert.deepEqual(lite.summarize(f.filters).totals, f.expected.totals);
  assert.equal(previous.summarize(f.filters).totals.total, 347);
  assert.equal(previous.database.prepare("PRAGMA application_id").get().application_id, 0);
  assert.equal(await readFile(profile.importStoreFile, "utf8"), manifest);
  assert.equal(await readFile(profile.codexQuotaFile, "utf8"), quota);
  const dashboard = await lite.dashboardHistory(f.filters, { includeDetails: false });
  assert.deepEqual(dashboard.summary.totals, f.expected.totals);
  const format = (store) =>
    store.database.prepare("SELECT version FROM usage_all_summary_usage_format WHERE singleton=1").get().version;
  assert.equal(format(lite), 2);
  const nativeBackup = path.join(f.root, "native.sqlite");
  await createHistoryBackup(lite.database, nativeBackup, { pricingCatalog: null });
  await verifyHistoryBackup(nativeBackup);
  const frozenFile = path.join(f.root, "frozen.sqlite");
  await copyFile(nativeBackup, frozenFile);
  const frozen = f.openStore({ databaseFile: frozenFile, retentionNow: "2027-11-01T00:00:00Z" });
  await frozen.open();
  assert.equal(format(frozen), 1);
  const frozenDashboard = await frozen.dashboardHistory(f.filters, { includeDetails: false });
  assert.deepEqual(frozenDashboard.summary.timeline, dashboard.summary.timeline);
  assert.equal(format(lite), 2);
  assert.deepEqual(frozen.summarize(f.filters).totals, f.expected.totals);
  lite.close();
  previous.close();
  await rename(profile.liteLegacyFile, path.join(directory, "offline.sqlite"));
  await writeFile(profile.importStoreFile, '{"version":2,"imports":[]}');
  await lite.open();
  assert.equal(await readFile(path.join(directory, "imports.json"), "utf8"), manifest);
  assert.equal(await readFile(profile.importStoreFile, "utf8"), '{"version":2,"imports":[]}');
  assert.deepEqual(lite.summarize(f.filters).totals, f.expected.totals);
});

test("an offline authorized segment blocks migration until retry, then the live database is self-contained", async (t) => {
  const f = fixture(t);
  const { previous, profile } = f;
  await previous.sync();
  const candidate = path.join(f.root, "cold.sqlite");
  await createHistoryArchiveCandidate(previous.database, candidate, {
    startMs: Date.parse("2026-11-16T12:00:00Z"),
    endMs: Date.parse("2026-11-16T12:01:00Z"),
    edition: "lite",
    pricingCatalog: null,
  });
  await previous.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(previous.database, candidate));
  const authority = previous.readMetaRaw("history_archive_event_authority");
  assert.ok(authority);
  previous.close();
  const oldBytes = await readFile(profile.liteLegacyFile);
  const offline = `${candidate}.offline`;
  await rename(candidate, offline);
  const lite = f.openStore();
  await assert.rejects(lite.open());
  await assert.rejects(stat(profile.databaseFile), { code: "ENOENT" });
  assert.deepEqual(await readdir(path.dirname(profile.databaseFile)), []);
  assert.deepEqual(await readFile(profile.liteLegacyFile), oldBytes);
  await rename(offline, candidate);
  await lite.open();
  assert.deepEqual(lite.summarize(f.filters).totals, f.expected.totals);
  assert.equal(lite.readMetaRaw("history_archive_event_authority"), undefined);
  assert.equal(lite.database.prepare("SELECT count(*) n FROM archive_segments").get().n, 0);
  assert.deepEqual(await readFile(profile.liteLegacyFile), oldBytes);
  lite.close();
  await rename(candidate, offline);
  await lite.open();
  assert.deepEqual(lite.summarize(f.filters).totals, f.expected.totals);
});

test("published HTTP startup can migrate an index-only source without granting source access", async (t) => {
  const f = fixture(t);
  await f.previous.sync();
  f.previous.close();
  await rename(f.codexHome, path.join(f.root, "offline"));
  const server = createUsageServer(f.options);
  try {
    await listenOnFetchPort(server);
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = async () => {
      const res = await fetch(`${base}/api/usage?view=dashboard&preset=all&published=1`);
      const data = await res.json();
      assert.equal(res.status, 200, data.error);
      assert.deepEqual(data.metadata.imports, []);
      assert.deepEqual(data.summary.totals, f.expected.totals);
    };
    await Promise.all([get(), get()]);
  } finally {
    await server.close();
  }
});

test("first open is exclusive and cannot turn an unrelated or linked database into rolling storage", async (t) => {
  const f = fixture(t);
  const active = f.profile.databaseFile;
  await mkdir(path.dirname(active), { recursive: true });
  const unrelated = new DatabaseSync(active);
  unrelated.exec("CREATE TABLE sentinel(data); INSERT INTO sentinel VALUES(123)");
  unrelated.close();
  const original = await readFile(active);
  const lite = f.openStore();
  await assert.rejects(lite.open(), { code: "LITE_STORAGE_INVALID" });
  assert.deepEqual(await readFile(active), original);
  await rename(active, path.join(f.root, "sentinel.sqlite"));
  await f.previous.sync();
  f.previous.close();
  await link(f.profile.liteLegacyFile, active);
  await assert.rejects(lite.open(), { code: "LITE_STORAGE_INVALID" });
  await rename(active, path.join(f.root, "extra-link.sqlite"));
  const other = f.openStore();
  await Promise.all([lite.open(), other.open()]);
  assert.equal(lite.readMetaRaw("agent_active_database_v1"), other.readMetaRaw("agent_active_database_v1"));
  assert.deepEqual(lite.summarize(f.filters).totals, f.expected.totals);
});

test("CLI backup and exchange age a private copy while active archive maintenance is refused", async (t) => {
  const f = fixture(t);
  const now = Date.now();
  const old = new Date(now - 130 * 86400000).toISOString();
  const recent = new Date(now - 86400000).toISOString();
  for (const [i, file] of f.rolloutFiles.entries()) {
    const text = await readFile(file, "utf8");
    await writeFile(file, text.replace(f.events[i].timestamp, i ? recent : old));
  }
  const store = f.openStore({ retentionNow: now });
  await store.sync();
  await assert.rejects(store.registerHistoryArchiveCandidate("cannot-use"), { code: "LITE_ARCHIVE_UNAVAILABLE" });
  await assert.rejects(store.commitHistoryArchiveEvents({}), { code: "LITE_ARCHIVE_UNAVAILABLE" });
  // Leave a stale day in the source, as if it had been closed across midnight.
  const db = store.database;
  db.prepare("UPDATE events SET timestamp_ms=? WHERE session_id='lite-B'").run(Date.parse(old));
  store.close();
  const original = await readFile(store.databaseFile);
  const cli = (...args) => promisify(execFile)(process.execPath, ["src/cli-lite.js", "history", ...args]);
  const native = path.join(f.root, "native.sqlite");
  const bundle = path.join(f.root, "portable");
  await cli("backup", native, "--home-dir", f.root);
  await cli("verify", native);
  await cli("export", bundle, "--home-dir", f.root);
  await cli("verify", bundle);
  const imported = await publishHistoryArchiveImport(bundle, path.join(f.root, "import"));
  for (const [file, marked] of [
    [native, true],
    [imported.runtimeFile, false],
  ]) {
    const saved = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(Boolean(saved.prepare("PRAGMA application_id").get().application_id), marked);
      assert.equal(saved.prepare("SELECT SUM(total) AS n FROM events").get().n, 130);
      assert.equal(Boolean(saved.prepare("SELECT 1 FROM sqlite_schema WHERE name='lite_prefixes'").get()), marked);
    } finally {
      saved.close();
    }
  }
  await assert.rejects(cli("archive", store.databaseFile, "--dry-run"), /LITE_ARCHIVE_UNAVAILABLE/);
  await assert.rejects(cli("compact", store.databaseFile, path.join(f.root, "maintenance")), /rolling Agent Usage/);
  assert.deepEqual(await readFile(store.databaseFile), original);
});
