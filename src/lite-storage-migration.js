import { createHash, randomUUID } from "node:crypto";
import { existsSync, linkSync, lstatSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { fileInfo, initialSettings, prepareLiteProfile } from "./lite-storage.js";
import { createSourceImports } from "./source-imports.js";
import { STORE_SCHEMA_VERSION } from "./usage-fact-store.js";
import { retentionWindow } from "./usage-retention.js";
import { USAGE_METADATA_TABLE_NAMES } from "./usage-metadata-store.js";
import { AGENT_DATABASE_ID } from "./usage-sql.js";

const OWNER = "agent_active_database_v1";

function reject(message) {
  throw Object.assign(new Error(message), { code: "LITE_STORAGE_INVALID" });
}

function requirePrivateFile(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1) reject("Agent Usage requires a private database file");
}

// Called before the common store installs or updates any schema objects.
export function assertActiveDatabase(database, file) {
  requirePrivateFile(file);
  if (
    database.prepare("PRAGMA application_id").get().application_id !== AGENT_DATABASE_ID ||
    database.prepare("PRAGMA user_version").get().user_version !== STORE_SCHEMA_VERSION ||
    !database.prepare("SELECT value FROM store_meta WHERE key=?").get(OWNER)?.value
  )
    reject("The selected file is not an initialized Agent Usage database");
}

// Reuse the verified SQL history union. It checks source bindings and mirrors
// and applies revisions before returning rows. Only copy authoritative ranges:
// mirrored events are already present in the staged primary database.
async function materializeArchives(store) {
  const db = store.database;
  const authority = store.readMetaRaw("history_archive_event_authority");
  if (!authority && !db.prepare("SELECT 1 FROM archive_segments LIMIT 1").get()) return;
  await store.withSqlHistoryReader((reader) => {
    const ids = new Set(authority ? JSON.parse(authority).segmentIds : []);
    const ranges = db.prepare("SELECT segment_id,start_ms,end_ms FROM archive_segments ORDER BY start_ms").all();
    const columns = db
      .prepare("PRAGMA table_info(events)")
      .all()
      .filter((column) => column.name !== "id")
      .map(({ name }) => `"${name.replaceAll('"', '""')}"`);
    const rows = reader.database.prepare(
      `SELECT ${columns.join(",")} FROM events WHERE timestamp_ms >= ? AND timestamp_ms < ? ORDER BY id`,
    );
    rows.setReturnArrays(true);
    const write = db.prepare(`INSERT INTO events (${columns.join(",")}) VALUES (${columns.map(() => "?")})`);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const range of ranges) {
        if (!ids.has(range.segment_id)) continue;
        for (const row of rows.iterate(range.start_ms, range.end_ms)) write.run(...row);
      }
      const count = "SELECT COUNT(*) AS n FROM events";
      if (db.prepare(count).get().n !== reader.database.prepare(count).get().n)
        reject("Archive migration produced a different event count");
      db.exec(`DELETE FROM archive_segments;
        DELETE FROM store_meta WHERE key IN ('history_archive_event_authority','history_archive_event_revisions');
        COMMIT`);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });
}

function removeLegacyProjections(db) {
  // Keep the empty shared schema for interchange, without Waifu's materialized history.
  for (const table of USAGE_METADATA_TABLE_NAMES)
    if (table !== "usage_metadata_format") db.exec(`DELETE FROM ${table}`);
  db.exec(
    "DROP INDEX IF EXISTS events_metadata_group_time_idx; DELETE FROM store_meta WHERE key='usage_metadata_initial_index_pending'",
  );
  // These objects can retain per-event state even after all old facts expire.
  // The active reader never installs them. Drop them only in the private copy.
  const objects = db
    .prepare(`SELECT type,name FROM sqlite_schema
    WHERE (type='trigger' AND name GLOB 'usage_history_input_*')
       OR (type='table' AND (name GLOB 'usage_record_cache*' OR
          name IN ('usage_history_projection_inputs','usage_history_projection_batches',
                   'usage_all_summary_state','usage_all_summary_members','usage_all_summary_checkpoints',
                   'usage_all_summary_dirty','usage_all_summary_format'))) ORDER BY type DESC`)
    .all();
  for (const { type, name } of objects) db.exec(`DROP ${type} "${name.replaceAll('"', '""')}"`);
}

async function prepareCopy(store, options) {
  const db = store.database;
  if (store.readMetaRaw("usage_source_sync_pending")) reject("The previous index has an unfinished refresh");
  store.assertSourceRepairsComplete();
  await materializeArchives(store);
  removeLegacyProjections(db);

  if (options.importStoreFile) {
    const imports = createSourceImports(
      { homeDir: options.homeDir, importStoreFile: options.importStoreFile, env: {}, importDirs: [] },
      async () => [],
    );
    const entries = (await imports.registered()) ?? (await imports.list());
    store.writeMeta(
      "usage_source_registry_version",
      createHash("sha256").update(JSON.stringify(entries)).digest("hex"),
    );
  }
}

// Hash every column, including identities and duplicate occurrences, in a
// deterministic order. Preserve index-only history without trusting totals.
function retainedDigest(db, now) {
  const { startMs, asOf } = retentionWindow(now);
  const hash = createHash("sha256");
  const rows = db.prepare("SELECT * FROM events WHERE timestamp_ms BETWEEN ? AND ? ORDER BY id");
  rows.setReturnArrays(true);
  for (const row of rows.iterate(startMs, Date.parse(asOf))) hash.update(JSON.stringify(row)).update("\n");
  return hash.digest("hex");
}

async function buildCandidate(options, file, legacy, FactStore) {
  const retentionNow = options.retentionNow ?? Date.now();
  const staged = { ...options, retentionNow, databaseFile: file };
  let expected;
  if (legacy) {
    const version = legacy.prepare("PRAGMA user_version").get().user_version;
    if (
      version < 1 ||
      version > STORE_SCHEMA_VERSION ||
      legacy.prepare("PRAGMA application_id").get().application_id !== 0 ||
      legacy
        .prepare(
          "SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN ('events','store_meta','source_files')",
        )
        .get().n !== 3
    )
      reject("The previous usage index is not a supported source for migration");
    // Online backup includes committed WAL frames, even with a live writer.
    await backup(legacy, path.toNamespacedPath(file));
    const copy = new FactStore({ ...staged, liteActive: false });
    try {
      await copy.open();
      await prepareCopy(copy, options);
      expected = retainedDigest(copy.database, retentionNow);
    } finally {
      copy.close();
    }
  }
  const candidate = new FactStore(staged);
  candidate.rollingRetention = true;
  try {
    await candidate.open();
    const db = candidate.database;
    db.exec(`PRAGMA application_id=${AGENT_DATABASE_ID}`);
    candidate.writeMeta(OWNER, randomUUID());
    if (legacy) {
      // A one-time compaction keeps the old database's high-water mark out of
      // the new profile. Never vacuum on an ordinary startup or refresh.
      db.exec("PRAGMA auto_vacuum=INCREMENTAL; VACUUM");
    }
    if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy) reject("Could not finish the staged database");
  } finally {
    candidate.close();
  }
  const check = new DatabaseSync(path.toNamespacedPath(file), { readOnly: true });
  try {
    assertActiveDatabase(check, file);
    if (legacy && expected !== retainedDigest(check, retentionNow))
      reject("Retained usage does not match the previous index");
    if (
      check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      check.prepare("PRAGMA foreign_key_check").get()
    )
      reject("Agent Usage database validation failed");
  } finally {
    check.close();
  }
}

export async function initializeLiteDatabase(options, FactStore) {
  const target = path.resolve(options.databaseFile);
  const migrate = await prepareLiteProfile(options);
  if (await fileInfo(target)) {
    requirePrivateFile(target);
    return;
  }
  const parent = path.dirname(target);
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, ".initializing-"));
  const privateDirectory = realpathSync.native(directory);
  const file = path.join(directory, "stage.sqlite");
  let legacy;
  try {
    const original = migrate ? await fileInfo(options.liteLegacyFile) : null;
    if (migrate) {
      if (!original?.isFile()) reject("Cannot identify the previous usage index");
      legacy = new DatabaseSync(path.toNamespacedPath(options.liteLegacyFile), { readOnly: true });
    }
    const revision = legacy?.prepare("PRAGMA data_version").get().data_version;
    const settings = migrate ? await initialSettings(options, directory) : { profile: options, files: [] };
    await buildCandidate(settings.profile, file, legacy, FactStore);
    if (legacy) {
      const current = await fileInfo(options.liteLegacyFile);
      if (
        current?.dev !== original.dev ||
        current?.ino !== original.ino ||
        legacy.prepare("PRAGMA data_version").get().data_version !== revision
      )
        reject("The previous usage index changed during migration. Retry after its refresh finishes.");
    }
    // Atomic no-replace publication. A concurrent first opener may win this
    // race. Never rename over an existing file or open a partial copy in place.
    publishCandidate(file, target, settings.files);
  } finally {
    legacy?.close();
    if (realpathSync.native(directory) === privateDirectory)
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function publishCandidate(file, target, settings) {
  if (existsSync(target)) return;
  const published = [];
  try {
    for (const setting of settings) {
      const { original, source, file: destination, staged } = setting;
      if (original ? !readFileSync(source).equals(original) : existsSync(source))
        reject("Source settings changed during migration. Retry with current settings.");
      try {
        linkSync(staged, destination);
        published.push(setting);
      } catch (error) {
        if (error.code !== "EEXIST" || !readFileSync(staged).equals(readFileSync(destination))) throw error;
      }
    }
    linkSync(file, target);
    unlinkSync(file);
  } catch (error) {
    if (existsSync(target) && error.code === "EEXIST") return;
    if (!existsSync(target)) {
      for (const { staged, file: destination } of published) {
        const owned = lstatSync(staged, { bigint: true });
        const actual = lstatSync(destination, { bigint: true, throwIfNoEntry: false });
        if (actual && owned.dev === actual.dev && owned.ino === actual.ino) unlinkSync(destination);
      }
    }
    throw error;
  }
}

// The CLI promises that backup/export never write the source. Age a private
// online snapshot, including WAL commits, even if the service is shut down.
export async function withLiteHistorySource(source, file, exchange, work, Store) {
  const active = path.basename(realpathSync.native(file)).toLowerCase() === "active.sqlite";
  if (!active && !exchange) return work(source);
  const directory = await mkdtemp(path.join(os.tmpdir(), "agent-history-"));
  const privateDirectory = realpathSync.native(directory);
  const snapshot = path.join(directory, "snapshot.sqlite");
  const store = new Store({ databaseFile: snapshot, liteActive: active });
  try {
    await backup(source, path.toNamespacedPath(snapshot));
    await store.open();
    store.assertSourceRepairsComplete();
    if (store.readMetaRaw("usage_source_sync_pending")) reject("The index has an unfinished refresh");
    if (active) store.maintainRetention(true);
    const db = store.database;
    if (exchange) {
      // An exchange package is an independent v3 history, never another
      // active index. Leave native backup state intact for resume.
      db.exec(`PRAGMA application_id=0;
        DROP TABLE IF EXISTS lite_prefixes;
        DROP TABLE IF EXISTS lite_deferred_sources;
        DROP INDEX IF EXISTS lite_observation_time;
        DROP INDEX IF EXISTS lite_quota_time;
        DROP INDEX IF EXISTS lite_source_home;
        DROP INDEX IF EXISTS lite_omp_time;
        DELETE FROM usage_source_progress;
        DELETE FROM usage_source_baselines;
        DELETE FROM usage_source_catalog;
        DELETE FROM store_meta WHERE key IN ('${OWNER}','lite_cutoff_ms','lite_clock','lite_clock_trial','usage_file_fingerprints');`);
    }
    db.exec("VACUUM");
    return await work(db);
  } finally {
    store.close();
    if (realpathSync.native(directory) === privateDirectory)
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}
