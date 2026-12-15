import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { codexQuotaFile, readCodexQuotaObservations } from "./codex-quota-cache.js";
import { readCodexHomeWorktreeRoots, serializeCodexWorktreeRoots } from "./codex-worktree-roots.js";
import { invalidateQuotaSourceLog } from "./quota-source-evidence.js";
import { idleLogIdentity, MAX_LOG_INPUTS } from "./usage-log-cache.js";

const logInputs = new Map();

export const QUOTA_LOG_FILTER = `
  (thread_id<>'' AND target='feedback_tags' AND feedback_log_body LIKE '%auth_mode%') OR
  (thread_id<>'' AND target='codex_http_client::client' AND feedback_log_body LIKE '%transport="responses_http"%'
    AND feedback_log_body LIKE '%api.path="/responses"%' AND feedback_log_body LIKE '%url=%')`;

// One unchanged check reads auxiliary inputs on both sides of the journal
// walk. Keep the connection (never a read transaction) only across that
// pair so SQLite can report intervening commits, including WAL-only writes.
export class UsageLogCheck extends Map {
  [Symbol.dispose]() {
    for (const { database } of this.values()) database.close();
    this.clear();
  }
}

export async function readUsageLogInput(
  file,
  filter = QUOTA_LOG_FILTER,
  invalidate = invalidateQuotaSourceLog,
  check = undefined,
) {
  let database;
  try {
    const info = await stat(file, { bigint: true });
    const key = `${file}\0${filter}`;
    const previous = logInputs.get(key);
    const identity = idleLogIdentity(file, info);
    if (identity && previous?.identity === identity) return previous.observation;
    const held = check?.get(key);
    if (
      held &&
      info.ino === held.ino &&
      info.dev === held.dev &&
      held.version === held.versionQuery.get().data_version
    ) {
      const after = await stat(file, { bigint: true });
      if (info.dev === after.dev && info.ino === after.ino) return held.observation;
    }
    database = new DatabaseSync(file, { readOnly: true });
    const versionQuery =
      !identity && info.ino && check && !held && check.size < 8 ? database.prepare("PRAGMA data_version") : null;
    const version = versionQuery?.get().data_version;
    const hash = createHash("sha256");
    const rows = database.prepare(`SELECT id,ts,ts_nanos,thread_id,target,feedback_log_body FROM logs
      WHERE thread_id IS NOT NULL AND (${filter}) ORDER BY id`);
    rows.setReturnArrays(true);
    for (const row of rows.iterate()) {
      // Frame the large diagnostic body separately. Avoid escaping and
      // copying megabytes of nested JSON while covering the complete text.
      const body = row[5];
      if (typeof body === "string") {
        row[5] = body.length;
        hash.update(JSON.stringify(row)).update("\n").update(body).update("\n");
      } else {
        hash.update("raw:").update(JSON.stringify(row)).update("\n");
      }
    }
    const after = await stat(file, { bigint: true });
    if (info.dev !== after.dev || info.ino !== after.ino) return null;
    const observation = JSON.stringify([file, "evidence-v2", Number(info.dev), Number(info.ino), hash.digest("hex")]);
    if (versionQuery && version === versionQuery.get().data_version) {
      check.set(key, { database, versionQuery, version, observation, ino: info.ino, dev: info.dev });
      database = null;
    }
    if (logInputs.get(key)?.observation !== observation) invalidate(file);
    logInputs.delete(key);
    if (logInputs.size >= MAX_LOG_INPUTS) logInputs.delete(logInputs.keys().next().value);
    logInputs.set(key, {
      observation,
      identity: identity && idleLogIdentity(file, after) === identity ? identity : null,
    });
    return observation;
  } catch {
    // Unreadable or unknown log schemas retain the original physical-file checks.
    return null;
  } finally {
    database?.close();
  }
}

/** Small, non-history inputs; shared by acquisition and response publication. */
export async function readUsageSourceInputs(
  options,
  homes,
  fingerprint,
  {
    extraFiles = [],
    logCheck = undefined,
    readLogInput = (file) => readUsageLogInput(file, QUOTA_LOG_FILTER, invalidateQuotaSourceLog, logCheck),
  } = {},
) {
  const auxiliaryFiles = new Set(extraFiles);
  const files = new Set([...auxiliaryFiles, options.importStoreFile, codexQuotaFile(options)].filter(Boolean));
  for (const home of homes) {
    if (home.kind === "omp" || home.kind === "antigravity") continue;
    for (const name of ["config.toml", "settings.json", "config.json", "logs_2.sqlite", "logs_2.sqlite-wal"])
      files.add(path.join(home.path, name));
  }
  const input = createHash("sha256").update("acquisition-input-v1\0").update(fingerprint);
  const auxiliary = createHash("sha256").update("acquisition-input-v1\0");
  const routing = createHash("sha256").update(fingerprint);
  const quota = JSON.stringify(readCodexQuotaObservations({ ...options, homes }));
  input.update("\0quota\0").update(quota);
  auxiliary.update("\0quota\0").update(quota);
  routing.update("\0quota\0").update(quota);
  const roots = readCodexHomeWorktreeRoots(homes);
  if (roots.size) {
    const worktrees = serializeCodexWorktreeRoots(roots);
    for (const hash of [input, auxiliary, routing]) hash.update("\0worktrees\0").update(worktrees);
  }
  const verifiedLogs = new Set();
  for (const file of [...files].sort()) {
    if (file.endsWith("logs_2.sqlite-wal") && verifiedLogs.has(file.slice(0, -4))) continue;
    let observation;
    if (file.endsWith("logs_2.sqlite")) {
      observation = await readLogInput(file);
      if (observation !== null) verifiedLogs.add(file);
    }
    if (!observation) {
      try {
        const info = await stat(file);
        observation = JSON.stringify([file, info.size, info.mtimeMs, info.ctimeMs, info.dev, info.ino]);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        observation = JSON.stringify([file, "missing"]);
      }
    }
    input.update(observation);
    auxiliary.update(observation);
    if (!auxiliaryFiles.has(file)) routing.update(observation);
  }
  return {
    inputs: input.digest("hex"),
    auxiliary: auxiliary.digest("hex"),
    routingFingerprint: routing.digest("hex"),
    files: [...files],
  };
}
