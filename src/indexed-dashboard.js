import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { calendarContext } from "./calendar-context.js";
import { createRepositoryAliases } from "./repository-aliases.js";
import { publishedUsageHomesFromDatabase } from "./usage-published.js";
import { UsageReader } from "./usage-reader.js";

function samePath(first, second) {
  return path.isAbsolute(first) && path.isAbsolute(second) && path.relative(first, second) === "";
}

// This read owns no importer, price catalog or achievement state. A single SQLite read transaction
// fixes the token facts, derived tables and registered source identities for the entire response.
export function readIndexedDashboard({ databaseFile, sources, filters, now }) {
  const db = new DatabaseSync(databaseFile, { readOnly: true });
  let reader;
  try {
    db.exec("PRAGMA busy_timeout=0; BEGIN");
    const meta = db.prepare("SELECT value FROM store_meta WHERE key=?");
    const indexedAt = meta.get("generated_at")?.value;
    if (typeof indexedAt !== "string" || !Number.isFinite(Date.parse(indexedAt)) || !meta.get("fingerprint")?.value)
      return null;
    if (
      db.prepare("SELECT 1 FROM usage_source_reparse LIMIT 1").get() ||
      db.prepare("SELECT 1 FROM archive_segments LIMIT 1").get() ||
      meta.get("history_archive_event_authority") ||
      meta.get("history_archive_event_revisions")
    )
      return null;
    const authorized = new Map(sources.map((source) => [source.id, source]));
    if (authorized.size !== sources.length || filters.excludeHomes.some((id) => !authorized.has(id))) return null;
    const homes = [];
    const unregisteredHomes = [];
    for (const home of publishedUsageHomesFromDatabase(db)) {
      const source = authorized.get(home.id);
      if (!source) {
        unregisteredHomes.push(home.id);
        continue;
      }
      // OMP grants have extra per-profile scan roots. Their live validation stays on the strict path.
      if (source.kind === "omp" || source.kind !== home.kind || !samePath(source.path, home.path)) return null;
      for (const file of db.prepare("SELECT path FROM source_files WHERE home_id=?").iterate(home.id)) {
        const name = String(file.path);
        if (source.usageLogPath) {
          if (!samePath(name, source.usageLogPath)) return null;
        } else {
          const relative = path.relative(source.path, name);
          if (
            !path.isAbsolute(name) ||
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
          )
            return null;
        }
      }
      homes.push(home);
    }
    if (!homes.length) return null;
    const storedRoots = meta.get("codex_worktree_roots")?.value;
    const worktreeRoots = new Map(storedRoots ? JSON.parse(String(storedRoots)) : []);
    const aliases = createRepositoryAliases([], null, worktreeRoots);
    reader = new UsageReader({ database: db, homes, generatedAt: indexedAt });
    // Read only identities stored in this index, including when an original worktree has since moved.
    reader.repositoryAliases = () => aliases;
    const data = reader.dashboard(
      { ...filters, now: new Date(now), excludeHomes: [...filters.excludeHomes, ...unregisteredHomes] },
      { includeDetails: false },
    );
    if (unregisteredHomes.length) {
      // Metadata counts cover the registered sources, independently of dashboard filters.
      data.metadata.eventCount = 0;
      data.metadata.sessionCount = 0;
      for (const home of data.metadata.homes) {
        data.metadata.eventCount += home.eventCount;
        data.metadata.sessionCount += home.sessionCount;
      }
    }
    if (!data.metadata.eventCount) return null;
    const calendar = calendarContext();
    data.metadata.calendarContext = calendar;
    Object.assign(data.summary.range, { timeZone: calendar.timeZone });
    return { ...data, indexedAt };
  } finally {
    reader?.close();
    db.close();
  }
}

if (!isMainThread && workerData?.kind === "indexed-dashboard") {
  try {
    parentPort.postMessage(readIndexedDashboard(workerData));
  } catch {
    // Missing or older schemas, busy databases and unavailable projections use the normal acquisition.
    parentPort.postMessage(null);
  }
}

// At most one read-only transaction per server. When a range changes repeatedly, only the last
// waiting request needs another reader. An earlier request always keeps its original filters.
export function createIndexedDashboardReader() {
  let active = null;
  let generation = 0;
  let closed = false;
  return {
    async read(input) {
      const ticket = ++generation;
      if (active) await active.done;
      if (closed || ticket !== generation) return null;
      let worker;
      try {
        worker = new Worker(new URL(import.meta.url), {
          workerData: { ...input, kind: "indexed-dashboard" },
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 96 },
        });
      } catch {
        return null;
      }
      let result = null;
      const done = new Promise((resolve) => {
        worker.once("message", (data) => {
          result = data;
        });
        worker.once("error", () => {
          result = null;
        });
        worker.once("exit", (code) => resolve(code === 0 ? result : null));
      });
      const slot = { worker, done };
      active = slot;
      const timeout = setTimeout(() => void worker.terminate(), 30_000);
      try {
        return await done;
      } finally {
        clearTimeout(timeout);
        if (active === slot) active = null;
      }
    },
    close() {
      closed = true;
      return active?.worker.terminate();
    },
  };
}
