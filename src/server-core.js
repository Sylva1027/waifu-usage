import { createServer } from "node:http";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { domainToASCII, fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildUsageFingerprint, classifyImportDirectory } from "./usage-sources.js";
import { isQuotaPreset } from "./usage-query.js";
import { createSourceImports, importPathIdentity, normalizeImportPath } from "./source-imports.js";
import { publishedSummarySource } from "./usage-summary-cache-core.js";
import { calendarContext } from "./calendar-context.js";
import { recoverCodexQuota } from "./codex-quota-cache.js";
import { ompScanRoots } from "./omp-source.js";
import { sendJson, httpError, readJsonBody, clientFingerprint } from "./server-http.js";
export { readJsonBody, withoutExcludedHomes, isFullDetailHeapAvailable } from "./server-http.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");
const execFileAsync = promisify(execFile);

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
]);

function sendText(response, statusCode, body) {
  response.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(body);
}

export async function describeImportEntry(importPath) {
  const classified = await classifyImportDirectory(importPath);
  if (classified.type === "unsupported") {
    return classified;
  }
  if (classified.type === "omp-home" || classified.type === "antigravity-home") return classified;
  const name = path.basename(classified.path) || classified.path;
  const label =
    classified.type === "project-log"
      ? `Project ${name}`
      : classified.type === "hermes-home"
        ? `Hermes ${name}`
        : classified.type === "zcode-home"
          ? `ZCode ${name}`
          : classified.type === "dsh-home"
            ? `DSH ${name}`
            : classified.type === "opencode-home"
              ? `OpenCode ${name}`
              : classified.type === "claude-home"
                ? `Claude Code ${name}`
                : classified.type === "workbuddy-home"
                  ? `WorkBuddy ${name}`
                  : `Imported ${name}`;
  return {
    type: classified.type,
    path: classified.path,
    label,
    ...(classified.usageLogPath ? { usageLogPath: classified.usageLogPath } : {}),
    ...(classified.dbFile ? { dbFile: classified.dbFile } : {}),
  };
}

function describeRegisteredImport(entry) {
  if (entry.kind === "omp" || entry.kind === "antigravity") return { ...entry, type: `${entry.kind}-home` };
  return null;
}

function usageViewVersion(
  fingerprint,
  source,
  queryIdentity = [],
  asOf = new Date(),
  timeZone = calendarContext().timeZone,
) {
  if (
    !source?.routingFingerprint ||
    !source.publication?.signature ||
    source.publication.pending ||
    source.fingerprint !== fingerprint
  )
    return null;
  return createHash("sha256")
    .update(
      JSON.stringify([
        clientFingerprint(fingerprint, JSON.stringify(queryIdentity), asOf, timeZone),
        source.routingFingerprint,
        source.publication.signature,
        queryIdentity,
      ]),
    )
    .digest("hex");
}

function bindingHostname(host) {
  return isIP(host) === 6 ? URL.parse(`http://[${host}]`)?.hostname || "" : domainToASCII(host);
}

export function formatUsageServerUrl(host, port) {
  const hostname = bindingHostname(host);
  const address = hostname === "0.0.0.0" ? "127.0.0.1" : hostname === "[::]" ? "[::1]" : hostname;
  return `http://${address}:${port}`;
}

function isLoopbackHostname(host) {
  return host === "localhost" || host === "[::1]" || (isIP(host) === 4 && host.startsWith("127."));
}

/** @param {import("node:http").IncomingMessage} request */
function requestHttpOrigin(request, listenHost) {
  const host = request.headers.host;
  const match = /^(\[[\da-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.exec(host ?? "");
  if (!match || request.headersDistinct.host?.length !== 1) return null;
  const authority = URL.parse(`http://${host}`);
  if (!authority || Number(authority.port || 80) !== request.socket.localPort) return null;
  const { hostname } = authority;
  if (!match[1].startsWith("[") && match[1].toLowerCase() !== hostname) return null;

  const localAddress = request.socket.localAddress || "";
  const localHost = bindingHostname(localAddress);
  const mappedAddress = localAddress.startsWith("::ffff:") ? localAddress.slice(7) : "";
  if (hostname === "0.0.0.0" || hostname === "[::]") return null;
  if (
    hostname === localHost ||
    hostname === listenHost ||
    (isIP(mappedAddress) === 4 && hostname === mappedAddress) ||
    ((isLoopbackHostname(localHost) || isLoopbackHostname(mappedAddress)) && isLoopbackHostname(hostname))
  )
    return authority.origin;
  return null;
}

async function pickDirectoryWithSystemDialog(signal) {
  if (process.platform === "win32") {
    const helper = path.resolve(__dirname, "../native/windows-source-proof/bin/windows-source-proof.exe");
    try {
      const { stdout } = await execFileAsync(helper, ["pick-directory"], {
        windowsHide: true,
        encoding: "utf8",
        signal,
      });
      const result = JSON.parse(stdout);
      if (typeof result.path !== "string") throw new Error(result.error || "Invalid picker result.");
      return result.path;
    } catch (error) {
      throw httpError(500, error.message, "DIRECTORY_PICKER_FAILED");
    }
  }
  if (process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
    for (const [command, ...args] of [
      ["zenity", "--file-selection", "--directory"],
      ["kdialog", "--getexistingdirectory", os.homedir()],
    ]) {
      try {
        const { stdout } = await execFileAsync(command, args, { signal });
        return stdout.replace(/\r?\n$/, "");
      } catch (error) {
        if (error.code === "ENOENT") continue;
        if (error.code === 1 && !error.stderr?.trim()) return "";
        throw httpError(500, error.message, "DIRECTORY_PICKER_FAILED");
      }
    }
  }
  if (process.platform !== "darwin")
    throw httpError(400, "No folder picker is available on this system.", "DIRECTORY_PICKER_UNAVAILABLE");

  try {
    const { stdout } = await execFileAsync(
      "osascript",
      ["-e", 'POSIX path of (choose folder with prompt "选择要导入的记录目录")'],
      { signal },
    );
    return stdout.trim();
  } catch (error) {
    if (error.code === 1 && String(error.stderr || "").includes("-128")) {
      return "";
    }
    throw httpError(500, error.message, "DIRECTORY_PICKER_FAILED");
  }
}

function pickDirectory(options = {}, signal) {
  // Tests and future desktop shells can inject a picker without changing routes.
  return options.pickDirectory ? options.pickDirectory({ signal }) : pickDirectoryWithSystemDialog(signal);
}

async function serveStatic(requestPath, response, publicFiles) {
  const normalized = requestPath === "/" ? "/index.html" : requestPath;
  let decoded;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    sendText(response, 400, "Bad request");
    return;
  }
  const selected = publicFiles ? publicFiles.get(decoded) : decoded;
  if (!selected) {
    sendText(response, 404, "Not found");
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, `.${selected}`);
  const relativePath = path.relative(PUBLIC_DIR, filePath);
  if (relativePath === ".." || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    sendText(response, 403, "Forbidden");
    return;
  }

  try {
    const body = await readFile(filePath);
    const extension = path.extname(filePath);
    response.writeHead(200, {
      "content-type": MIME_TYPES.get(extension) || "application/octet-stream",
      "cache-control":
        extension === ".woff2" && relativePath.startsWith(`assets${path.sep}fonts${path.sep}`)
          ? "public, max-age=31536000, immutable"
          : "no-store",
    });
    response.end(body);
  } catch {
    sendText(response, 404, "Not found");
  }
}

/** @param {Record<string,any>} options @param {any} definition */
export function createUsageServer(options = {}, definition) {
  const { createUsageExecutor, UsageSummaryCache } = definition;
  const listenHost = bindingHostname(options.listenHost || "");
  // W1：阻塞工作（`sync`/`summarize`/`periodComparison`/`snapshot`）移入**唯一**持有
  // `DatabaseSync` 的执行器；主线程只保留读侧快照与轻量端点（`/api/status` 就地扫 fs）。
  const importContext = options.importContext ?? null;
  let importTask = null;
  let importRequestIdentity = "";
  let directoryPicker = null;
  const activityContext = new AsyncLocalStorage();
  const activityEpoch = randomUUID();
  const activityTasks = new Map();
  const activityErrors = new Map();
  let activityRevision = 0;
  let nextActivityId = 0;

  function activitySnapshot() {
    return {
      epoch: activityEpoch,
      revision: activityRevision,
      tasks: [...activityTasks.values()],
      errors: [...activityErrors.values()],
    };
  }

  function updateActivity(task) {
    if (serverClosed) return;
    const previous = activityTasks.get(task.id);
    if (task.state === "done" || task.state === "failed") {
      if (!previous) return;
      activityTasks.delete(task.id);
      if (task.state === "failed" && task.error?.code !== "SOURCE_UPDATE_PENDING") {
        activityErrors.set(task.id, {
          ...previous,
          code: task.error?.code || "ACTIVITY_FAILED",
          message: task.error?.message || "Operation failed",
        });
        while (activityErrors.size > 32) activityErrors.delete(activityErrors.keys().next().value);
      }
    } else {
      if (!previous) {
        for (const [id, error] of activityErrors) {
          if (
            error.kind === task.kind &&
            error.shared === task.shared &&
            (task.shared || error.requestId === task.requestId)
          )
            activityErrors.delete(id);
        }
      }
      activityTasks.set(task.id, task);
    }
    activityRevision++;
    const snapshot = activitySnapshot();
    for (const client of usageEventClients) writeUsageEvent(client, "activity-state", snapshot);
  }

  async function runActivity(kind, phase, action) {
    const context = { requestId: null, shared: true, kind };
    const task = { id: `server:${++nextActivityId}`, ...context, phase, state: "running" };
    updateActivity(task);
    try {
      const result = await usageStore.runWithActivity(context, action);
      updateActivity({ ...task, state: "done" });
      return result;
    } catch (error) {
      updateActivity({ ...task, state: "failed", error });
      throw error;
    }
  }

  let usageStore;
  // Both the immediate routes and the lazy compatibility reader use this server's live state.
  const context = {
    definition,
    activityContext,
    updateActivity,
    admitImport,
    acquireExplicitly,
    listImportEntries,
    describeRegisteredImport,
    importContext,
    get importAdmission() {
      return importAdmission;
    },
    get importTask() {
      return importTask;
    },
    get syncPromise() {
      return syncPromise;
    },
    get sourceImports() {
      return sourceImports;
    },
    get summaryCache() {
      return summaryCache;
    },
    get routes() {
      return routes;
    },
    get usageVersion() {
      return usageVersion;
    },
    get watch() {
      return watch;
    },
    get sourceHints() {
      return sourceHints;
    },
    set sourceHints(value) {
      sourceHints = value;
    },
    get publishedSource() {
      return publishedSource;
    },
    set publishedSource(value) {
      publishedSource = value;
    },
    get synchronizedSource() {
      return synchronizedSource;
    },
    set synchronizedSource(value) {
      synchronizedSource = value;
    },
    usageOptions,
    runActivity,
    loadUsageStore,
    writeUsageEvent,
    removeUsageEventClient,
    sendJson,
    httpError,
    readJsonBody,
    get usageStore() {
      return usageStore;
    },
    get databaseFile() {
      return runtimeDatabaseFile;
    },
    get storeStatus() {
      return storeStatus;
    },
    get serverClosed() {
      return serverClosed;
    },
    get usageEventClients() {
      return usageEventClients;
    },
    get snapshots() {
      return snapshots;
    },
  };
  const routes = definition.createRoutes(options, context);
  const usageVersion = (fingerprint, source, queryContext, asOf = new Date(), timeZone = calendarContext().timeZone) =>
    usageViewVersion(
      fingerprint,
      source,
      [definition.edition, ...(routes.versionInputs?.(queryContext) || [])],
      asOf,
      timeZone,
    );
  usageStore = createUsageExecutor(options, {
    ...routes.executorOptions?.(),
    onActivity: updateActivity,
    onImportStage: (stage) => {
      if (importTask?.status === "running") importTask.stage = stage;
    },
  });
  const summaryCache = new UsageSummaryCache(options);
  const runtimeDatabaseFile = path.resolve(
    options.databaseFile || path.join(options.homeDir || os.homedir(), ".codex-usage", "usage-index.sqlite"),
  );
  const sourceImports = createSourceImports(options, async () => {
    try {
      await stat(runtimeDatabaseFile);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    return usageStore.publishedUsageHomes();
  });
  let sourceVersion = null;
  async function usageOptions() {
    if (importContext) return options;
    const confirmedSources = await sourceImports.list();
    sourceVersion = createHash("sha256").update(JSON.stringify(confirmedSources)).digest("hex");
    return { ...options, confirmedSources, importStoreFile: sourceImports.file };
  }
  async function listImportEntries() {
    if (importContext) return [];
    return Promise.all(
      (await sourceImports.list()).map(
        async (entry) => describeRegisteredImport(entry) ?? { ...(await describeImportEntry(entry.path)), ...entry },
      ),
    );
  }
  let importAdmission = Promise.resolve();
  function admitImport(task) {
    const result = importAdmission.then(task);
    importAdmission = result.catch(() => {});
    return result;
  }
  async function runImport(task) {
    await runActivity("import", "reading", async () => {
      await executeImport(task);
      if (task.status === "failed") throw Object.assign(new Error(task.error.message), { code: task.error.code });
    }).catch(() => {});
  }

  async function executeImport(task) {
    const releaseWorker = usageStore.retainWorker();
    try {
      await acquireExplicitly(() => {
        task.stage = "settling";
      });
      routes.completeImport(task);
      task.stage = "dashboard";
      task.warnings = [...usageStore.warnings];
    } catch (error) {
      task.status = "failed";
      task.error = { code: error.code || "IMPORT_FAILED", message: error.message };
      task.finishedAt = Date.now();
      watch?.importFailed();
    } finally {
      releaseWorker();
      for (const client of usageEventClients) writeUsageEvent(client, "import", { importTask: task });
    }
  }

  async function acquireExplicitly(onPending) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await loadUsageStore({ check: true });
      } catch (error) {
        if (serverClosed || error.code !== "SOURCE_UPDATE_PENDING" || attempt >= 29) throw error;
        onPending?.();
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }
  let storeStatus = null;
  let syncPromise = null;
  let publishedSource = null;
  let synchronizedSource = null;
  let sourceAcquisitionAvailable = process.platform === "win32";
  let sourceHints = { paths: [], unknown: false };
  let serverClosed = false;
  const usageEventClients = new Set();
  let usageEventHeartbeat = null;
  const snapshots = new Map();
  const watch = definition.createWatch?.(context);
  let usageRoutes;
  let snapshotDirectoryCleanup;

  function loadUsageStore(options = {}) {
    const acquisition =
      syncPromise ||
      runActivity("sync", "checking", () => acquireUsageStore(options)).then((status) => {
        routes.onUsageAcquired?.(status);
        return status;
      });
    const request = activityTasks.get(activityContext.getStore()?.id);
    if (request?.kind !== "statistics" || !request.requestId) return acquisition;
    // Several tabs can await this same acquisition. A frozen read of an existing snapshot never joins it.
    const waiting = { ...request, waitingFor: "sync" };
    updateActivity(waiting);
    return acquisition.finally(() => {
      if (activityTasks.get(request.id) === waiting) updateActivity(request);
    });
  }

  async function acquireUsageStore({ check = true } = {}) {
    if (syncPromise) {
      return syncPromise;
    }
    if (!check && watch?.pendingAfterPublication && storeStatus && usageStore.alive) return storeStatus;
    watch?.beforeSync(check);
    if (!check && storeStatus && usageStore.status) return storeStatus;
    if (importContext) {
      syncPromise = usageStore
        .open({
          imported: true,
          ...routes.importedOpenFields?.(),
        })
        .then((status) => {
          storeStatus = status;
          return status;
        })
        .finally(() => {
          syncPromise = null;
        });
      return syncPromise;
    }
    const releaseAcquisition = usageStore.retainWorker();
    let laterInputs = false;
    let equivalentNotification = null;
    let acquiredSourceVersion = null;
    syncPromise = (async () => {
      const currentUsageOptions = await usageOptions();
      acquiredSourceVersion = sourceVersion;
      const sourceOptions = {
        ...currentUsageOptions,
        importStoreFile: sourceImports.file,
      };
      const hints = sourceHints;
      sourceHints = { paths: [], unknown: false };
      const ompRoots = (currentUsageOptions.confirmedSources || [])
        .filter((source) => source.kind === "omp")
        .flatMap(ompScanRoots);
      const recheckOmp =
        ompRoots.length > 0 &&
        (hints.unknown ||
          hints.paths.some(({ path: changed }) =>
            ompRoots.some((root) => {
              const relative = path.relative(root, changed);
              return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
            }),
          ));
      let startupRetained = null;
      if (!storeStatus) {
        startupRetained = await summaryCache.retainedState();
        if (startupRetained) {
          sourceAcquisitionAvailable = process.platform === "win32" && Boolean(startupRetained.status?.acquisition);
          if (sourceAcquisitionAvailable) usageStore.restoreState(startupRetained);
        }
      }
      // A crashed executor needs a full publication before unchanged-source checks can serve its state.
      if (
        !recheckOmp &&
        sourceAcquisitionAvailable &&
        usageStore.status &&
        (startupRetained || storeStatus?.acquisition)
      ) {
        const checked = await usageStore.checkSources(sourceOptions);
        const source = checked && (await summaryCache.readCertifiedSourceState(sourceOptions, checked));
        if (source && (!startupRetained || (await summaryCache.stateFor(source)))) {
          if (startupRetained) await usageStore.restoreStartupWorker();
          storeStatus = checked;
          publishedSource = {
            ...source,
            completion: (await usageStore.validateAcquisition(checked.fingerprint, { completion: true })) || null,
          };
          routes.scheduleUsageDiscovery?.();
          return checked;
        }
      }
      if (!recheckOmp && sourceAcquisitionAvailable) {
        const certified = await usageStore.sync({ options: sourceOptions, certifiedOnly: true, sourceHints: hints });
        sourceAcquisitionAvailable = Boolean(certified?.acquisition);
        const source = certified && (await summaryCache.readCertifiedSourceState(sourceOptions, certified));
        if (source) {
          if (
            !certified.completion ||
            (await usageStore.validateAcquisition(certified.fingerprint, { completion: true })) !== certified.completion
          )
            throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
          publishedSource = source;
          storeStatus = certified;
          routes.scheduleUsageDiscovery?.();
          return certified;
        }
      }
      const matchesAcquisition = (source) =>
        !recheckOmp &&
        source.routingFingerprint === synchronizedSource?.routingFingerprint &&
        source.fingerprint === storeStatus?.fingerprint &&
        usageStore.status?.fingerprint === storeStatus.fingerprint;
      const observation = { versionChanged: false };
      let before = await summaryCache.readSourceState(sourceOptions, observation);
      // A dashboard can commit several derived tables during this read. Validate
      // with the writer before retrying once, then recheck files and routing too.
      const completion = synchronizedSource?.completion;
      if (
        observation.versionChanged &&
        completion &&
        matchesAcquisition(before) &&
        (await usageStore.validateAcquisition(storeStatus.fingerprint, { completion: true })) === completion
      ) {
        before = await summaryCache.readSourceState(sourceOptions);
      }
      // Acquisition can be complete before a dashboard response has been cached.
      if (
        before.publication &&
        !before.publication.pending &&
        matchesAcquisition(before) &&
        (before.publication.signature === synchronizedSource?.publication?.signature ||
          (await usageStore.validateAcquisition(storeStatus.fingerprint)))
      ) {
        storeStatus = { ...storeStatus, checkedAt: before.checkedAt };
        publishedSource = {
          ...before,
          completion: (await usageStore.validateAcquisition(storeStatus.fingerprint, { completion: true })) || null,
        };
        synchronizedSource = publishedSource;
        return storeStatus;
      }
      const retained = !recheckOmp && (await summaryCache.stateFor(before));
      if (retained) {
        usageStore.restoreState(retained);
        if (!storeStatus) await usageStore.restoreStartupWorker();
        storeStatus = { ...retained.status, checkedAt: before.checkedAt };
        publishedSource = before;
        return storeStatus;
      }
      // A full fallback may replace an incremental receipt for exactly the
      // same inputs. Compare before sync replaces the catalog, but only use
      // the match after the executor completes and validates a no-op sync.
      const prior = publishedSource;
      const sameInventory = watch && (await summaryCache.matchesPublishedInventory(before, prior));
      const status = await usageStore.sync({ options: sourceOptions, sourceHints: hints });
      sourceAcquisitionAvailable = Boolean(status.acquisition);
      const source = status.acquisition && (await summaryCache.readCertifiedSourceState(sourceOptions, status));
      if (source) publishedSource = source;
      else {
        const after = await summaryCache.readSourceState(sourceOptions);
        if (after.fingerprint === before.fingerprint && after.routingFingerprint !== before.routingFingerprint)
          throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
        if (status.fingerprint !== before.fingerprint || after.fingerprint !== status.fingerprint) {
          if (status.fingerprint !== before.fingerprint && after.auxiliary !== before.auxiliary)
            throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
          if (after.fingerprint === status.fingerprint) publishedSource = after;
          else {
            const completed = await summaryCache.readCompletedSourceState(
              sourceOptions,
              status,
              usageStore.homes,
              before,
            );
            if (
              !completed ||
              (await usageStore.validateAcquisition(status.fingerprint, { completion: true })) !== status.completion
            )
              throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
            publishedSource = completed;
          }
        } else publishedSource = publishedSummarySource(before, after);
        laterInputs = after.fingerprint !== status.fingerprint;
      }
      if (
        !status.completion ||
        (await usageStore.validateAcquisition(status.fingerprint, { completion: true })) !== status.completion
      )
        throw httpError(409, "Source update is still pending", "SOURCE_UPDATE_PENDING");
      publishedSource = { ...publishedSource, completion: status.completion ?? null };
      if (
        sameInventory &&
        status.updatedFileCount === 0 &&
        status.fingerprint === before.fingerprint &&
        publishedSource.auxiliary === before.auxiliary &&
        publishedSource.fingerprint === before.fingerprint &&
        !laterInputs
      )
        equivalentNotification = prior;
      synchronizedSource = publishedSource;
      storeStatus = status;
      routes.scheduleUsageDiscovery?.();
      return status;
    })()
      .then((status) => {
        storeStatus = { ...status, sourceVersion: acquiredSourceVersion };
        watch?.afterSync(laterInputs, equivalentNotification);
        return storeStatus;
      })
      .catch((error) => {
        if (error.code === "SOURCE_UPDATE_PENDING") sourceHints.unknown = true;
        watch?.afterError(error);
        throw error;
      })
      .finally(() => {
        syncPromise = null;
        releaseAcquisition();
      });
    return syncPromise;
  }

  function writeUsageEventChunk(response, chunk) {
    if (response.destroyed || response.writableEnded) {
      removeUsageEventClient(response);
      return false;
    }
    try {
      if (response.write(chunk)) return true;
    } catch {}
    removeUsageEventClient(response);
    response.destroy();
    return false;
  }

  function writeUsageEvent(response, event, data) {
    return writeUsageEventChunk(response, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function clearUsageEventHeartbeat() {
    if (usageEventHeartbeat === null) return;
    clearInterval(usageEventHeartbeat);
    usageEventHeartbeat = null;
  }

  function startUsageEventHeartbeat() {
    if (usageEventHeartbeat !== null) return;
    usageEventHeartbeat = setInterval(() => {
      for (const response of usageEventClients) {
        writeUsageEventChunk(response, ": heartbeat\n\n");
      }
    }, 25_000);
    usageEventHeartbeat.unref?.();
  }

  function removeUsageEventClient(response) {
    usageEventClients.delete(response);
    watch?.remove(response);
    if (!usageEventClients.size) clearUsageEventHeartbeat();
  }

  async function closeUsageEventStreams() {
    const clients = [...usageEventClients];
    usageEventClients.clear();
    clearUsageEventHeartbeat();
    await watch?.stop();
    for (const response of clients) {
      if (response.destroyed || response.writableEnded) continue;
      try {
        writeUsageEvent(response, "close", {});
        response.end();
      } catch {
        response.destroy();
      }
    }
  }

  const server = createServer((request, response) => {
    const origin = requestHttpOrigin(request, listenHost);
    if (!origin) {
      sendJson(response, 421, { code: "REQUEST_HOST_REJECTED", error: "Request host does not match this server." });
      return;
    }
    const url = URL.parse(request.url || "/", origin);
    if (!url || url.origin !== origin) {
      sendJson(response, 400, { code: "INVALID_REQUEST_TARGET", error: "Invalid request target." });
      return;
    }
    const requestOrigin = request.headers.origin;
    const fetchSite = request.headers["sec-fetch-site"];
    if (
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      request.method !== "OPTIONS" &&
      ((requestOrigin !== undefined && requestOrigin !== origin) ||
        (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none"))
    ) {
      const code = routes.originErrorCode?.(url.pathname) ?? "ORIGIN_REJECTED";
      sendJson(response, 403, { code, error: "Same-origin request required" });
      return;
    }
    const requestId = request.headers["x-usage-request-id"];
    if (requestId !== undefined && (typeof requestId !== "string" || !/^[a-zA-Z0-9:_-]{1,160}$/.test(requestId))) {
      sendJson(response, 400, { code: "INVALID_ACTIVITY_REQUEST_ID", error: "Invalid usage request identity." });
      return;
    }
    const kind =
      url.pathname === "/api/status"
        ? "check"
        : ["/api/usage", "/api/summary"].includes(url.pathname)
          ? "statistics"
          : (routes.activityKind?.(url.pathname) ??
            (url.pathname === "/api/imports" && request.method !== "GET"
              ? request.method === "DELETE"
                ? "remove"
                : "import"
              : null));
    const context = {
      requestId: requestId || null,
      shared: false,
      ...(kind ? { kind, id: `http:${++nextActivityId}` } : {}),
    };
    return activityContext.run(context, () =>
      usageStore.runWithActivity(context, async () => {
        const task = kind && {
          ...context,
          kind,
          phase: kind === "check" ? "checking" : kind === "statistics" ? "queued" : kind,
          state: "running",
        };
        if (task) updateActivity(task);
        try {
          await handleRequest(request, response, url);
        } finally {
          if (task) updateActivity({ ...task, state: "done" });
        }
      }),
    );
  });

  async function handleRequest(request, response, url, recoveryAttempted = false) {
    try {
      if (routes.ready) await routes.ready;
      if (await routes.handleRequest(request, response, url)) return;
      if (url.pathname === "/api/status") {
        if (importTask?.status === "running" || importTask?.status === "ready" || importTask?.status === "failed") {
          sendJson(response, 200, {
            importTask,
            sourceVersion,
            changed: importTask.status === "ready",
            fingerprint: null,
            usageVersion: null,
            checkedAt: new Date().toISOString(),
          });
          return;
        }
        const currentOptions = await usageOptions();
        const sourceOptions = {
          ...currentOptions,
          importStoreFile: sourceImports.file,
        };
        // Revalidate raw sources before reusing the committed acquisition's identity.
        const checked =
          !importContext && !syncPromise && sourceAcquisitionAvailable && storeStatus?.acquisition
            ? await usageStore.checkSources(sourceOptions)
            : null;
        const status = importContext
          ? await buildUsageFingerprint(currentOptions)
          : (checked && !syncPromise && (await summaryCache.readCertifiedSourceState(sourceOptions, checked))) ||
            (await summaryCache.readStatusSourceState(sourceOptions, syncPromise ? null : publishedSource));
        const since = url.searchParams.get("since") || "";
        const queryContext = routes.queryContext?.();
        const asOf = new Date();
        const fingerprint = clientFingerprint(
          "routingFingerprint" in status ? status.routingFingerprint : status.fingerprint,
          queryContext?.version,
          asOf,
        );
        sendJson(response, 200, {
          fingerprint,
          usageVersion: usageVersion(status.fingerprint, importContext ? null : status, queryContext, asOf),
          changed: since ? fingerprint !== since : true,
          checkedAt: status.checkedAt,
          importTask,
          sourceVersion,
        });
        return;
      }

      if (url.pathname === "/api/usage-events") {
        if (request.method !== "GET") {
          sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
          return;
        }
        if (importContext) {
          response.writeHead(204, { "cache-control": "no-store" });
          response.end();
          return;
        }
        if (serverClosed) {
          // An HTTP error permanently closes native EventSource; a network error lets it reconnect.
          response.destroy();
          return;
        }
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "close",
          "x-accel-buffering": "no",
        });
        response.flushHeaders?.();
        response.write("retry: 1000\n: connected\n\n");
        usageEventClients.add(response);
        const watching = watch && url.searchParams.get("watch") !== "0";
        if (watching) watch.add(response);
        writeUsageEvent(response, "activity-state", activitySnapshot());
        routes.sendInitialState?.(response);
        startUsageEventHeartbeat();
        const cleanup = () => removeUsageEventClient(response);
        response.once("close", cleanup);
        response.once("error", cleanup);
        request.once("aborted", cleanup);
        if (watching) await watch.start().catch(() => {});
        if (!response.destroyed && !response.writableEnded) {
          writeUsageEvent(response, "ready", {});
        }
        return;
      }

      if (url.pathname.startsWith("/api/history/")) {
        const { handleHistoryRequest } = await import("./server-history.js");
        if (response.destroyed || response.writableEnded) return;
        if (await handleHistoryRequest(request, response, url, context)) return;
      }

      if (url.pathname === "/api/imports/discover" && request.method === "GET") {
        sendJson(response, 200, await sourceImports.discover());
        return;
      }

      if (url.pathname === "/api/imports") {
        if (request.method === "GET") {
          const imports = await routes.listSources();
          sendJson(response, 200, { imports, importTask });
          return;
        }

        if (importContext) throw httpError(409, "Sources are fixed for this runtime.", "IMPORT_RUNTIME_READ_ONLY");
        if (request.method === "POST") {
          const body = await readJsonBody(request);
          if (!body || typeof body !== "object")
            throw httpError(400, "Select directory paths.", "INVALID_IMPORT_PATHS");
          const paths = body.paths ?? (body.path !== undefined ? [body.path] : []);
          const ompPaths = body.ompPaths ?? [];
          if (
            (body.paths !== undefined && body.path !== undefined) ||
            !Array.isArray(paths) ||
            !paths.length ||
            paths.length > 64 ||
            paths.some((value) => typeof value !== "string" || !value.trim()) ||
            !Array.isArray(ompPaths) ||
            ompPaths.length > paths.length ||
            ompPaths.some((value) => !paths.includes(value))
          )
            throw httpError(400, "Select between 1 and 64 directory paths.", "INVALID_IMPORT_PATHS");
          const result = await admitImport(async () => {
            const identity = async (values) => {
              const keys = await Promise.all(
                values.map((value) => importPathIdentity(normalizeImportPath(value, options))),
              );
              return [...new Set(keys)].sort();
            };
            const requestIdentity = JSON.stringify([await identity(paths), await identity(ompPaths)]);
            if (["running", "ready"].includes(importTask?.status)) {
              if (requestIdentity !== importRequestIdentity)
                throw httpError(409, "Import is in progress.", "IMPORT_IN_PROGRESS");
              return { imports: await listImportEntries(), importTask };
            }
            if (syncPromise) await syncPromise.catch(() => {});
            const added = await sourceImports.add(paths, { ompPaths });
            importRequestIdentity = requestIdentity;
            for (const source of added.selected) {
              if (source.kind !== "omp") continue;
              for (const root of ompScanRoots(source)) sourceHints.paths.push({ root, path: root, event: "import" });
            }
            await usageOptions();
            await summaryCache.invalidate();
            storeStatus = null;
            publishedSource = synchronizedSource = null;
            watch?.cancelRetry();
            importTask = {
              id: randomUUID(),
              status: "running",
              stage: "reading",
              startedAt: Date.now(),
              sourceVersion,
              paths: added.selected.map((entry) => entry.path),
              sourceIds: added.selected.map((entry) => entry.id),
              count: added.selected.length,
            };
            void runImport(importTask);
            void watch?.refresh();
            return {
              import:
                describeRegisteredImport(added.selected[0]) ?? (await describeImportEntry(added.selected[0].path)),
              imports: await listImportEntries(),
              importTask,
            };
          });
          sendJson(response, 200, result);
          return;
        }

        if (request.method === "DELETE") {
          await admitImport(async () => {
            if (["running", "ready"].includes(importTask?.status))
              throw httpError(409, "Import is in progress.", "IMPORT_IN_PROGRESS");
            if (syncPromise) await syncPromise.catch(() => {});
            await sourceImports.remove(url.searchParams.get("path"));
            await summaryCache.invalidate();
            storeStatus = null;
            publishedSource = synchronizedSource = null;
            importTask = null;
            await routes.afterRemoval?.();
          });
          void watch?.refresh();
          sendJson(response, 200, { imports: await listImportEntries() });
          return;
        }

        sendJson(response, 405, { error: "Method not allowed" });
        return;
      }

      if (url.pathname === "/internal/identity" && request.method === "HEAD" && options.instanceId) {
        response.writeHead(204, { "cache-control": "no-store", "x-codex-usage-instance": options.instanceId });
        response.end();
        return;
      }

      if (url.pathname === "/internal/shutdown") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Method not allowed" });
          return;
        }
        if (!options.shutdownToken || request.headers["x-codex-usage-shutdown-token"] !== options.shutdownToken) {
          sendJson(response, 403, { error: "Forbidden" });
          return;
        }
        response.writeHead(202, { "cache-control": "no-store" });
        response.end();
        setImmediate(() => options.onShutdown?.());
        return;
      }

      if (url.pathname === "/api/pick-directory") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Method not allowed" });
          return;
        }

        if (directoryPicker) throw httpError(409, "A directory picker is already open.", "DIRECTORY_PICKER_BUSY");
        const controller = new AbortController();
        directoryPicker = controller;
        const cancel = () => controller.abort();
        response.once("close", cancel);
        try {
          const directory = await pickDirectory(options, controller.signal);
          if (!controller.signal.aborted) sendJson(response, 200, { path: directory });
        } finally {
          response.off("close", cancel);
          if (directoryPicker === controller) directoryPicker = null;
        }
        return;
      }

      if (url.pathname === "/api/usage" || url.pathname === "/api/summary") {
        if (!usageRoutes) {
          const { createUsageRoutes } = await import("./server-usage.js");
          if (serverClosed) return sendJson(response, 503, { error: "Server is closing" });
          usageRoutes ??= createUsageRoutes(context);
        }
        await usageRoutes.handleRequest(request, response, url);
        return;
      }

      await serveStatic(url.pathname, response, definition.publicFiles);
    } catch (error) {
      if (
        !recoveryAttempted &&
        (routes.allowQuotaRecovery?.(url) ?? true) &&
        !importContext &&
        !url.searchParams.has("snapshot") &&
        usageStore.homes?.some((home) => home.kind === "main") &&
        ["/api/usage", "/api/summary"].includes(url.pathname) &&
        error.code === "QUOTA_WINDOW_UNAVAILABLE" &&
        isQuotaPreset(url.searchParams.get("preset"))
      ) {
        let recovered = false;
        try {
          recovered = await recoverCodexQuota(error.quota, url.searchParams.get("preset"), options);
          if (recovered) await loadUsageStore();
        } catch {
          recovered = false;
          // Keep the original unavailable response when the official read fails.
        }
        if (recovered) return handleRequest(request, response, url, true);
      }
      const statusCode =
        error.statusCode ||
        (["QUOTA_WINDOW_UNAVAILABLE", "USAGE_INDEX_UNAVAILABLE"].includes(error.code)
          ? 409
          : error.code === "INVALID_PRESET"
            ? 400
            : 500);
      sendJson(response, statusCode, {
        ...(error.code ? { code: error.code } : {}),
        error: error.message,
        ...(error.path ? { path: error.path } : {}),
        ...(error.quota ? { quota: error.quota } : {}),
        stack: process.env.NODE_ENV === "development" ? error.stack : undefined,
      });
    }
  }
  let executorClosePromise = null;
  function closeUsageExecutor() {
    routes.releaseWorker?.();
    executorClosePromise ||= Promise.resolve(usageStore.close()).catch(() => {});
    return executorClosePromise;
  }
  server.on("close", () => {
    serverClosed = true;
    clearUsageEventHeartbeat();
    void watch?.stop();
    routes.stopTimers?.();
    void closeUsageExecutor();
    snapshotDirectoryCleanup = usageRoutes?.closeSnapshots();
  });
  // W1：执行器独占数据库连接 ⇒ `server.close(cb)` 的回调必须等它**真正退出**再触发，
  // 否则调用方（测试 / CLI）随后删除临时目录会在 Windows 上 EBUSY。
  // W1-b：补**显式 Promise/flush 语义** —— `server.close()`（**无**回调）返回 Promise，且只有在执行器
  // 释放连接之后才 settle，调用方可以直接 `await server.close()` 再删库目录；带回调形式保持兼容
  // （仍返回 `server`，`test/server.test.js` 逐字节不变）。
  const closeHttpServer = server.close.bind(server);
  // `checkJs` 里 `Server#close` 的声明只允许返回 `Server`，而 W1-b 的**无回调**形式**故意**返回 Promise
  // （调用方 `await server.close()`）；用一次 JSDoc 断言保留该契约，**运行期逐字不变**。
  /** @type {(callback?: (err?: Error) => void) => unknown} */
  const closeWithExecutorRelease = (callback) => {
    serverClosed = true;
    const indexedClosed = usageRoutes?.closeIndex();
    directoryPicker?.abort();
    watch?.cancelRetry();
    routes.stopTimers?.();
    // Stop admission before ending streams can prompt EventSource reconnects.
    const httpClosed = new Promise((resolve) => closeHttpServer(() => resolve(undefined)));
    const done = closeUsageEventStreams()
      .catch(() => {})
      .then(() => Promise.all([httpClosed, indexedClosed]))
      .then(async () => {
        await routes.beforeExecutorClose?.();
        await closeUsageExecutor();
        summaryCache.close();
        // A refresh can start its merged successor in a fulfillment continuation.
        await routes.afterExecutorClose?.();
        await snapshotDirectoryCleanup;
      });
    if (typeof callback === "function") {
      done.then(
        () => callback(),
        () => callback(),
      );
      return server;
    }
    return done;
  };
  server.close = /** @type {typeof server.close} */ (closeWithExecutorRelease);
  server.once("listening", () => routes.onListening?.());
  return server;
}
