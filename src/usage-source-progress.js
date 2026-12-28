import { hash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { CODEX_JSONL_PROGRESS_ADAPTER, CODEX_JSONL_PROGRESS_FORMAT } from "./usage-jsonl-progress.js";

export const USAGE_SOURCE_PROGRESS_TABLE = "usage_source_progress";
export const USAGE_SOURCE_PROGRESS_TABLE_NAMES = Object.freeze([
  USAGE_SOURCE_PROGRESS_TABLE,
  "usage_source_baselines",
  "usage_codex_receipt_prefix",
  "usage_source_reparse",
]);
const MAX_PROGRESS_BYTES = 64 * 1024;
const CODEX_KINDS = new Set(["main", "extra", "jetbrains", "codex"]);
const progressStatements = new WeakMap();

function binding(row, state, proof) {
  // Detect accidental edits or swaps of the parser, store or validation
  // section, including same-sized files. This is not a file proof.
  if (CODEX_KINDS.has(row.kind)) {
    const header = [
      row.path,
      row.kind,
      row.home_id,
      row.home_label,
      row.home_path,
      row.size,
      row.mtime_ms,
      state.length,
      proof.length,
    ];
    return hash("sha256", JSON.stringify(header) + state + proof);
  }
  return JSON.stringify([row.kind, row.home_id, row.home_label, row.home_path, row.size, row.mtime_ms]);
}

function sourceRow(database, sourcePath, prepare = (sql) => database.prepare(sql)) {
  return prepare("SELECT path,kind,home_id,home_label,home_path,size,mtime_ms FROM source_files WHERE path = ?").get(
    sourcePath,
  );
}

function validCheckpoint(checkpoint, row) {
  return (
    (CODEX_KINDS.has(row.kind)
      ? checkpoint?.format === CODEX_JSONL_PROGRESS_FORMAT && checkpoint.adapter === CODEX_JSONL_PROGRESS_ADAPTER
      : checkpoint?.format === 1 && row.kind === "dsh" && checkpoint.adapter === "dsh-v4-zstd") &&
    Number.isSafeInteger(checkpoint.offset) &&
    checkpoint.offset >= 0 &&
    checkpoint.offset <= Number(row.size) &&
    Number.isSafeInteger(checkpoint.lineNumber) &&
    checkpoint.lineNumber >= 0 &&
    checkpoint.state !== null &&
    typeof checkpoint.state === "object" &&
    !Array.isArray(checkpoint.state)
  );
}

export function ensureUsageSourceProgressSchema(database, rolling = false) {
  database.exec(`CREATE TABLE IF NOT EXISTS usage_source_progress (
    source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE,
    source_binding TEXT NOT NULL, checkpoint_json TEXT NOT NULL, validation_json TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS usage_codex_receipt_prefix (
    source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE,
    packed BLOB NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS usage_source_baselines (
    source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE,
    home_id TEXT NOT NULL, session_id TEXT NOT NULL, before_ms INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS usage_source_baselines_session_idx
    ON usage_source_baselines(home_id, session_id, before_ms);
  CREATE TABLE IF NOT EXISTS usage_source_reparse (
    source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE
  ) STRICT`);
  // The old reader can still write facts; those writes must invalidate its stale cursor too.
  for (const table of ["events", "rate_limit_observations", "quota_usage_sources"]) {
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      const paths =
        operation === "UPDATE"
          ? "OLD.source_path, NEW.source_path"
          : `${operation === "DELETE" ? "OLD" : "NEW"}.source_path`;
      const name = `usage_source_progress_${table}_${operation}`;
      const expiry = rolling && operation === "DELETE";
      if (
        expiry &&
        database
          .prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=? AND instr(sql,'lite_expiring')=0")
          .get(name)
      )
        database.exec(`DROP TRIGGER ${name}`);
      database.exec(`CREATE TRIGGER IF NOT EXISTS ${name}
        AFTER ${operation} ON ${table}
        ${expiry ? "WHEN NOT EXISTS(SELECT 1 FROM store_meta WHERE key='lite_expiring')" : ""} BEGIN
          DELETE FROM usage_source_progress WHERE source_path IN (${paths});
          DELETE FROM usage_source_baselines WHERE source_path IN (${paths});
        END`);
    }
  }
  database.exec(`CREATE TRIGGER IF NOT EXISTS usage_source_progress_source_update
    AFTER UPDATE OF kind,home_id,home_label,home_path,size,mtime_ms ON source_files BEGIN
      DELETE FROM usage_source_progress WHERE source_path = NEW.path;
      DELETE FROM usage_source_baselines WHERE source_path = NEW.path;
    END`);
}

export function readUsageSourceBaseline(database, sourcePath, prepare = (sql) => database.prepare(sql)) {
  return (
    prepare(
      "SELECT home_id AS homeId, session_id AS sessionId, before_ms AS beforeMs FROM usage_source_baselines WHERE source_path=?",
    ).get(sourcePath) || null
  );
}

export function writeUsageSourceBaseline(database, sourcePath, baseline, prepare = (sql) => database.prepare(sql)) {
  if (!database.isTransaction) throw new Error("Source baseline requires the facts write transaction");
  if (!baseline || !Number.isSafeInteger(baseline.beforeMs)) {
    prepare("DELETE FROM usage_source_baselines WHERE source_path=?").run(sourcePath);
    return;
  }
  prepare(`INSERT INTO usage_source_baselines VALUES (?,?,?,?)
    ON CONFLICT(source_path) DO UPDATE SET home_id=excluded.home_id,
      session_id=excluded.session_id,before_ms=excluded.before_ms`).run(
    sourcePath,
    String(baseline.homeId),
    String(baseline.sessionId),
    baseline.beforeMs,
  );
}

export function markUsageSourceDependents(database, sourcePath, changes, prepare = (sql) => database.prepare(sql)) {
  if (!database.isTransaction) throw new Error("Source dependency changes require the facts write transaction");
  const known = prepare(`INSERT OR IGNORE INTO usage_source_reparse
    SELECT source_path FROM usage_source_baselines
    WHERE home_id=? AND session_id=? AND before_ms>? AND source_path<>?`);
  // Zero-usage rows can load a later baseline than every retained event; only a matching baseline bounds it.
  const legacy = prepare(`INSERT OR IGNORE INTO usage_source_reparse
    SELECT DISTINCT e.source_path FROM events e JOIN source_files s ON s.path=e.source_path
    WHERE e.home_id=CAST(? AS TEXT) AND e.session_id=CAST(? AS TEXT) AND e.source_path<>?
      AND s.kind IN ('main','extra','jetbrains','codex')
      AND e.source_event_id NOT GLOB 'codex:guardian:*'
      AND NOT EXISTS(SELECT 1 FROM usage_source_baselines b WHERE b.source_path=e.source_path
        AND b.home_id=e.home_id AND b.session_id=e.session_id)`);
  for (const change of changes) {
    known.run(change.homeId, change.sessionId, change.minimumMs, sourcePath);
    legacy.run(change.homeId, change.sessionId, sourcePath);
  }
  database.exec(
    "DELETE FROM usage_source_progress WHERE source_path IN (SELECT source_path FROM usage_source_reparse)",
  );
}

/** A single input can contain many session identities; only the small working set stays in JS. */
export class UsageSourceChangeBounds {
  constructor() {
    this.entries = new Map();
    this.bytes = 0;
    this.database = null;
    this.insert = null;
  }

  add(homeId, sessionId, time) {
    if (!Number.isSafeInteger(time)) return;
    const home = String(homeId),
      session = String(sessionId);
    if (this.database) {
      this.insert.run(home, session, time);
      return;
    }
    const key = JSON.stringify([home, session]);
    const previous = this.entries.get(key);
    if (previous) {
      previous.minimumMs = Math.min(previous.minimumMs, time);
      return;
    }
    this.bytes += key.length * 2 + 128;
    this.entries.set(key, { homeId: home, sessionId: session, minimumMs: time });
    if (this.bytes > 64 * 1024) {
      this.database = new DatabaseSync("");
      this.database.exec(`PRAGMA cache_size=-1024;
        CREATE TABLE bounds(home_id TEXT,session_id TEXT,minimum_ms INTEGER,
          PRIMARY KEY(home_id,session_id)) WITHOUT ROWID; BEGIN`);
      this.insert = this.database.prepare(`INSERT INTO bounds VALUES (?,?,?)
        ON CONFLICT(home_id,session_id) DO UPDATE SET minimum_ms=MIN(minimum_ms,excluded.minimum_ms)`);
      for (const entry of this.entries.values()) this.insert.run(entry.homeId, entry.sessionId, entry.minimumMs);
      this.entries.clear();
      this.bytes = 0;
    }
  }

  *[Symbol.iterator]() {
    if (this.database)
      yield* this.database
        .prepare("SELECT home_id AS homeId,session_id AS sessionId,minimum_ms AS minimumMs FROM bounds")
        .iterate();
    else yield* this.entries.values();
  }

  close() {
    this.database?.close();
    this.database = null;
    this.insert = null;
    this.entries.clear();
    this.bytes = 0;
  }
}

const progressColumns = `s.path,s.kind,s.home_id,s.home_label,s.home_path,s.size,s.mtime_ms,
  p.source_binding,p.checkpoint_json,p.validation_json,
  EXISTS(SELECT 1 FROM usage_source_reparse WHERE source_path=s.path) AS needs_reparse`;
// Use an explicit text key. It preserves the primary-key seek and avoids
// the per-bind slowdown measured with this join on Node's SQLite build.
const progressSource = `FROM source_files s LEFT JOIN usage_source_progress p ON p.source_path=s.path WHERE s.path=CAST(? AS TEXT)`;

// Keep pending repair flags, binding and cursor in a single snapshot. Read
// again for each file because an earlier source can invalidate a dependent.
export function prepareSourceSyncState(database) {
  // A no-op scan only needs the file observation. Materialize and validate
  // the larger continuation only when the file might actually be read.
  return database.prepare(`SELECT s.kind,s.home_id,s.home_label,s.home_path,s.size,s.mtime_ms,s.indexed_at,
    p.validation_json,
    EXISTS(SELECT 1 FROM usage_source_reparse WHERE source_path=s.path) AS needs_reparse,
    EXISTS(SELECT 1 FROM usage_source_parser_upgrades WHERE source_path=s.path) AS needs_upgrade
    ${progressSource}`);
}

/** Returns a candidate only; its persisted validation must be verified against the current source before use. */
export function readUsageSourceProgress(database, sourcePath) {
  return decodeSourceProgress(progressRow(database, sourcePath));
}

function progressRow(database, sourcePath) {
  const cached = progressStatements.get(database);
  const statement = cached || database.prepare(`SELECT ${progressColumns} ${progressSource}`);
  if (!cached) progressStatements.set(database, statement);
  try {
    return statement.get(sourcePath);
  } catch (error) {
    if (!cached || error.code !== "ERR_INVALID_STATE" || error.message !== "statement has been finalized") throw error;
    // Reopening the same DatabaseSync object leaves its old statements finalized.
    progressStatements.delete(database);
    return progressRow(database, sourcePath);
  }
}

// Hold only the bytes read before I/O. Under the write lock, compare all
// columns including the dependency flag again without decoding a second
// potentially large cursor. Never reuse the result for a different append.
export function readSourceAppendState(database, sourcePath) {
  const row = progressRow(database, sourcePath);
  const saved = decodeSourceProgress(row);
  if (!saved) return null;
  return {
    ...saved,
    source: row,
    unchanged() {
      const next = progressRow(database, sourcePath);
      return Boolean(next && Object.keys(row).every((key) => row[key] === next[key]));
    },
  };
}

export function decodeSourceProgress(row) {
  if (
    !row?.source_binding ||
    row.needs_reparse ||
    row.source_binding !== binding(row, row.checkpoint_json, row.validation_json)
  )
    return null;
  try {
    const checkpoint = JSON.parse(row.checkpoint_json);
    const validation = JSON.parse(row.validation_json);
    if (
      !validCheckpoint(checkpoint, row) ||
      !validation ||
      typeof validation !== "object" ||
      Array.isArray(validation)
    ) {
      return null;
    }
    return { checkpoint, validation };
  } catch {
    return null;
  }
}

/** Facts, source identity and the next cursor share the caller's write transaction. */
export function writeUsageSourceProgress(
  database,
  sourcePath,
  checkpoint,
  validation,
  prepare = (sql) => database.prepare(sql),
) {
  if (!database.isTransaction) throw new Error("Source progress requires the facts write transaction");
  const clear = () => prepare("DELETE FROM usage_source_progress WHERE source_path = ?").run(sourcePath);
  const row = sourceRow(database, sourcePath, prepare);
  if (
    !row ||
    !validCheckpoint(checkpoint, row) ||
    !validation ||
    typeof validation !== "object" ||
    Array.isArray(validation)
  ) {
    clear();
    return false;
  }
  const state = JSON.stringify(checkpoint);
  const proof = JSON.stringify(validation);
  if (Buffer.byteLength(state) + Buffer.byteLength(proof) > MAX_PROGRESS_BYTES) {
    clear();
    return false;
  }
  prepare(`INSERT INTO usage_source_progress VALUES (?, ?, ?, ?)
    ON CONFLICT(source_path) DO UPDATE SET source_binding = excluded.source_binding,
      checkpoint_json = excluded.checkpoint_json, validation_json = excluded.validation_json`).run(
    sourcePath,
    binding(row, state, proof),
    state,
    proof,
  );
  return true;
}

// Optional continuation bytes only. Never read as evidence of consumption.
// A cursor pins the size and digest. Losing the cache forces full validation.
// Batching keys avoids rewriting the entire array after each small append.
export function codexReceiptCache(database, sourcePath, prepare = (sql) => database.prepare(sql)) {
  return {
    read(size) {
      return prepare("SELECT packed FROM usage_codex_receipt_prefix WHERE source_path=? AND length(packed)=?").get(
        sourcePath,
        size,
      )?.packed;
    },
    write(bytes) {
      if (!database.isTransaction) throw new Error("Receipt progress requires the facts transaction");
      prepare(`INSERT INTO usage_codex_receipt_prefix VALUES (?,?)
        ON CONFLICT(source_path) DO UPDATE SET packed=excluded.packed`).run(sourcePath, bytes);
    },
  };
}
