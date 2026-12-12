import { COMPARISON_PERIOD_LABELS, QUOTA_MODE_LABELS } from "./dashboard-render.js";
import { displayRecentValue, getLocale, localizeText } from "./locale.js";

export function createDashboardViewState() {
  return {
    metadata: null,
    summary: null,
    emptySummaryMessage: null,
    emptySummaryRange: null,
    quotaSnapshot: null,
    quotaNotice: "",
    periodComparison: null,
    preset: "today",
    lastQuotaPreset: "quota_5h",
    bucket: "hour",
    startDate: "",
    endDate: "",
    recentValue: "上个月",
    now: null,
    usageEventsSource: null,
    lastSuccessfulCheck: null,
    relativeTimeTimer: null,
    runtimeTasks: [],
    runtimeErrors: [],
    runtimeRemoteTasks: [],
    runtimeRemoteErrors: [],
    runtimeEpoch: null,
    runtimeRevision: -1,
    timelineMode: "channel",
    theme: "dark",
    locale: null,
    repositoryComparisonQuery: "",
    modelComparisonQuery: "",
    modelComparisonSort: { period: "today", direction: "desc", showIndicator: false },
    repositoryComparisonSort: { period: "today", direction: "desc", showIndicator: false },
    expandedPeriodCell: null,
    datePickerField: "",
    datePickerView: null,
    datePickerDraft: null,
    excludedHomes: [],
  };
}

export function selectedRangeLabel({ preset, startDate, endDate, recentValue }) {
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

export function dashboardQueryParams(state, selection = state) {
  const params = new URLSearchParams({ preset: selection.preset, bucket: selection.bucket, view: "dashboard" });
  if (selection.preset === "custom") {
    if (state.startDate) params.set("startDate", state.startDate);
    if (state.endDate) params.set("endDate", state.endDate);
  }
  if (selection.preset === "recent" && selection.recentValue) params.set("recentValue", selection.recentValue);
  if (state.excludedHomes.length) params.set("exclude", state.excludedHomes.join(","));
  return params;
}

// Display and transport only. Each controller owns its reads, refresh policy and event subscriptions.
export function createDashboardActivity(context, hooks = {}) {
  const { state } = context;
  const document = context.document ?? globalThis.document;
  const window = context.window ?? globalThis.window;
  const clockNow = context.now ?? (() => Date.now());
  const $ = (selector) => document.querySelector(selector);
  const receiveSnapshot = (...args) => (context.receiveRuntimeSnapshot ?? receiveRuntimeSnapshot)(...args);
  const publishStatus = (...args) => (context.setAutoRefreshStatus ?? setAutoRefreshStatus)(...args);
  let disposed = false;
  let streamCleanup = null;
  const pendingPaints = new Set();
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
      (trigger.disabled ? $(hooks.focusTarget ?? "#manualRefreshButton") : trigger).focus({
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
  const dismissedRuntimeErrors = new Set();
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
    hooks.onTaskFinished?.(task);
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
        (task.shared && hooks.showShared?.()) || state.runtimeTasks.some((local) => local.requestId === task.requestId),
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
      if ((task.phase === "loading" && remote?.waitingFor === "sync") || hooks.isAcquiring?.(task)) {
        // A local request may be waiting for another client’s acquisition.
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
    const tasks = hooks.visibleTasks ? hooks.visibleTasks(candidates) : candidates;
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
            ((error.shared && hooks.showShared?.()) ||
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
    const message =
      hooks.statusMessage?.(task) ||
      RUNTIME_PHASES[task?.phase] ||
      task?.labels?.[task.phase] ||
      RUNTIME_PHASES[task?.kind] ||
      task?.labels?.[task.kind] ||
      (task ? "正在加载数据…" : "就绪");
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

  function renderRelativeCheckTime() {
    const node = $("#lastSuccessfulCheck");
    if (!node) return;
    const now = state.now ?? clockNow();
    if (hooks.renderCheckTime) hooks.renderCheckTime(node, state.lastSuccessfulCheck, getLocale(), now);
    else node.textContent = formatAutoRefreshTimestamp(state.lastSuccessfulCheck, getLocale(), "local", now);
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

  function closeStream() {
    const source = state.usageEventsSource;
    state.usageEventsSource = null;
    streamCleanup?.();
    streamCleanup = null;
    source?.close?.();
    state.runtimeRemoteTasks = [];
    state.runtimeRemoteErrors = [];
    renderRuntimeStatus(true);
  }

  function openStream(url, onOpen) {
    if (disposed || state.usageEventsSource?.usageMode === url || typeof window?.EventSource !== "function") return;
    if (state.usageEventsSource) closeStream();
    const source = new window.EventSource(url);
    source.usageMode = url;
    state.usageEventsSource = source;
    let resetSnapshot = true;
    source.onopen = () => {
      if (state.usageEventsSource !== source) return;
      resetSnapshot = true;
      onOpen?.(source);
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
    return source;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    closeStream();
    window.clearInterval(state.relativeTimeTimer);
    state.relativeTimeTimer = null;
    if (runtimeDisplayTimer !== null) window.clearTimeout(runtimeDisplayTimer);
    for (const finish of pendingPaints) finish();
    state.runtimeTasks = [];
    setRefreshBusy(false);
  }

  return {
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
    resetDisplay() {
      runtimeDisplay = null;
    },
    openStream,
    closeStream,
    dispose,
  };
}
