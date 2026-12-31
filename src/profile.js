import {
  closeSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { ROLLING_DATABASE_ID } from "./usage-sql.js";

function verifyArchive(row) {
  const file = String(row.database_path);
  const parsed = path.parse(file);
  if (!path.isAbsolute(file)) fail("expected an absolute archive location");
  const manifest = JSON.parse(readFileSync(path.join(parsed.dir, parsed.name + ".manifest.json"), "utf8"));
  const digest = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(file, "r");
  try {
    for (;;) {
      const length = readSync(fd, buffer, 0, buffer.length, null);
      if (!length) break;
      digest.update(buffer.subarray(0, length));
    }
  } finally {
    closeSync(fd);
  }
  if (
    row.database_sha256 !== row.segment_id ||
    row.database_sha256 !== manifest.database?.sha256 ||
    row.database_sha256 !== digest.digest("hex")
  )
    fail("external history does not match its manifest: " + file);
}

export const PROFILE = ".waifu-usage";
const INDEX = "usage-index.sqlite";
const databases = new Map([
  [INDEX, "store_meta"],
  ["achievements.sqlite", "achievement_profile"],
  ["pricing-sources.sqlite", "source_catalogs"],
]);
const RESTORES = ".achievement-restores";
const settings = ["imports.json", "codex-quota.json", "pricing.json", "pricing-auto.json"];

function fail(reason) {
  throw Object.assign(new Error("Profile upgrade stopped: " + reason), { code: "PROFILE_UPGRADE_FAILED" });
}

function info(file) {
  return lstatSync(file, { bigint: true, throwIfNoEntry: false });
}

// A copied WAL must belong to the same file generation. Never open the source
// with SQLite: recovery, checkpointing and SHM creation happen in staging only.
function inventory(directory) {
  const names = [...settings];
  for (const name of databases.keys()) {
    const file = path.join(directory, name);
    if (info(file + "-journal")?.size) fail("finish recovery in the previous version first");
    if (info(file + "-wal") && !info(file)) fail("orphan WAL for " + name);
    names.push(name, name + "-wal");
  }
  // A completed or interrupted restore is identified by its intent and
  // receipt. Keep just these records, never temporary files or restore targets.
  const restores = path.join(directory, RESTORES);
  const restoreDir = info(restores);
  if (info(path.join(directory, "achievements.sqlite")) && restoreDir) {
    if (!restoreDir.isDirectory()) fail("invalid restore record directory");
    for (const file of readdirSync(restores)) {
      if (/^[a-f0-9]{64}\.(?:intent|receipt)\.json$/.test(file)) names.push(path.join(RESTORES, file));
    }
  }
  const files = new Map();
  for (const name of names) {
    const stat = info(path.join(directory, name));
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1n) fail("expected a private file for " + name);
    if (!stat.size && databases.has(name)) fail("empty database " + name);
    files.set(name, [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":"));
  }
  return files;
}

function verifyIndex(db, previous = false) {
  const tables = db
    .prepare(
      "SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN ('store_meta','source_files','events')",
    )
    .get().n;
  const version = db.prepare("PRAGMA user_version").get().user_version;
  const id = db.prepare("PRAGMA application_id").get().application_id;
  // An explicitly restored history package can retain its original application ID.
  if (
    tables !== 3 ||
    version < 1 ||
    (previous && version > 27) ||
    (id !== 0 && (previous || id !== ROLLING_DATABASE_ID))
  ) {
    fail("unrecognized usage database, preserve both folders and check the selected index");
  }
}

// A second dashboard command can arrive while the first worker is still
// creating the schema. Check the connection that will actually install it,
// before its first schema write, instead of probing it during service lookup.
export function verifyProfileConnection(db, databaseFile, options) {
  if (options.importContext || path.relative(databaseFile, path.resolve(options.homeDir || homedir(), PROFILE, INDEX)))
    return;
  if (db.prepare("PRAGMA page_count").get().page_count > 0) verifyIndex(db);
}

function verifyDatabase(directory, name, table) {
  const file = path.join(directory, name);
  const walSize = info(file + "-wal")?.size ?? 0n;
  const db = new DatabaseSync(path.toNamespacedPath(file));
  try {
    const has = (key) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(key);
    if (walSize > 0n) {
      const frameSize = Number(db.prepare("PRAGMA page_size").get().page_size) + 24;
      const frames = (Number(walSize) - 32) / frameSize;
      const checkpoint = db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
      // SQLite can keep unused frames from the previous checkpoint. Reject
      // truncated files and WALs where no complete transaction was recognized.
      if (!Number.isInteger(frames) || frames < 0 || (frames > 0 && !Number(checkpoint.log)))
        fail("invalid WAL for " + name);
    }
    if (
      !has(table) ||
      db.prepare("PRAGMA quick_check").get().quick_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      fail("invalid " + name);
    if (name === INDEX) {
      verifyIndex(db, true);
      if (has("archive_segments")) {
        for (const row of db
          .prepare("SELECT segment_id, database_path, database_sha256 FROM archive_segments")
          .iterate())
          verifyArchive(row);
      }
    }
    if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy) fail("cannot checkpoint " + name);
  } finally {
    db.close();
  }
}

function assertOffline(home, stateFile) {
  const files = new Set([
    path.join(homedir(), ".codex-usage", "services.json"),
    path.join(home, ".codex-usage", "services.json"),
    stateFile,
  ]);
  for (const file of files) {
    if (!file || !info(file)) continue;
    const { services = [] } = JSON.parse(readFileSync(file, "utf8"));
    for (const service of services) {
      if (service.edition && service.edition !== "waifu") continue;
      if (service.homeDir && path.relative(service.homeDir, realpathSync.native(home))) continue;
      if (!(Number.isSafeInteger(service.pid) && service.pid > 0)) continue;
      try {
        process.kill(service.pid, 0);
      } catch (error) {
        if (error.code === "ESRCH") continue;
        throw error;
      }
      fail("stop the previous Waifu Usage service before upgrading");
    }
  }
}

// The whole directory becomes visible in one rename. A competing complete
// profile wins. Leave the old installation and unrelated files untouched.
/** @param {any} [options] */
export function migrateProfile(options = {}) {
  const home = path.resolve(options.homeDir || homedir());
  const target = path.join(home, PROFILE);
  const active = path.join(target, INDEX);
  if (options.importContext || (options.databaseFile && path.relative(options.databaseFile, active))) return;
  const dest = info(target);
  if (dest && !dest.isDirectory()) fail("expected a directory at " + target);
  const marker = path.join(target, ".migrated-v2");
  const current = info(active);
  if (current) {
    if (
      !current.isFile() ||
      current.nlink !== 1n ||
      (!current.size && (info(marker) || info(path.join(home, ".codex-usage", INDEX))))
    )
      fail("invalid current index " + active);
    return;
  }
  if (info(marker)) {
    if (readFileSync(marker, "utf8").trim() === "settings") return;
    fail("missing migrated index, restore your backup before restarting");
  }
  const source = path.join(home, ".codex-usage");
  const legacy = info(source);
  if (!legacy) return;
  if (!legacy.isDirectory()) fail("invalid previous profile");
  const files = inventory(source);
  if (!files.size) return;
  if (dest && readdirSync(target).length) {
    if (info(active)) return;
    fail("resolve the incomplete destination before retrying: " + target);
  }
  assertOffline(home, options.stateFile || process.env.CODEX_USAGE_STATE_FILE);
  const stage = mkdtempSync(path.join(home, PROFILE + ".import-"));
  try {
    for (const name of files.keys()) {
      const out = path.join(stage, name);
      if (path.dirname(name) === RESTORES) mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
      copyFileSync(path.join(source, name), out, constants.COPYFILE_EXCL);
      if (name.endsWith(".json")) JSON.parse(readFileSync(out, "utf8"));
    }
    for (const [name, table] of databases) if (files.has(name)) verifyDatabase(stage, name, table);
    assertOffline(home, options.stateFile || process.env.CODEX_USAGE_STATE_FILE);
    const latest = inventory(source);
    if (latest.size !== files.size || [...files].some(([k, v]) => latest.get(k) !== v))
      fail("previous data changed during copy, stop the old version and retry");
    writeFileSync(path.join(stage, ".migrated-v2"), files.has(INDEX) ? "index\n" : "settings\n", { flag: "wx" });
    try {
      if (dest && process.platform === "win32") rmdirSync(target);
      renameSync(stage, target);
    } catch (error) {
      if (!info(path.join(target, ".migrated-v2"))) throw error;
    }
  } finally {
    if (info(stage)?.isDirectory()) rmSync(stage, { recursive: true, force: true, maxRetries: 4 });
  }
}
