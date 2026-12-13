import { createUsageServer as createServerCore } from "./server-core.js";
import { createUsageExecutor } from "./usage-executor-lite.js";
import { liteStorageOptions, prepareLiteProfile } from "./lite-storage.js";
import { UsageSummaryCache, summaryCacheKey } from "./usage-summary-cache-lite.js";
import { buildUsageReport } from "./usage-sources.js";
import { summarizeUsage } from "./usage-summary.js";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { clientFingerprint, httpError, requestFilters, sendJson } from "./server-http.js";

export const LITE_PUBLIC_FILES = [
  "usage-fields.js",
  "usage-metrics.js",
  "html-utils.js",
  "calendar.js",
  "period-comparison.js",
  "timeline-utils.js",
  "timeline-state.js",
  "model-identity.js",
  "dashboard-render.js",
  "lite/runtime.js",
  "locale.js",
  "source-view.js",
  "source-picker.css",
  "dashboard-activity.js",
  "dashboard-view-utils.js",
  "lite/index.html",
  "lite/app.js",
  "lite/app-state.js",
  "lite/timeline.js",
  "lite/timeline-view.js",
  "lite/styles.css",
  "lite/backdrop.css",
  "lite/contours.svg",
  "lite/register.svg",
  "lite/zcode.png",
];
const publicFiles = new Map(LITE_PUBLIC_FILES.map((file) => [`/${file}`, `/${file}`]));
publicFiles.set("/index.html", "/lite/index.html");

export function createUsageServer(options = {}) {
  return createServerCore(
    { ...liteStorageOptions(options), edition: "lite" },
    {
      edition: "lite",
      createUsageExecutor,
      UsageSummaryCache,
      summaryCacheKey,
      buildUsageReport,
      summarizeUsage,
      publicFiles,
      createRoutes: createLiteRoutes,
    },
  );
}

export async function createHistoryArchiveImportServer(importDirectory, options = {}) {
  const { loadHistoryArchiveImport } = await import("./history-archive.js");
  const loaded = await loadHistoryArchiveImport(importDirectory, { serviceTierEvidenceFormat: "snapshot" });
  return createUsageServer({
    ...options,
    databaseFile: loaded.runtimeFile,
    importContext: {},
    automaticDiscoveryEnabled: false,
  });
}

// Publication and refresh have a per-server lifetime. A closed tab cannot cancel another tab's refresh.
function createLiteRoutes(options, context) {
  const { importContext } = options;
  let profile;
  async function prepareProfile() {
    if (await prepareLiteProfile(options)) await context.usageStore.open();
  }
  let timer;
  function scheduleRollover() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = setTimeout(
      async () => {
        scheduleRollover();
        try {
          await stat(context.databaseFile);
          await context.usageStore.maintainRetention();
        } catch (error) {
          // Uninitialized profiles have no index. On failure the next read or refresh retries.
          if (error.code !== "ENOENT") console.warn("Lite daily maintenance:", error.message);
        }
      },
      Math.max(1, +next - Date.now()),
    );
    timer.unref();
  }
  if (options.liteActive && !importContext) scheduleRollover();
  let manualAcquisition = null;
  return {
    liteActive: options.liteActive,
    retentionNow: options.retentionNow,
    stopTimers() {
      clearTimeout(timer);
    },
    completeImport(task) {
      task.status = "published";
      task.finishedAt = Date.now();
    },
    async listSources() {
      return ((await context.sourceImports.registered()) || []).map(
        (entry) => context.describeRegisteredImport(entry) ?? entry,
      );
    },
    afterRemoval: () => context.acquireExplicitly(),
    allowQuotaRecovery: (url) => url.searchParams.get("published") !== "1",
    async handleRequest(request, response, url) {
      if (options.liteActive && url.pathname.startsWith("/api/") && url.pathname !== "/api/usage-events") {
        profile ??= prepareProfile().catch((error) => {
          profile = null;
          throw error;
        });
        await profile;
      }
      if (url.pathname === "/api/usage/refresh") {
        if (request.method !== "POST") {
          sendJson(response, 405, { code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
          return true;
        }
        manualAcquisition ||= context
          .admitImport(() => context.acquireExplicitly())
          .finally(() => {
            manualAcquisition = null;
          });
        const releaseWorker = context.usageStore.retainWorker();
        try {
          const status = await manualAcquisition;
          sendJson(response, 200, { checkedAt: status.checkedAt });
        } finally {
          releaseWorker();
        }
        return true;
      }

      if (url.pathname === "/api/usage" && url.searchParams.get("published") === "1") {
        if (url.searchParams.get("freeze") === "1" || url.searchParams.get("detail") === "full") {
          throw httpError(400, "Remove published=1 to request freeze=1 or detail=full.", "PUBLISHED_QUERY_CONFLICT");
        }
        // The shared snapshot route serves its captured data and rejects expired IDs.
        if (url.searchParams.get("snapshot")) return false;
        await context.importAdmission;
        if (context.syncPromise) await context.syncPromise;
        const unavailable = () =>
          httpError(409, "No complete usage index is available. Refresh to load records.", "USAGE_INDEX_UNAVAILABLE");
        const sources = importContext ? null : await context.sourceImports.registered();
        if (!importContext && !sources) throw unavailable();
        try {
          await stat(context.databaseFile);
        } catch (error) {
          if (error.code === "ENOENT") throw unavailable();
          throw error;
        }
        const now = new Date(options.retentionNow ?? Date.now());
        const registered = JSON.stringify(sources);
        const registryVersion = sources && createHash("sha256").update(registered).digest("hex");
        const { publication, ...data } = await context.usageStore
          .dashboard(
            { ...requestFilters(url), now },
            { includeDetails: false },
            { sources, sourceVersion: registryVersion },
          )
          .catch((error) => {
            if (error.code === "SOURCE_DEPENDENCY_PENDING") throw unavailable();
            throw error;
          });
        if (!importContext && registered !== JSON.stringify(await context.sourceImports.registered()))
          throw unavailable();
        sendJson(response, 200, {
          ...data,
          metadata: { ...data.metadata, imports: sources || [] },
          quota: data.summary.quota,
          sourceVersion: registryVersion,
          usageVersion: clientFingerprint(
            publication.fingerprint,
            publication.generatedAt,
            now,
            data.summary.range.timeZone,
          ),
          checkedAt:
            context.storeStatus?.fingerprint === publication.fingerprint
              ? context.storeStatus.checkedAt
              : publication.generatedAt,
        });
        return true;
      }
      return false;
    },
  };
}
