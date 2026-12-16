import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createUsageSourceWatcher } from "../usage-source-watch.js";
import { discoverUsageSources } from "../usage-sources.js";
import { ompWatchRoots } from "../omp-source.js";
import { httpError } from "../server-http.js";

// Only the automatic dashboard subscribes to filesystem changes or schedules source retries.
export function createUsageWatch(context) {
  const {
    usageStore,
    sourceImports,
    usageOptions,
    updateActivity,
    writeUsageEvent,
    loadUsageStore,
    usageVersion,
    summaryCache,
    databaseFile: runtimeDatabaseFile,
  } = context;
  const runtimeSummaryCacheFile = path.resolve(summaryCache.file);
  const runtimeSegmentDirectory = `${runtimeDatabaseFile}.segments`;
  const runtimeGeneratedFiles = [
    runtimeDatabaseFile,
    `${runtimeDatabaseFile}-journal`,
    `${runtimeDatabaseFile}-wal`,
    `${runtimeDatabaseFile}-shm`,
    runtimeSummaryCacheFile,
    `${runtimeSummaryCacheFile}-journal`,
    `${runtimeSummaryCacheFile}-wal`,
    `${runtimeSummaryCacheFile}-shm`,
  ];
  const usageWatchClients = new Set();
  let usageWakePromise = null;
  let usageWakePending = false;
  let sourceUpdatePending = false;
  let pendingAfterPublication = false;
  let sourceRetryTimer = null;
  let lastUsageEventVersion = null;
  function scheduleSourceRetry() {
    if (context.serverClosed || context.importTask?.status === "failed" || sourceRetryTimer !== null) return;
    updateActivity({
      id: "source-pending",
      requestId: null,
      shared: true,
      kind: "sync",
      phase: "settling",
      state: "queued",
    });
    sourceRetryTimer = setTimeout(() => {
      sourceRetryTimer = null;
      void requestUsageWake();
    }, 1000);
    sourceRetryTimer.unref?.();
  }

  async function discoverUsageWatchRoots() {
    const currentOptions = await usageOptions();
    const sources =
      currentOptions.confirmedSources ||
      context.storeStatus?.acquisition?.homes ||
      (await discoverUsageSources(currentOptions));
    const roots = [];
    for (const source of sources) {
      if (source.kind === "omp") {
        roots.push(...(await ompWatchRoots(source)));
        continue;
      }
      const sourceRoot = path.resolve(source.path);
      roots.push({ path: sourceRoot, recursive: true });
      if (source.usageLogPath) {
        const usageLogPath = path.resolve(source.usageLogPath);
        const relative = path.relative(sourceRoot, usageLogPath);
        if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
          roots.push({
            path: path.dirname(usageLogPath),
            filename: path.basename(usageLogPath),
            recursive: false,
          });
        }
      }
    }
    const storeFile = sourceImports.file;
    roots.push({
      path: path.dirname(storeFile),
      filename: path.basename(storeFile),
      recursive: false,
    });
    return roots;
  }

  const usageSourceWatcher = createUsageSourceWatcher({
    discoverRoots: discoverUsageWatchRoots,
    retainPending: () => usageStore.retainWorker(),
    onHint: (hint) => {
      const merged = new Map([...context.sourceHints.paths, ...hint.paths].map((entry) => [entry.path, entry]));
      context.sourceHints = {
        paths: [...merged.values()].slice(0, 128),
        unknown: context.sourceHints.unknown || hint.unknown || merged.size > 128,
      };
      return requestUsageWake();
    },
    ignorePath: (filename) => {
      const resolved = path.resolve(filename);
      return (
        // A read-only SQLite connection can update the shared WAL index. Watching
        // it makes our own probes trigger another scan. Keep DB and WAL hints.
        /\.(?:db|sqlite)-shm$/i.test(resolved) ||
        runtimeGeneratedFiles.includes(resolved) ||
        resolved === runtimeSegmentDirectory ||
        resolved.startsWith(`${runtimeSegmentDirectory}${path.sep}`)
      );
    },
  });

  function broadcastUsageSync(status) {
    if (context.serverClosed || !usageWatchClients.size) return;
    const catalog = context.routes.queryContext();
    const data = {
      checkedAt: status?.checkedAt || new Date().toISOString(),
      fingerprint: status?.fingerprint || "",
      usageVersion: usageVersion(status?.fingerprint, context.publishedSource, catalog),
    };
    const version =
      data.usageVersion ||
      JSON.stringify([
        data.fingerprint,
        context.publishedSource?.routingFingerprint,
        context.publishedSource?.publication?.signature,
        catalog?.version,
        catalog?.usdToCnyRate,
      ]);
    if (version === lastUsageEventVersion) return;
    lastUsageEventVersion = version;
    for (const response of [...usageWatchClients]) {
      try {
        writeUsageEvent(response, "usage-synced", data);
      } catch {
        context.removeUsageEventClient(response);
        response.destroy();
      }
    }
  }

  function requestUsageWake() {
    if (
      context.serverClosed ||
      context.importTask?.status === "failed" ||
      (!usageWatchClients.size && !sourceUpdatePending) ||
      sourceRetryTimer !== null
    )
      return Promise.resolve();
    if (usageWakePromise) {
      usageWakePending = true;
      return usageWakePromise;
    }
    usageWakePromise = (async () => {
      try {
        while (!context.serverClosed && (usageWatchClients.size || sourceUpdatePending)) {
          usageWakePending = false;
          const joinedExistingSync = context.syncPromise !== null;
          const started = performance.now();
          let status;
          try {
            status = await loadUsageStore({ check: true });
          } catch (error) {
            usageWakePending = error.code === "SOURCE_UPDATE_PENDING";
            return;
          }
          if (context.serverClosed || !usageWatchClients.size) return;
          broadcastUsageSync(status);
          // Leave the scheduled follow-up in place for known later input. A
          // recursive watch can otherwise cancel its own retry on every write.
          if (sourceRetryTimer !== null) return;
          if (joinedExistingSync || usageWakePending) {
            // Give clients time to read the generation just announced. Coalesce
            // hints during slow scans without delaying explicit dashboard checks.
            const elapsed = performance.now() - started;
            if (elapsed >= 100) await delay(Math.min(elapsed, 500));
            continue;
          }
          await usageSourceWatcher.refresh().catch(() => {});
          if (context.serverClosed || !usageWatchClients.size) return;
          return;
        }
      } finally {
        usageWakePromise = null;
        if (usageWakePending && sourceRetryTimer === null && !context.serverClosed && usageWatchClients.size) {
          queueMicrotask(() => void requestUsageWake());
        }
      }
    })();
    return usageWakePromise;
  }

  function cancelRetry() {
    if (sourceRetryTimer !== null) clearTimeout(sourceRetryTimer);
    sourceRetryTimer = null;
  }

  return {
    get pending() {
      return sourceUpdatePending;
    },
    get pendingAfterPublication() {
      return pendingAfterPublication;
    },
    beforeSync(check) {
      if (check && pendingAfterPublication) cancelRetry();
      if (sourceRetryTimer !== null) throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
    },
    afterSync(laterInputs, equivalent = null) {
      // Suppress only a re-identification of the version already delivered.
      // Pricing or calendar changes still need a fresh notification.
      if (equivalent && lastUsageEventVersion) {
        const catalog = context.routes.queryContext();
        if (lastUsageEventVersion === usageVersion(equivalent.fingerprint, equivalent, catalog)) {
          const current = context.publishedSource;
          lastUsageEventVersion = usageVersion(current.fingerprint, current, catalog) || lastUsageEventVersion;
        }
      }
      pendingAfterPublication = sourceUpdatePending = laterInputs;
      if (laterInputs) {
        context.sourceHints.unknown = true;
        scheduleSourceRetry();
      } else updateActivity({ id: "source-pending", state: "done" });
    },
    afterError(error) {
      pendingAfterPublication = false;
      sourceUpdatePending = error.code === "SOURCE_UPDATE_PENDING";
      if (sourceUpdatePending) scheduleSourceRetry();
      else updateActivity({ id: "source-pending", state: "done" });
    },
    importFailed() {
      cancelRetry();
      sourceUpdatePending = usageWakePending = false;
      updateActivity({ id: "source-pending", state: "done" });
    },
    add(response) {
      usageWatchClients.add(response);
    },
    remove(response) {
      usageWatchClients.delete(response);
      if (!usageWatchClients.size) void usageSourceWatcher.stop();
    },
    start: () => usageSourceWatcher.start(),
    refresh: () => usageSourceWatcher.refresh(),
    stop() {
      cancelRetry();
      usageWatchClients.clear();
      return usageSourceWatcher.stop();
    },
    cancelRetry,
    broadcastUsageSync,
  };
}
