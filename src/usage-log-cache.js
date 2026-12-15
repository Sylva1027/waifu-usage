import { closeSync, openSync, readSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export const MAX_LOG_INPUTS = 128;

function hasJournal(file) {
  return (
    statSync(`${file}-wal`, { throwIfNoEntry: false })?.size || statSync(`${file}-journal`, { throwIfNoEntry: false })
  );
}

const fileIdentity = (info) => [info.dev, info.ino, info.birthtimeNs, info.ctimeNs, info.mtimeNs, info.size].join(":");

// Never retain a SQLite handle on an external log: it can prevent rotation
// on Windows. Only reuse an observation bracketed by the same quiescent
// database, never while a journal can carry changes independently of it.
export function idleLogIdentity(file, info) {
  if (!info.isFile() || !info.ino) return null;
  try {
    if (hasJournal(file)) return null;
    const identity = fileIdentity(info);
    let header = "";
    if (process.platform === "win32") {
      // Windows can defer file timestamps until the writer closes. Include
      // SQLite's change counter and version-valid-for number as well.
      const fd = openSync(file, "r");
      try {
        const bytes = Buffer.allocUnsafe(100);
        if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return null;
        header = bytes.toString("hex");
      } finally {
        closeSync(fd);
      }
    } else if (Date.now() - Number(info.ctimeMs) < 2000) {
      // Avoid close(2) on a separate descriptor for a SQLite file on POSIX
      // (it could drop another connection's locks). Reject recent ctimes,
      // including files on filesystems with coarse timestamp resolution.
      return null;
    }
    // The caller may have obtained info asynchronously, before a rotation
    // or WAL writer appeared. Confirm the observed path and journal again.
    if (identity !== fileIdentity(statSync(file, { bigint: true })) || hasJournal(file)) return null;
    return `${identity}:${header}`;
  } catch {
    return null;
  }
}

// MAX(id) cannot distinguish an append from a correction or rotation. Only
// retain the parsed (content-free) evidence, never the raw diagnostic body.
export function readEvidenceRows(file, cache, sql, parse) {
  let database;
  try {
    const info = statSync(file, { bigint: true });
    if (!info.isFile()) return [];
    const identity = idleLogIdentity(file, info);
    const cached = cache.get(file);
    if (identity && identity === cached?.identity) return cached.rows;
    database = new DatabaseSync(file, { readOnly: true });
    const rows = [];
    for (const row of database.prepare(sql).iterate()) {
      const entry = parse(row);
      if (entry) rows.push(entry);
    }
    database.close();
    database = null;
    const stable = identity && idleLogIdentity(file, statSync(file, { bigint: true })) === identity;
    cache.delete(file);
    if (cache.size >= MAX_LOG_INPUTS) cache.delete(cache.keys().next().value);
    cache.set(file, { identity: stable ? identity : null, rows });
    return rows;
  } catch {
    return cache.get(file)?.rows || [];
  } finally {
    database?.close();
  }
}
