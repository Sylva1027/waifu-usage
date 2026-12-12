import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { closeSync, constants as fsConstants, fstatSync, openSync, readFileSync, statSync } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { validatePricingCatalog } from "./pricing-catalog-format.js";
import { validateServiceTierEvidenceSnapshot } from "./service-tier-evidence-format.js";

export const HISTORY_BACKUP_FORMAT_VERSION = 3;
const require = createRequire(import.meta.url);

const { version: PROGRAM_VERSION, edition: PACKAGE_EDITION } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

const CORE_TABLES_19 = Object.freeze(["store_meta", "source_files", "events", "rate_limit_observations"]);

const CORE_TABLES_20 = Object.freeze([...CORE_TABLES_19, "history_replaced_facts"]);

const CORE_TABLES_21 = Object.freeze([...CORE_TABLES_20, "archive_segments"]);

const CORE_TABLES_23 = Object.freeze([...CORE_TABLES_21, "quota_usage_sources"]);
const CORE_TABLES_26 = Object.freeze([...CORE_TABLES_23, "omp_files", "omp_calls", "omp_aliases", "omp_occurrences"]);

const CORE_TABLES_BY_SCHEMA_VERSION = Object.freeze({
  19: CORE_TABLES_19,
  20: CORE_TABLES_20,
  21: CORE_TABLES_21,
  22: CORE_TABLES_21,
  23: CORE_TABLES_23,
  24: CORE_TABLES_23,
  25: CORE_TABLES_23,
  26: CORE_TABLES_26,
  27: Object.freeze([...CORE_TABLES_26, "usage_claude_replays", "usage_source_parser_upgrades"]),
});

const verifiedTableEvidence = new Set();
const BACKUP_VALIDATION_VERSION = 1;
const verificationScopes = new AsyncLocalStorage();

/**
 * Enter one operation's verification context; success keeps its readers until close().
 * close() rejects new work immediately and waits for current work before releasing readers.
 * Receipts are synchronous, app-owned completed-proof storage, never archive/config input.
 * Persistent proofs require a lease protecting both files and their complete parent paths.
 * @param {{
 *   requireLeases?: boolean,
 *   receipts?: { has(key: string): boolean, add(key: string): void },
 *   pinFiles?: (paths: string[], onFailure: (detail: string) => void) => Promise<null | { check(): Promise<boolean>, close(): Promise<void> }>
 * }} [options]
 */
export function createHistoryVerificationScope({ receipts, pinFiles, requireLeases = false } = {}) {
  if (receipts && (typeof receipts.has !== "function" || typeof receipts.add !== "function")) {
    throw new TypeError("verification receipts require synchronous has/add functions");
  }
  if (pinFiles !== undefined && typeof pinFiles !== "function") throw new TypeError("pinFiles must be a function");
  const state = { receipts, pinFiles, requireLeases, entries: new Map(), closed: false, active: 0, finish: () => {} };
  let resolveClose;
  const closed = new Promise((resolve) => {
    resolveClose = resolve;
  });
  state.finish = () => {
    state.active--;
    if (state.closed && state.active === 0) {
      const closing = [...state.entries.values()].map((entry) => entry.close());
      state.entries.clear();
      Promise.allSettled(closing).then(() => resolveClose());
    }
  };
  const close = () => {
    if (!state.closed) {
      state.closed = true;
      state.active++;
      state.finish();
    }
    return closed;
  };
  return {
    async check() {
      assertScopeOpen(state);
      for (const entry of state.entries.values()) {
        await entry.ready;
        entry.guard?.check();
        if ((state.requireLeases && !entry.lease) || (entry.lease && !(await entry.lease.check())))
          throw leaseError(entry, "HISTORY_BACKUP_SCOPE_CHANGED", "archive maintenance lease is no longer valid");
        entry.guard?.check();
      }
    },
    run(work) {
      assertScopeOpen(state);
      state.active++;
      return verificationScopes.run(state, () => {
        try {
          const result = work();
          if (isThenable(result)) {
            return Promise.resolve(result)
              .catch((error) => {
                close();
                throw error;
              })
              .finally(state.finish);
          }
          state.finish();
          return result;
        } catch (error) {
          close();
          state.finish();
          throw error;
        }
      });
    },
    close,
  };
}

export function hasHistoryVerificationScope() {
  const scope = verificationScopes.getStore();
  return Boolean(scope && !scope.closed);
}

function assertScopeOpen(scope) {
  if (scope?.closed) throw backupError("HISTORY_BACKUP_SCOPE_CLOSED", "history verification scope is closed");
}

function isThenable(value) {
  return (
    value !== null && (typeof value === "object" || typeof value === "function") && typeof value.then === "function"
  );
}

function rememberProof(cache, key) {
  if (!cache.has(key) && cache.size >= 8) cache.delete(cache.values().next().value);
  cache.add(key);
}

function fileIdentity(stats) {
  return [
    stats.dev,
    stats.ino,
    stats.mode,
    stats.nlink,
    stats.size,
    stats.mtimeNs,
    stats.ctimeNs,
    stats.birthtimeNs,
  ].join(":");
}

function assertDatabaseHash(actual, expected) {
  if (actual.bytes !== expected.bytes) {
    throw backupError("HISTORY_BACKUP_SIZE_MISMATCH", "database byte size does not match manifest");
  }
  if (actual.sha256 !== expected.sha256) {
    throw backupError("HISTORY_BACKUP_DIGEST_MISMATCH", "database SHA-256 does not match manifest");
  }
}

function archiveGuard(databasePath, manifestPath, manifestDigest) {
  const files = [];
  const changed = () =>
    backupError("HISTORY_BACKUP_SCOPE_CHANGED", "archive file or manifest changed during verification scope");
  try {
    for (const file of [databasePath, manifestPath]) {
      const descriptor = openSync(file, "r");
      files.push({ file, descriptor, identity: fileIdentity(fstatSync(descriptor, { bigint: true })) });
    }
    const check = () => {
      for (const { file, descriptor, identity } of files) {
        if (
          fileIdentity(statSync(file, { bigint: true })) !== identity ||
          fileIdentity(fstatSync(descriptor, { bigint: true })) !== identity
        )
          throw changed();
      }
      if (sha256(readFileSync(manifestPath)) !== manifestDigest) throw changed();
      for (const { file, descriptor, identity } of files) {
        if (
          fileIdentity(statSync(file, { bigint: true })) !== identity ||
          fileIdentity(fstatSync(descriptor, { bigint: true })) !== identity
        )
          throw changed();
      }
    };
    check();
    return {
      check,
      close: () => {
        for (const { descriptor } of files) closeSync(descriptor);
      },
    };
  } catch (error) {
    for (const { descriptor } of files) closeSync(descriptor);
    throw error;
  }
}

function backupError(code, message) {
  return Object.assign(new Error(message), { code });
}

function leaseError(entry, code, message) {
  return backupError(code, entry.leaseFailure ? `${message} (${entry.leaseFailure})` : message);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function hashFile(file) {
  const hash = createHash("sha256");
  let bytes = 0;
  const handle = await open(file, "r");
  try {
    // Bounded prefetch overlaps I/O and hashing without retaining stream chunks until GC.
    const buffers = [Buffer.alloc(1024 * 1024), Buffer.alloc(1024 * 1024)];
    let index = 0;
    let { bytesRead } = await handle.read(buffers[index], 0, buffers[index].length, null);
    while (bytesRead) {
      const buffer = buffers[index];
      index ^= 1;
      const pending = handle.read(buffers[index], 0, buffers[index].length, null);
      bytes += bytesRead;
      hash.update(buffer.subarray(0, bytesRead));
      ({ bytesRead } = await pending);
    }
  } finally {
    await handle.close();
  }
  return { bytes, sha256: hash.digest("hex") };
}

function databaseSuffix(file) {
  const directory = path.dirname(file);
  const name = path.basename(file);
  return path.join(
    directory,
    `.${name}.history-backup-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
}

function manifestPathFor(databaseFile) {
  const parsed = path.parse(databaseFile);
  return path.join(parsed.dir, `${parsed.name}.manifest.json`);
}

function temporaryManifestPathFor(databaseFile) {
  const parsed = path.parse(databaseFile);
  return path.join(
    parsed.dir,
    `.${parsed.name}.manifest-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
}

function sidecarFiles(databaseFile) {
  return [`${databaseFile}-wal`, `${databaseFile}-shm`, `${databaseFile}-journal`];
}

function hasWalFrames(databaseFile) {
  try {
    // A WAL header alone (32 bytes) holds no frames; every frame adds a 24-byte header plus page data.
    return statSync(`${databaseFile}-wal`).size > 32;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function removeFiles(files) {
  await Promise.all(
    files.map(async (file) => {
      try {
        await rm(file, { force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        // Cleanup must not hide the original failure.
      }
    }),
  );
}

function tableExists(database, table) {
  return (
    database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !==
    undefined
  );
}

function tablesForSchemaVersion(version) {
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    !Object.hasOwn(CORE_TABLES_BY_SCHEMA_VERSION, version)
  ) {
    throw backupError(
      "HISTORY_BACKUP_UNSUPPORTED_SCHEMA",
      `unsupported history backup schema ${version}; supported ${Object.keys(CORE_TABLES_BY_SCHEMA_VERSION).join(", ")}`,
    );
  }
  return CORE_TABLES_BY_SCHEMA_VERSION[version];
}

function assertSupportedSchema(database) {
  const version = Number(database.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  const tables = tablesForSchemaVersion(version);
  const missing = tables.filter((table) => !tableExists(database, table));
  if (missing.length > 0) {
    throw backupError("HISTORY_BACKUP_MISSING_TABLE", `missing required table(s): ${missing.join(", ")}`);
  }
  if (version >= 21) {
    const archiveRows = Number(database.prepare("SELECT COUNT(*) AS count FROM archive_segments").get()?.count ?? 0);
    if (archiveRows > 0) {
      throw backupError(
        "HISTORY_BACKUP_ARCHIVES_UNSUPPORTED",
        `schema ${version} archive_segments contains ${archiveRows} row(s); external archive files are not packaged`,
      );
    }
  }
  return { version, tables };
}

function quoteIdentifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function tableFingerprint(database, table, eventPrefix = null) {
  const statement = database.prepare(`SELECT * FROM ${quoteIdentifier(table)}`);
  const arrays = typeof statement.setReturnArrays === "function" && typeof statement.columns === "function";
  const columns = arrays ? statement.columns().map((column) => column.name) : null;
  // Serialization is synchronous; one fixed-shape object preserves the legacy JSON without per-row allocation.
  const reusableRow = arrays ? Object.fromEntries(columns.map((name) => [name, null])) : null;
  if (arrays) statement.setReturnArrays(true);
  let count = 0;
  const hash = createHash("sha256");
  const eventHash = table === "events" && eventPrefix !== null ? createHash("sha256").update(eventPrefix) : null;
  let ordered = true;
  let previousId = null;
  for (const values of statement.iterate()) {
    const row = arrays ? reusableRow : values;
    if (arrays) {
      for (let index = 0; index < columns.length; index += 1) row[columns[index]] = values[index];
    }
    count += 1;
    const json = JSON.stringify(row);
    hash.update(json);
    hash.update("\n");
    if (eventHash) {
      // The archive fingerprint requires id ordering; other scan orders keep their independent check.
      ordered &&= Number.isSafeInteger(row.id) && (previousId === null || row.id > previousId);
      previousId = row.id;
      if (ordered) eventHash.update(json).update("\n");
    }
  }
  return {
    rows: count,
    sha256: hash.digest("hex"),
    ...(eventHash && ordered ? { prefixedSha256: eventHash.digest("hex") } : {}),
  };
}

function databaseEvidence(database, tables, eventPrefix = null) {
  const quickCheck = database.prepare("PRAGMA quick_check").all();
  if (quickCheck.length !== 1 || quickCheck[0]?.quick_check !== "ok") {
    throw backupError("HISTORY_BACKUP_QUICK_CHECK", `quick_check failed: ${JSON.stringify(quickCheck)}`);
  }
  const foreignKeyViolations = tables.flatMap((table) =>
    database.prepare(`PRAGMA foreign_key_check(${quoteIdentifier(table)})`).all(),
  );
  if (foreignKeyViolations.length > 0) {
    throw backupError(
      "HISTORY_BACKUP_FOREIGN_KEY",
      `foreign_key_check found ${foreignKeyViolations.length} violation(s)`,
    );
  }
  return {
    quickCheck: "ok",
    foreignKeys: "ok",
    tables: Object.fromEntries(
      tables
        .map(
          (table) =>
            /** @type {[string, ReturnType<typeof tableFingerprint>]} */ ([
              table,
              tableFingerprint(database, table, eventPrefix),
            ]),
        )
        .sort(([left], [right]) => left.localeCompare(right)),
    ),
  };
}

async function normalizeBackup(databaseFile) {
  const database = new DatabaseSync(path.toNamespacedPath(databaseFile));
  try {
    database.exec("PRAGMA journal_mode = DELETE");
  } finally {
    database.close();
  }
  await removeFiles(sidecarFiles(databaseFile));
}

async function publishFile(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw backupError("HISTORY_BACKUP_DESTINATION_EXISTS", `destination already exists: ${destination}`);
    }
    throw error;
  }
}

function explicitPricingCatalog(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("pricingCatalog must be a complete pricing catalog");
  }
  validatePricingCatalog(value);
  if (typeof value.version !== "string" || value.version.trim() === "") {
    throw new TypeError("pricingCatalog.version must be a non-empty string");
  }
  return structuredClone(value);
}

/** Explicit catalogs (including null) override the default when transferring existing packages. */
export function captureHistoryBackupInputs(options = {}) {
  const lite = PACKAGE_EDITION === "lite" || options.edition === "lite";
  let pricingCatalog = null;
  if (options.pricingCatalog != null) pricingCatalog = explicitPricingCatalog(options.pricingCatalog);
  else if (options.pricingCatalog === undefined && !lite) pricingCatalog = require("./pricing.js").getPricingCatalog();
  let serviceTierSnapshot = options.serviceTierSnapshot;
  if (serviceTierSnapshot === undefined) {
    serviceTierSnapshot =
      options.serviceTierEvidence == null
        ? null
        : require("./service-tier-evidence.js").serviceTierEvidenceSnapshot(options.serviceTierEvidence);
  }
  if (serviceTierSnapshot !== null) validateServiceTierEvidenceSnapshot(serviceTierSnapshot);
  return { pricingCatalog, serviceTierSnapshot: structuredClone(serviceTierSnapshot) };
}

/** Copy only a declared, verified sidecar, preserving exclusive atomic publication without the achievement runtime. */
export async function copyHistoryAchievementBackup(directory, record, destinationFile) {
  const { verifyAchievementBackup } = await import("./achievement-backup-format.js");
  const verified = await verifyAchievementBackup(directory, record);
  const destination = path.resolve(destinationFile);
  const temporary = databaseSuffix(destination);
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await copyFile(verified.databaseFile, temporary, fsConstants.COPYFILE_EXCL);
    await verifyAchievementBackup(path.dirname(temporary), { ...record, filename: path.basename(temporary) });
    await publishFile(temporary, destination);
    return { achievementDatabaseFile: destination, profile: verified.profile };
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Create a self-contained SQLite backup plus an external manifest.
 * Existing destination files are rejected; partial output is removed.
 * @param {{
 *   edition?: "lite" | "waifu",
 *   pricingCatalog?: ReturnType<typeof import("./pricing.js").getPricingCatalog> | null,
 *   formatVersion?: number,
 *   achievementDatabaseFile?: string,
 *   achievementBackup?: {directory: string, record: any},
 *   serviceTierSnapshot?: any,
 *   serviceTierEvidence?: ReturnType<typeof import("./service-tier-evidence.js").serviceTierEvidenceFromSnapshot> | null
 * }} [options]
 */
export async function createHistoryBackup(database, destinationFile, options = {}) {
  if (!database || typeof database.prepare !== "function") {
    throw new TypeError("createHistoryBackup requires an open SQLite connection");
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("createHistoryBackup options must be an object");
  }
  const { pricingCatalog: pricingSnapshot, serviceTierSnapshot: snapshot } = await captureHistoryBackupInputs(options);
  const serviceTierEvidenceRecord = snapshot === null ? null : { snapshot, sha256: sha256(JSON.stringify(snapshot)) };
  if (options.achievementDatabaseFile !== undefined && options.achievementBackup !== undefined)
    throw new TypeError("achievementDatabaseFile and achievementBackup are mutually exclusive");
  const hasAchievements = options.achievementDatabaseFile !== undefined || options.achievementBackup !== undefined;
  const formatVersion =
    options.formatVersion ?? (pricingSnapshot === null ? HISTORY_BACKUP_FORMAT_VERSION : hasAchievements ? 2 : 1);
  if (
    ![1, 2, 3].includes(formatVersion) ||
    (formatVersion < 3 && pricingSnapshot === null) ||
    (formatVersion === 1 && hasAchievements) ||
    (formatVersion === 2 && !hasAchievements)
  )
    throw new TypeError("history format does not support the requested pricing or achievement metadata");
  const destination = path.resolve(destinationFile);
  const manifestFile = manifestPathFor(destination);

  await mkdir(path.dirname(destination), { recursive: true });
  const temporaryDatabase = databaseSuffix(destination);
  const temporaryManifest = temporaryManifestPathFor(destination);
  const achievementFile = `${destination}.achievements.sqlite`;
  const temporaryAchievement = databaseSuffix(achievementFile);
  let achievementRecord;
  let publishedAchievement = false;
  let publishedDatabase = false;
  let publishedManifest = false;
  try {
    await backup(database, path.toNamespacedPath(temporaryDatabase));
    await normalizeBackup(temporaryDatabase);
    const inspection = new DatabaseSync(path.toNamespacedPath(temporaryDatabase), { readOnly: true });
    let evidence;
    let schemaVersion;
    try {
      const schema = assertSupportedSchema(inspection);
      evidence = databaseEvidence(inspection, schema.tables);
      schemaVersion = schema.version;
    } finally {
      inspection.close();
    }
    const databaseHash = await hashFile(temporaryDatabase);
    if (options.achievementDatabaseFile !== undefined) {
      const { createAchievementBackup } = await import("./achievement-backup.js");
      achievementRecord = await createAchievementBackup(options.achievementDatabaseFile, temporaryAchievement);
      achievementRecord.filename = path.basename(achievementFile);
    } else if (options.achievementBackup !== undefined) {
      const { directory, record } = options.achievementBackup;
      await copyHistoryAchievementBackup(directory, record, temporaryAchievement);
      achievementRecord = { ...record, filename: path.basename(achievementFile) };
    }
    const manifest = {
      formatVersion,
      ...(formatVersion === 3
        ? { achievements: achievementRecord ?? null }
        : achievementRecord
          ? { achievements: achievementRecord }
          : {}),
      createdAt: new Date().toISOString(),
      database: {
        filename: path.basename(destination),
        bytes: databaseHash.bytes,
        sha256: databaseHash.sha256,
      },
      schemaVersion,
      programVersion: PROGRAM_VERSION,
      pricingVersion: pricingSnapshot?.version ?? null,
      pricingCheckedAt: pricingSnapshot?.checkedAt ?? null,
      pricing:
        pricingSnapshot === null
          ? null
          : {
              sha256: sha256(JSON.stringify(pricingSnapshot)),
              catalog: pricingSnapshot,
            },
      serviceTierEvidence: serviceTierEvidenceRecord,
      tables: evidence.tables,
      quickCheck: evidence.quickCheck,
      foreignKeys: evidence.foreignKeys,
    };
    await writeFile(temporaryManifest, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    // Exclusive hard links make the complete temp file visible atomically.
    // Only remove final artifacts whose exclusive creation completed here.
    try {
      await publishFile(temporaryDatabase, destination);
      publishedDatabase = true;
      if (achievementRecord) {
        await publishFile(temporaryAchievement, achievementFile);
        publishedAchievement = true;
      }
      await publishFile(temporaryManifest, manifestFile);
      publishedManifest = true;
    } catch (error) {
      await removeFiles([
        ...(publishedDatabase ? [destination] : []),
        ...(publishedManifest ? [manifestFile] : []),
        ...(publishedAchievement ? [achievementFile] : []),
      ]);
      throw error;
    }
    await removeFiles([temporaryDatabase, temporaryManifest, temporaryAchievement]);
    return manifest;
  } catch (error) {
    await removeFiles([temporaryDatabase, temporaryManifest, temporaryAchievement, ...sidecarFiles(temporaryDatabase)]);
    if (error?.code?.startsWith?.("HISTORY_BACKUP_")) throw error;
    throw backupError("HISTORY_BACKUP_FAILED", error?.message ?? String(error));
  }
}

function readManifestShape(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest must be an object");
  }
  if (![1, 2, HISTORY_BACKUP_FORMAT_VERSION].includes(manifest.formatVersion)) {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "unsupported manifest format");
  }
  if (manifest.formatVersion === 1 && Object.hasOwn(manifest, "achievements"))
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "v1 cannot contain achievement metadata");
  if (manifest.formatVersion === 3 && !Object.hasOwn(manifest, "achievements"))
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "v3 achievement marker is missing");
  if (!manifest.database || typeof manifest.database !== "object") {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest database record is missing");
  }
  if (
    typeof manifest.database.filename !== "string" ||
    !Number.isSafeInteger(manifest.database.bytes) ||
    typeof manifest.database.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(manifest.database.sha256)
  ) {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest database digest or byte size is invalid");
  }
  const tables = tablesForSchemaVersion(manifest.schemaVersion);
  if (manifest.formatVersion === 3 && manifest.pricing === null) {
    if (manifest.pricingVersion !== null || manifest.pricingCheckedAt !== null)
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "absent pricing must have null version and date");
  } else {
    if (
      typeof manifest.pricingVersion !== "string" ||
      typeof manifest.pricingCheckedAt !== "string" ||
      !manifest.pricing ||
      typeof manifest.pricing !== "object" ||
      Array.isArray(manifest.pricing) ||
      !manifest.pricing.catalog ||
      typeof manifest.pricing.catalog !== "object" ||
      Array.isArray(manifest.pricing.catalog) ||
      !manifest.pricing.catalog.models ||
      typeof manifest.pricing.catalog.models !== "object" ||
      Array.isArray(manifest.pricing.catalog.models) ||
      typeof manifest.pricing.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(manifest.pricing.sha256)
    ) {
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest pricing snapshot is invalid");
    }
    if (
      manifest.pricingVersion !== manifest.pricing.catalog.version ||
      manifest.pricingCheckedAt !== manifest.pricing.catalog.checkedAt
    ) {
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest pricing version does not match its catalog");
    }
    try {
      explicitPricingCatalog(manifest.pricing.catalog);
    } catch (error) {
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", `manifest pricing snapshot is invalid: ${error.message}`);
    }
  }
  if (!Object.hasOwn(manifest, "serviceTierEvidence")) {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest service-tier evidence marker is missing");
  }
  if (manifest.serviceTierEvidence !== null) {
    const captured = manifest.serviceTierEvidence;
    if (
      !captured ||
      typeof captured !== "object" ||
      Array.isArray(captured) ||
      !captured.snapshot ||
      typeof captured.snapshot !== "object" ||
      Array.isArray(captured.snapshot) ||
      typeof captured.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(captured.sha256)
    ) {
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest service-tier evidence snapshot is invalid");
    }
  }
  if (!manifest.tables || typeof manifest.tables !== "object") {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "manifest table evidence is missing");
  }
  for (const table of tables) {
    const entry = manifest.tables[table];
    if (
      !entry ||
      !Number.isSafeInteger(entry.rows) ||
      entry.rows < 0 ||
      typeof entry.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    ) {
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", `manifest table evidence is invalid for ${table}`);
    }
  }
}

/**
 * Verify a database and its adjacent manifest without modifying either file.
 */
export async function verifyHistoryBackup(databaseFile, manifestFile = manifestPathFor(databaseFile)) {
  return verifyHistoryBackupWithReader(databaseFile, manifestFile, null);
}

/** Verify and consume a backup under the same pinned SQLite read transaction. */
export async function withVerifiedHistoryBackup(databaseFile, manifestFile, reader, eventPrefix = undefined) {
  if (typeof reader !== "function") {
    throw new TypeError("withVerifiedHistoryBackup requires a synchronous reader function");
  }
  return verifyHistoryBackupWithReader(
    databaseFile,
    manifestFile ?? manifestPathFor(databaseFile),
    reader,
    eventPrefix,
  );
}

async function verifyHistoryBackupWithReader(databaseFile, manifestFile, reader, eventPrefix = undefined) {
  const scope = verificationScopes.getStore();
  assertScopeOpen(scope);
  if (scope) scope.active++;
  try {
    return await verifyHistoryBackupInScope(databaseFile, manifestFile, reader, eventPrefix, scope);
  } catch (error) {
    if (scope) {
      const entries = [...scope.entries.values()];
      scope.entries.clear();
      await Promise.allSettled(entries.map((entry) => entry.close()));
    }
    throw error;
  } finally {
    scope?.finish();
  }
}

async function verifyHistoryBackupInScope(databaseFile, manifestFile, reader, eventPrefix, scope) {
  const databasePath = path.resolve(databaseFile);
  const manifestPath = path.resolve(manifestFile);
  let manifest, manifestBytes;
  try {
    manifestBytes = await readFile(manifestPath);
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch (error) {
    throw backupError("HISTORY_BACKUP_BAD_MANIFEST", `cannot read manifest: ${error?.message ?? String(error)}`);
  }
  readManifestShape(manifest);
  if (manifest.formatVersion === 2 || (manifest.achievements !== undefined && manifest.achievements !== null)) {
    const { verifyAchievementBackup } = await import("./achievement-backup-format.js");
    if ([path.basename(databasePath), path.basename(manifestPath)].includes(manifest.achievements?.filename))
      throw backupError("HISTORY_BACKUP_BAD_MANIFEST", "achievement sidecar must be a separate file");
    await verifyAchievementBackup(path.dirname(databasePath), manifest.achievements);
  }
  if (manifest.pricing !== null && sha256(JSON.stringify(manifest.pricing.catalog)) !== manifest.pricing.sha256) {
    throw backupError("HISTORY_BACKUP_PRICING_MISMATCH", "pricing catalog SHA-256 does not match manifest");
  }
  if (manifest.serviceTierEvidence !== null) {
    const { snapshot, sha256: expectedSha256 } = manifest.serviceTierEvidence;
    if (sha256(JSON.stringify(snapshot)) !== expectedSha256) {
      throw backupError(
        "HISTORY_BACKUP_SERVICE_TIER_EVIDENCE_MISMATCH",
        "service-tier evidence snapshot SHA-256 does not match manifest",
      );
    }
    try {
      validateServiceTierEvidenceSnapshot(snapshot);
    } catch (error) {
      throw backupError(
        "HISTORY_BACKUP_BAD_MANIFEST",
        `manifest service-tier evidence snapshot is invalid: ${error?.message ?? String(error)}`,
      );
    }
  }

  assertScopeOpen(scope);
  const entryKey = JSON.stringify([databasePath, manifestPath]);
  let entry = scope?.entries.get(entryKey);
  const first = !entry;
  if (!entry) {
    entry = {
      database: null,
      guard: null,
      lease: null,
      leaseFailure: null,
      reusable: false,
      schema: null,
      closed: false,
      ready: null,
      closing: null,
      consumer: Promise.resolve(),
      manifestDigest: sha256(manifestBytes),
      async close() {
        if (this.closed) return this.closing;
        this.closed = true;
        this.closing = (async () => {
          try {
            await this.ready;
          } catch {
            /* Failed initialization still owns any acquired lease. */
          }
          try {
            if (this.database?.isOpen && this.database.isTransaction) this.database.exec("ROLLBACK");
          } finally {
            try {
              if (this.database?.isOpen) this.database.close();
            } finally {
              try {
                this.guard?.close();
              } finally {
                await this.lease?.close();
              }
            }
          }
        })();
        return this.closing;
      },
    };
    scope?.entries.set(entryKey, entry);
    entry.ready = (async () => {
      entry.lease =
        (await scope?.pinFiles?.([databasePath, manifestPath], (detail) => {
          entry.leaseFailure ??= detail;
        })) ?? null;
      if (scope?.requireLeases && !entry.lease)
        throw leaseError(
          entry,
          "HISTORY_BACKUP_LEASE_REQUIRED",
          "archive replacement requires held file leases; existing history was not switched",
        );
      assertScopeOpen(scope);
      if (entry.closed) throw backupError("HISTORY_BACKUP_SCOPE_CLOSED", "archive reader was released");
      if (entry.lease) entry.guard = archiveGuard(databasePath, manifestPath, entry.manifestDigest);
      assertDatabaseHash(await hashFile(databasePath), manifest.database);
      assertScopeOpen(scope);
      entry.database = new DatabaseSync(path.toNamespacedPath(databasePath), { readOnly: true });
      entry.database.exec("BEGIN");
      entry.schema = assertSupportedSchema(entry.database);
      if (manifest.schemaVersion !== entry.schema.version) {
        throw backupError(
          "HISTORY_BACKUP_SCHEMA_MISMATCH",
          `manifest schema ${manifest.schemaVersion} does not match database schema ${entry.schema.version}`,
        );
      }
      // A main-file SHA cannot prove rows supplied by WAL.
      entry.reusable = entry.database.prepare("PRAGMA journal_mode").get().journal_mode === "delete";
      if (scope?.requireLeases && !entry.reusable)
        throw backupError(
          "HISTORY_BACKUP_MAINTENANCE_MODE",
          "archive replacement requires standalone DELETE-mode packages; existing history was not switched",
        );
      assertDatabaseHash(await hashFile(databasePath), manifest.database);
      entry.guard?.check();
    })();
  }
  let releaseConsumer = () => {};
  try {
    await entry.ready;
    assertScopeOpen(scope);
    if (entry.closed) throw backupError("HISTORY_BACKUP_SCOPE_CHANGED", "archive reader was released");
    if (!first && (!entry.lease || !entry.reusable)) {
      if (scope.entries.get(entryKey) === entry) scope.entries.delete(entryKey);
      return verifyHistoryBackupInScope(databaseFile, manifestFile, reader, eventPrefix, scope);
    }
    if (entry.lease && entry.reusable) {
      const previous = entry.consumer;
      entry.consumer = new Promise((resolve) => {
        releaseConsumer = () => resolve(undefined);
      });
      await previous;
      if (entry.closed) throw backupError("HISTORY_BACKUP_SCOPE_CHANGED", "archive reader was released");
    }
    const { database, schema, reusable } = entry;
    const check = async () => {
      entry.guard?.check();
      if (entry.lease && (await entry.lease.check()) !== true) {
        throw leaseError(entry, "HISTORY_BACKUP_SCOPE_CHANGED", "archive file lease is no longer valid");
      }
      entry.guard?.check();
    };
    await check();
    if (entry.manifestDigest !== sha256(manifestBytes)) {
      throw backupError("HISTORY_BACKUP_SCOPE_CHANGED", "archive manifest changed during verification scope");
    }
    const proofIdentity = sha256(
      JSON.stringify([
        manifest.formatVersion,
        manifest.schemaVersion,
        sha256(manifestBytes),
        manifest.database.sha256,
        manifest.database.bytes,
      ]),
    );
    const completedProofs = [];
    const persistent = reusable && Boolean(entry.lease);
    // Legacy memory evidence never becomes a proof from the stronger parent-path lock.
    const proofDomain = persistent ? "path-locked-v2" : "legacy-memory";
    // Publication waits for the post-consumer lease check, including when the consumer throws.
    const verifyEvidence = (kind, version, cache, verify, formatVersion = manifest.formatVersion) => {
      const key = `history-verification:${kind}:v${version}:${proofDomain}:${sha256(JSON.stringify([proofIdentity, formatVersion]))}`;
      let completed = cache.has(key);
      if (persistent && !completed) {
        try {
          completed = scope?.receipts?.has(key) === true;
        } catch {
          /* A missing/corrupt derived receipt falls back to complete verification. */
        }
      }
      const evidence = !reusable || !completed ? verify() : undefined;
      if (reusable) completedProofs.push({ cache, key });
      return evidence;
    };
    let result,
      consumerError,
      consumerFailed = false;
    try {
      let eventEvidence;
      verifyEvidence("backup", BACKUP_VALIDATION_VERSION, verifiedTableEvidence, () => {
        const evidence = databaseEvidence(database, schema.tables, eventPrefix?.(database) ?? null);
        if (
          schema.tables.some(
            (table) =>
              evidence.tables[table].rows !== manifest.tables[table].rows ||
              evidence.tables[table].sha256 !== manifest.tables[table].sha256,
          )
        ) {
          throw backupError("HISTORY_BACKUP_TABLE_MISMATCH", "table row counts or hashes do not match manifest");
        }
        if (evidence.tables.events.prefixedSha256) {
          eventEvidence = { rows: evidence.tables.events.rows, sha256: evidence.tables.events.prefixedSha256 };
        }
      });
      const verified = {
        ok: true,
        databaseFile: databasePath,
        manifestFile: manifestPath,
        manifest,
      };
      result = reader ? reader(database, verified, eventEvidence, verifyEvidence) : verified;
      if (isThenable(result)) {
        throw backupError("HISTORY_BACKUP_READER_ASYNC", "history backup reader must be synchronous");
      }
    } catch (error) {
      consumerError = error;
      consumerFailed = true;
    }
    await check();
    if (entry.lease && (!database.isOpen || !database.isTransaction)) {
      throw backupError("HISTORY_BACKUP_SCOPE_CHANGED", "archive reader released its pinned transaction");
    }
    for (const { cache, key } of completedProofs) {
      rememberProof(cache, key);
      if (persistent) {
        try {
          scope?.receipts?.add(key);
        } catch {
          /* Optional derived persistence must not invalidate a completed proof. */
        }
      }
    }
    if (consumerFailed) throw consumerError;
    // Attached hot snapshots and temporary views belong to this consumer, not the next one.
    if (
      scope &&
      (database
        .prepare("PRAGMA database_list")
        .all()
        .some(({ name }) => name !== "main" && name !== "temp") ||
        database.prepare("SELECT 1 FROM sqlite_temp_master LIMIT 1").get())
    ) {
      if (scope.entries.get(entryKey) === entry) scope.entries.delete(entryKey);
      await entry.close();
    }
    return result;
  } catch (error) {
    if (scope?.entries.get(entryKey) === entry) scope.entries.delete(entryKey);
    await entry.close();
    throw error;
  } finally {
    releaseConsumer();
    if (!scope || ((!entry.lease || !entry.reusable) && first)) {
      if (scope?.entries.get(entryKey) === entry) scope.entries.delete(entryKey);
      await entry.close();
    }
  }
}

/**
 * Verify a package and expose its restore-time inputs without activating them.
 * Snapshot mode returns the raw tier snapshot (or null) without loading its runtime codec.
 * @param {string} databaseFile
 * @param {string} [manifestFile]
 * @param {{ serviceTierEvidenceFormat?: "resolver" | "snapshot" }} [options]
 */
export async function loadHistoryBackupContext(
  databaseFile,
  manifestFile = manifestPathFor(databaseFile),
  options = {},
) {
  if (!options || typeof options !== "object" || Array.isArray(options))
    throw new TypeError("history context options must be an object");
  const format = options.serviceTierEvidenceFormat ?? "resolver";
  if (!["resolver", "snapshot"].includes(format))
    throw new TypeError("serviceTierEvidenceFormat must be resolver or snapshot");
  const verified = await verifyHistoryBackup(databaseFile, manifestFile);
  const snapshot = verified.manifest.serviceTierEvidence?.snapshot ?? null;
  return {
    databaseFile: verified.databaseFile,
    manifestFile: verified.manifestFile,
    pricingCatalog: verified.manifest.pricing?.catalog ?? null,
    serviceTierEvidence:
      snapshot === null
        ? null
        : format === "snapshot"
          ? snapshot
          : (await import("./service-tier-evidence.js")).serviceTierEvidenceFromSnapshot(snapshot),
  };
}

/**
 * Restore a verified package and its manifest to new paths. Existing files are
 * never overwritten; the restored copy is re-verified before success.
 */
export async function restoreHistoryBackup(
  backupFile,
  destinationFile,
  manifestFile = manifestPathFor(backupFile),
  options = {},
) {
  const source = path.resolve(backupFile);
  const destination = path.resolve(destinationFile);
  const manifestPath = path.resolve(manifestFile);
  const verified = await verifyHistoryBackup(source, manifestPath);
  const fullRestore = options.achievementDatabaseFile !== undefined;
  if (fullRestore && !verified.manifest.achievements)
    throw backupError("HISTORY_BACKUP_NO_ACHIEVEMENTS", "full profile restore requires a v2 backup");
  const withAchievements = fullRestore || (options.preserveAchievements === true && !!verified.manifest.achievements);
  const achievementFile = fullRestore
    ? path.resolve(options.achievementDatabaseFile)
    : withAchievements
      ? `${destination}.achievements.sqlite`
      : null;
  if (
    achievementFile &&
    [destination, manifestPathFor(destination), ...sidecarFiles(destination)].some(
      (file) =>
        (process.platform === "win32" ? file.toLowerCase() : file) ===
        (process.platform === "win32" ? achievementFile.toLowerCase() : achievementFile),
    )
  )
    throw backupError("HISTORY_BACKUP_BAD_DESTINATION", "achievement destination must be separate from usage files");
  if (withAchievements) {
    for (const file of [
      destination,
      manifestPathFor(destination),
      achievementFile,
      ...sidecarFiles(destination),
      ...sidecarFiles(achievementFile),
    ]) {
      const existing = await lstat(file).catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (existing) throw backupError("HISTORY_BACKUP_DESTINATION_EXISTS", `destination already exists: ${file}`);
    }
  }
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = databaseSuffix(destination);
  const temporaryManifest = temporaryManifestPathFor(destination);
  const restoredManifestFile = manifestPathFor(destination);
  const temporaryAchievement = withAchievements ? databaseSuffix(achievementFile) : null;
  const restoredManifest = {
    ...verified.manifest,
    database: { ...verified.manifest.database, filename: path.basename(destination) },
  };
  if (!withAchievements) {
    if (restoredManifest.formatVersion === 3) restoredManifest.achievements = null;
    else {
      restoredManifest.formatVersion = 1;
      delete restoredManifest.achievements;
    }
  } else {
    restoredManifest.achievements = { ...restoredManifest.achievements, filename: path.basename(achievementFile) };
    if (path.dirname(achievementFile) !== path.dirname(destination))
      throw backupError(
        "HISTORY_BACKUP_BAD_DESTINATION",
        "achievement destination must be adjacent to the usage database",
      );
  }
  let publishedDestination = false;
  let publishedManifest = false;
  let restoredAchievement;
  let publishedAchievement = false;
  try {
    await copyFile(source, temporary, fsConstants.COPYFILE_EXCL);
    const copiedHash = await hashFile(temporary);
    if (
      copiedHash.bytes !== verified.manifest.database.bytes ||
      copiedHash.sha256 !== verified.manifest.database.sha256
    ) {
      throw backupError("HISTORY_BACKUP_DIGEST_MISMATCH", "restored copy digest changed during copy");
    }
    const inspection = new DatabaseSync(path.toNamespacedPath(temporary), { readOnly: true });
    try {
      const schema = assertSupportedSchema(inspection);
      if (schema.version !== restoredManifest.schemaVersion) {
        throw backupError(
          "HISTORY_BACKUP_SCHEMA_MISMATCH",
          `restored schema ${schema.version} does not match manifest schema ${restoredManifest.schemaVersion}`,
        );
      }
      const evidence = databaseEvidence(inspection, schema.tables);
      const mismatched = schema.tables.filter(
        (table) =>
          evidence.tables[table].rows !== restoredManifest.tables[table].rows ||
          evidence.tables[table].sha256 !== restoredManifest.tables[table].sha256,
      );
      // A standalone copy reproduces only the main-file bytes. Verified evidence covers core tables,
      // but a non-empty source WAL can also hold committed rows in tables the manifest does not freeze.
      // Reproducing those rows would change the database bytes and invalidate the manifest digest and
      // every downstream identity check, so this protocol cannot restore them: refuse before publishing.
      if (hasWalFrames(source)) {
        const detail =
          mismatched.length > 0
            ? `verified rows differ from the standalone copy (${mismatched
                .map(
                  (table) =>
                    `${table}: manifest ${restoredManifest.tables[table].rows} row(s), main file ${evidence.tables[table].rows}`,
                )
                .join("; ")})`
            : "the standalone copy still matches the manifest, but completeness cannot be proven";
        throw backupError(
          "HISTORY_BACKUP_WAL_UNRESTORABLE",
          `source package has a -wal file containing frames that a standalone copy cannot restore: ${detail}; create a fresh history backup from the source database`,
        );
      }
      if (mismatched.length > 0) {
        throw backupError(
          "HISTORY_BACKUP_TABLE_MISMATCH",
          `restored copy table evidence does not match manifest (${mismatched.join(", ")})`,
        );
      }
    } finally {
      inspection.close();
    }
    if (withAchievements) {
      restoredAchievement = await copyHistoryAchievementBackup(
        path.dirname(source),
        verified.manifest.achievements,
        temporaryAchievement,
      );
      restoredAchievement.achievementDatabaseFile = achievementFile;
    }
    await writeFile(temporaryManifest, `${JSON.stringify(restoredManifest, null, 2)}\n`, "utf8");
    await publishFile(temporary, destination);
    publishedDestination = true;
    if (withAchievements) {
      await publishFile(temporaryAchievement, achievementFile);
      publishedAchievement = true;
    }
    await publishFile(temporaryManifest, restoredManifestFile);
    publishedManifest = true;
    await removeFiles([
      temporary,
      ...sidecarFiles(temporary),
      temporaryManifest,
      ...(withAchievements ? [temporaryAchievement] : []),
    ]);
    return {
      restoredTo: destination,
      manifestFile: restoredManifestFile,
      bytes: copiedHash.bytes,
      sha256: verified.manifest.database.sha256,
      ...(restoredAchievement ?? {}),
    };
  } catch (error) {
    await removeFiles([
      temporary,
      temporaryManifest,
      ...sidecarFiles(temporary),
      ...(publishedDestination ? [destination] : []),
      ...(publishedManifest ? [restoredManifestFile] : []),
      ...(withAchievements ? [temporaryAchievement] : []),
      ...(publishedAchievement ? [achievementFile] : []),
    ]);
    throw error;
  }
}
