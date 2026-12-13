import { rangeCalendarZone } from "../calendar.js";
import {
  asDate,
  displayModelName,
  formatTokens,
  formatUsageTooltip,
  isQuotaPreset,
  renderNameHtml,
  usageValue,
} from "../dashboard-render.js";
import {
  timelineSlotDates,
  timelineSlotRangeTitle,
  timelineTokenAriaLabel,
  usageTooltipPosition,
} from "../dashboard-view-utils.js";
import { escapeHtml } from "../html-utils.js";
import { formatLocalDateTime, getLocale, localizeText, translatePage } from "../locale.js";
import { MAX_TIMELINE_SLOTS } from "../timeline-utils.js";
import {
  assignPatterns,
  chartPattern,
  drawTimeline,
  formatAmount,
  seriesValue,
  visibleTimelineRows,
} from "./timeline.js";

const $ = (selector) => document.querySelector(selector);
function intervalLabel(row, range) {
  if (range.bucket === "hour" && /^\d{4}-\d\d-\d\d \d\d:00$/.test(row.key)) {
    const hour = Number(row.key.slice(11, 13));
    return `${row.key.replaceAll("-", ".")} – ${String(hour + 1).padStart(2, "0")}:00`;
  }
  return timelineSlotRangeTitle(row, range) || String(row.key).replaceAll("-", ".");
}

function formatShare(value, total) {
  if (!total) return "—";
  const percent = ((value / total) * 100).toFixed(1);
  if (value > 0 && percent === "0.0") return "<0.1%";
  if (value < total && percent === "100.0") return ">99.9%";
  return `${percent}%`;
}

function tooltipSeries(name, mode) {
  const mark = chartPattern(name, mode).css;
  const label = mode === "model" ? displayModelName(name) : name;
  return `<span class="tooltip-series" data-i18n-skip>
    <i aria-hidden="true" style="background:${mark}"></i>${escapeHtml(label)}
  </span>`;
}

function timelineBreakdownReady(rows, mode) {
  return (
    mode === "channel" ||
    rows
      .filter((r) => usageValue(r.total, "total") > 0)
      .every(
        (r) =>
          Array.isArray(r.models) &&
          Math.abs(r.models.reduce((s, m) => s + usageValue(m.total, "total"), 0) - usageValue(r.total, "total")) <
            1e-6,
      )
  );
}

export function createTimelineView(state, openDates) {
  let timeline = null;
  let bars = [];
  let focusIndex = 0;
  let pinnedSeries = null;
  let previewSeries = null;
  let activeBar = null;
  let activeLegendItem = null;

  function canOpenWeek() {
    const range = timeline?.range;
    return state.metadata?.retention && range?.preset === "all" && range.bucket === "week" && !timeline.singleInterval;
  }

  function openWeek(bar) {
    if (!bar || !canOpenWeek()) return;
    const dates = timelineSlotDates(bar.row, timeline.range);
    if (!dates) return;
    hideUsageTooltip();
    openDates(dates.startDate, dates.endDate);
  }

  function quotaTimelineSlotInfo(row, range) {
    if (!isQuotaPreset(range.preset) && !range.quotaWindow) return null;
    const startMs = Number(row?.slotStartMs ?? row?.key);
    const endMs = Number(row?.slotEndExclusiveMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
    const start = new Date(startMs);
    const end = new Date(endMs);
    const zone = rangeCalendarZone(range);
    const timestamp = (value) => formatLocalDateTime(value, getLocale(), zone === "local" ? undefined : zone);
    const title = `${timestamp(start)} – ${timestamp(end)}`;
    const asOf = asDate(range.asOf || state.quotaSnapshot?.asOf);
    const note =
      asOf && asOf.getTime() > startMs && asOf.getTime() < endMs ? localizeText(`统计截至 ${timestamp(asOf)}`) : "";
    return { title, note };
  }

  function selectedSlot(row, mode) {
    if (!pinnedSeries) return null;
    const value = seriesValue(row, mode, pinnedSeries);
    return { name: pinnedSeries, value, share: formatShare(value, usageValue(row.total)) };
  }

  function formatTimelineTooltip(row, mode, range) {
    const info = quotaTimelineSlotInfo(row, range);
    const hint = canOpenWeek() ? localizeText("点击或按 Enter 查看每日用量") : info?.note;
    const note = hint ? `<div class="usage-tooltip-note">${escapeHtml(hint)}</div>` : "";
    const title = info?.title || intervalLabel(row, range);
    const selection = selectedSlot(row, mode);
    if (!selection && mode === "channel") {
      return formatUsageTooltip(row, title, { formatAmount, rangeDetails: state.summary?.details }) + note;
    }
    const heading = `<div class="usage-tooltip-title">${escapeHtml(title)}</div>${note}`;
    const total = `<div class="usage-tooltip-grid"><span>总 tokens</span><span>${formatAmount(usageValue(row.total))}</span></div>`;
    if (selection) {
      return `${heading}<div class="tooltip-selection">
      ${tooltipSeries(selection.name, mode)}
      <div><strong>${formatAmount(selection.value)}</strong><span>${escapeHtml(selection.share)}</span></div>
    </div>${total}`;
    }
    const models = [...(row.models || [])].sort(
      (a, b) => usageValue(b.total) - usageValue(a.total) || a.name.localeCompare(b.name),
    );
    if (!models.length) return heading + total;
    return `${heading}${total}<div class="usage-tooltip-subtitle">模型</div>
    <div class="usage-tooltip-grid">
      ${models.map((model) => `${tooltipSeries(model.name, mode)}<span>${formatAmount(usageValue(model.total))}</span>`).join("")}
    </div>`;
  }

  function timelineAccessibleLabel(row, mode, range) {
    const info = quotaTimelineSlotInfo(row, range);
    const title = info ? [info.title, info.note].filter(Boolean).join(", ") : intervalLabel(row, range);
    const selection = selectedSlot(row, mode);
    const series = selection
      ? `${selection.name} ${formatTokens(selection.value)} tokens, ${selection.share}`
      : ((mode === "model" ? row.models : row.channels) || [])
          .map((r) => `${r.name} ${formatTokens(usageValue(r.total))}`)
          .join(", ");
    return [
      title,
      `${formatTokens(usageValue(row.total))} tokens`,
      series,
      canOpenWeek() && localizeText("点击或按 Enter 查看每日用量"),
    ]
      .filter(Boolean)
      .join(", ");
  }

  function hideUsageTooltip() {
    if (activeBar) {
      $("#timelineCursor").hidden = true;
      activeBar = null;
      const chart = $("#timelineChart");
      chart.style.cursor = "";
      if (chart.getAttribute("aria-label") !== chart.dataset.chartAriaLabel)
        chart.setAttribute("aria-label", chart.dataset.chartAriaLabel);
    }
    activeLegendItem = null;
    const tooltip = $("#usageTooltip");
    if (!tooltip.hidden) tooltip.hidden = true;
  }

  function showUsageTooltip(html, anchor) {
    const tooltip = $("#usageTooltip");
    tooltip.innerHTML = html;
    translatePage(tooltip);
    tooltip.hidden = false;
    tooltip.scrollTop = 0;
    positionUsageTooltip(anchor);
  }

  function positionUsageTooltip(anchor) {
    const tooltip = $("#usageTooltip");
    if (!tooltip || tooltip.hidden) {
      return;
    }
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const button = anchor.closest?.("[data-series]");
    let position;
    if (button) {
      // Leave both the graph and its key clear while following one series.
      const legend = $("#timelineLegend").getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const below = legend.bottom + 10;
      const above = legend.top - height - 10;
      const beside = rect.left - width - 12;
      const stacked = below + height + 8 <= window.innerHeight || above >= 8;
      const top = below + height + 8 <= window.innerHeight ? below : above;
      position = {
        left: Math.max(8, stacked || beside < 8 ? Math.min(rect.right - width, window.innerWidth - width - 8) : beside),
        top: stacked ? top : Math.max(8, Math.min(rect.top, window.innerHeight - height - 8)),
      };
    } else if (activeBar && !timeline.singleInterval) {
      // Anchor to the entire bucket. The readout should never cover the selected
      // bar or follow small movements within the same time slot.
      const rect = $("#timelineChart").getBoundingClientRect();
      const start = rect.left + activeBar.x;
      const after = start + activeBar.width + 10;
      const before = start - width - 10;
      position = {
        left: before >= 8 && after + width > rect.right ? before : after,
        top: Math.max(8, Math.min(rect.top + activeBar.y, window.innerHeight - height - 8)),
      };
    } else {
      position = usageTooltipPosition(
        anchor.clientX,
        anchor.clientY,
        width,
        height,
        window.innerWidth,
        window.innerHeight,
      );
    }
    tooltip.style.left = `${position.left}px`;
    tooltip.style.top = `${position.top}px`;
  }

  function scrollUsageTooltip(deltaY) {
    const tooltip = $("#usageTooltip");
    if (!tooltip || tooltip.hidden || !deltaY) return false;
    const maxScroll = tooltip.scrollHeight - tooltip.clientHeight;
    const nextScroll = Math.min(maxScroll, Math.max(0, tooltip.scrollTop + deltaY));
    if (maxScroll <= 0 || nextScroll === tooltip.scrollTop) return false;
    tooltip.scrollTop = nextScroll;
    return true;
  }

  function showLegendTooltip(button) {
    if (!button || !timeline) return hideUsageTooltip();
    if (activeLegendItem === button) return;
    const row = timeline.groups.find((group) => group.name === button.dataset.series);
    if (!row) return hideUsageTooltip();
    hideUsageTooltip();
    activeLegendItem = button;
    showUsageTooltip(
      formatUsageTooltip(row, null, {
        formatAmount,
        modelNames: timeline.mode === "model",
        rangeDetails: state.summary?.details,
      }),
      button,
    );
  }

  function showTimelineTooltip(bar, anchor) {
    if (!bar || !timeline) return hideUsageTooltip();
    const chart = $("#timelineChart");
    const { row } = bar;
    if (activeBar === bar && anchor !== chart) {
      if (timeline.singleInterval) positionUsageTooltip(anchor);
      return;
    }
    activeBar = bar;
    if (canOpenWeek()) chart.style.cursor = "pointer";
    activeLegendItem = null;
    focusIndex = bars.indexOf(bar);
    const cursor = $("#timelineCursor");
    cursor.style.left = `${bar.x}px`;
    cursor.style.top = `${bar.y}px`;
    cursor.style.width = `${bar.width}px`;
    cursor.style.height = `${bar.height}px`;
    cursor.hidden = false;
    if (anchor === chart) {
      const rect = chart.getBoundingClientRect();
      anchor = { clientX: rect.left + bar.x + bar.width / 2, clientY: rect.top + bar.y + bar.height / 2 };
    }
    const { mode, range } = timeline;
    showUsageTooltip(formatTimelineTooltip(row, mode, range), anchor);
    if (document.activeElement === chart) {
      const label = localizeText(timelineAccessibleLabel(row, mode, range));
      if (chart.getAttribute("aria-label") !== label) chart.setAttribute("aria-label", label);
    }
  }

  function updateTimelineModeButtons() {
    for (const button of document.querySelectorAll("[data-timeline-mode]")) {
      const selected = button.dataset.timelineMode === state.timelineMode;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }

  function repaintTimeline() {
    if (!timeline) return;
    bars = drawTimeline($("#timelineChart"), { ...timeline, pinned: pinnedSeries, preview: previewSeries });
  }

  function clearSeriesPreview() {
    if (!previewSeries) return;
    previewSeries = null;
    updateSeriesHighlight();
  }

  function updatePinnedLabel() {
    const button = $("#clearSeries");
    button.hidden = !pinnedSeries;
    if (!timeline) return;
    const { singleInterval, rows, mode, range } = timeline;
    const name = pinnedSeries && mode === "model" ? displayModelName(pinnedSeries) : pinnedSeries;
    if (name) {
      const action = localizeText(mode === "model" ? "显示全部模型" : "显示全部渠道");
      button.querySelector("span").textContent = name;
      button.title = `${name}\n${action}`;
      button.setAttribute("aria-label", button.title);
    }
    const canvas = $("#timelineChart");
    canvas.dataset.chartAriaLabel = singleInterval
      ? timelineAccessibleLabel(rows[0], mode, range)
      : timelineTokenAriaLabel(range, mode, name);
    canvas.setAttribute("aria-label", canvas.dataset.chartAriaLabel);
  }

  function updateSeriesHighlight() {
    const active = pinnedSeries ?? previewSeries;
    for (const button of $("#timelineLegend").querySelectorAll("[data-series]")) {
      button.setAttribute("aria-pressed", String(button.dataset.series === pinnedSeries));
      button.classList.toggle("series-muted", Boolean(active && button.dataset.series !== active));
    }
    repaintTimeline();
  }

  function dismissTimeline() {
    hideUsageTooltip();
    if (!pinnedSeries && !previewSeries) return;
    pinnedSeries = previewSeries = null;
    updatePinnedLabel();
    updateSeriesHighlight();
  }

  function renderLegend(groups, mode, total) {
    const legend = $("#timelineLegend");
    const columns = groups.length <= 3 ? groups.length : groups.length <= 6 && groups.length > 4 ? 3 : 4;
    legend.style.setProperty("--legend-columns", String(columns));
    const focusedName = legend.contains(document.activeElement) ? document.activeElement.dataset.series : null;
    const scrollTop = focusedName ? legend.scrollTop : 0;
    const single = groups.length === 1;
    $("#detailPanelTitle").textContent = localizeText(mode === "model" ? "模型分布" : "渠道分布");
    $(".main-grid").classList.toggle("single-series", single);
    $("#detailPanel").hidden = !groups.length;
    legend.innerHTML = groups
      .map((row) => {
        const name = mode === "model" ? displayModelName(row.name) : row.name;
        const value = usageValue(row.total);
        const percent = (value / total) * 100;
        const share = formatShare(value, total);
        const muted = pinnedSeries && pinnedSeries !== row.name;
        const pressed = single ? "" : `aria-pressed="${row.name === pinnedSeries}"`;
        return `<li><button type="button" class="timeline-legend-item${muted ? " series-muted" : ""}"
      data-series="${escapeHtml(row.name)}" data-usage-tooltip ${pressed}
      aria-label="${escapeHtml(name)}, ${formatTokens(value)} tokens, ${escapeHtml(share)}">
      <span class="timeline-legend-swatch" aria-hidden="true"></span>
      <span class="bar-name">${renderNameHtml(name, true)}</span>
      <span class="bar-value">${formatAmount(value)}</span>
      <span class="bar-percent">${escapeHtml(share)}</span>
      <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${percent}%"></span></span>
    </button></li>`;
      })
      .join("");
    for (const [index, element] of legend.querySelectorAll("button").entries()) {
      const row = groups[index];
      const pattern = chartPattern(row.name, mode).css;
      element.querySelector(".timeline-legend-swatch").style.background = pattern;
      element.querySelector(".bar-fill").style.background = pattern;
      if (focusedName === row.name) element.focus({ preventScroll: true });
    }
    legend.scrollTop = scrollTop;
  }

  function resetTimelineHeading() {
    $(".main-grid").classList.remove("single-interval");
    $("#slotSummary").hidden = true;
    $("#timelinePanelTitle").textContent = localizeText("时间分布");
  }

  function showTimelineMessage(message, { canChangeMode = false, canViewAll = false } = {}) {
    hideUsageTooltip();
    resetTimelineHeading();
    pinnedSeries = previewSeries = null;
    timeline = null;
    updatePinnedLabel();
    updateTimelineModeButtons();
    bars = [];
    const warning = $("#timelineRangeWarning");
    warning.textContent = localizeText(message);
    $("#timelineEmpty").hidden = false;
    $("#timelineModes").hidden = !canChangeMode;
    $("#viewAllButton").hidden = !canViewAll;
    $("#timelineChart").hidden = true;
    $("#detailPanel").hidden = true;
    $("#timelineLegend").replaceChildren();
    $(".main-grid").classList.remove("single-series");
  }

  function renderTimeline(summary) {
    hideUsageTooltip();
    updateTimelineModeButtons();
    resetTimelineHeading();
    const mode = state.timelineMode;
    const { range, totals } = summary;
    if (summary.timelineError) {
      showTimelineMessage(
        `此范围超过 ${MAX_TIMELINE_SLOTS.toLocaleString(getLocale())} 个时间槽，无法生成时间分布。请缩短日期范围。`,
      );
      return;
    }
    const rows = visibleTimelineRows(summary.timeline || [], range);
    if (!totals.total || !rows.length) {
      showTimelineMessage("所选时间范围内没有用量", {
        canViewAll: range.preset !== "all" && state.periodComparison?.totals?.all?.total > 0,
      });
      return;
    }
    if (!timelineBreakdownReady(rows, mode)) {
      showTimelineMessage("模型明细不可用，请刷新数据。", { canChangeMode: true });
      return;
    }
    const groups = ((mode === "model" ? summary.models : summary.channels) || []).filter(
      (row) => usageValue(row.total) > 0,
    );
    assignPatterns(groups, mode);
    if (groups.length < 2 || !groups.some((group) => group.name === pinnedSeries)) pinnedSeries = null;
    previewSeries = null;
    const canvas = $("#timelineChart");
    canvas.hidden = false;
    const active = rows.filter((row) => usageValue(row.total) > 0);
    const singleInterval =
      active.length === 1 && groups.length > 0 && !range.quotaWindow && !isQuotaPreset(range.preset);
    if (singleInterval) {
      const row = active[0];
      $(".main-grid").classList.add("single-interval");
      $("#timelinePanelTitle").textContent = localizeText(mode === "model" ? "模型构成" : "渠道构成");
      $("#rangeLabel").textContent = intervalLabel(row, range);
      if (row.count && row.sessions) {
        $("#slotSummary").hidden = false;
        const events = localizeText(`${formatTokens(row.count)} 条事件`);
        const sessions = localizeText(`${formatTokens(row.sessions)} 个会话`);
        $("#slotSummary").textContent = [events, sessions].join(getLocale() === "en-US" ? ", " : "，");
      }
    }
    $("#timelineEmpty").hidden = true;
    $("#timelineModes").hidden = false;
    timeline = { rows: singleInterval ? active : rows, groups, range, mode, singleInterval };
    updatePinnedLabel();
    renderLegend(groups, mode, totals.total);
    repaintTimeline();
  }

  function barAt(canvas, event) {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return bars.find((bar) => x >= bar.x && x <= bar.x + bar.width && y >= bar.y && y <= bar.y + bar.height);
  }

  function bindChart() {
    const timelineChart = $("#timelineChart");
    timelineChart.addEventListener("pointermove", (event) => {
      showTimelineTooltip(barAt(timelineChart, event), event);
    });
    timelineChart.addEventListener("pointerleave", hideUsageTooltip);
    timelineChart.addEventListener("click", (event) => openWeek(barAt(timelineChart, event)));
    timelineChart.addEventListener("focus", () => {
      showTimelineTooltip(activeBar ?? bars[0], timelineChart);
    });
    timelineChart.addEventListener("keydown", (event) => {
      if (!bars.length) return;
      let index = Math.min(focusIndex, bars.length - 1);
      if (event.key === "Enter" && canOpenWeek()) {
        event.preventDefault();
        if (!event.repeat) openWeek(bars[index]);
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowDown") index = Math.min(bars.length - 1, index + 1);
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") index = Math.max(0, index - 1);
      else if (event.key === "Home") index = 0;
      else if (event.key === "End") index = bars.length - 1;
      else if (event.key === "Escape") {
        hideUsageTooltip();
        return;
      } else return;
      event.preventDefault();
      showTimelineTooltip(bars[index], timelineChart);
    });
    timelineChart.addEventListener("blur", hideUsageTooltip);

    let resizeFrame;
    const scheduleChartResize = () => {
      if (!timeline || resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        const keepSelection = activeBar && document.activeElement === timelineChart;
        if (!keepSelection) hideUsageTooltip();
        if (previewSeries) clearSeriesPreview();
        else repaintTimeline();
        if (keepSelection) showTimelineTooltip(bars[focusIndex], timelineChart);
      });
    };
    window.addEventListener("resize", scheduleChartResize);
    new ResizeObserver(scheduleChartResize).observe(timelineChart);
  }

  function bindLegend() {
    const legend = $("#timelineLegend");
    $("#clearSeries").addEventListener("click", (event) => {
      dismissTimeline();
      if (!event.detail) $("#timelineChart").focus({ preventScroll: true });
    });
    legend.addEventListener("click", (event) => {
      const button = event.target.closest("[data-series]");
      if (!button || !timeline || timeline.groups.length < 2) return;
      pinnedSeries = button.dataset.series === pinnedSeries ? null : button.dataset.series;
      previewSeries = null;
      hideUsageTooltip();
      updatePinnedLabel();
      updateSeriesHighlight();
    });
    // A range change can move the legend under a stationary pointer. Only
    // preview after the user actually moves over a series.
    legend.addEventListener("pointermove", (event) => {
      const button = event.target.closest("[data-series]");
      showLegendTooltip(button);
      if (!button) return clearSeriesPreview();
      if (pinnedSeries || previewSeries === button.dataset.series || !timeline || timeline.groups.length < 2) return;
      previewSeries = button.dataset.series;
      updateSeriesHighlight();
    });
    legend.addEventListener("pointerleave", () => {
      hideUsageTooltip();
      clearSeriesPreview();
    });
    legend.addEventListener("focusin", (event) => showLegendTooltip(event.target.closest("[data-series]")));
    legend.addEventListener("focusout", hideUsageTooltip);
  }

  function bindTooltipScrolling() {
    document.addEventListener(
      "scroll",
      (event) => {
        if (event.target === $("#usageTooltip") || (!activeBar && !activeLegendItem && !previewSeries)) return;
        hideUsageTooltip();
        clearSeriesPreview();
      },
      true,
    );
    const panel = $(".main-grid");
    const scrollsTooltip = (event) =>
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.target.closest("[data-usage-tooltip]");
    panel.addEventListener("keydown", (event) => {
      if (!scrollsTooltip(event) || (event.key !== "PageDown" && event.key !== "PageUp")) return;
      const delta = (event.key === "PageDown" ? 1 : -1) * $("#usageTooltip").clientHeight * 0.75;
      if (scrollUsageTooltip(delta)) event.preventDefault();
    });
    panel.addEventListener(
      "wheel",
      (event) => {
        if (scrollsTooltip(event) && scrollUsageTooltip(event.deltaY)) event.preventDefault();
      },
      { passive: false },
    );
  }

  function setupTimeline() {
    bindChart();
    bindLegend();
    bindTooltipScrolling();
    $("#timelineModes").addEventListener("click", (event) => {
      const button = event.target.closest("[data-timeline-mode]");
      if (!button || button.dataset.timelineMode === state.timelineMode) return;
      pinnedSeries = null;
      state.timelineMode = button.dataset.timelineMode;
      if (state.summary) renderTimeline(state.summary);
    });
  }

  return {
    bind: setupTimeline,
    render: renderTimeline,
    showMessage: showTimelineMessage,
    dismiss: dismissTimeline,
  };
}
