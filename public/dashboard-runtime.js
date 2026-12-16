import {
  createDashboardActivity,
  dashboardQueryParams,
  formatAutoRefreshTimestamp,
  selectedRangeLabel,
} from "./dashboard-activity.js";
import { getLocale, localizeText, localizeServerError } from "./locale.js";

export { formatAutoRefreshTimestamp };

export function createDashboardRuntime(context, hooks = {}) {
  const { state } = context;
  const document = context.document ?? globalThis.document;
  const window = context.window ?? globalThis.window;
  const fetch = context.fetch ?? globalThis.fetch.bind(globalThis);
  const storage = context.storage ?? globalThis.localStorage;
  const clockNow = context.now ?? (() => Date.now());
  const AUTO_REFRESH_INTERVAL_MS = context.intervalMs ?? 60_000;
  const INDEX_REFRESH_INTERVAL_MS = 15_000;
  const MANUAL_REFRESH_TIMEOUT_MS = 300_000;
  const TREND_RETRY_DELAYS_MS = [1000, 2000, 4000];
  const TREND_READ_TIMEOUT_MS = 30_000;
  const AUTO_REFRESH_STORAGE_KEY = context.storageKey ?? "codexUsageAutoRefresh";
  const requestUsage = (...args) => (context.loadUsage ?? loadUsage)(...args);
  const requestCheck = (...args) => (context.checkForUpdates ?? checkForUpdates)(...args);
  const buildUsageQuery = (...args) => (context.usageQuery ?? usageQuery)(...args);
  let disposed = false;
  let manualRefresh = null;
  let currentUsageTask = null;
  let runtimeBackground = null;
  let runtimeBackgroundTimer = null;

  const activityView = createDashboardActivity(context, {
    onRefreshBusy: hooks.onRefreshBusy,
    bindStream: hooks.bindStream,
    focusTarget: "#autoRefreshToggle",
    showShared: () => state.autoRefreshEnabled,
    visibleTasks,
    onTaskFinished(task) {
      if (currentUsageTask === task) currentUsageTask = null;
    },
    statusMessage(task) {
      if (state.provisional && (task?.id === "background-sync" || task?.phase === "source-pending"))
        return "已显示索引数据，正在同步…";
      if (!task && !state.autoRefreshEnabled) return "自动刷新已暂停";
    },
  });
  const {
    setAutoRefreshErrorDetails,
    setAutoRefreshStatus,
    beginRuntimeTask,
    updateRuntimeTask,
    finishRuntimeTask,
    runtimeNotice,
    runtimeRequestHeaders,
    writeRuntimeStatus,
    runtimeCandidates,
    renderRuntimeStatus,
    receiveRuntimeSnapshot,
    renderRelativeCheckTime,
    commitSuccessfulCheck,
    afterUsagePaint,
  } = activityView;

  function visibleTasks(candidates) {
    const background = candidates.filter((task) => task.background && state.autoRefreshEnabled);
    const tasks = candidates.filter((task) => !task.background);
    if (runtimeBackgroundTimer !== null) window.clearTimeout(runtimeBackgroundTimer);
    runtimeBackgroundTimer = null;
    if (background.length) {
      runtimeBackground ||= { since: clockNow(), phase: "checking" };
      if (background.some((task) => !["checking", "queued"].includes(task.phase))) runtimeBackground.phase = "syncing";
      // A known new dashboard version is work for this page; watcher probes may be no-ops.
      const remaining = background.some((task) => !task.shared && task.kind === "statistics")
        ? 0
        : 1000 - (clockNow() - runtimeBackground.since);
      if (remaining > 0) {
        runtimeBackgroundTimer = window.setTimeout(() => {
          runtimeBackgroundTimer = null;
          renderRuntimeStatus();
        }, remaining);
      } else {
        tasks.push({ id: "background-sync", kind: "sync", phase: runtimeBackground.phase, priority: 2, sequence: 0 });
      }
    } else {
      runtimeBackground = null;
    }
    return tasks;
  }

  function readAutoRefreshPreference() {
    try {
      return storage.getItem(AUTO_REFRESH_STORAGE_KEY) !== "off";
    } catch {
      return true;
    }
  }

  function persistAutoRefreshPreference(enabled) {
    try {
      storage.setItem(AUTO_REFRESH_STORAGE_KEY, enabled ? "on" : "off");
    } catch {
      // The current page still honors the choice when storage is unavailable.
    }
  }

  function renderAutoRefreshControls() {
    const button = document.querySelector("#autoRefreshToggle");
    if (button) {
      button.textContent = localizeText("自动刷新", getLocale());
      button.setAttribute("aria-pressed", String(state.autoRefreshEnabled));
      button.classList.toggle("is-paused", !state.autoRefreshEnabled);
      button.title = localizeText("切换自动刷新", getLocale());
    }
    renderRelativeCheckTime();
    renderRuntimeStatus();
  }

  function setAutoRefreshEnabled(enabled, { persist = true, checkNow = true } = {}) {
    cancelManualRefresh();
    state.autoRefreshEnabled = Boolean(enabled);
    state.autoRefreshRunId += 1;
    state.autoRefreshCheckInFlight = false;
    state.usageLoadId += 1;
    cancelTrendHistoryRead();
    if (persist) persistAutoRefreshPreference(state.autoRefreshEnabled);
    if (state.autoRefreshEnabled) {
      state.snapshotId = null;
      setSnapshotPending(false);
      startAutoRefresh();
      if (checkNow) void requestUsage();
    } else {
      stopAutoRefresh();
      startUsageEventsStream();
      void requestUsage({ skipCheck: true, freeze: true });
    }
    renderAutoRefreshControls();
  }

  function initializeAutoRefresh() {
    if (disposed) return;
    state.autoRefreshEnabled = readAutoRefreshPreference();
    if (!state.relativeTimeTimer)
      state.relativeTimeTimer = window.setInterval(renderRelativeCheckTime, AUTO_REFRESH_INTERVAL_MS);
    startUsageEventsStream();
    renderAutoRefreshControls();
  }

  function usageQuery({
    skipCheck = false,
    freeze = false,
    allowIndexed = false,
    refreshIndexed = false,
    includeTrendHistory = false,
    selection = state,
    snapshotId = state.snapshotId,
  } = {}) {
    const params = dashboardQueryParams(state, selection);
    if (skipCheck) {
      params.set("skipCheck", "1");
    }
    if (freeze) {
      params.set("freeze", "1");
    } else if (!state.autoRefreshEnabled && snapshotId) {
      params.set("snapshot", snapshotId);
    } else if (allowIndexed && state.autoRefreshEnabled && !snapshotId) {
      params.set("allowIndexed", "1");
      if (refreshIndexed) params.set("refreshIndexed", "1");
    }
    if (includeTrendHistory && trendHistoryOpen && trendSelection(selection) && !params.has("allowIndexed")) {
      params.set("trendHistory", "1");
    }
    return `?${params.toString()}`;
  }

  let activeUsageLoadId = null;
  let activeUsageLoadDone = Promise.resolve();
  let completeUsageLoad = () => {};
  let appliedUsageVersion = null;
  let appliedUsageScope = null;
  let displayedRangeLabel = null;
  let displayedIndex = null;
  let usageSyncPending = null;
  let usageReconnectPending = null;
  let cancelUsageRetry = null;
  let joinableUsageLoad = null;
  const trendHistoryEnabled = document?.documentElement?.dataset?.edition === "waifu";
  let trendHistoryOpen = false;
  let trendHistoryRead = null;
  let trendHistoryTimer = null;
  let trendStatus = "idle";
  let trendStatusSelection = "";
  let trendDisplayedSelection = "";
  let trendReadySummary = null;
  let lastTrendState = { status: "idle", scopeKey: "" };

  function trendSelection(selection = state) {
    if (disposed || !trendHistoryEnabled || selection.preset !== "today") return "";
    return JSON.stringify([selection.bucket, state.autoRefreshEnabled, state.snapshotId, state.excludedHomes]);
  }

  function getTrendHistoryState() {
    const selection = trendSelection();
    const range = state.summary?.range?.preset === "today" ? state.summary.range : null;
    const scopeKey = selection
      ? JSON.stringify([state.bucket, state.excludedHomes, range?.start, range?.timeZone])
      : "";
    const status =
      trendHistoryOpen &&
      selection &&
      trendStatusSelection === selection &&
      (trendStatus !== "ready" || (!state.provisional && trendReadySummary === state.summary))
        ? trendStatus
        : "idle";
    return { status, scopeKey };
  }

  function notifyTrendHistory() {
    const previous = lastTrendState;
    lastTrendState = getTrendHistoryState();
    if (
      (trendHistoryOpen || previous.status !== "idle") &&
      (previous.status !== lastTrendState.status || previous.scopeKey !== lastTrendState.scopeKey)
    )
      hooks.onTrendHistoryChange?.();
  }

  function setTrendStatus(status) {
    trendStatus = status;
    trendStatusSelection = trendSelection();
  }

  function capturedLiveHistory(data) {
    return (
      !data?.snapshotId &&
      typeof data?.usageVersion === "string" &&
      Boolean(data.usageVersion) &&
      data.trendHistoryVersion === data.usageVersion
    );
  }

  function trendNeedsConfirmation(data) {
    // A live sample can also lose its version during a concurrent publication.
    // Frozen and read-only dashboards intentionally have no live version.
    return (
      (data?.updatePending === true && !capturedLiveHistory(data)) ||
      data?.code === "SOURCE_UPDATE_PENDING" ||
      (data?.usageVersion === null &&
        "sourceVersion" in data &&
        !data.snapshotId &&
        Boolean(data.summary?.trendHistory))
    );
  }

  function confirmedTrendHistory(data, { freeze, snapshotId }) {
    const history = data?.summary?.trendHistory;
    const range = data?.summary?.range;
    if (
      data?.provisional ||
      (data?.updatePending && (freeze || snapshotId || !capturedLiveHistory(data))) ||
      range?.preset !== "today" ||
      !range.asOf ||
      history?.asOf !== range.asOf ||
      !history.timeZone ||
      (range.timeZone && history.timeZone !== range.timeZone) ||
      !Array.isArray(history.days)
    )
      return false;
    if (snapshotId) return data.snapshotId === snapshotId;
    if (freeze) return typeof data.snapshotId === "string" && Boolean(data.snapshotId);
    return (
      !data.snapshotId &&
      ((typeof data.usageVersion === "string" && Boolean(data.usageVersion)) ||
        (data.usageVersion === null && !("sourceVersion" in data) && data.updatePending === false))
    );
  }

  function cancelTrendHistoryRead() {
    if (trendHistoryTimer !== null) window.clearTimeout(trendHistoryTimer);
    trendHistoryTimer = null;
    trendHistoryRead?.abort();
    trendHistoryRead = null;
  }

  function failTrendHistory() {
    setTrendStatus("error");
    notifyTrendHistory();
  }

  // A concurrent sync can finish without changing the version. In that case
  // there is no usage-synced event to wake the open dialog.
  function retryPendingHistory(attempt = 0) {
    if (
      activeUsageLoadId !== null ||
      trendHistoryRead ||
      trendHistoryTimer !== null ||
      getTrendHistoryState().status !== "loading"
    )
      return;
    if (attempt >= TREND_RETRY_DELAYS_MS.length) return failTrendHistory();
    const selection = trendSelection();
    const loadId = state.usageLoadId;
    trendHistoryTimer = window.setTimeout(() => {
      trendHistoryTimer = null;
      if (loadId === state.usageLoadId && selection === trendSelection()) void readTrendHistory(attempt + 1);
    }, TREND_RETRY_DELAYS_MS[attempt]);
  }

  async function readTrendHistory(attempt = 0) {
    const selection = trendSelection();
    if (
      !trendHistoryOpen ||
      !selection ||
      trendHistoryRead ||
      activeUsageLoadId === state.usageLoadId ||
      ["ready", "error"].includes(getTrendHistoryState().status)
    )
      return;
    if (state.provisional || state.snapshotPending || trendDisplayedSelection !== selection || !state.summary)
      return failTrendHistory();
    // A normal refresh notification may have beaten the scheduled retry.
    cancelTrendHistoryRead();
    const loadId = state.usageLoadId;
    const snapshotId = state.snapshotId;
    const controller = new AbortController();
    trendHistoryRead = controller;
    const stillCurrent = () =>
      trendHistoryRead === controller && loadId === state.usageLoadId && selection === trendSelection();
    trendHistoryTimer = window.setTimeout(() => {
      if (!stillCurrent()) return;
      cancelTrendHistoryRead();
      failTrendHistory();
    }, TREND_READ_TIMEOUT_MS);
    let pending = false;
    setTrendStatus("loading");
    notifyTrendHistory();
    try {
      const response = await fetch(
        `/api/usage${buildUsageQuery({ skipCheck: attempt === 0, includeTrendHistory: true })}`,
        {
          signal: controller.signal,
        },
      );
      if (!stillCurrent()) return;
      if (response.status === 410 && snapshotId) {
        state.snapshotId = null;
        void requestUsage({ skipCheck: true, freeze: true, preserveView: true });
        return;
      }
      const data = await response.json().catch(() => null);
      if (!stillCurrent()) return;
      if (!snapshotId && trendNeedsConfirmation(data)) {
        pending = true;
        return;
      }
      if (!response.ok || !data?.metadata || !confirmedTrendHistory(data, { freeze: false, snapshotId })) {
        setTrendStatus("error");
        return;
      }
      applyUsageData(data, { selection, includeTrendHistory: true, snapshotId, freeze: false });
      appliedUsageVersion = data.usageVersion || null;
      appliedUsageScope = buildUsageQuery();
      if (!data.updatePending) {
        if (currentUsageTask?.phase === "source-pending") finishRuntimeTask(currentUsageTask);
        if (attempt > 0) commitSuccessfulCheck(data.checkedAt);
      }
      context.reconcileQuotaSourceSelection();
      context.updateRangeControls();
      context.render();
    } catch {
      if (stillCurrent()) setTrendStatus("error");
    } finally {
      if (trendHistoryRead === controller) {
        trendHistoryRead = null;
        window.clearTimeout(trendHistoryTimer);
        trendHistoryTimer = null;
        if (pending) retryPendingHistory(attempt);
        notifyTrendHistory();
      }
    }
  }

  function setTrendHistoryOpen(open) {
    if (disposed || !trendHistoryEnabled || trendHistoryOpen === Boolean(open)) return;
    trendHistoryOpen = Boolean(open);
    if (!trendHistoryOpen) {
      cancelTrendHistoryRead();
      setTrendStatus("idle");
    } else {
      const reuseFrozen =
        !state.autoRefreshEnabled &&
        state.snapshotId &&
        trendReadySummary &&
        trendDisplayedSelection === trendSelection() &&
        trendReadySummary === state.summary;
      setTrendStatus(reuseFrozen ? "ready" : "loading");
    }
    notifyTrendHistory();
    if (trendHistoryOpen) return readTrendHistory();
  }

  function retryTrendHistory() {
    if (getTrendHistoryState().status !== "error") return;
    setTrendStatus("loading");
    notifyTrendHistory();
    if (state.provisional || trendDisplayedSelection !== trendSelection() || !state.summary)
      return requestUsage({ preserveView: true });
    return readTrendHistory();
  }

  function finishManualRefresh(refresh, error = null) {
    if (!refresh || manualRefresh !== refresh) return;
    manualRefresh = null;
    window.clearTimeout(refresh.timer);
    finishRuntimeTask(refresh.task, error);
    refresh.resolve();
  }

  function cancelManualRefresh(error = null) {
    const refresh = manualRefresh;
    if (!refresh) return;
    refresh.controller?.abort();
    if (refresh.loadId !== null && activeUsageLoadId === refresh.loadId) cancelUsageRetry?.();
    finishManualRefresh(refresh, error);
  }

  function startManualRefresh() {
    void requestUsage({ manual: manualRefresh, freeze: !state.autoRefreshEnabled, preserveView: true });
  }

  function requestManualRefresh() {
    if (disposed || manualRefresh) return;
    const joined =
      joinableUsageLoad?.id === state.usageLoadId && joinableUsageLoad.scope === buildUsageQuery()
        ? joinableUsageLoad
        : null;
    const task = joined?.task ?? beginRuntimeTask("statistics", { user: true, phase: "queued" });
    const { promise, resolve } = Promise.withResolvers();
    const refresh = { task, resolve, loadId: joined?.id ?? null, controller: joined?.controller };
    manualRefresh = refresh;
    refresh.timer = window.setTimeout(() => {
      if (manualRefresh !== refresh) return;
      const ownsLoad = refresh.loadId === state.usageLoadId;
      if (ownsLoad) state.usageLoadId += 1;
      cancelManualRefresh(new Error(localizeText("刷新超时，请重试。")));
      if (ownsLoad) finishUsageLoad(refresh.loadId, { failed: true });
    }, MANUAL_REFRESH_TIMEOUT_MS);
    // A status request can finish after a joined read without a change of load ID.
    state.autoRefreshRunId += 1;
    state.autoRefreshCheckInFlight = false;
    usageReconnectPending = null;
    if (usageSyncPending) usageSyncPending.confirmation = null;
    if (joined) {
      task.user = true;
      task.priority = 0;
      activityView.resetDisplay();
      renderRuntimeStatus();
    } else if (activeUsageLoadId === state.usageLoadId) {
      cancelUsageRetry?.();
    } else {
      startManualRefresh();
    }
    return promise;
  }

  function reloadSyncedUsage(version = null, { skipCheck = true, confirmation = null } = {}) {
    if (disposed || !state.autoRefreshEnabled || state.snapshotId) return;
    version = typeof version === "string" && version ? version : null;
    if (activeUsageLoadId === state.usageLoadId) {
      usageSyncPending = {
        version: usageSyncPending?.version === null ? null : version,
        skipCheck: skipCheck && (usageSyncPending?.skipCheck ?? true),
        confirmation: confirmation || usageSyncPending?.confirmation || null,
      };
      return activeUsageLoadDone;
    }
    if (version && version === appliedUsageVersion && appliedUsageScope === buildUsageQuery()) {
      if (currentUsageTask?.phase === "source-pending") finishRuntimeTask(currentUsageTask);
      if (confirmation && !currentUsageTask) commitSuccessfulCheck(confirmation.checkedAt);
      void readTrendHistory();
      return;
    }
    void requestUsage({ skipCheck, preserveView: true, confirmation });
    return activeUsageLoadDone;
  }

  function setSnapshotPending(pending) {
    if (state.snapshotPending === pending) return;
    state.snapshotPending = pending;
    context.updateRangeControls();
  }

  function finishUsageLoad(loadId, { failed = false } = {}) {
    if (activeUsageLoadId !== loadId) return;
    activeUsageLoadId = null;
    setSnapshotPending(false);
    if (joinableUsageLoad?.id === loadId) joinableUsageLoad = null;
    const complete = completeUsageLoad;
    if (manualRefresh?.loadId === null && loadId === state.usageLoadId) {
      startManualRefresh();
      complete(activeUsageLoadDone);
      return;
    }
    const pending = usageSyncPending;
    usageSyncPending = null;
    complete(pending ? reloadSyncedUsage(pending.version, pending) : undefined);
    if (failed && activeUsageLoadId === null && !trendHistoryRead && getTrendHistoryState().status === "loading")
      failTrendHistory();
  }

  function applyUsageData(data, trendAttempt = null) {
    const historyPending = trendNeedsConfirmation(data);
    const hasTrendHistory =
      trendAttempt?.includeTrendHistory &&
      trendAttempt.selection === trendSelection() &&
      confirmedTrendHistory(data, trendAttempt);
    if (!hasTrendHistory && data.summary?.trendHistory) delete data.summary.trendHistory;
    state.metadata = data.metadata;
    state.summary = data.summary;
    if (state.provisional && !data.provisional) activityView.resetDisplay();
    state.provisional = data.provisional === true;
    hooks.onUsage?.(data);
    state.emptySummaryMessage = null;
    state.emptySummaryRange = null;
    state.quotaSnapshot = data.summary?.quota || data.quota || null;
    context.clearQuotaNotice();
    state.periodComparison = data.periodComparison || null;
    state.fingerprint = state.provisional ? "" : data.fingerprint || "";
    state.snapshotId = data.snapshotId || null;
    trendDisplayedSelection = trendSelection();
    trendReadySummary = hasTrendHistory ? state.summary : null;
    if (trendHistoryOpen && trendDisplayedSelection) {
      setTrendStatus(
        hasTrendHistory ? "ready" : trendAttempt && !state.provisional && !historyPending ? "error" : "loading",
      );
    }
    if (state.snapshotId) setSnapshotPending(false);
    return historyPending;
  }

  async function refreshPendingIndex(loadId, scope, task) {
    const index = displayedIndex;
    if (!index || index.scope !== scope || index.reading || clockNow() - index.lastRead < INDEX_REFRESH_INTERVAL_MS)
      return;
    index.lastRead = clockNow();
    index.reading = true;
    try {
      const response = await fetch(`/api/usage${buildUsageQuery({ allowIndexed: true, refreshIndexed: true })}`, {
        headers: runtimeRequestHeaders(task),
      });
      if (response.status !== 200) return;
      const data = await response.json();
      if (
        loadId !== state.usageLoadId ||
        activeUsageLoadId !== loadId ||
        index !== displayedIndex ||
        data?.provisional !== true
      )
        return;
      applyUsageData(data);
      context.updateRangeControls();
      context.render();
      notifyTrendHistory();
    } catch {
      // The authoritative read owns failures, backoff and completion.
    } finally {
      index.reading = false;
    }
  }

  async function loadUsage({
    allowIndexed = false,
    skipCheck = false,
    freeze = false,
    live = false,
    requiredSourceVersion = null,
    preserveView = false,
    background = false,
    activity = null,
    confirmation = null,
    confirmSync = preserveView,
    manual = null,
  } = {}) {
    if (disposed) return;
    if (manual !== manualRefresh) cancelManualRefresh();
    const previousTask = currentUsageTask;
    const task =
      manual?.task ||
      activity ||
      beginRuntimeTask("statistics", {
        user: !background && !preserveView && Boolean(state.metadata),
        phase: state.metadata ? "statistics" : "loading",
      });
    currentUsageTask = task;
    if (previousTask !== task) finishRuntimeTask(previousTask);
    let waiting = false;
    let taskError = null;
    const initializeTime = !state.lastSuccessfulCheck;
    const checkSources = !skipCheck && state.autoRefreshEnabled && !freeze && !state.snapshotId;
    hooks.onLoadStart?.({ preserveView });
    cancelUsageRetry?.();
    const loadId = ++state.usageLoadId;
    activeUsageLoadId = loadId;
    cancelTrendHistoryRead();
    if (trendHistoryOpen && trendSelection() && getTrendHistoryState().status !== "ready") setTrendStatus("loading");
    notifyTrendHistory();
    setSnapshotPending(!live && !state.autoRefreshEnabled && !state.snapshotId);
    joinableUsageLoad = null;
    // Completion follows the rendered usage and any queued wake, independently of optional follow-up work.
    const previousComplete = completeUsageLoad;
    activeUsageLoadDone = new Promise((resolve) => {
      completeUsageLoad = resolve;
    });
    previousComplete(activeUsageLoadDone);
    let scope = buildUsageQuery();
    let requestedRangeLabel = selectedRangeLabel(state);
    const canJoin =
      state.autoRefreshEnabled && !freeze && !state.snapshotId && !allowIndexed && !activity && !requiredSourceVersion;
    const controller = manual || canJoin ? new AbortController() : null;
    if (manual) {
      manual.loadId = loadId;
      manual.controller = controller;
      updateRuntimeTask(task, "checking");
    }

    try {
      let data;
      let pendingAttempts = 0;
      let frozenId;
      let selection;
      let trendAttempt = null;
      let trendFailed = false;
      while (true) {
        if (canJoin && !skipCheck && !manual) joinableUsageLoad = { id: loadId, scope, task, controller };
        const requestFreeze = !live && !frozenId && (freeze || (!state.autoRefreshEnabled && !state.snapshotId));
        const trendScope = trendHistoryOpen && !allowIndexed ? trendSelection(selection) : "";
        const includeTrendHistory = Boolean(trendScope && !trendFailed);
        trendAttempt = trendScope
          ? {
              selection: trendScope,
              includeTrendHistory,
              freeze: requestFreeze,
              snapshotId: !requestFreeze && !state.autoRefreshEnabled ? frozenId || state.snapshotId : null,
            }
          : null;
        let response;
        try {
          response = await fetch(
            `/api/usage${buildUsageQuery({
              skipCheck,
              freeze: requestFreeze,
              allowIndexed,
              selection,
              snapshotId: frozenId,
              includeTrendHistory,
            })}`,
            { headers: runtimeRequestHeaders(task), ...(controller ? { signal: controller.signal } : {}) },
          );
          data = await response.json().catch(() => null);
        } catch (error) {
          if (!includeTrendHistory || controller?.signal.aborted || loadId !== state.usageLoadId) throw error;
          trendFailed = true;
          continue;
        }
        if (loadId !== state.usageLoadId) return;
        if (manualRefresh?.loadId === loadId) manual = manualRefresh;
        const sourcePending = response.status === 409 && data?.code === "SOURCE_UPDATE_PENDING";
        const snapshotExpired = response.status === 410 && data?.code === "SNAPSHOT_EXPIRED";
        if (
          includeTrendHistory &&
          (response.ok ? !data?.metadata || !data?.summary : !sourcePending && !snapshotExpired)
        ) {
          // The same regular refresh can still succeed if the optional query failed.
          trendFailed = true;
          continue;
        }
        let unconfirmed = false;
        if (manual && response.ok) {
          if (
            !data?.metadata ||
            typeof data.metadata !== "object" ||
            !data.summary ||
            typeof data.summary !== "object" ||
            (freeze &&
              (typeof data.snapshotId !== "string" ||
                !data.snapshotId ||
                (frozenId ? data.snapshotId !== frozenId : data.snapshotId === state.snapshotId)))
          )
            throw new Error(localizeText("看板尚未更新，请重试。"));
          // Read-only imports omit sourceVersion. Live reads use the publication version as proof.
          const imported = data.usageVersion === null && !("sourceVersion" in data) && data.updatePending === false;
          unconfirmed =
            data.provisional === true ||
            (!freeze && !imported && !(typeof data.usageVersion === "string" && data.usageVersion));
        }
        if (unconfirmed || sourcePending) {
          if (manualRefresh?.loadId === null) return;
          pendingAttempts++;
          const followWriter = manual || (state.autoRefreshEnabled && !activity && !requiredSourceVersion);
          if (!followWriter && pendingAttempts >= 30) throw new Error(localizeServerError(data, response.status));
          updateRuntimeTask(task, "source-pending");
          if (followWriter && !allowIndexed && !freeze && !state.snapshotId && state.provisional) {
            void refreshPendingIndex(loadId, scope, task);
          }
          skipCheck = false;
          await new Promise((resolve) => {
            const wake = () => {
              window.clearTimeout(timer);
              if (cancelUsageRetry === wake) cancelUsageRetry = null;
              resolve();
            };
            const timer = window.setTimeout(wake, followWriter ? Math.min(pendingAttempts, 5) * 1000 : 1000);
            cancelUsageRetry = wake;
          });
          if (loadId !== state.usageLoadId || manualRefresh?.loadId === null) return;
          continue;
        }
        if (!response.ok) {
          const error = new Error(localizeServerError(data, response.status));
          error.status = response.status;
          error.body = data;
          throw error;
        }
        if (manual) {
          const selected = selection ?? state;
          const next = {
            preset: selected.preset,
            bucket: selected.bucket,
            recentValue: selected.recentValue,
            quotaNotice: selected.quotaNotice,
          };
          context.reconcileQuotaSourceSelection(data.metadata, next);
          selection = next;
          if (next.preset !== selected.preset || next.recentValue !== selected.recentValue) {
            frozenId = data.snapshotId || undefined;
            skipCheck = true;
            continue;
          }
        }
        break;
      }
      if (joinableUsageLoad?.id === loadId) joinableUsageLoad = null;
      if (requiredSourceVersion && data.sourceVersion !== requiredSourceVersion)
        throw new Error(localizeText("看板尚未更新，请重试。"));
      if (loadId !== state.usageLoadId) return;
      if (manual) {
        window.clearTimeout(manual.timer);
        Object.assign(state, selection);
      }
      const historyPending = applyUsageData(data, trendAttempt);
      if (manual) {
        scope = buildUsageQuery();
        requestedRangeLabel = selectedRangeLabel(state);
      }
      displayedIndex = state.provisional ? { scope, lastRead: clockNow(), reading: false } : null;
      const previousPreset = state.preset;
      context.reconcileQuotaSourceSelection();
      if (!manual && previousPreset !== state.preset) {
        if (manualRefresh?.loadId === null) return;
        return requestUsage({
          skipCheck: true,
          live,
          requiredSourceVersion,
          background,
          activity,
          confirmation,
          confirmSync: confirmSync || checkSources,
        });
      }
      updateRuntimeTask(task, "dashboard");
      renderAutoRefreshControls();
      context.updateRangeControls();
      context.render();
      notifyTrendHistory();
      displayedRangeLabel = requestedRangeLabel;
      await afterUsagePaint(manual ? controller?.signal : undefined);
      if (loadId !== state.usageLoadId) return;
      appliedUsageVersion = typeof data.usageVersion === "string" && data.usageVersion ? data.usageVersion : null;
      appliedUsageScope = scope;
      waiting = state.provisional || data.updatePending === true;
      if (waiting) updateRuntimeTask(task, "source-pending");
      else if (manual || initializeTime || checkSources || confirmSync) {
        const confirmed =
          manual?.checkedAt ||
          (!manual && confirmation && confirmation.usageVersion === appliedUsageVersion
            ? confirmation.checkedAt
            : data.checkedAt);
        commitSuccessfulCheck(confirmed);
      }
      if (state.provisional && manualRefresh?.loadId !== null) {
        // The old index can paint before a long acquisition finishes, including when EventSource is unavailable.
        // Reuse the pending wake so an early SSE message and this confirmation share a single strict read.
        usageSyncPending = { version: null, skipCheck: false };
      }
      finishManualRefresh(manual);
      finishUsageLoad(loadId);
      if (historyPending && !state.provisional) retryPendingHistory();
      else if (!waiting) void readTrendHistory();
      if (!waiting && !activity) {
        finishRuntimeTask(task);
        if (currentUsageTask === task) currentUsageTask = null;
      }
      if (!data.provisional) await hooks.afterUsage?.(data);
      return data;
    } catch (error) {
      if (manualRefresh?.loadId === loadId) manual = manualRefresh;
      if (manual) {
        if (manual === manualRefresh && loadId === state.usageLoadId) {
          hooks.onError?.(error, { preserveView: true });
          finishManualRefresh(manual, error);
        }
        return;
      }
      if (requiredSourceVersion || activity) {
        if (loadId === state.usageLoadId) taskError = error;
        throw error;
      }
      if (manualRefresh?.loadId === null) return;
      if (loadId === state.usageLoadId && error.status === 410 && state.snapshotId && !state.autoRefreshEnabled) {
        state.snapshotId = null;
        void requestUsage({ skipCheck: true, freeze: true });
        return;
      }
      if (loadId === state.usageLoadId) {
        hooks.onError?.(error, { preserveView });
        appliedUsageVersion = null;
        appliedUsageScope = null;
        if (context.isQuotaPreset(state.preset) && [409, 413].includes(error.status)) {
          if (error.body?.quota) state.quotaSnapshot = error.body.quota;
          state.summary = null;
          const windowStatus = context.quotaWindowAvailability(state.quotaSnapshot, state.preset);
          const reason = windowStatus.available
            ? localizeServerError(error.body, error.status)
            : windowStatus.reason || localizeServerError(error.body, error.status);
          context.renderUnavailableQuota(reason);
          const expectedWait = error.body?.code === "QUOTA_WINDOW_UNAVAILABLE";
          if (!expectedWait) taskError = new Error("限额统计暂不可用");
          return;
        }
        // A failed range still needs a retry even when the source files have not changed.
        state.fingerprint = "";
        if (state.summary && displayedRangeLabel && requestedRangeLabel !== displayedRangeLabel) {
          task.rangeErrorLabel = `${requestedRangeLabel}加载失败，仍显示${displayedRangeLabel}`;
        } else if (state.provisional && state.summary) {
          task.rangeErrorLabel = "同步失败，仍显示索引数据";
        }
        taskError = new Error(`${task.rangeErrorLabel || "加载失败"}：${error.message}`);
      }
    } finally {
      finishUsageLoad(loadId, { failed: true });
      if (!waiting && !activity) {
        finishRuntimeTask(task, taskError);
        if (currentUsageTask === task) currentUsageTask = null;
      }
    }
  }

  async function checkForUpdates() {
    if (disposed || manualRefresh || !state.autoRefreshEnabled || state.autoRefreshCheckInFlight) return;
    const runId = state.autoRefreshRunId;
    const loadId = state.usageLoadId;
    const task = beginRuntimeTask("check", { phase: "checking" });
    let taskError = null;
    state.autoRefreshCheckInFlight = true;
    try {
      // A missing baseline still probes once per cycle, so a failed first load can recover.
      const since = state.fingerprint;
      const response = await fetch(`/api/status${since ? `?since=${encodeURIComponent(since)}` : ""}`, {
        headers: runtimeRequestHeaders(task),
      });
      if (!response.ok && response.status !== 409) throw new Error(`API ${response.status}`);
      const status = await response.json();
      if (!state.autoRefreshEnabled || runId !== state.autoRefreshRunId || loadId !== state.usageLoadId) return;
      if (!response.ok) {
        if (status?.code !== "SOURCE_UPDATE_PENDING") throw new Error(`API ${response.status}`);
        updateRuntimeTask(task, "source-pending");
        await reloadSyncedUsage(null, { skipCheck: false });
        return;
      }
      if (status.importTask && ["running", "ready"].includes(status.importTask.status)) {
        void context.pollImportTask();
        return;
      }
      const confirmation = { checkedAt: status.checkedAt, usageVersion: status.usageVersion };
      if (status.updatePending) updateRuntimeTask(task, "source-pending");
      if (status.changed || context.isQuotaPreset(state.preset)) {
        task.priority = 2;
        updateRuntimeTask(task, "queued");
        if (context.isQuotaPreset(state.preset) && activeUsageLoadId !== state.usageLoadId)
          await requestUsage({ background: true, confirmation });
        else
          await reloadSyncedUsage(context.isQuotaPreset(state.preset) ? null : status.usageVersion, {
            skipCheck: false,
            confirmation,
          });
      } else if ("usageVersion" in status && (!status.usageVersion || status.usageVersion !== appliedUsageVersion)) {
        task.priority = 2;
        updateRuntimeTask(task, "queued");
        await reloadSyncedUsage(status.usageVersion, { skipCheck: false, confirmation });
      } else if (
        !status.updatePending &&
        activeUsageLoadId !== state.usageLoadId &&
        (status.usageVersion ? status.usageVersion === appliedUsageVersion : status.fingerprint === state.fingerprint)
      ) {
        if (currentUsageTask?.phase === "source-pending") finishRuntimeTask(currentUsageTask);
        commitSuccessfulCheck(status.checkedAt);
        void readTrendHistory();
      }
    } catch (error) {
      if (state.autoRefreshEnabled && runId === state.autoRefreshRunId && loadId === state.usageLoadId) {
        taskError = new Error(`检查失败：${error.message}；下次继续尝试`);
      }
    } finally {
      finishRuntimeTask(task, taskError);
      if (runId === state.autoRefreshRunId) {
        state.autoRefreshCheckInFlight = false;
        renderAutoRefreshControls();
        const reconnect = usageReconnectPending;
        usageReconnectPending = null;
        if (reconnect && reconnect === state.usageEventsSource) void requestCheck();
      }
    }
  }

  function closeUsageEventsStream() {
    usageSyncPending = null;
    usageReconnectPending = null;
    activityView.closeStream();
  }

  function startUsageEventsStream() {
    if (disposed) return;
    const live = state.autoRefreshEnabled && !state.snapshotId;
    const url = live ? "/api/usage-events" : "/api/usage-events?watch=0";
    if (state.usageEventsSource?.usageMode === url || typeof window.EventSource !== "function") return;
    if (state.usageEventsSource) closeUsageEventsStream();
    const source = activityView.openStream(url, (source) => {
      hooks.onStreamOpen?.(source);
      if (!live || !state.autoRefreshEnabled || state.snapshotId) return;
      if (activeUsageLoadId === state.usageLoadId) {
        usageSyncPending = { version: null, skipCheck: false };
        return;
      }
      if (state.autoRefreshCheckInFlight) usageReconnectPending = source;
      else void requestCheck();
    });
    if (!source) return;
    source.addEventListener?.("usage-synced", (event) => {
      if (state.usageEventsSource !== source || !live || !state.autoRefreshEnabled || state.snapshotId) return;
      let version = null;
      try {
        version = JSON.parse(event.data).usageVersion;
      } catch {}
      void reloadSyncedUsage(version);
    });
  }

  function startAutoRefresh() {
    if (disposed || !state.autoRefreshEnabled) return;
    if (!state.autoRefreshTimer) {
      state.autoRefreshTimer = window.setInterval(() => void requestCheck(), AUTO_REFRESH_INTERVAL_MS);
    }
    startUsageEventsStream();
  }

  function stopAutoRefresh() {
    if (state.autoRefreshTimer) window.clearInterval(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
    closeUsageEventsStream();
  }

  function refreshViewForFilters() {
    void requestUsage({ skipCheck: true, allowIndexed: true });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    activityView.dispose();
    cancelTrendHistoryRead();
    cancelManualRefresh();
    state.autoRefreshRunId += 1;
    state.usageLoadId += 1;
    state.autoRefreshCheckInFlight = false;
    stopAutoRefresh();
    if (runtimeBackgroundTimer !== null) window.clearTimeout(runtimeBackgroundTimer);
    runtimeBackgroundTimer = null;
    cancelUsageRetry?.();
    currentUsageTask = null;
    activeUsageLoadId = null;
    state.snapshotPending = false;
    completeUsageLoad();
  }

  return {
    formatAutoRefreshTimestamp,
    setAutoRefreshErrorDetails,
    setAutoRefreshStatus,
    beginRuntimeTask,
    updateRuntimeTask,
    finishRuntimeTask,
    runtimeNotice,
    runtimeRequestHeaders,
    writeRuntimeStatus,
    runtimeCandidates,
    renderRuntimeStatus,
    receiveRuntimeSnapshot,
    readAutoRefreshPreference,
    persistAutoRefreshPreference,
    renderAutoRefreshControls,
    renderRelativeCheckTime,
    setAutoRefreshEnabled,
    initializeAutoRefresh,
    usageQuery,
    setTrendHistoryOpen,
    retryTrendHistory,
    getTrendHistoryState,
    reloadSyncedUsage,
    finishUsageLoad,
    commitSuccessfulCheck,
    afterUsagePaint,
    loadUsage,
    requestManualRefresh,
    checkForUpdates,
    closeUsageEventsStream,
    startUsageEventsStream,
    startAutoRefresh,
    stopAutoRefresh,
    refreshViewForFilters,
    get activeUsageLoadDone() {
      return activeUsageLoadDone;
    },
    dispose,
  };
}
