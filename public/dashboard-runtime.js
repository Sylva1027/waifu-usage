import { COMPARISON_PERIOD_LABELS, QUOTA_MODE_LABELS } from "./dashboard-render.js";
import { displayRecentValue, getLocale, localizeText, localizeServerError } from "./locale.js";

function selectedRangeLabel({ preset, startDate, endDate, recentValue }) {
  if (preset === "custom")
    return startDate === endDate && startDate ? startDate : `${startDate || "…"}–${endDate || "…"}`;
  if (preset === "recent") return displayRecentValue(recentValue, "zh-CN");
  return COMPARISON_PERIOD_LABELS[preset] || QUOTA_MODE_LABELS[preset] || preset;
}

export function formatAutoRefreshTimestamp(value, locale = "zh-CN", _calendarZone = "local", now = Date.now()) {
  if (value === null || value === undefined || value === "") return localizeText("上次：尚无", locale);
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return localizeText("上次：尚无", locale);
  const elapsed = Math.max(0, new Date(now).getTime() - date.getTime());
  return localizeText(
    elapsed < 60_000
      ? "上次：刚刚"
      : elapsed < 3_600_000
        ? `上次：${Math.floor(elapsed / 60_000)}分钟前`
        : elapsed < 86_400_000
          ? `上次：${Math.floor(elapsed / 3_600_000)}小时前`
          : "上次：大于1天",
    locale,
  );
}

export function createDashboardRuntime(context, hooks = {}) {
  const { state, manualOnly = false } = context;
  const document = context.document ?? globalThis.document;
  const window = context.window ?? globalThis.window;
  const fetch = context.fetch ?? globalThis.fetch.bind(globalThis);
  const storage = context.storage ?? globalThis.localStorage;
  const clockNow = context.now ?? (() => Date.now());
  const AUTO_REFRESH_INTERVAL_MS = context.intervalMs ?? 60_000;
  const INDEX_REFRESH_INTERVAL_MS = 15_000;
  const MANUAL_REFRESH_TIMEOUT_MS = 300_000;
  const AUTO_REFRESH_STORAGE_KEY = context.storageKey ?? "codexUsageAutoRefresh";
  const $ = (selector) => document.querySelector(selector);
  const requestUsage = (...args) => (context.loadUsage ?? loadUsage)(...args);
  const requestCheck = (...args) => (context.checkForUpdates ?? checkForUpdates)(...args);
  const buildUsageQuery = (...args) => (context.usageQuery ?? usageQuery)(...args);
  const receiveSnapshot = (...args) => (context.receiveRuntimeSnapshot ?? receiveRuntimeSnapshot)(...args);
  const publishStatus = (...args) => (context.setAutoRefreshStatus ?? setAutoRefreshStatus)(...args);
  let disposed = false;
  let streamCleanup = null;
  const pendingPaints = new Set();
  let manualRefresh = null;
  let refreshBusy = false;

  function setAutoRefreshErrorDetails(open) {
    const trigger = $("#autoRefreshError");
    const details = $("#autoRefreshErrorDetails");
    const hadFocus = details.contains(document.activeElement);
    details.hidden = !open;
    $(".auto-refresh-well").classList.toggle("is-showing-error", open);
    trigger.setAttribute("aria-expanded", String(open));
    if (open) $("#autoRefreshErrorText").focus({ preventScroll: true });
    else if (hadFocus)
      (trigger.disabled ? $("#autoRefreshToggle") || $("#manualRefreshButton") : trigger).focus({
        preventScroll: true,
      });
  }

  function setAutoRefreshStatus(message, { error = false, errorLabel = "" } = {}) {
    const node = document.querySelector("#autoRefreshError");
    if (!node) return;
    const text = message || "";
    const status = $("#runtimeStatusText");
    if (status) {
      status.textContent = error ? "" : localizeText(text, getLocale());
      status.title = error ? "" : localizeText(text, getLocale());
      status.hidden = error;
    }
    node.textContent = "";
    if (error && text) {
      node.textContent = errorLabel
        ? `${localizeText(errorLabel)} · ${localizeText("详情 ›")}`
        : localizeText("更新失败 · 详情 ›");
    }
    node.title = errorLabel ? localizeText(errorLabel) : "";
    node.hidden = !error;
    node.disabled = !error;
    const details = $("#autoRefreshErrorText");
    details.dataset.message = text;
    details.value = localizeText(text, getLocale());
    if (!error || !text) setAutoRefreshErrorDetails(false);
    node.classList.toggle("is-error", error);
  }

  function setRefreshBusy(busy) {
    if (refreshBusy === busy) return;
    refreshBusy = busy;
    $("#manualRefreshButton")?.setAttribute("aria-busy", String(busy));
    hooks.onRefreshBusy?.(busy);
  }

  const runtimePageId =
    globalThis.crypto?.randomUUID?.() || `${clockNow().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let runtimeSequence = 0;
  let runtimeDisplay = null;
  let runtimeDisplayTimer = null;
  let runtimeRenderedKey = null;
  let runtimeBackground = null;
  let runtimeBackgroundTimer = null;
  const dismissedRuntimeErrors = new Set();
  let currentUsageTask = null;
  const RUNTIME_PHASES = {
    loading: "正在加载数据…",
    queued: "等待处理…",
    checking: "正在检查更新…",
    check: "正在检查更新…",
    sync: "正在读取记录…",
    syncing: "正在同步数据…",
    reading: "正在读取记录…",
    statistics: "正在计算统计…",
    settling: "正在校验记录…",
    dashboard: "正在更新看板…",
    "source-pending": "等待记录更新…",
    import: "正在导入记录…",
    remove: "正在移除来源…",
  };
  const RUNTIME_PHASE_ORDER = ["queued", "checking", "reading", "statistics", "settling", "dashboard"];

  function beginRuntimeTask(kind, { user = false, phase = kind, priority = user ? 0 : 1, labels } = {}) {
    const sequence = ++runtimeSequence;
    const id = `${runtimePageId}:${sequence}`;
    const task = { id, requestId: id, kind, phase, priority, sequence, user, ...(labels ? { labels } : {}) };
    state.runtimeErrors = state.runtimeErrors.filter((error) => error.kind !== kind);
    for (const error of state.runtimeRemoteErrors) if (error.kind === kind) dismissedRuntimeErrors.add(error.id);
    state.runtimeTasks.push(task);
    if (user) runtimeDisplay = null;
    renderRuntimeStatus();
    return task;
  }

  function updateRuntimeTask(task, phase) {
    if (!state.runtimeTasks.includes(task)) return;
    task.phase = phase;
    renderRuntimeStatus();
  }

  function finishRuntimeTask(task, error = null) {
    if (!task || !state.runtimeTasks.includes(task)) return;
    state.runtimeTasks = state.runtimeTasks.filter((item) => item !== task);
    if (currentUsageTask === task) currentUsageTask = null;
    if (error) state.runtimeErrors.push({ ...task, message: error.message || String(error) });
    renderRuntimeStatus(runtimeDisplay?.id === task.id || Boolean(error));
  }

  function runtimeNotice(message, kind = "statistics") {
    const task = beginRuntimeTask(kind, { user: true });
    finishRuntimeTask(task, new Error(message));
  }

  function runtimeRequestHeaders(task) {
    return { "X-Usage-Request-Id": task.requestId };
  }

  function writeRuntimeStatus(message, { error = false, busy = false, errorLabel = "" } = {}) {
    setRefreshBusy(busy);
    const key = JSON.stringify([message, error, errorLabel, getLocale()]);
    if (key === runtimeRenderedKey) return;
    runtimeRenderedKey = key;
    publishStatus(message, { error, busy, errorLabel });
  }

  function runtimeCandidates() {
    const relevant = state.runtimeRemoteTasks.filter(
      (task) =>
        (task.shared && state.autoRefreshEnabled) ||
        state.runtimeTasks.some((local) => local.requestId === task.requestId),
    );
    const mostSpecific = (tasks) =>
      tasks.reduce(
        (chosen, task) =>
          !chosen ||
          (task.state !== "queued" && chosen.state === "queued") ||
          (task.state === chosen.state &&
            RUNTIME_PHASE_ORDER.indexOf(task.phase) >= RUNTIME_PHASE_ORDER.indexOf(chosen.phase))
            ? task
            : chosen,
        null,
      );
    const tasks = state.runtimeTasks.map((task) => {
      let remote = mostSpecific(relevant.filter((item) => !item.shared && item.requestId === task.requestId));
      if (
        (task.phase === "loading" && remote?.waitingFor === "sync") ||
        (task === manualRefresh?.task && manualRefresh?.acquiring)
      ) {
        // Even a paused first load can be waiting on the shared acquisition to create its initial snapshot.
        const acquiring = state.runtimeRemoteTasks.filter(
          (item) => item.shared && item.kind === "sync" && item.state === "running",
        );
        remote = mostSpecific(acquiring) || remote;
      }
      const phase =
        task.phase === "dashboard" || task.phase === "source-pending"
          ? task.phase
          : task.disconnected
            ? "queued"
            : remote
              ? remote.state === "queued"
                ? "queued"
                : remote.phase
              : task.phase;
      return {
        ...task,
        phase:
          task.user && task.kind === "statistics" && !["dashboard", "source-pending"].includes(phase)
            ? "statistics"
            : phase,
        background: !task.user && ["check", "statistics"].includes(task.kind) && task.phase !== "loading",
      };
    });
    for (const kind of new Set(relevant.filter((task) => task.shared).map((task) => task.kind))) {
      const remote = mostSpecific(relevant.filter((task) => task.shared && task.kind === kind));
      tasks.push({
        ...remote,
        id: `shared:${kind}`,
        priority: remote.priority ?? 2,
        sequence: 0,
        background: ["sync", "check"].includes(kind),
        phase:
          remote.id === "source-pending" ||
          (kind === "sync" && remote.phase === "settling" && remote.state === "queued")
            ? "source-pending"
            : remote.state === "queued"
              ? "queued"
              : remote.phase,
      });
    }
    return tasks;
  }

  function renderRuntimeStatus(immediate = false) {
    if (disposed || !document) return;
    const candidates = runtimeCandidates();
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
    const bestPriority = Math.min(...tasks.map((task) => task.priority));
    const task =
      tasks.find((item) => item.priority === bestPriority && item.id === runtimeDisplay?.id) ||
      tasks.filter((item) => item.priority === bestPriority).sort((a, b) => b.sequence - a.sequence)[0];
    const errors = [
      ...state.runtimeErrors,
      ...state.runtimeRemoteErrors
        .filter(
          (error) =>
            !dismissedRuntimeErrors.has(error.id) &&
            ((error.shared && state.autoRefreshEnabled) ||
              state.runtimeTasks.some((local) => local.requestId === error.requestId)),
        )
        .map((error) => {
          const local = state.runtimeTasks.find((task) => task.requestId === error.requestId);
          return {
            ...error,
            priority: local?.priority ?? error.priority ?? 2,
            sequence: local?.sequence ?? 0,
          };
        }),
    ];
    const error = errors.sort((a, b) => a.priority - b.priority || b.sequence - a.sequence)[0];
    if (runtimeDisplayTimer !== null) window.clearTimeout(runtimeDisplayTimer);
    runtimeDisplayTimer = null;
    if (
      error &&
      (!task || error.priority < task.priority || (error.priority === task.priority && error.sequence >= task.sequence))
    ) {
      runtimeDisplay = null;
      writeRuntimeStatus(error.message, { error: true, busy: tasks.length > 0, errorLabel: error.rangeErrorLabel });
      return;
    }
    const indexedRefresh = state.provisional && (task?.id === "background-sync" || task?.phase === "source-pending");
    const message = indexedRefresh
      ? "已显示索引数据，正在同步…"
      : task
        ? RUNTIME_PHASES[task.phase] ||
          task.labels?.[task.phase] ||
          RUNTIME_PHASES[task.kind] ||
          task.labels?.[task.kind] ||
          "正在加载数据…"
        : state.autoRefreshEnabled || manualOnly
          ? "就绪"
          : "自动刷新已暂停";
    const now = clockNow();
    const remaining = runtimeDisplay && task?.id === runtimeDisplay.id ? 1000 - (now - runtimeDisplay.at) : 0;
    if (task && !immediate && remaining > 0 && message !== runtimeDisplay.message) {
      runtimeDisplayTimer = window.setTimeout(() => {
        runtimeDisplayTimer = null;
        renderRuntimeStatus(true);
      }, remaining);
      writeRuntimeStatus(runtimeDisplay.message, { busy: true });
      return;
    }
    if (!runtimeDisplay || runtimeDisplay.id !== task?.id || runtimeDisplay.message !== message)
      runtimeDisplay = { id: task?.id, message, at: now };
    writeRuntimeStatus(message, { busy: tasks.length > 0 });
  }

  function receiveRuntimeSnapshot(snapshot, reset = false) {
    if (
      !snapshot ||
      typeof snapshot.epoch !== "string" ||
      !Number.isSafeInteger(snapshot.revision) ||
      !Array.isArray(snapshot.tasks) ||
      !Array.isArray(snapshot.errors)
    )
      return;
    if (!reset && state.runtimeEpoch === snapshot.epoch && snapshot.revision <= state.runtimeRevision) return;
    state.runtimeEpoch = snapshot.epoch;
    state.runtimeRevision = snapshot.revision;
    state.runtimeRemoteTasks = snapshot.tasks.filter(
      (task) => task && typeof task.id === "string" && ["queued", "running"].includes(task.state),
    );
    state.runtimeRemoteErrors = snapshot.errors.filter(
      (error) => error && typeof error.id === "string" && typeof error.message === "string",
    );
    const errorIds = new Set(state.runtimeRemoteErrors.map((error) => error.id));
    for (const id of dismissedRuntimeErrors) if (!errorIds.has(id)) dismissedRuntimeErrors.delete(id);
    for (const task of state.runtimeTasks) task.disconnected = false;
    renderRuntimeStatus();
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

  function renderRelativeCheckTime() {
    const node = $("#lastSuccessfulCheck");
    if (node)
      node.textContent = formatAutoRefreshTimestamp(
        state.lastSuccessfulCheck,
        getLocale(),
        "local",
        state.now ?? clockNow(),
      );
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
    state.autoRefreshEnabled = !manualOnly && readAutoRefreshPreference();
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
    const params = new URLSearchParams({
      preset: selection.preset,
      bucket: selection.bucket,

      view: "dashboard",
    });
    if (selection.preset === "custom") {
      if (state.startDate) {
        params.set("startDate", state.startDate);
      }
      if (state.endDate) {
        params.set("endDate", state.endDate);
      }
    }
    if (selection.preset === "recent" && selection.recentValue) {
      params.set("recentValue", selection.recentValue);
    }
    if (state.excludedHomes.length) {
      params.set("exclude", state.excludedHomes.join(","));
    }

    if (manualOnly) {
      params.set("published", "1");
      return `?${params.toString()}`;
    }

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

  function confirmedTrendHistory(data, { freeze, snapshotId }) {
    const history = data?.summary?.trendHistory;
    const range = data?.summary?.range;
    if (
      data?.provisional ||
      data?.updatePending ||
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
    trendHistoryRead?.abort();
    trendHistoryRead = null;
  }

  async function readTrendHistory() {
    const selection = trendSelection();
    if (
      !trendHistoryOpen ||
      !selection ||
      trendHistoryRead ||
      activeUsageLoadId === state.usageLoadId ||
      state.provisional ||
      state.snapshotPending ||
      trendDisplayedSelection !== selection ||
      !state.summary ||
      ["ready", "error"].includes(getTrendHistoryState().status)
    )
      return;
    const loadId = state.usageLoadId;
    const snapshotId = state.snapshotId;
    const controller = new AbortController();
    trendHistoryRead = controller;
    const stillCurrent = () =>
      trendHistoryRead === controller && loadId === state.usageLoadId && selection === trendSelection();
    setTrendStatus("loading");
    notifyTrendHistory();
    try {
      const response = await fetch(`/api/usage${buildUsageQuery({ skipCheck: true, includeTrendHistory: true })}`, {
        signal: controller.signal,
      });
      if (!stillCurrent()) return;
      if (response.status === 410 && snapshotId) {
        state.snapshotId = null;
        void requestUsage({ skipCheck: true, freeze: true, preserveView: true });
        return;
      }
      const data = await response.json().catch(() => null);
      if (!stillCurrent()) return;
      if (!snapshotId && (data?.updatePending || data?.code === "SOURCE_UPDATE_PENDING")) return;
      if (!response.ok || !data?.metadata || !confirmedTrendHistory(data, { freeze: false, snapshotId })) {
        setTrendStatus("error");
        return;
      }
      applyUsageData(data, { selection, includeTrendHistory: true, snapshotId, freeze: false });
      appliedUsageVersion = data.usageVersion || null;
      appliedUsageScope = buildUsageQuery();
      context.reconcileQuotaSourceSelection();
      context.updateRangeControls();
      context.render();
    } catch {
      if (stillCurrent()) setTrendStatus("error");
    } finally {
      if (trendHistoryRead === controller) {
        trendHistoryRead = null;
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

  async function acquireManualRefresh(refresh) {
    const controller = new AbortController();
    refresh.controller = controller;
    updateRuntimeTask(refresh.task, "checking");
    try {
      const response = await fetch("/api/usage/refresh", {
        method: "POST",
        headers: runtimeRequestHeaders(refresh.task),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) {
        const message =
          data.code === "SOURCE_UPDATE_PENDING"
            ? localizeText("看板尚未更新，请重试。")
            : localizeServerError(data, response.status);
        throw new Error(message);
      }
      if (manualRefresh !== refresh) return;
      refresh.acquiring = false;
      refresh.checkedAt = data.checkedAt;
      await requestUsage({ manual: refresh, preserveView: true });
    } catch (error) {
      finishManualRefresh(refresh, error);
    }
  }

  function requestManualRefresh() {
    if (disposed || manualRefresh) return;
    const joined =
      joinableUsageLoad?.id === state.usageLoadId && joinableUsageLoad.scope === buildUsageQuery()
        ? joinableUsageLoad
        : null;
    const task = joined?.task ?? beginRuntimeTask(manualOnly ? "sync" : "statistics", { user: true, phase: "queued" });
    const { promise, resolve } = Promise.withResolvers();
    const refresh = { task, resolve, loadId: joined?.id ?? null, controller: joined?.controller };
    manualRefresh = refresh;
    refresh.timer = window.setTimeout(() => {
      if (manualRefresh !== refresh) return;
      const ownsLoad = refresh.loadId === state.usageLoadId;
      if (ownsLoad) state.usageLoadId += 1;
      cancelManualRefresh(new Error(localizeText("刷新超时，请重试。")));
      if (ownsLoad) finishUsageLoad(refresh.loadId);
    }, MANUAL_REFRESH_TIMEOUT_MS);
    // A status request can finish after a joined read without a change of load ID.
    state.autoRefreshRunId += 1;
    state.autoRefreshCheckInFlight = false;
    usageReconnectPending = null;
    if (usageSyncPending) usageSyncPending.confirmation = null;
    if (manualOnly) {
      refresh.acquiring = true;
      state.usageLoadId += 1;
      void acquireManualRefresh(refresh);
    } else if (joined) {
      task.user = true;
      task.priority = 0;
      runtimeDisplay = null;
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

  function finishUsageLoad(loadId) {
    if (activeUsageLoadId !== loadId) return;
    activeUsageLoadId = null;
    setSnapshotPending(false);
    if (joinableUsageLoad?.id === loadId) joinableUsageLoad = null;
    const complete = completeUsageLoad;
    if (!manualOnly && manualRefresh?.loadId === null && loadId === state.usageLoadId) {
      startManualRefresh();
      complete(activeUsageLoadDone);
      return;
    }
    const pending = usageSyncPending;
    usageSyncPending = null;
    complete(pending ? reloadSyncedUsage(pending.version, pending) : undefined);
  }

  function commitSuccessfulCheck(value) {
    if (!value || !Number.isFinite(new Date(value).getTime())) return;
    state.lastSuccessfulCheck = value;
    renderRelativeCheckTime();
  }

  function afterUsagePaint(signal) {
    if (disposed || document.hidden || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let frame;
      const finish = () => {
        window.cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", hidden);
        signal?.removeEventListener("abort", finish);
        pendingPaints.delete(finish);
        resolve();
      };
      const hidden = () => {
        if (document.hidden) finish();
      };
      pendingPaints.add(finish);
      document.addEventListener("visibilitychange", hidden);
      signal?.addEventListener("abort", finish, { once: true });
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(finish);
      });
    });
  }

  function applyUsageData(data, trendAttempt = null) {
    const hasTrendHistory =
      trendAttempt?.includeTrendHistory &&
      trendAttempt.selection === trendSelection() &&
      confirmedTrendHistory(data, trendAttempt);
    if (!hasTrendHistory && data.summary?.trendHistory) delete data.summary.trendHistory;
    state.metadata = data.metadata;
    state.summary = data.summary;
    if (state.provisional && !data.provisional) runtimeDisplay = null;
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
        hasTrendHistory ? "ready" : trendAttempt && !state.provisional && !data.updatePending ? "error" : "loading",
      );
    }
    if (state.snapshotId) setSnapshotPending(false);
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
    if (manualOnly && manualRefresh && !activity) {
      if (manualRefresh.acquiring) return;
      manual = manualRefresh;
    }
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
    setSnapshotPending(!manualOnly && !live && !state.autoRefreshEnabled && !state.snapshotId);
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
      if (manualOnly) manual.controller?.abort();
      manual.loadId = loadId;
      manual.controller = controller;
      updateRuntimeTask(task, manualOnly ? "statistics" : "checking");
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
        const requestFreeze =
          !manualOnly && !live && !frozenId && (freeze || (!state.autoRefreshEnabled && !state.snapshotId));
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
      applyUsageData(data, trendAttempt);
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
      if (!waiting) void readTrendHistory();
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
        if (manualOnly && !state.summary && error.body?.code === "USAGE_INDEX_UNAVAILABLE") {
          state.emptySummaryMessage = localizeServerError(error.body, error.status);
          context.render();
          return;
        }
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
      finishUsageLoad(loadId);
      if (!waiting && !activity && (!manualOnly || !manual || manual.loadId === loadId)) {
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
    const source = state.usageEventsSource;
    state.usageEventsSource = null;
    usageSyncPending = null;
    usageReconnectPending = null;
    streamCleanup?.();
    streamCleanup = null;
    source?.close?.();
    state.runtimeRemoteTasks = [];
    state.runtimeRemoteErrors = [];
    renderRuntimeStatus(true);
  }

  function startUsageEventsStream() {
    if (disposed) return;
    const live = state.autoRefreshEnabled && !state.snapshotId;
    const url = live ? "/api/usage-events" : "/api/usage-events?watch=0";
    if (state.usageEventsSource?.usageMode === url || typeof window.EventSource !== "function") return;
    if (state.usageEventsSource) closeUsageEventsStream();
    const source = new window.EventSource(url);
    source.usageMode = url;
    state.usageEventsSource = source;
    let resetSnapshot = true;
    source.onopen = () => {
      if (state.usageEventsSource !== source) return;
      hooks.onStreamOpen?.(source);
      resetSnapshot = true;
      if (!live || !state.autoRefreshEnabled || state.snapshotId) return;
      if (activeUsageLoadId === state.usageLoadId) {
        usageSyncPending = { version: null, skipCheck: false };
        return;
      }
      if (state.autoRefreshCheckInFlight) usageReconnectPending = source;
      else void requestCheck();
    };
    source.onerror = () => {
      if (state.usageEventsSource !== source) return;
      state.runtimeRemoteTasks = [];
      state.runtimeRemoteErrors = [];
      for (const task of state.runtimeTasks) task.disconnected = true;
      renderRuntimeStatus(true);
    };
    source.addEventListener?.("ready", source.onopen);
    streamCleanup = hooks.bindStream?.(source);
    source.addEventListener?.("activity-state", (event) => {
      if (state.usageEventsSource !== source) return;
      try {
        receiveSnapshot(JSON.parse(event.data), resetSnapshot);
        resetSnapshot = false;
      } catch {}
    });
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
    cancelTrendHistoryRead();
    cancelManualRefresh();
    state.autoRefreshRunId += 1;
    state.usageLoadId += 1;
    state.autoRefreshCheckInFlight = false;
    stopAutoRefresh();
    window.clearInterval(state.relativeTimeTimer);
    state.relativeTimeTimer = null;
    if (runtimeDisplayTimer !== null) window.clearTimeout(runtimeDisplayTimer);
    if (runtimeBackgroundTimer !== null) window.clearTimeout(runtimeBackgroundTimer);
    runtimeDisplayTimer = runtimeBackgroundTimer = null;
    cancelUsageRetry?.();
    for (const finish of pendingPaints) finish();
    state.runtimeTasks = [];
    currentUsageTask = null;
    activeUsageLoadId = null;
    state.snapshotPending = false;
    completeUsageLoad();
    setRefreshBusy(false);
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
