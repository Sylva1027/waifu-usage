import {
  renderTokenMetrics,
  updateRangeAvailability,
  parseRecentValue,
  nextRecentState,
  nextPresetState,
  renderComparisonHtml as renderSharedComparisonHtml,
} from "../dashboard-view-utils.js";

import { createSourceManager, homeRowsFromMetadata } from "../source-view.js";
import {
  COMPARISON_PERIOD_ORDER,
  filterPeriodComparisonRows,
  nextComparisonSort,
  renderPeriodComparisonTableHtml,
  rangeLabel,
  QUOTA_MODE_LABELS,
  quotaWindowBounds,
  formatLocalClock,
  formatTokens,
  asDate,
  isQuotaPreset,
} from "../dashboard-render.js";
import { isPreviousWeeklyRange, isPreviousQuotaRange, hasSelectedCodexSource } from "../timeline-utils.js";
import {
  displayRecentValue,
  formatLocalDateTime,
  getLocale,
  initializeLocale,
  localizeQuotaReason,
  registerLocaleExtension,
  localizeText,
  setLocale,
  translatePage,
} from "../locale.js";
import {
  calendarParts,
  rangeCalendarZone,
  dateKey,
  monthStart,
  parseLocalDate,
  renderDatePickerHtml,
  selectDateRange,
} from "../calendar.js";
import { state } from "./app-state.js";
import { createLiteRuntime } from "./runtime.js";
import { formatAmount } from "./timeline.js";
import { createTimelineView } from "./timeline-view.js";

const $ = (selector) => document.querySelector(selector);
const timelineView = createTimelineView(state, applyDateRangeValues);
const sourceManager = createSourceManager({
  state,
  beginRuntimeTask: (...a) => runtime.beginRuntimeTask(...a),
  updateRuntimeTask: (...a) => runtime.updateRuntimeTask(...a),
  runtimeRequestHeaders: (...a) => runtime.runtimeRequestHeaders(...a),
  finishRuntimeTask: (...a) => runtime.finishRuntimeTask(...a),
  loadUsage: (...a) => runtime.loadUsage(...a),
  currentMetadata,
  reconcileQuotaSourceSelection,
});
const { view: importView, renderHomes, readExcludedHomes, renderSourceOptions } = sourceManager;
const QUOTA_UI_COPY = Object.freeze({
  unavailable: "此限额窗口当前不可用。",
  missingSnapshot: "尚无限额快照，请等待 Codex 写入限额记录。",
  waiting: "等待新的限额记录。",
  invalidBoundaries: "限额窗口边界无效。",
  asOf: "统计数据截至",
});

function updateLanguageButton() {
  const button = $("#languageToggle");
  if (!button) return;
  const english = getLocale() === "en-US";
  button.classList.toggle("active", english);
  button.setAttribute("aria-pressed", String(english));
  button.setAttribute("aria-label", english ? "English interface. Switch to Chinese" : "当前中文界面，点击切换到英文");
  button.title = english ? "Switch to Chinese" : "切换到 English";
  button.querySelector("[data-language='zh-CN']")?.classList.toggle("is-selected", !english);
  button.querySelector("[data-language='en-US']")?.classList.toggle("is-selected", english);
}

function quotaWindowAvailability(quotaSnapshot, preset) {
  const window = quotaSnapshot?.windows?.[preset];
  if (window?.state === "available") return { available: true, reason: "" };
  return {
    available: false,
    reason:
      (window?.reason ? localizeQuotaReason(window) : "") ||
      (quotaSnapshot ? QUOTA_UI_COPY.unavailable : QUOTA_UI_COPY.missingSnapshot),
  };
}

function formatLocalDateTimeWithZone(value) {
  const date = asDate(value);
  if (!date || Number.isNaN(date.getTime())) return "未知时间";
  const timeZone = state.metadata?.calendarContext?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const seconds = String(calendarParts(date, timeZone).second).padStart(2, "0");
  const zoneName = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName").value;
  const offset = zoneName.replace("GMT", "UTC");
  const timestamp =
    getLocale() === "en-US"
      ? formatLocalDateTime(date, getLocale(), timeZone)
      : `${dateKey(date, timeZone)} ${formatLocalClock(date, timeZone)}:${seconds}`;
  return `${timestamp} (${timeZone}, ${offset})`;
}

function quotaRangeAccessibleLabel(range) {
  const { start, end } = quotaWindowBounds(range);
  const mode = range?.quotaPreset || range?.preset;
  const name = range?.recentValue ? displayRecentValue(range.recentValue) : QUOTA_MODE_LABELS[mode] || "限额窗口";
  const interval =
    start && end
      ? `[${formatLocalDateTimeWithZone(start)}, ${formatLocalDateTimeWithZone(end)})`
      : localizeText("限额窗口边界不可用");
  if (getLocale() === "en-US") {
    const asOf = range?.asOf ? `; data as of ${formatLocalDateTimeWithZone(range.asOf)}` : "";
    const weekNote = isPreviousWeeklyRange(range)
      ? `; ${localizeText("仅显示有用量的日期")}`
      : isPreviousQuotaRange(range)
        ? `; ${localizeText("仅显示有用量的半小时")}`
        : "";
    return `${localizeText(name)} ${interval}${asOf}${weekNote}`;
  }
  const asOf = range?.asOf ? `；${QUOTA_UI_COPY.asOf} ${formatLocalDateTimeWithZone(range.asOf)}` : "";
  const weekNote = isPreviousWeeklyRange(range)
    ? "；仅显示有用量的日期"
    : isPreviousQuotaRange(range)
      ? "；仅显示有用量的半小时"
      : "";
  return `${name} ${interval}${asOf}${weekNote}`;
}

function renderMetrics(summary) {
  renderTokenMetrics(summary, $, formatAmount);
  $("#cacheHitRate").innerHTML =
    summary.cacheHitRate == null
      ? "—"
      : `${(summary.cacheHitRate * 100).toFixed(2)}<small class="metric-unit">%</small>`;
  $("#cacheHitRate").title = $("#cacheHitRate").textContent;
}

const periodComparisonTables = new Map();
const comparisonFields = { model: "models", repository: "repositories" };

function publishPeriodComparisonTable(comparison, kind) {
  const query = state[`${kind}ComparisonQuery`];
  const sort = activeSort(state[`${kind}ComparisonSort`]);
  const expanded = state.expandedPeriodCell?.kind === kind ? state.expandedPeriodCell : null;
  const viewKey = JSON.stringify([sort, query]);
  const previous = periodComparisonTables.get(kind);
  const sameView = previous?.viewKey === viewKey;
  // Responses are replaced as a unit. A keystroke in one table needn't
  // serialize the entire dataset or rebuild the other table.
  if (sameView && previous.data === comparison && previous.expanded === expanded) return;
  const rows = filterPeriodComparisonRows(comparison?.[comparisonFields[kind]] || []);
  const html = renderPeriodComparisonTableHtml(rows, {
    kind,
    query,
    sort,
    expanded,
    totals: comparison?.totals,
    formatAmount,
    keepNameSuffix: true,
  });
  if (previous?.html !== html) {
    const target = $(`#${kind}ComparisonTable`);
    const offset = sameView ? target.querySelector(".comparison-table-scroll")?.scrollTop : 0;
    target.innerHTML = html;
    const scroller = target.querySelector(".comparison-table-scroll");
    if (scroller && offset) scroller.scrollTop = offset;
  }
  periodComparisonTables.set(kind, { data: comparison, expanded, html, viewKey });
}

function activeSort(sort) {
  const period = state.summary?.range?.preset;
  if (sort.showIndicator || !COMPARISON_PERIOD_ORDER.includes(period)) return sort;
  return { period, direction: "desc", showIndicator: true };
}

function revealPeriodDetails(button) {
  const scroller = button.closest(".comparison-table-scroll");
  const row = button.closest("tr");
  const detail = row.nextElementSibling;
  if (!detail?.classList.contains("comparison-detail-row")) return;
  const bounds = scroller.getBoundingClientRect();
  const top = bounds.top + scroller.querySelector("thead").offsetHeight;
  const rowOffset = row.getBoundingClientRect().top - top;
  const clipped = detail.getBoundingClientRect().bottom - bounds.bottom;
  scroller.scrollTop += Math.min(rowOffset, Math.max(0, clipped));
  const below = detail.getBoundingClientRect().bottom - window.innerHeight + 12;
  if (below > 0) window.scrollBy(0, Math.min(below, Math.max(0, row.getBoundingClientRect().top - 12)));
}

function renderPeriodComparisons(comparison) {
  for (const kind of Object.keys(comparisonFields)) publishPeriodComparisonTable(comparison, kind);
}

function renderComparison({ comparison, range }) {
  const container = $("#comparisonSummary");
  const previous = comparison?.previousTotals?.total;
  container.hidden =
    !comparison?.previousRange ||
    comparison.currentAvailable === false ||
    previous == null ||
    (previous === 0 && comparison.totalDelta === 0);
  container.innerHTML = container.hidden
    ? ""
    : renderSharedComparisonHtml(comparison, range, range.preset, formatAmount);
  if (container.hidden) return;
  const pace = container.children[1];
  pace.hidden =
    comparison.averageDelta === comparison.totalDelta && comparison.percentChange === comparison.averagePercentChange;
  if (!pace.hidden && Number.isFinite(comparison.averageBaselineTotal)) {
    const baseline = formatTokens(comparison.averageBaselineTotal);
    pace.querySelector("span").textContent = localizeText("较上期均速");
    pace.title =
      getLocale() === "en-US"
        ? `At the previous period's average rate, ${baseline} tokens by now`
        : `按上期平均用量折算，当前进度为 ${baseline} tokens`;
  }
  if (previous === 0) {
    for (const percent of container.querySelectorAll(".comparison-item > small")) {
      if (percent.textContent === "—") percent.hidden = true;
    }
  }
}

function currentMetadata() {
  return state.metadata;
}

function renderUnavailableQuota(reason, range = null) {
  const message = reason || QUOTA_UI_COPY.waiting;
  const unavailable = range || {
    preset: state.preset,
    quotaState: "waiting",
    asOf: state.quotaSnapshot?.asOf || state.now,
    bucket: state.preset === "quota_5h" ? "quota_30m" : "quota_24h",
  };
  state.emptySummaryMessage = message;
  state.emptySummaryRange = unavailable;
  $("#initialPanel").hidden = true;
  $("#dashboard").hidden = false;
  $(".metrics").hidden = true;
  $(".period-comparison-grid").removeAttribute("data-period");
  $("#rangeLabel").textContent = "";
  $("#rangeLabel").title = quotaRangeAccessibleLabel(unavailable);
  renderComparison({ comparison: null, range: unavailable });
  timelineView.showMessage(message);
  $("#timelinePanelTitle").textContent = localizeText(QUOTA_MODE_LABELS[unavailable.preset]);
  renderPeriodComparisons(state.periodComparison);
  updatePresetButtons();
  updateDateRangeControl();
}

function renderEmptySummaryState() {
  if (isQuotaPreset(state.preset) && state.emptySummaryRange) {
    const status = quotaWindowAvailability(state.quotaSnapshot, state.preset);
    renderUnavailableQuota(status.reason || state.emptySummaryMessage, state.emptySummaryRange);
    return;
  }
  timelineView.dismiss();
  $("#dashboard").hidden = true;
  $("#initialPanel").hidden = false;
}

function compactRange(start, end) {
  if (!end || end === start) return start.replaceAll("-", ".");
  const finish = start.slice(0, 4) === end.slice(0, 4) ? end.slice(5) : end;
  return `${start} — ${finish}`.replaceAll("-", ".");
}

function retainedDatesLabel() {
  const retention = state.metadata?.retention;
  if (!retention) return "";
  return getLocale() === "en-US"
    ? `Last ${retention.days} days, from ${retention.startDate}`
    : `近 ${retention.days} 天，自 ${retention.startDate} 起`;
}

function chartRangeLabel(summary) {
  const { range } = summary;
  const zone = rangeCalendarZone(range);
  if (range.quotaWindow || isQuotaPreset(range.preset)) {
    const { start, end } = quotaWindowBounds(range);
    if (!start || !end) return localizeText(rangeLabel(summary));
    const first = dateKey(start, zone);
    const last = dateKey(end, zone);
    if ((range.quotaPreset || range.preset) === "quota_week") return compactRange(first, last);
    const left = `${first.replaceAll("-", ".")} ${formatLocalClock(start, zone)}`;
    const finish =
      first === last ? "" : `${(first.slice(0, 4) === last.slice(0, 4) ? last.slice(5) : last).replaceAll("-", ".")} `;
    return `${left} — ${finish}${formatLocalClock(end, zone)}`;
  }
  if (!range.start || !range.end) return localizeText(rangeLabel(summary));
  const dates = compactRange(dateKey(asDate(range.start), zone), dateKey(asDate(range.end), zone));
  const rollup = { week: "按周合并", month: "按月合并" }[range.bucket];
  if (!rollup) return dates;
  return getLocale() === "en-US" ? `${dates} (${localizeText(rollup)})` : `${dates}（${rollup}）`;
}

function render() {
  const summary = state.summary;
  const metadata = currentMetadata();
  if (!summary || !metadata) {
    renderEmptySummaryState();
    return;
  }
  const displayedPreset = summary.range?.preset || state.preset;
  const quotaWindow = summary.quota?.windows?.[displayedPreset];
  const quotaState = summary.range?.quotaState ?? quotaWindow?.state;
  const quotaReason =
    quotaWindow?.reason && getLocale() === "en-US"
      ? localizeQuotaReason(quotaWindow)
      : (summary.range?.quotaReason ?? quotaWindow?.reason);
  if (isQuotaPreset(displayedPreset) && quotaState !== "available") {
    renderUnavailableQuota(quotaReason || QUOTA_UI_COPY.waiting, {
      ...summary.range,
      quotaState: quotaState || "missing",
      quotaReason: quotaReason || QUOTA_UI_COPY.waiting,
    });
    renderSources(metadata);
    return;
  }
  $("#initialPanel").hidden = true;
  $("#dashboard").hidden = false;
  if (summary.range.coverage === "outside") {
    $(".metrics").hidden = true;
    $(".period-comparison-grid").removeAttribute("data-period");
    $("#rangeLabel").textContent = "";
    $("#rangeLabel").title = retainedDatesLabel();
    renderComparison({ comparison: null, range: summary.range });
    renderPeriodComparisons(state.periodComparison);
    timelineView.showMessage("所选日期已超出保留范围", { canViewAll: true });
    renderSources(metadata);
    return;
  }
  $(".metrics").hidden = false;
  $(".period-comparison-grid").dataset.period = displayedPreset;
  renderMetrics(summary);
  const quotaMode = isQuotaPreset(displayedPreset) || Boolean(summary.range?.quotaWindow);
  renderComparison(summary);
  renderPeriodComparisons(state.periodComparison);
  const rangeNode = $("#rangeLabel");
  rangeNode.textContent = chartRangeLabel(summary);
  const rangeStart = asDate(summary.range.start);
  const rangeEnd = asDate(summary.range.end);
  const zone = rangeCalendarZone(summary.range);
  const dateOptions = zone === "local" ? {} : { timeZone: zone };
  rangeNode.title = quotaMode
    ? quotaRangeAccessibleLabel(summary.range)
    : rangeStart && rangeEnd
      ? zone === "utc"
        ? `${rangeStart.toISOString()} 至 ${rangeEnd.toISOString()}`
        : `${rangeStart.toLocaleString(getLocale(), dateOptions)} 至 ${rangeEnd.toLocaleString(getLocale(), dateOptions)}`
      : rangeNode.textContent;
  if (displayedPreset === "all" && metadata.retention) rangeNode.title += ` · ${retainedDatesLabel()}`;
  timelineView.render(summary);
  renderSources(metadata);
}

function renderSources(metadata) {
  renderHomes(homeRowsFromMetadata(metadata), { canModify: true, excludedIds: state.excludedHomes, sortByUsage: true });
  const dialog = $("#importDialog");
  if (dialog.hidden) return;
  const picker = $("#sourcePicker");
  const selected = document.activeElement?.dataset.sourceId;
  const offset = picker.scrollTop;
  renderSourceOptions();
  translatePage(dialog);
  picker.scrollTop = offset;
  if (selected) picker.querySelector(`[data-source-id="${CSS.escape(selected)}"]`)?.focus({ preventScroll: true });
}

function updatePresetButtons() {
  const hasCodex = selectedCodexAvailable();
  for (const button of document.querySelectorAll("button[data-preset], button[data-quota-mode]")) {
    const { preset, quotaMode } = button.dataset;
    const active = (preset || quotaMode) === state.preset;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    if (preset === "all" && state.metadata?.retention) {
      button.title = retainedDatesLabel();
      button.setAttribute("aria-label", `${getLocale() === "en-US" ? "All" : "全部"} · ${button.title}`);
    }
    if (!quotaMode) continue;
    button.disabled = !hasCodex;
    const name = localizeText(QUOTA_MODE_LABELS[quotaMode]);
    const status = quotaWindowAvailability(state.quotaSnapshot, quotaMode);
    button.title = button.disabled || status.available ? name : `${name}\n${localizeText(status.reason)}`;
  }
  updateRecentControls(hasCodex);
}

function updateRangeControls() {
  updateRangeAvailability(state);
  updatePresetButtons();
  if (state.datePickerField && state.metadata?.retention) {
    // A published read can move the bounds while the user is picking the second date.
    state.datePickerDraft = clipDateSelection(state.datePickerDraft);
    if (!state.datePickerDraft.startDate) state.datePickerField = "start";
    const focused = document.activeElement?.dataset.date;
    renderDatePicker(state.datePickerField, focused && clampDate(focused));
    if (focused) $('#dateRangePicker [tabindex="0"]').focus({ preventScroll: true });
  } else updateDateRangeControl();
}

function selectedCodexAvailable(metadata = currentMetadata()) {
  return hasSelectedCodexSource(homeRowsFromMetadata(metadata || {}), state.excludedHomes);
}

function reconcileQuotaSourceSelection(metadata = currentMetadata(), selection = state) {
  if (!selectedCodexAvailable(metadata)) {
    if (
      isQuotaPreset(selection.preset) ||
      (selection.preset === "recent" && ["上一个5h", "上周"].includes(selection.recentValue))
    ) {
      selection.preset = "today";
      selection.bucket = "hour";
    }
    if (["上一个5h", "上周"].includes(selection.recentValue)) selection.recentValue = "上个月";
  }
  if (selection === state) {
    updatePresetButtons();
  }
}

function recentLabel(value) {
  const label = { "7天": "近 7 天", "30天": "近 30 天" }[value];
  return label ? localizeText(label) : displayRecentValue(value);
}

function updateRecentControls(hasCodex = selectedCodexAvailable()) {
  const active = state.preset === "recent";
  const quota = state.quotaSnapshot || state.summary?.quota;
  $("#recentMenuButton").classList.toggle("active", active);
  $("#recentLabel").textContent = active ? recentLabel(state.recentValue) : localizeText("更多");
  for (const option of document.querySelectorAll("[data-recent-option]")) {
    if (option.dataset.rollingOption) {
      option.dataset.historyOption ??= option.dataset.recentOption;
      option.dataset.recentOption = state.metadata?.retention
        ? option.dataset.rollingOption
        : option.dataset.historyOption;
      const label = recentLabel(option.dataset.recentOption);
      if (option.textContent !== label) option.textContent = label;
    }
    const mode = { 上一个5h: "quota_5h", 上周: "quota_week" }[option.dataset.recentOption];
    option.disabled = Boolean(mode && (!hasCodex || quota?.previousWindows?.[mode]?.state !== "available"));
    option.setAttribute("aria-selected", String(active && option.dataset.recentOption === state.recentValue));
  }
}

function clampDate(value) {
  const limits = state.metadata?.retention;
  if (!limits) return value;
  if (value < limits.startDate) return limits.startDate;
  if (value > limits.endDate) return limits.endDate;
  return value;
}

function clipDateSelection({ startDate, endDate }) {
  const limits = state.metadata?.retention;
  if (!limits || !startDate) return { startDate, endDate };
  if ((endDate || startDate) < limits.startDate || startDate > limits.endDate) return { startDate: "", endDate: "" };
  return { startDate: clampDate(startDate), endDate: endDate && clampDate(endDate) };
}

function datePickerViewDate() {
  const date = state.datePickerView || parseLocalDate(state.startDate) || serviceCalendarDate();
  return parseLocalDate(clampDate(dateKey(date)));
}

function serviceCalendarDate() {
  return parseLocalDate(
    state.metadata?.retention?.endDate || dateKey(new Date(), state.metadata?.calendarContext?.timeZone || "local"),
  );
}

function updateDateRangeControl() {
  const button = $("#dateRangeButton");
  if (!button) return;
  // 只展示正在生效或正在挑选的范围；切回预设后旧的自定义日期保留在 state 里供下次预填，但不再显示。
  const requested = state.datePickerDraft || (state.preset === "custom" ? state : { startDate: "", endDate: "" });
  const range = clipDateSelection(requested);
  $("#dateRangeText").textContent = range.startDate
    ? compactRange(range.startDate, range.endDate)
    : localizeText("自定义");
  button.classList.toggle("has-range", Boolean(range.startDate));
  button.classList.toggle("active", state.preset === "custom");
  const clipped = range.startDate !== requested.startDate || range.endDate !== requested.endDate;
  const original = clipped && `${localizeText("原选日期")} ${compactRange(requested.startDate, requested.endDate)}`;
  const label = [localizeText("打开日期范围日历"), range.startDate, range.endDate, original, retainedDatesLabel()]
    .filter(Boolean)
    .join(" ");
  button.setAttribute("aria-label", label);
  button.title = label;
}

function renderDatePicker(field, focusedDate) {
  const picker = $("#dateRangePicker");
  if (!picker) {
    return;
  }
  const range = state.datePickerDraft || state;
  const viewDate = datePickerViewDate();
  picker.innerHTML = renderDatePickerHtml({
    field,
    viewDate,
    startDate: range.startDate,
    endDate: range.endDate,
  });
  const limits = state.metadata?.retention;
  if (limits) {
    const month = dateKey(viewDate).slice(0, 7);
    picker.querySelector('[data-date-picker-action="prev"]').disabled = month <= limits.startDate.slice(0, 7);
    picker.querySelector('[data-date-picker-action="next"]').disabled = month >= limits.endDate.slice(0, 7);
    for (const day of picker.querySelectorAll("[data-date]"))
      day.disabled = day.dataset.date !== clampDate(day.dataset.date);
  }
  const today = picker.querySelector(`[data-date="${dateKey(serviceCalendarDate())}"]`);
  today?.setAttribute("aria-current", "date");
  const selected =
    picker.querySelector(`[data-date="${focusedDate || range.startDate}"]:enabled`) ||
    today ||
    picker.querySelector(".date-picker-day:not(.outside-month):enabled");
  for (const day of picker.querySelectorAll("[data-date]")) day.tabIndex = day === selected ? 0 : -1;
  updateDateRangeControl();
}

function previewDates(value) {
  if (state.datePickerField !== "end") return;
  if (value && clampDate(value) !== value) value = "";
  const start = state.datePickerDraft.startDate;
  const [low, high] = value ? [start, value].sort() : ["", ""];
  for (const day of $("#dateRangePicker").querySelectorAll("[data-date]")) {
    const date = day.dataset.date;
    day.classList.toggle("preview", date > low && date < high);
    day.classList.toggle("preview-end", date === value);
  }
}

function navigateCalendar(event) {
  const day = event.target.closest("[data-date]");
  if (!day || event.altKey || event.ctrlKey || event.metaKey) return;
  const date = parseLocalDate(day.dataset.date);
  const weekday = (date.getDay() + 6) % 7;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[event.key];
  if (step !== undefined) {
    date.setDate(date.getDate() + step);
  } else if (event.key === "PageUp" || event.key === "PageDown") {
    const month = date.getMonth() + (event.key === "PageUp" ? -1 : 1);
    const lastDay = new Date(date.getFullYear(), month + 1, 0).getDate();
    date.setMonth(month, Math.min(date.getDate(), lastDay));
  } else return;
  event.preventDefault();
  const value = clampDate(dateKey(date));
  const bounded = parseLocalDate(value);
  const view = datePickerViewDate();
  if (bounded.getMonth() !== view.getMonth() || bounded.getFullYear() !== view.getFullYear()) {
    state.datePickerView = monthStart(bounded);
    renderDatePicker(state.datePickerField, value);
  }
  const target = $("#dateRangePicker").querySelector(`[data-date="${value}"]`);
  day.tabIndex = -1;
  target.tabIndex = 0;
  target.focus({ preventScroll: true });
  previewDates(value);
}

function closeDatePickers() {
  if (!state.datePickerField) return;
  state.datePickerField = "";
  state.datePickerDraft = null;
  $("#dateRangePicker").hidden = true;
  $("#dateRangeButton").setAttribute("aria-expanded", "false");
  updateDateRangeControl();
}

function setDatePickerOpen(open) {
  if (!open) {
    closeDatePickers();
    return;
  }
  setRecentMenuOpen(false);
  state.datePickerDraft = clipDateSelection(state);
  state.datePickerView = monthStart(parseLocalDate(state.datePickerDraft.startDate) || serviceCalendarDate());
  state.datePickerField = "start";
  renderDatePicker("start");
  $("#dateRangePicker").hidden = false;
  $("#dateRangeButton").setAttribute("aria-expanded", "true");
}

function applyDateRangeValues(startDate, endDate) {
  state.startDate = startDate;
  state.endDate = endDate;
  Object.assign(state, nextPresetState(state, "custom"));
  updatePresetButtons();
  updateDateRangeControl();
  refreshViewForFilters();
}

function clearDateRangeSelection() {
  // 清空正在挑选的草稿与已保存的自定义日期；若自定义范围已生效，过滤也一并撤掉，回到默认“今日”（与刷新页面等效）。
  state.datePickerDraft = { startDate: "", endDate: "" };
  state.datePickerField = "start";
  state.startDate = "";
  state.endDate = "";
  if (state.preset === "custom") {
    Object.assign(state, nextPresetState(state, "today"));
    updatePresetButtons();
    refreshViewForFilters();
  }
  renderDatePicker("start");
  $("#dateRangeButton").focus({ preventScroll: true });
}

function selectDatePickerDate(field, value) {
  if (value !== clampDate(value)) return;
  const next = selectDateRange({ ...state.datePickerDraft, field }, value);
  if (!next) return;
  state.datePickerDraft = { startDate: next.startDate, endDate: next.endDate };
  if (next.complete) {
    applyDateRangeValues(next.startDate, next.endDate);
    closeDatePickers();
    $("#dateRangeButton").focus({ preventScroll: true });
    return;
  }
  state.datePickerField = next.field;
  renderDatePicker(next.field);
  $("#dateRangePicker").querySelector(`[data-date="${next.startDate}"]`)?.focus({ preventScroll: true });
}

function shiftDatePickerMonth(field, offset) {
  const current = datePickerViewDate();
  state.datePickerView = new Date(current.getFullYear(), current.getMonth() + offset, 1);
  renderDatePicker(field);
}

function setRecentMenuOpen(open) {
  const menu = $("#recentRangeMenu");
  const button = $("#recentMenuButton");
  if (!open && menu.hidden) return;
  if (open) closeDatePickers();
  const restoreFocus = !open && menu.contains(document.activeElement);
  button.setAttribute("aria-expanded", String(open));
  menu.hidden = !open;
  if (open) {
    const current = menu.querySelector('[aria-selected="true"]:enabled') || menu.querySelector("button:enabled");
    current?.focus({ preventScroll: true });
  } else if (restoreFocus) {
    button.focus({ preventScroll: true });
  }
}

function activateRecentValue(value) {
  const next = nextRecentState(state, value);
  const option = [...document.querySelectorAll("[data-recent-option]")].find(
    (node) => node.dataset.recentOption === next.recentValue,
  );
  if (option?.disabled) return;
  if (!parseRecentValue(next.recentValue)) {
    runtime.runtimeNotice("最近范围格式无效。请使用数字和天、周、月或年。");
    updateRecentControls();
    setRecentMenuOpen(false);
    return;
  }
  state.recentValue = next.recentValue;
  state.preset = next.preset;
  state.bucket = next.bucket;
  updatePresetButtons();
  updateDateRangeControl();
  setRecentMenuOpen(false);
  refreshViewForFilters();
}

function selectQuotaPreset(preset) {
  if (!selectedCodexAvailable()) return;
  state.preset = preset;
  state.bucket = preset === "quota_5h" ? "quota_30m" : "quota_24h";
  state.lastQuotaPreset = preset;
  updatePresetButtons();
  updateDateRangeControl();
  refreshViewForFilters();
}

function setLanguage(locale) {
  // setLocale translates existing content. The shared observer handles
  // inserted rows before paint, without a second walk through both tables.
  state.locale = setLocale(locale);
  updateLanguageButton();
  updatePresetButtons();
  updateDateRangeControl();
  if (state.datePickerField) renderDatePicker(state.datePickerField);
  render();
  runtime.renderStatus();
}

function refreshViewForFilters() {
  void runtime.loadUsage();
}
const runtime = createLiteRuntime({
  state,
  render,
  reconcileQuotaSourceSelection,
  updateRangeControls,
  renderUnavailableQuota,
  quotaWindowAvailability,
  isQuotaPreset,
});
if (typeof document !== "undefined") {
  registerLocaleExtension(
    {
      更多: "More",
      "近 7 天": "Last 7 days",
      "近 30 天": "Last 30 days",
      原选日期: "Original selection",
      所选日期已超出保留范围: "The selected dates are outside the retained history.",
      "点击或按 Enter 查看每日用量": "Click or press Enter for daily usage",
      读取用量: "Load usage",
      模型分布: "Models",
      模型构成: "By model",
      渠道构成: "By source",
      渠道分布: "Sources",
      显示全部模型: "Show all models",
      显示全部渠道: "Show all sources",
      同比流速: "vs. prior pace",
      较上期均速: "vs. prior pace",
      较昨日: "vs. yesterday",
      较上周: "vs. last week",
      较上月: "vs. last month",
      缓存读取: "Cache Read",
      推理: "Reasoning",
    },
    [],
  );
}
initializeLocale();
state.locale = getLocale();

function bindRangeControls() {
  $("#dateRangeButton").addEventListener("click", (event) => {
    setDatePickerOpen(!state.datePickerField);
    if (state.datePickerField && event.detail === 0)
      $('#dateRangePicker [data-date][tabindex="0"]').focus({ preventScroll: true });
  });

  $("#presetButtons").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-preset], button[data-quota-mode]");
    if (!button) {
      return;
    }
    closeDatePickers();
    setRecentMenuOpen(false);
    if (button.dataset.quotaMode) {
      selectQuotaPreset(button.dataset.quotaMode);
      return;
    }
    Object.assign(state, nextPresetState(state, button.dataset.preset));
    updatePresetButtons();
    updateDateRangeControl();
    refreshViewForFilters();
  });

  $("#dateRangePicker").addEventListener("keydown", navigateCalendar);
  $("#dateRangePicker").addEventListener("pointerover", (event) =>
    previewDates(event.target.closest("[data-date]")?.dataset.date),
  );
  $("#dateRangePicker").addEventListener("pointerleave", () => previewDates(null));
  document.addEventListener("focusin", (event) => {
    if (state.datePickerField && !event.target.closest(".date-range-controls")) closeDatePickers();
    if (!$("#autoRefreshErrorDetails").hidden && !event.target.closest(".auto-refresh-well"))
      runtime.setAutoRefreshErrorDetails(false);
  });
  $("#dateRangePicker").addEventListener("click", (event) => {
    const clear = event.target.closest("[data-date-picker-clear]");
    if (clear) {
      event.stopPropagation();
      if (!clear.disabled) {
        clearDateRangeSelection();
      }
      return;
    }
    const field = state.datePickerField || "start";
    const nav = event.target.closest("[data-date-picker-action]");
    if (nav) {
      event.stopPropagation();
      if (nav.disabled) return;
      shiftDatePickerMonth(field, nav.dataset.datePickerAction === "next" ? 1 : -1);
      const next = $("#dateRangePicker").querySelector(`[data-date-picker-action="${nav.dataset.datePickerAction}"]`);
      (next.disabled ? $('#dateRangePicker [tabindex="0"]') : next).focus({ preventScroll: true });
      return;
    }
    const day = event.target.closest("[data-date]");
    if (!day) return;
    event.stopPropagation();
    selectDatePickerDate(field, day.dataset.date);
  });
  $(".toolbar").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.datePickerField) {
      event.preventDefault();
      closeDatePickers();
      $("#dateRangeButton").focus({ preventScroll: true });
    }
  });

  $("#recentMenuButton").addEventListener("click", () => setRecentMenuOpen($("#recentRangeMenu").hidden));
  $("#recentMenuButton").addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    setRecentMenuOpen(true);
  });
  $("#recentRangeMenu").addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      setRecentMenuOpen(false);
      return;
    }
    const choices = [...event.currentTarget.querySelectorAll("button:enabled")];
    const current = choices.indexOf(document.activeElement);
    const next = {
      ArrowDown: (current + 1) % choices.length,
      ArrowUp: (current - 1 + choices.length) % choices.length,
      Home: 0,
      End: choices.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choices[next]?.focus({ preventScroll: true });
  });
  $("#recentRangeMenu").addEventListener("click", (event) => {
    const option = event.target.closest("[data-recent-option]");
    if (!option || option.disabled) {
      return;
    }
    event.stopPropagation();
    activateRecentValue(option.dataset.recentOption);
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".auto-refresh-well") && !$("#autoRefreshErrorDetails").hidden)
      runtime.setAutoRefreshErrorDetails(false);
    if (!event.target.closest(".recent-segment")) {
      setRecentMenuOpen(false);
    }
    if (!event.target.closest("#dateRangePicker, #dateRangeButton")) {
      closeDatePickers();
    }
  });

  $("#viewAllButton").addEventListener("click", () => {
    const button = $('button[data-preset="all"]');
    button.focus({ preventScroll: true });
    button.click();
  });
}

function bindRefreshControls() {
  $("#manualRefreshButton").addEventListener("click", () => void runtime.requestManualRefresh());
  $("#initialReadButton").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = localizeText("正在加载数据…");
    await runtime.requestManualRefresh();
    button.disabled = false;
    button.textContent = localizeText("读取用量");
    if ($("#initialPanel").hidden && $("#importDialog").hidden)
      $("#manualRefreshButton").focus({ preventScroll: true });
  });
  $("#autoRefreshError").addEventListener("click", () =>
    runtime.setAutoRefreshErrorDetails($("#autoRefreshErrorDetails").hidden),
  );
  $("#autoRefreshErrorBack").addEventListener("click", () => runtime.setAutoRefreshErrorDetails(false));
  $("#autoRefreshErrorDetails").addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    runtime.setAutoRefreshErrorDetails(false);
  });
}

function bindComparisonTables() {
  for (const kind of Object.keys(comparisonFields)) {
    const search = $(`#${kind}ComparisonSearch`);
    const table = $(`#${kind}ComparisonTable`);
    search.addEventListener("input", () => {
      state[`${kind}ComparisonQuery`] = search.value;
      publishPeriodComparisonTable(state.periodComparison, kind);
    });
    search.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      search.value = "";
      search.dispatchEvent(new Event("input"));
      search.blur();
    });
    table.addEventListener("click", (event) => {
      const sortButton = event.target.closest("[data-comparison-sort]");
      if (sortButton) {
        const { period } = sortButton.dataset;
        const stateKey = `${kind}ComparisonSort`;
        state[stateKey] = nextComparisonSort(activeSort(state[stateKey]), period);
        publishPeriodComparisonTable(state.periodComparison, kind);
        table.querySelector(`[data-comparison-sort][data-period="${period}"]`)?.focus({ preventScroll: true });
        return;
      }
      const button = event.target.closest("[data-period-expand]");
      if (!button) return;
      const { key, period } = button.dataset;
      const current = state.expandedPeriodCell;
      const close = current?.kind === kind && current.key === key && current.period === period;
      state.expandedPeriodCell = close ? null : { kind, key, period };
      renderPeriodComparisons(state.periodComparison);
      const restored = table.querySelector(
        `[data-period-expand][data-key="${CSS.escape(key)}"][data-period="${period}"]`,
      );
      restored?.focus({ preventScroll: true });
      if (restored && !close) revealPeriodDetails(restored);
    });
  }
}

function bindSourceControls() {
  $("#addImportButton").addEventListener("click", sourceManager.openImportDialog);
  $("#homeList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-import-action='remove']");
    if (!button) {
      return;
    }
    button.disabled = true;
    sourceManager.removeImportDirectory(button.dataset.importPath).catch(() => {
      button.disabled = false;
    });
  });
  $("#closeImportButton").addEventListener("click", sourceManager.closeImportDialog);
  $("#importForm").addEventListener("submit", sourceManager.submitImportDirectory);
  $("#rescanImportsButton").addEventListener("click", () => void sourceManager.scanImportDirectories());
  $("#importCandidates").addEventListener("change", sourceManager.updateImportButton);
  $("#pickImportDirectoryButton").addEventListener("click", sourceManager.pickImportDirectory);
  $("#sourcePicker").addEventListener("change", (event) => {
    const input = event.target.closest("input[data-source-id]");
    if (!input) {
      return;
    }
    sourceManager.setSourceOption(input.dataset.sourceId, input.checked);
  });
  $("#importDialog").addEventListener("click", (event) => {
    if (event.target.id === "importDialog") {
      sourceManager.closeImportDialog();
    }
  });
}

function bootDashboard() {
  updateLanguageButton();
  $("#languageToggle").addEventListener("click", () => {
    setLanguage(getLocale() === "en-US" ? "zh-CN" : "en-US");
  });
  timelineView.bind();
  bindRangeControls();
  bindRefreshControls();
  bindComparisonTables();
  bindSourceControls();
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && !$("#importDialog").hidden) sourceManager.trapDialogFocus(event, $("#importDialog"));
    if (event.key === "Escape") {
      if (!$("#importDialog").hidden) return sourceManager.closeImportDialog();
      if (!$("#recentRangeMenu").hidden) return setRecentMenuOpen(false);
      if (event.target.closest('[data-period-expand][aria-expanded="true"]')) {
        event.target.closest("[data-period-expand]").click();
        return;
      }
      if (!event.defaultPrevented) timelineView.dismiss();
    }
  });
  window.addEventListener("pagehide", () => {
    runtime.dispose();
    window.clearInterval(importView.timer);
  });
  state.excludedHomes = readExcludedHomes();
  runtime.initialize();
  updateRangeControls();
  void sourceManager.pollImportTask(true);
  void runtime.loadUsage().then(() => {
    if (!state.summary && !state.metadata) renderEmptySummaryState();
  });
  for (const control of document.querySelectorAll("[data-core-control]")) control.disabled = false;
}

if (typeof document !== "undefined") bootDashboard();
