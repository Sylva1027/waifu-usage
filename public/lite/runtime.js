import { createDashboardActivity, dashboardQueryParams, selectedRangeLabel } from "../dashboard-activity.js";
import { formatLocalDateTime, localizeServerError, localizeText } from "../locale.js";

function renderCheckTime(node, value, locale, now) {
  if (!value) {
    node.textContent = "";
    node.title = "";
    return;
  }
  const minutes = Math.max(0, Math.floor((new Date(now) - new Date(value)) / 60_000));
  const [amount, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 1440
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 1440), "day"];
  node.textContent = minutes
    ? new Intl.RelativeTimeFormat(locale, { style: "short" }).format(-amount, unit)
    : locale === "en-US"
      ? "Just now"
      : "刚刚刷新";
  node.title = formatLocalDateTime(value, locale);
}

export function createLiteRuntime(context) {
  const { state } = context;
  const window = context.window ?? globalThis.window;
  const document = context.document ?? globalThis.document;
  const now = context.now ?? (() => Date.now());
  const fetch = context.fetch ?? globalThis.fetch.bind(globalThis);
  const lifetime = new AbortController();
  let manual = null;
  let current = null;
  let displayedRange = null;
  let dayTimer = null;
  let dayDeadline = null;
  const view = createDashboardActivity(context, {
    isAcquiring: (task) => manual?.task === task && manual.acquiring,
    renderCheckTime,
  });

  function renderStatus() {
    view.renderRelativeCheckTime();
    view.renderRuntimeStatus();
  }

  // Use the service's interval until its next midnight, including short/long DST days.
  // Keep an elapsed deadline for tabs that sleep through the timer.
  function scheduleDayChange(retention) {
    window.clearTimeout(dayTimer);
    const delay = Date.parse(retention?.nextChangeAt) - Date.parse(retention?.asOf);
    if (!Number.isFinite(delay) || delay <= 0) {
      dayDeadline = null;
      return;
    }
    // A read started yesterday can return after midnight. Don't let that
    // response postpone an already due reread of the new service day.
    const sameDay = state.metadata?.retention?.nextChangeAt === retention.nextChangeAt;
    const clock = now();
    dayDeadline = sameDay && dayDeadline !== null ? Math.min(dayDeadline, clock + delay) : clock + delay;
    dayTimer = window.setTimeout(refreshOnDayChange, Math.max(0, dayDeadline - clock));
  }

  function refreshOnDayChange() {
    if (dayDeadline === null || now() < dayDeadline || document.hidden || manual || current) return;
    dayDeadline = null;
    window.clearTimeout(dayTimer);
    void loadUsage();
  }

  function updateClock() {
    if (document.hidden) return;
    view.renderRelativeCheckTime();
    refreshOnDayChange();
  }

  function initialize() {
    if (lifetime.signal.aborted || state.relativeTimeTimer != null) return;
    state.relativeTimeTimer = window.setInterval(updateClock, 60_000);
    document.addEventListener?.("visibilitychange", updateClock, { signal: lifetime.signal });
    view.openStream("/api/usage-events?watch=0");
    renderStatus();
  }

  function retireRead() {
    const read = current;
    if (!read) return;
    current = null;
    read.controller.abort();
    if (!read.manual && !read.activity) view.finishRuntimeTask(read.task);
  }

  function restoreDisplayedRange() {
    if (!state.summary || !displayedRange) return "";
    const requested = selectedRangeLabel(state);
    if (requested === displayedRange.label) return "";
    Object.assign(state, displayedRange.selection);
    context.updateRangeControls();
    return `${requested}加载失败，仍显示${displayedRange.label}`;
  }

  function finishRefresh(refresh, error) {
    if (manual !== refresh) return;
    const rangeError = error && restoreDisplayedRange();
    if (current?.manual === refresh) retireRead();
    manual = null;
    window.clearTimeout(refresh.timer);
    refresh.controller.abort();
    view.finishRuntimeTask(refresh.task, rangeError ? new Error(`${rangeError}：${error.message}`) : error);
    refresh.resolve();
    if (error) refreshOnDayChange();
  }

  async function acquire(refresh) {
    try {
      const response = await fetch("/api/usage/refresh", {
        method: "POST",
        headers: view.runtimeRequestHeaders(refresh.task),
        signal: refresh.controller.signal,
      });
      const data = await response.json();
      if (manual !== refresh) return;
      if (!response.ok) {
        const message =
          data.code === "SOURCE_UPDATE_PENDING"
            ? localizeText("看板尚未更新，请重试。")
            : localizeServerError(data, response.status);
        throw new Error(message);
      }
      refresh.acquiring = false;
      refresh.checkedAt = data.checkedAt;
      // Resolve the selection only after acquisition. Changes during the POST need no additional reads.
      await loadUsage();
    } catch (error) {
      finishRefresh(refresh, error);
    }
  }

  function requestManualRefresh() {
    if (lifetime.signal.aborted || manual) return;
    const task = view.beginRuntimeTask("sync", { user: true, phase: "checking" });
    retireRead();
    const { promise, resolve } = Promise.withResolvers();
    const refresh = { task, resolve, acquiring: true, controller: new AbortController() };
    manual = refresh;
    refresh.timer = window.setTimeout(() => {
      finishRefresh(refresh, new Error(localizeText("刷新超时，请重试。")));
    }, 300_000);
    void acquire(refresh);
    return promise;
  }

  function retryAfter(signal, delay) {
    return new Promise((resolve) => {
      const wake = () => {
        signal.removeEventListener("abort", wake);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(wake, delay);
      signal.addEventListener("abort", wake, { once: true });
    });
  }

  async function publishedUsage(read, requiredSourceVersion) {
    const { task, controller } = read;
    const selection = { preset: state.preset, bucket: state.bucket, recentValue: state.recentValue };
    let attempts = 0;
    while (current === read) {
      const params = dashboardQueryParams(state, selection);
      params.set("published", "1");
      const response = await fetch(`/api/usage?${params}`, {
        headers: view.runtimeRequestHeaders(task),
        // Ordinary range requests may finish out of order. A manual follow-up is cancellable.
        signal: read.manual ? controller.signal : lifetime.signal,
      });
      if (current !== read) {
        // Drain an obsolete response so the connection can be reused without decoding its JSON.
        await response.body?.pipeTo(new WritableStream());
        return;
      }
      const data = await response.json().catch(() => null);
      if (current !== read) return;
      const pending = response.status === 409 && data?.code === "SOURCE_UPDATE_PENDING";
      if (
        response.ok &&
        (!data?.metadata || typeof data.metadata !== "object" || !data.summary || typeof data.summary !== "object")
      )
        throw new Error(localizeText("看板尚未更新，请重试。"));
      const imported = data?.usageVersion === null && !("sourceVersion" in data) && data.updatePending === false;
      const waiting =
        response.ok &&
        (data.provisional ||
          data.updatePending ||
          (read.manual && !imported && !(typeof data.usageVersion === "string" && data.usageVersion)));
      if (pending || waiting) {
        attempts++;
        if (!read.manual && attempts >= 30) throw new Error(localizeServerError(data, response.status));
        view.updateRuntimeTask(task, "source-pending");
        await retryAfter(controller.signal, read.manual ? Math.min(attempts, 5) * 1000 : 1000);
        continue;
      }
      if (!response.ok) {
        throw Object.assign(new Error(localizeServerError(data, response.status)), {
          status: response.status,
          body: data,
        });
      }
      if (requiredSourceVersion && data.sourceVersion !== requiredSourceVersion)
        throw new Error(localizeText("看板尚未更新，请重试。"));
      const { preset, recentValue } = selection;
      context.reconcileQuotaSourceSelection(data.metadata, selection);
      if (selection.preset !== preset || (preset === "recent" && selection.recentValue !== recentValue)) continue;
      return { data, selection };
    }
  }

  function readError(error) {
    if (!state.summary && error.body?.code === "USAGE_INDEX_UNAVAILABLE") {
      state.emptySummaryMessage = error.message;
      context.render();
      return;
    }
    if (context.isQuotaPreset(state.preset) && [409, 413].includes(error.status)) {
      if (error.body?.quota) state.quotaSnapshot = error.body.quota;
      state.summary = null;
      const status = context.quotaWindowAvailability(state.quotaSnapshot, state.preset);
      context.renderUnavailableQuota(status.available ? error.message : status.reason || error.message);
      if (error.body?.code !== "QUOTA_WINDOW_UNAVAILABLE") return new Error("限额统计暂不可用");
      return;
    }
    return new Error(`${restoreDisplayedRange() || "加载失败"}：${error.message}`);
  }

  async function loadUsage({ activity, requiredSourceVersion, confirmSync } = {}) {
    if (lifetime.signal.aborted) return;
    if (activity && manual) finishRefresh(manual);
    if (manual?.acquiring) return;
    const task =
      manual?.task ||
      activity ||
      view.beginRuntimeTask("statistics", {
        user: Boolean(state.metadata),
        phase: state.metadata ? "statistics" : "loading",
      });
    retireRead();
    const read = { task, activity, manual, controller: new AbortController() };
    current = read;
    if (manual) view.updateRuntimeTask(task, "statistics");
    let failure;
    try {
      const result = await publishedUsage(read, requiredSourceVersion);
      if (!result || current !== read) return;
      const { data, selection } = result;
      Object.assign(state, selection);
      scheduleDayChange(data.metadata.retention);
      state.metadata = data.metadata;
      state.summary = data.summary;
      state.emptySummaryMessage = null;
      state.emptySummaryRange = null;
      state.quotaSnapshot = data.summary.quota || data.quota || null;
      state.periodComparison = data.periodComparison || null;
      view.updateRuntimeTask(task, "dashboard");
      context.updateRangeControls();
      context.render();
      displayedRange = {
        label: selectedRangeLabel(state),
        selection: { ...selection, startDate: state.startDate, endDate: state.endDate },
      };
      await view.afterUsagePaint(read.controller.signal);
      if (current !== read) return;
      if (manual || !state.lastSuccessfulCheck || confirmSync)
        view.commitSuccessfulCheck(manual?.checkedAt || data.checkedAt);
      return data;
    } catch (error) {
      if (current !== read) return;
      if (activity || requiredSourceVersion) throw error;
      failure = read.manual ? error : readError(error);
    } finally {
      if (current === read) {
        current = null;
        if (read.manual) finishRefresh(read.manual, failure);
        else if (!activity) view.finishRuntimeTask(task, failure);
        refreshOnDayChange();
      }
    }
  }

  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    window.clearTimeout(dayTimer);
    dayDeadline = null;
    retireRead();
    if (manual) finishRefresh(manual);
    view.dispose();
  }

  return {
    initialize,
    renderStatus,
    renderRelativeCheckTime: view.renderRelativeCheckTime,
    setAutoRefreshErrorDetails: view.setAutoRefreshErrorDetails,
    beginRuntimeTask: view.beginRuntimeTask,
    updateRuntimeTask: view.updateRuntimeTask,
    finishRuntimeTask: view.finishRuntimeTask,
    runtimeNotice: view.runtimeNotice,
    runtimeRequestHeaders: view.runtimeRequestHeaders,
    loadUsage,
    requestManualRefresh,
    dispose,
  };
}
