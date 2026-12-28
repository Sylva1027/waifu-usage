import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildUsageFingerprint, toPublicUsageReport } from "./usage-sources.js";
import { isQuotaPreset, selectQuotaWindows } from "./usage-query.js";
import { summarizePeriodComparison } from "../public/period-comparison.js";
import { publishedSummarySource } from "./usage-summary-cache-core.js";
import { calendarContext } from "./calendar-context.js";
import { createIndexedDashboardReader } from "./indexed-dashboard.js";
import {
  clientFingerprint,
  httpError,
  requestFilters,
  sendJson,
  isFullDetailHeapAvailable,
  withoutExcludedHomes,
} from "./server-http.js";

function sameRoutedSource(left, right) {
  return (
    left?.routingFingerprint &&
    left.routingFingerprint === right?.routingFingerprint &&
    left.fingerprint === right.fingerprint &&
    left.auxiliary === right.auxiliary
  );
}

// Created once per server on the first compatibility request. Snapshots, cache reads and
// indexed previews must share the same publication and executor as explicit acquisition.
export function createUsageRoutes(context) {
  const {
    definition,
    routes,
    watch,
    usageStore,
    loadUsageStore,
    usageOptions,
    listImportEntries,
    usageVersion,
    activityContext,
    updateActivity,
    snapshots,
    summaryCache,
    sourceImports,
    databaseFile: runtimeDatabaseFile,
    importContext,
  } = context;
  const { createUsageExecutor, summaryCacheKey, buildUsageReport, summarizeUsage } = definition;
  const runQueryContext = (value, work) =>
    routes.runWithQueryContext ? routes.runWithQueryContext(value, work) : work();
  const indexedDashboard = createIndexedDashboardReader();
  const readTime = () => new Date(routes.retentionNow ?? Date.now());
  let snapshotDirectoryPromise;
  const snapshotRetirements = new Set();

  function isPrivateSnapshotPath(candidate, snapshotDirectory) {
    const relative = path.relative(path.resolve(snapshotDirectory), path.resolve(candidate));
    return (
      Boolean(relative) && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)
    );
  }

  async function removeSnapshotArtifacts(snapshot, snapshotDirectory) {
    await snapshot.store?.close();
    const databaseFile = path.resolve(snapshot.databaseFile);
    if (!isPrivateSnapshotPath(databaseFile, snapshotDirectory)) return;
    for (const file of [databaseFile, `${databaseFile}-wal`, `${databaseFile}-shm`]) {
      await rm(file, { force: true, maxRetries: 10, retryDelay: 50 });
    }
    // Never trust the executor-provided path for deletion; only remove our derived private child.
    for (const suffix of [".segments", ".history-cache"]) {
      const cleanupDirectory = `${databaseFile}${suffix}`;
      if (isPrivateSnapshotPath(cleanupDirectory, snapshotDirectory)) {
        await rm(cleanupDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      }
    }
  }

  async function createSnapshot({ check = false, isDisconnected = undefined } = {}) {
    const queryContext = routes.queryContext?.();
    const snapshotFields = routes.captureSnapshot?.(queryContext);
    const status = await loadUsageStore({ check });
    const handoff = isDisconnected ? usageStore.historyVerificationHandoff() : null;
    let snapshotDirectory;
    if (!isDisconnected?.()) {
      snapshotDirectoryPromise ||= mkdtemp(path.toNamespacedPath(path.join(os.tmpdir(), "codex-usage-snapshot-")));
      snapshotDirectory = await snapshotDirectoryPromise;
    }
    if (!snapshotDirectory || isDisconnected?.()) {
      await usageStore.releaseHistoryVerification(handoff);
      return null;
    }
    const id = randomUUID();
    const databaseFile = path.join(snapshotDirectory, `${id}.sqlite`);
    let store = null;
    let snapshot;
    try {
      // `id` / `asOf` / `snapshots.set(...)` 是**纯主线程簿记**（快照句柄与淘汰策略属 HTTP 层）；
      // 连接归执行器独占 ⇒ 备份只能在执行器内做，它返回绑定该 `asOf` 的读侧状态。
      const asOf = readTime();
      const frozen = await runQueryContext(queryContext, () =>
        usageStore.snapshot({ databaseFile, asOf: asOf.getTime() }),
      );
      const capturedCalendar = frozen.calendarContext || calendarContext();
      store = createUsageExecutor(
        {
          databaseFile,
          calendarTimeZone: capturedCalendar.timeZone,
          ...(frozen.metadata?.retention && { frozenRetention: frozen.metadata.retention }),
        },
        { ...routes.frozenExecutorOptions?.(queryContext), onActivity: updateActivity },
      );
      await store.runWithActivity(activityContext.getStore() || {}, () => store.open({ frozen }));
      snapshot = {
        store,
        ...snapshotFields,
        cleanupDirectory: frozen.cleanupDirectory ? `${databaseFile}.segments` : null,
        status: { ...(frozen.status || status), checkedAt: frozen.checkedAt || status.checkedAt },
        asOf,
        calendarContext: capturedCalendar,
        metadata: { ...frozen.metadata, calendarContext: capturedCalendar, imports: await listImportEntries() },
        databaseFile,
        fingerprintSource: importContext
          ? status.fingerprint
          : context.publishedSource?.routingFingerprint || status.fingerprint,
      };
    } catch (error) {
      await removeSnapshotArtifacts({ store, databaseFile }, snapshotDirectory);
      throw error;
    }
    return { id, ...snapshot };
  }

  async function handleRequest(request, response, url) {
    // The client can leave while this module is loading. A late close listener
    // would never release a worker retained after the response already closed.
    if (response.destroyed || response.writableEnded) return;
    let createdSnapshot = null;
    let openingDashboard;
    async function discardCreatedSnapshot() {
      if (!createdSnapshot) return;
      const snapshot = createdSnapshot;
      createdSnapshot = null;
      await removeSnapshotArtifacts(snapshot, await snapshotDirectoryPromise).catch(() => {});
    }

    try {
      const releaseWorker = usageStore.retainWorker();
      response.once("finish", releaseWorker);
      response.once("close", releaseWorker);
      const filters = requestFilters(url);
      const check = url.searchParams.get("skipCheck") !== "1";
      // 已有快照先查找并校验；新快照只在请求组合受支持时创建。
      const requestedSnapshotId = url.searchParams.get("snapshot");
      const requestedFreeze = url.searchParams.get("freeze") === "1";
      let frozen = requestedSnapshotId ? snapshots.get(requestedSnapshotId) : null;
      if (requestedSnapshotId && !frozen) {
        throw httpError(410, "Snapshot is no longer available.", "SNAPSHOT_EXPIRED");
      }
      const wantsFullDetail =
        url.pathname === "/api/usage" && url.searchParams.get("detail") === "full" && !isQuotaPreset(filters.preset);
      const includeDetails = url.pathname !== "/api/usage" || url.searchParams.get("view") !== "dashboard";
      const sampleOptions = !includeDetails && !wantsFullDetail && routes.exactSampleOptions?.(request, url, filters);
      const dashboardOptions = { includeDetails, ...sampleOptions };
      const snapshotCoupled = Boolean(frozen) || requestedFreeze;
      if (!includeDetails && !snapshotCoupled && !importContext && !wantsFullDetail && !sampleOptions)
        openingDashboard = routes.onDashboardRequest?.(response);
      function sendDashboard(payload) {
        // Only the live dashboard can acknowledge the opening view. Other reads still get their own receipt.
        if (openingDashboard) {
          if (payload.usageVersion) {
            if (payload.updatePending && context.syncPromise) openingDashboard.waitForAcquisition(context.syncPromise);
            openingDashboard.markComplete(payload.updatePending);
          } else openingDashboard.waitForSourceRetry();
        }
        sendJson(response, 200, payload);
      }

      if (
        url.pathname === "/api/usage" &&
        url.searchParams.get("view") === "dashboard" &&
        url.searchParams.get("allowIndexed") === "1" &&
        // A direct preview would bypass the active store's midnight maintenance.
        !routes.liteActive &&
        !url.searchParams.has("detail") &&
        !importContext &&
        !snapshotCoupled &&
        !url.searchParams.has("snapshot") &&
        !isQuotaPreset(filters.preset) &&
        !filters.bucket.startsWith("quota_")
      ) {
        const refreshIndexed = url.searchParams.get("refreshIndexed") === "1";
        const canReadIndexed = () =>
          (!context.importTask || context.importTask.status === "published") &&
          (refreshIndexed
            ? watch?.pending || watch?.pendingAfterPublication || Boolean(context.syncPromise)
            : !context.storeStatus);
        const sources = canReadIndexed() ? await sourceImports.registered() : null;
        const asOf = new Date();
        const indexed =
          sources?.length &&
          (await indexedDashboard.read({
            databaseFile: runtimeDatabaseFile,
            sources,
            filters,
            now: asOf.toISOString(),
          }));
        const currentSources = indexed ? await sourceImports.registered() : null;
        if (refreshIndexed && context.syncPromise) openingDashboard?.waitForAcquisition(context.syncPromise);
        if (indexed && canReadIndexed() && JSON.stringify(sources) === JSON.stringify(currentSources)) {
          if (context.serverClosed) return sendJson(response, 503, { error: "Server is closing" });
          // Acquisition and its normal publication continue even for an API caller without an event stream.
          if (!refreshIndexed) {
            const acquisition = loadUsageStore({ check: true });
            openingDashboard?.waitForAcquisition(acquisition);
            void acquisition
              .then((status) => {
                if (!context.serverClosed) watch?.broadcastUsageSync(status);
              })
              .catch(() => {});
          }
          sendJson(response, 200, {
            provisional: true,
            updatePending: true,
            usageVersion: null,
            sourceVersion: null,
            snapshotId: null,
            checkedAt: null,
            fingerprint: "",
            indexedAt: indexed.indexedAt,
            metadata: { ...indexed.metadata, imports: sources },
            summary: { ...indexed.summary, quota: null },
            periodComparison: indexed.periodComparison,
            quota: null,
          });
          return;
        }
        // The caller is already following a strict read. A preview miss must not start or wait on another scan.
        if (refreshIndexed) {
          response.writeHead(204, { "cache-control": "no-store" });
          response.end();
          return;
        }
      }
      await routes.startup;

      if (wantsFullDetail) {
        if (importContext) {
          sendJson(response, 400, {
            code: "IMPORT_FULL_DETAIL_UNSUPPORTED",
            error: "detail=full is unavailable for an imported runtime; use the indexed summary API.",
          });
          return;
        }
        // M4.3 返工1：`detail=full` 走的是**内存**报告路径（`buildUsageReport`），它读的是当前
        // 文件系统，无法与某个已冻结的 SQLite/`asOf` 对齐。冻结请求**不得**用 live 结果冒充 ⇒
        // 明确拒绝并登记该参数组合（卡片允许"提供同一冻结数据"或"明确拒绝"二选一）。
        // 未知 snapshot 的 410 校验已在上面完成，这里只处理"与冻结组合"。
        if (snapshotCoupled) {
          sendJson(response, 400, {
            code: "SNAPSHOT_FULL_DETAIL_UNSUPPORTED",
            error:
              "detail=full cannot be combined with snapshot= or freeze=1: the full report is built from in-memory sources and cannot be bound to a frozen snapshot.",
          });
          return;
        }
        const queryContext = routes.queryContext?.();
        const payload = await runQueryContext(queryContext, async () => {
          if (!isFullDetailHeapAvailable()) {
            await loadUsageStore();
            const summary = await usageStore.summarize({ ...filters, now: readTime() });
            sendJson(response, 413, {
              code: "FULL_DETAIL_UNAVAILABLE",
              error:
                "Full detail report is disabled in low-memory gateway mode. Restart with waifu-usage gateway --memory-mb 512.",
              quota: summary.quota,
            });
            return null;
          }

          const indexedStatus = await loadUsageStore({ check });
          const currentUsageOptions = await usageOptions();
          if (currentUsageOptions.liteActive && !importContext) {
            const asOf = readTime();
            const dashboard = await usageStore.dashboard({ ...filters, now: asOf }, { includeDetails: true });
            const report = await usageStore.publishedUsageReport();
            return {
              fingerprint: clientFingerprint(indexedStatus.fingerprint, queryContext?.version),
              usageVersion: null,
              checkedAt: indexedStatus.checkedAt,
              metadata: { ...dashboard.metadata, imports: await listImportEntries() },
              report: toPublicUsageReport(
                withoutExcludedHomes(
                  { ...report, generatedAt: dashboard.metadata.generatedAt, warnings: dashboard.metadata.warnings },
                  filters.excludeHomes,
                ),
              ),
              summary: dashboard.summary,
              quota: dashboard.summary.quota,
              periodComparison: dashboard.periodComparison,
            };
          }
          const hasAntigravity = currentUsageOptions.confirmedSources?.some((source) => source.kind === "antigravity");
          const status = hasAntigravity ? indexedStatus : await buildUsageFingerprint(currentUsageOptions);
          const missingSources = indexedStatus.missingSources ?? [];
          let usePublishedHistory =
            hasAntigravity ||
            missingSources.length > 0 ||
            currentUsageOptions.confirmedSources?.some((source) => source.kind === "omp") ||
            indexedStatus.acquisition?.homes?.some((source) => source.kind === "omp");
          if (!usePublishedHistory) {
            const archives = await usageStore.historyArchives();
            usePublishedHistory = (archives.authority?.segmentIds?.length ?? 0) > 0;
          }
          const fullReport = await buildUsageReport({
            ...currentUsageOptions,
            quotaSourceEvidenceSnapshot: usageStore.quotaSourceEvidenceSnapshot,
            skipOmpRead: usePublishedHistory,
            skipAntigravityRead: hasAntigravity,
            sessionMetadataOnly: usePublishedHistory,
          });
          if (usePublishedHistory) {
            const indexedWarnings = (usageStore.warnings || []).filter(
              (warning) => hasAntigravity || warning.startsWith("Oh My Pi:"),
            );
            fullReport.warnings = [...new Set([...fullReport.warnings, ...indexedWarnings])];
            const publishedReport = await usageStore.publishedUsageReport();
            fullReport.events = publishedReport.events;
            fullReport.rateLimitObservations = publishedReport.rateLimitObservations;
            const sessions = new Map(
              fullReport.sessions.map((session) => [JSON.stringify([session.homeId, session.id]), session]),
            );
            fullReport.sessions = publishedReport.sessions.map((session) => ({
              ...sessions.get(JSON.stringify([session.homeId, session.id])),
              ...session,
            }));
            const homes = new Map(fullReport.homes.map((home) => [home.id, home]));
            for (const home of publishedReport.homes) homes.set(home.id, { ...homes.get(home.id), ...home });
            fullReport.homes = [...homes.values()];
          }
          const report = withoutExcludedHomes(fullReport, filters.excludeHomes);
          const asOf = new Date();
          const quota = selectQuotaWindows(fullReport.rateLimitObservations || [], asOf);
          Object.assign(filters, { now: asOf, quota, ...routes.queryFilters?.(queryContext) });
          const summary = summarizeUsage(report, filters);
          const calendar = calendarContext();
          Object.assign(summary.range, { timeZone: calendar.timeZone });
          return {
            fingerprint: clientFingerprint(status.fingerprint, queryContext?.version),
            usageVersion: null,
            checkedAt: status.checkedAt,
            metadata: {
              calendarContext: calendar,
              generatedAt: fullReport.generatedAt,
              eventCount: fullReport.events.length,
              sessionCount: fullReport.sessions.length,
              homeCount: fullReport.homes.length,
              homes: fullReport.homes,
              imports: await listImportEntries(),
              warnings: fullReport.warnings,
            },
            report: { ...toPublicUsageReport(report), ...routes.responseFields?.(queryContext) },
            ...routes.responseFields?.(queryContext),
            summary,
            quota: summary.quota,
            periodComparison: summarizePeriodComparison(report.events, {
              now: asOf,
              calendarZone: filters.calendarZone,
              ...routes.queryFilters?.(queryContext),
            }),
          };
        });
        if (payload) {
          const full = {
            ...payload,
            ...(await routes.summaryFields?.(payload.summary, filters)),
          };
          if (routes.sendFullDetail && request.method === "GET") await routes.sendFullDetail(response, full);
          else sendDashboard(full);
        }
        return;
      }

      // 拒绝全文组合后再分配名额，避免失败请求创建不可用快照并淘汰旧快照。
      if (!frozen && requestedFreeze) {
        frozen = await createSnapshot({
          check,
          isDisconnected: sampleOptions ? () => response.destroyed : undefined,
        });
        if (!frozen) return;
        createdSnapshot = frozen;
      }

      // 默认聚合入口与 `/api/summary` 共用同一套冻结选择：冻结时 summary、metadata、quota、
      // periodComparison 与 `asOf` **全部**绑定该冻结 store。
      // A previous acquisition may already have finished observing sources
      // before this explicit check arrives. Join the next bounded check in
      // that case. Cached and immutable reads keep the original contract.
      if (check && !frozen && context.syncPromise) await context.syncPromise;
      const usage = frozen?.status || (await loadUsageStore({ check }));
      const store = frozen?.store || usageStore;
      const asOf = frozen?.asOf || readTime();
      const queryContext = routes.queryContext?.(frozen);
      Object.assign(filters, { now: asOf, ...routes.queryFilters?.(queryContext) });
      if (frozen)
        filters.calendarContext = frozen.calendarContext || frozen.metadata.calendarContext || filters.calendarContext;
      if (!frozen) {
        let result;
        let source;
        let resultSource;
        let matchingRoutingFingerprint;
        let cached;
        let captured = false;
        let readAttempts = 0;
        // The ordinary cache can advance the summary clock, but the samples belong to this exact asOf.
        const key = sampleOptions ? null : summaryCacheKey(filters, includeDetails, queryContext);
        do {
          if (readAttempts) await loadUsageStore({ check: false });
          const acquiredStatus = usageStore.status;
          let afterRead = null;
          source = !importContext ? context.publishedSource : null;
          if (source && !context.syncPromise) {
            const previousSource = source;
            source = publishedSummarySource(source, { ...source, publication: await summaryCache.readPublication() });
            if (context.publishedSource === previousSource) context.publishedSource = source;
          }
          result = !sampleOptions && source ? await summaryCache.get(key, source, asOf) : null;
          cached = Boolean(result);
          if (cached) await usageStore.releaseHistoryVerification();
          resultSource = cached ? source : null;
          captured = false;
          response.setHeader("x-summary-cache", result ? "hit" : "miss");
          if (!result) {
            if (sampleOptions && response.destroyed) {
              await usageStore.releaseHistoryVerification();
              return;
            }
            result = await runQueryContext(queryContext, () => usageStore.dashboard(filters, dashboardOptions));
            if (source && result.status?.fingerprint === source.fingerprint) {
              const currentOptions = await usageOptions();
              const readOptions = {
                ...currentOptions,
                importStoreFile: sourceImports.file,
              };
              afterRead = source.acquisition
                ? await summaryCache.readCertifiedSourceState(readOptions, {
                    ...source,
                    acquisition: source.acquisition,
                  })
                : await summaryCache.readSourceState(readOptions);
              if (
                result.completion &&
                result.completion === source.completion &&
                afterRead?.auxiliary === source.auxiliary
              ) {
                // A completed read remains valid when later raw input or a newer sync arrives.
                resultSource = source;
                captured = true;
                if (watch && !context.syncPromise && afterRead.fingerprint !== usageStore.status?.fingerprint)
                  watch.afterSync(true);
              }
              if (
                !context.syncPromise &&
                afterRead?.publication &&
                afterRead.routingFingerprint === source.routingFingerprint &&
                afterRead.fingerprint === result.status.fingerprint &&
                (afterRead.publication.signature === context.synchronizedSource?.publication?.signature ||
                  (await usageStore.validateAcquisition(result.status.fingerprint)))
              ) {
                context.synchronizedSource = afterRead;
                // Background bookkeeping can change cache inputs without changing the captured query.
                if (usageStore.status === acquiredStatus) resultSource = afterRead;
              }
              // A status object can be republished while the captured routing and publication stay unchanged.
              if (
                afterRead?.publication &&
                afterRead.routingFingerprint === source.routingFingerprint &&
                afterRead.publication.signature === source.publication?.signature
              )
                resultSource = source;
              if (
                !sampleOptions &&
                !context.syncPromise &&
                afterRead?.inputs === source.inputs &&
                afterRead.publication?.signature === source.publication?.signature
              ) {
                try {
                  await summaryCache.publish(key, result, usageStore.stateSnapshot(), source, asOf);
                } catch {
                  // A cache write failure must not discard a completed fresh result.
                }
              }
            }
          }
          // Derived writes change cache signatures without changing the response's routing identity.
          matchingRoutingFingerprint =
            !captured &&
            source?.signature !== context.publishedSource?.signature &&
            !context.syncPromise &&
            !watch?.pendingAfterPublication &&
            !watch?.pending &&
            afterRead?.publication &&
            !afterRead.publication.pending &&
            afterRead.fingerprint === result.status?.fingerprint &&
            sameRoutedSource(afterRead, source) &&
            sameRoutedSource(afterRead, context.publishedSource) &&
            (!routes.sameQueryContext ||
              routes.sameQueryContext(routes.resultContext?.(result, queryContext), queryContext))
              ? afterRead.routingFingerprint
              : null;
          // A captured cache hit is coherent; a miss must not chase an endless stream of commits.
        } while (
          !cached &&
          !captured &&
          !matchingRoutingFingerprint &&
          ++readAttempts < 2 &&
          (context.syncPromise || source?.signature !== context.publishedSource?.signature)
        );
        if (
          !cached &&
          !captured &&
          (context.syncPromise ||
            source?.signature !== context.publishedSource?.signature ||
            source?.fingerprint !== result.status?.fingerprint)
        ) {
          // An uncertain publication cannot supply a version or authorize a cache write.
          source = null;
        }
        const responseContext = routes.resultContext?.(result, queryContext);
        const published = result.status || usage;
        if (context.importTask?.status === "ready" && context.importTask.sourceVersion === usage.sourceVersion) {
          context.importTask.status = "published";
          context.importTask.finishedAt = Date.now();
        }
        const version = usageVersion(
          published.fingerprint,
          source && (!routes.sameQueryContext || routes.sameQueryContext(responseContext, queryContext))
            ? resultSource
            : null,
          responseContext,
          asOf,
          result.summary.range.timeZone,
        );
        const updatePending = watch?.pendingAfterPublication || Boolean(context.syncPromise);
        sendDashboard({
          sourceVersion: usage.sourceVersion,
          fingerprint: clientFingerprint(
            source?.routingFingerprint || matchingRoutingFingerprint || published.fingerprint,
            responseContext?.version,
            asOf,
            result.summary.range.timeZone,
          ),
          usageVersion: version,
          // Pending input can follow a completed read. Only the executor receipt
          // ties these samples and the dashboard to the same committed generation.
          ...(sampleOptions && captured && version && updatePending && result.summary.trendHistory
            ? { trendHistoryVersion: version }
            : {}),
          checkedAt: source?.checkedAt || published.checkedAt,
          updatePending,
          snapshotId: requestedSnapshotId || null,
          metadata: { ...result.metadata, imports: await listImportEntries() },
          ...routes.responseFields?.(responseContext),
          summary: result.summary,
          ...(await routes.summaryFields?.(result.summary, filters)),
          quota: result.summary.quota,
          periodComparison: result.periodComparison,
        });
        return;
      }
      if (sampleOptions && response.destroyed) return;
      const { summary, periodComparison } = await store.runWithActivity(activityContext.getStore() || {}, () =>
        store.dashboard(filters, dashboardOptions),
      );
      const payload = {
        fingerprint: clientFingerprint(
          frozen.fingerprintSource || usage.fingerprint,
          queryContext?.version,
          asOf,
          summary.range.timeZone,
        ),
        usageVersion: null,
        checkedAt: usage.checkedAt,
        snapshotId: frozen.id || requestedSnapshotId || null,
        metadata: frozen.metadata,
        ...routes.responseFields?.(queryContext),
        summary,
        ...(await routes.summaryFields?.(summary, filters)),
        quota: summary.quota,
        periodComparison,
      };
      if (response.destroyed) return;
      if (context.serverClosed) {
        await discardCreatedSnapshot();
        if (!response.destroyed) sendJson(response, 503, { error: "Server is closing" });
        return;
      }
      sendDashboard(payload);
      if (createdSnapshot) {
        snapshots.set(createdSnapshot.id, createdSnapshot);
        createdSnapshot = null;
        // Commit the replacement before waiting for the evicted snapshot's admitted readers.
        if (snapshots.size > 8) {
          const oldestId = snapshots.keys().next().value;
          const oldest = snapshots.get(oldestId);
          snapshots.delete(oldestId);
          const retirement = snapshotDirectoryPromise
            .then((directory) => removeSnapshotArtifacts(oldest, directory))
            .catch(() => {})
            .finally(() => snapshotRetirements.delete(retirement));
          snapshotRetirements.add(retirement);
        }
      }
      return;
    } catch (error) {
      if (error.code === "SOURCE_UPDATE_PENDING") openingDashboard?.waitForSourceRetry();
      throw error;
    } finally {
      if (createdSnapshot) await discardCreatedSnapshot();
    }
  }
  function closeSnapshots() {
    const closingSnapshots = Promise.all([...snapshots.values()].map((snapshot) => snapshot.store.close()));
    snapshots.clear();
    const snapshotDirectoryCleanup = snapshotDirectoryPromise
      ? snapshotDirectoryPromise
          .then(async (directory) => {
            await Promise.all([closingSnapshots, ...snapshotRetirements]);
            await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
          })
          .catch(() => {})
      : Promise.resolve();
    return snapshotDirectoryCleanup;
  }
  return { handleRequest, closeIndex: () => indexedDashboard.close(), closeSnapshots };
}
