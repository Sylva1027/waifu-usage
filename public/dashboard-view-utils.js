import { canonicalRecentValue, getLocale, localizeText } from "./locale.js";
import { RECENT_SELECTIONS, isPreviousQuotaRange } from "./timeline-utils.js";
import {
  formatTokenMillions,
  formatTokens,
  formatTokenDetail,
  asDate,
  QUOTA_PRESETS,
  usageValue,
  timelineChannelSegments,
  timelineModelSegments,
} from "./dashboard-render.js";
import { calendarParts, calendarDate, rangeCalendarZone, dateKey } from "./calendar.js";
import { escapeHtml } from "./html-utils.js";
import { knownTokenDetail } from "./usage-metrics.js";

function isQuotaPreset(preset, fallbackPreset = undefined) {
  return QUOTA_PRESETS.includes(preset === undefined ? fallbackPreset : preset);
}

const MONTH_NAMES_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CALENDAR_BUCKETS = new Set(["day", "week", "month", "hour"]);

export function updateRangeAvailability(state, pending = false) {
  for (const control of document.querySelectorAll("button[data-preset], #recentMenuButton")) control.disabled = pending;
  document.querySelector(".recent-segment").inert = pending;
  document.querySelector("#dateRangePicker").inert = pending;
  document.querySelector("#dateRangeButton").disabled = pending || !state.metadata?.calendarContext?.timeZone;
}

export function renderTokenMetricHtml(value, formatAmount = formatTokenMillions) {
  const formatted = formatAmount(value);
  if (!/[KMBT]$/.test(formatted)) return escapeHtml(formatted);
  return `${escapeHtml(formatted.slice(0, -1))}<small class="metric-unit">${formatted.at(-1)}</small>`;
}

export function renderTokenMetrics(summary, select, formatAmount) {
  const total = summary.totals.total;
  const details = summary.details?.total === total ? summary.details : null;
  for (const field of ["total", "input", "cached", "output", "reasoning"]) {
    const node = select(`#${field}Tokens`);
    if (!node) continue;
    const missing = field === "total" ? 0 : details?.[`${field}UnavailableTokens`];
    const value = knownTokenDetail(details?.[field] ?? summary.totals[field], total, missing);
    node.innerHTML = value === null ? "—" : renderTokenMetricHtml(value, formatAmount);
    node.title = localizeText(formatTokenDetail(value, missing));
  }
}

export function usageTooltipPosition(anchorX, anchorY, width, height, viewportWidth, viewportHeight) {
  const offset = 14;
  const margin = 8;
  let left = anchorX + offset;
  let top = anchorY + offset;
  if (left + width + margin > viewportWidth) {
    left = anchorX - width - offset;
  }
  if (top + height + margin > viewportHeight) {
    top = anchorY - height - offset;
  }
  return {
    left: Math.min(Math.max(margin, left), Math.max(margin, viewportWidth - width - margin)),
    top: Math.min(Math.max(margin, top), Math.max(margin, viewportHeight - height - margin)),
  };
}

export function normalizeRecentValue(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/\s+/g, "");
  return canonicalRecentValue(value) || normalized;
}

export function parseRecentValue(value) {
  const normalized = normalizeRecentValue(value);
  if (RECENT_SELECTIONS.includes(normalized)) return { named: normalized };
  if (normalized === "半年") {
    return { months: 6 };
  }
  if (normalized === "一年") {
    return { months: 12 };
  }
  const dayMatch = normalized.match(/^([1-9]\d*)天$/);
  if (dayMatch) {
    return { days: Number(dayMatch[1]) };
  }
  const weekMatch = normalized.match(/^([1-9]\d*)周$/);
  if (weekMatch) {
    return { days: Number(weekMatch[1]) * 7 };
  }
  const monthMatch = normalized.match(/^([1-9]\d*)个月$/);
  if (monthMatch) {
    return { months: Number(monthMatch[1]) };
  }
  const yearMatch = normalized.match(/^([1-9]\d*)年$/);
  if (yearMatch) {
    return { months: Number(yearMatch[1]) * 12 };
  }
  return null;
}

export function addCalendarDays(date, days, zone = "local") {
  if (zone !== "local" && zone !== "utc") {
    const parts = calendarParts(date, zone);
    return calendarDate(parts.year, parts.month - 1, parts.day + days, zone);
  }
  const next = new Date(date);
  if (zone === "utc") next.setUTCDate(next.getUTCDate() + days);
  else next.setDate(next.getDate() + days);
  return next;
}

export function nextPresetState(currentState = {}, preset = "today", fallbackPreset) {
  const selected = ["today", "week", "month", "all", "custom", "recent"].includes(preset) ? preset : "today";
  const next = { preset: selected, bucket: selected === "today" ? "hour" : "day" };
  if (isQuotaPreset(currentState.preset, fallbackPreset)) next.lastQuotaPreset = currentState.preset;
  return next;
}

export function nextQuotaPresetState(currentState = {}) {
  const currentPreset = currentState.preset || "today";
  const preferred = QUOTA_PRESETS.includes(currentState.lastQuotaPreset) ? currentState.lastQuotaPreset : "quota_5h";
  const target = isQuotaPreset(currentPreset) ? (currentPreset === "quota_5h" ? "quota_week" : "quota_5h") : preferred;
  return {
    changed: true,
    preset: target,
    bucket: target === "quota_5h" ? "quota_30m" : "quota_24h",
    lastQuotaPreset: target,
    reason: "",
  };
}

export function nextRecentState(_currentState = {}, value = "") {
  const recentValue = normalizeRecentValue(value);
  const parsed = parseRecentValue(recentValue);
  const namedBucket = { 上一个5h: "quota_30m", 上周: "day", 上个月: "day", 今年: "month", 去年: "month" }[recentValue];
  return { preset: "recent", recentValue, bucket: namedBucket || (parsed?.days === 1 ? "hour" : "day") };
}

export function comparisonLabel(range, preset) {
  if (range?.recentValue === "今年") return "较去年同期";
  if (range?.recentValue === "去年") return "较前年";
  if (range?.recentValue === "上个月") return "较上月";
  const mode = range?.quotaPreset || range?.preset || preset;
  return (
    {
      quota_5h: "较上一5h",
      quota_week: "较上一7d",
      today: "较昨日",
      week: "较上周",
      month: "较上月",
      custom: "较上一等长周期",
      recent: "较上一等长周期",
    }[mode] || "暂无对比"
  );
}

export function shortTimelineLabel(key, bucket, range) {
  const text = String(key || "");
  if (bucket === "quota_30m" || bucket === "quota_24h") {
    const timestampMs = Number(text);
    if (!Number.isFinite(timestampMs)) return text;
    const date = new Date(timestampMs);
    if (bucket === "quota_30m") {
      if (isPreviousQuotaRange(range)) {
        const dateText = dateKey(date, rangeCalendarZone(range));
        const crossYear =
          dateKey(asDate(range.start), rangeCalendarZone(range)).slice(0, 4) !==
          dateKey(asDate(range.end), rangeCalendarZone(range)).slice(0, 4);
        const clock = `${String(calendarParts(date, rangeCalendarZone(range)).hour).padStart(2, "0")}:${String(calendarParts(date, rangeCalendarZone(range)).minute).padStart(2, "0")}`;
        return `${crossYear ? dateText : dateText.slice(5)} ${clock}`;
      }
      return `${String(calendarParts(date, rangeCalendarZone(range)).hour).padStart(2, "0")}:${String(calendarParts(date, rangeCalendarZone(range)).minute).padStart(2, "0")}`;
    }
    return getLocale() === "en-US"
      ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][calendarParts(date, rangeCalendarZone(range)).weekday]
      : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][calendarParts(date, rangeCalendarZone(range)).weekday];
  }
  if (bucket === "hour") {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):00$/);
    if (!match) return text;
    const start = asDate(range?.start);
    const end = asDate(range?.end);
    const oneDay = start && end && dateKey(start, rangeCalendarZone(range)) === dateKey(end, rangeCalendarZone(range));
    return oneDay ? match[4] : `${match[2]}-${match[3]} ${match[4]}`;
  }
  if (bucket === "month") {
    const monthStart = asDate(range?.start);
    const monthEnd = asDate(range?.end);
    const crossYear =
      monthStart &&
      monthEnd &&
      dateKey(monthStart, rangeCalendarZone(range)).slice(0, 4) !==
        dateKey(monthEnd, rangeCalendarZone(range)).slice(0, 4);
    // 跨年时保留 "2026-09" 全键，同年内缩成 "9月"/"Sep"。
    if (crossYear) return text;
    const month = Number(text.slice(5, 7));
    if (!Number.isFinite(month)) return text;
    return getLocale() === "en-US" ? MONTH_NAMES_EN[month - 1] || text : `${month}月`;
  }
  if (bucket === "day" || bucket === "week") {
    const start = asDate(range?.start);
    const end = asDate(range?.end);
    if (bucket === "day" && range?.preset === "week") {
      const [year, month, day] = text.split("-").map(Number);
      const date = calendarDate(year, month - 1, day, rangeCalendarZone(range));
      return getLocale() === "en-US"
        ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][calendarParts(date, rangeCalendarZone(range)).weekday]
        : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][
            calendarParts(date, rangeCalendarZone(range)).weekday
          ];
    }
    if (bucket === "day" && range?.preset === "month") return text.slice(8, 10);
    if (
      start &&
      end &&
      dateKey(start, rangeCalendarZone(range)).slice(0, 4) !== dateKey(end, rangeCalendarZone(range)).slice(0, 4)
    )
      return text;
    return text.slice(5);
  }
  return text;
}

// 周/月槽直接显示实际覆盖日期，首尾按所选范围裁剪。
export function timelineSlotDates(row, range) {
  const bucket = range?.bucket;
  const key = String(row?.key || "");
  if ((bucket !== "week" && bucket !== "month") || !key) return null;
  const zone = rangeCalendarZone(range);
  const rangeStart = asDate(range?.start);
  const rangeEnd = asDate(range?.end);
  let first = null;
  let last = null;
  if (bucket === "week") {
    const [year, month, day] = key.split("-").map(Number);
    first = calendarDate(year, month - 1, day, zone);
    last = first ? addCalendarDays(first, 6, zone) : null;
  } else {
    const year = Number(key.slice(0, 4));
    const month = Number(key.slice(5, 7));
    if (Number.isFinite(year) && Number.isFinite(month)) {
      first = calendarDate(year, month - 1, 1, zone);
      last = calendarDate(year, month, 0, zone);
    }
  }
  if (!first || !last || Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return null;
  const effectiveStart = rangeStart && first < rangeStart ? rangeStart : first;
  const effectiveEnd = rangeEnd && last > rangeEnd ? rangeEnd : last;
  return { startDate: dateKey(effectiveStart, zone), endDate: dateKey(effectiveEnd, zone) };
}

export function timelineSlotRangeTitle(row, range) {
  const dates = timelineSlotDates(row, range);
  if (!dates) return null;
  const english = getLocale() === "en-US";
  return `${dates.startDate}${english ? " to " : " 至 "}${dates.endDate}`;
}

export function timelineAxisLabels(rows, options = {}) {
  if (!rows.length) return [];
  const bucket = options.bucket || "day";
  const range = options.range || {};
  const chartWidth = options.chartWidth || 960;
  const oneDayHourly =
    bucket === "hour" &&
    range.start &&
    range.end &&
    dateKey(asDate(range.start), rangeCalendarZone(range)) === dateKey(asDate(range.end), rangeCalendarZone(range));
  const labels = rows.map((row) => shortTimelineLabel(row.key, bucket, range));
  if (oneDayHourly && chartWidth >= 700) {
    return rows.map((_row, index) => ({ index, label: labels[index] }));
  }
  // 未来槽位不画柱（drawTimeline 跳过 row.future），也不作为刻度候选，月视图才不会标出统计范围外的日期。
  const endKey = range?.end ? dateKey(asDate(range.end), rangeCalendarZone(range)) : null;
  const candidateIndexes = [];
  rows.forEach((row, index) => {
    const isFuture =
      typeof row.future === "boolean"
        ? row.future
        : Boolean(endKey) && CALENDAR_BUCKETS.has(bucket) && String(row.key).slice(0, 10) > endKey;
    if (!isFuture) candidateIndexes.push(index);
  });
  const pool = candidateIndexes.length ? candidateIndexes : rows.map((_row, index) => index);
  const maxLabels = Math.max(1, options.maxLabels || Math.floor(chartWidth / 68));
  // 固定整数步长、末尾锚定：相邻刻度间隔恒定，且最新一天必有标签。
  // 旧的等分四舍五入在除不尽时产生 2/3 天交替间隔，还会整段跳过某天（如 13 天范围恰好丢掉 09-21）。
  const step = Math.max(1, Math.ceil(pool.length / maxLabels));
  const picked = [];
  for (let position = pool.length - 1; position >= 0; position -= step) {
    picked.push(pool[position]);
  }
  return picked.reverse().map((index) => ({ index, label: labels[index] }));
}

function formatExactDelta(value) {
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatTokens(value)}`;
}

function previousTokensLabel(comparisonLabel) {
  return (
    {
      较上一5h: "上一5h Tokens",
      较上一7d: "上一7d Tokens",
      较昨日: "昨日 tokens",
      较上周: "上周 tokens",
      较上月: "上月 tokens",
      较上一等长周期: "前一等长区间 tokens",
    }[comparisonLabel] || "上一周期 tokens"
  );
}

function formatPercent(value) {
  if (value === null || value === undefined) {
    return "—";
  }
  const percent = Number(value);
  if (!Number.isFinite(percent)) return "无基准";
  const sign = percent > 0 ? "+" : "";
  return `${sign}${percent}%`;
}

function comparisonClass(value) {
  return value > 0 ? "up" : value < 0 ? "down" : "flat";
}

function finiteComparisonNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function comparisonDelta(value, formatAmount) {
  return value === null
    ? "—"
    : value === 0
      ? "0"
      : `${value > 0 ? "+" : ""}${renderTokenMetricHtml(value, formatAmount)}`;
}

function comparisonTotal(value, formatAmount) {
  return value === null ? "—" : value === 0 ? "0" : renderTokenMetricHtml(value, formatAmount);
}

function renderUnavailableComparison(label) {
  return `
    <article class="comparison-item flat">
      <span>${escapeHtml(label)}</span>
      <strong>—</strong>
      <small>—</small>
    </article>
    <article class="comparison-item flat">
      <span>同比流速</span>
      <strong>—</strong>
      <small>—</small>
    </article>
    <article class="comparison-item previous-period flat">
      <span>${previousTokensLabel(label)}</span>
      <strong>—</strong>
    </article>
  `;
}

export function renderComparisonHtml(comparison, range, preset, formatAmount) {
  if (
    !comparison ||
    comparison.currentAvailable === false ||
    !comparison.previousRange ||
    finiteComparisonNumber(comparison.previousTotals?.total) === null
  ) {
    const label = comparison?.label || comparisonLabel(range, preset);
    return renderUnavailableComparison(label);
  }
  const totalDelta = finiteComparisonNumber(comparison.totalDelta);
  const averageDelta = finiteComparisonNumber(comparison.averageDelta);
  const previousTotal = finiteComparisonNumber(comparison.previousTotals.total);
  return `
    <article class="comparison-item ${comparisonClass(totalDelta)}">
      <span>${escapeHtml(comparison.label)}</span>
      <strong${totalDelta === null ? "" : ` title="${formatExactDelta(totalDelta)}"`}>${comparisonDelta(totalDelta, formatAmount)}</strong>
      <small>${formatPercent(comparison.percentChange)}</small>
    </article>
    <article class="comparison-item ${comparisonClass(averageDelta)}">
      <span>同比流速</span>
      <strong${averageDelta === null ? "" : ` title="${formatExactDelta(averageDelta)}"`}>${comparisonDelta(averageDelta, formatAmount)}</strong>
      <small>${formatPercent(comparison.averagePercentChange)}</small>
    </article>
    <article class="comparison-item previous-period">
      <span>${previousTokensLabel(comparison.label)}</span>
      <strong title="${formatTokens(previousTotal)}">${comparisonTotal(previousTotal, formatAmount)}</strong>
    </article>
  `;
}

export function timelineTokenAriaLabel(range, mode, seriesName = "") {
  const start = range?.start ? dateKey(asDate(range.start), rangeCalendarZone(range)) : "";
  const end = range?.end ? dateKey(asDate(range.end), rangeCalendarZone(range)) : "";
  if (getLocale() === "en-US") {
    const series = seriesName
      ? `tokens for ${seriesName}`
      : `tokens stacked ${mode === "model" ? "by model" : "by source"}`;
    return `Usage over time, ${series}${start && end ? `, from ${start} to ${end}` : ""}. Inspect each interval for dates and details.`;
  }
  const series = seriesName ? `${seriesName} 的 tokens` : `${mode === "model" ? "按模型" : "按渠道"}堆叠 tokens`;
  return `时间分布，${series}${start && end ? `，统计范围 ${start} 至 ${end}` : ""}。每个时间槽可查看完整日期和明细`;
}

export function tokenTimelineSeries(mode, options) {
  if (!["channel", "model"].includes(mode)) throw new TypeError(`unsupported timeline mode: ${mode}`);
  const { channelRows, channelColors, modelRows, modelColorsByName, modelColor, channelColor, formatAxis } = options;
  return {
    value: (row) => usageValue(row.total, "total"),
    segments: (row) =>
      (mode === "channel" ? timelineChannelSegments(row, channelRows) : timelineModelSegments(row, modelRows)).map(
        (segment) => ({
          name: segment.name,
          value: usageValue(segment.total, "total"),
          color:
            mode === "channel"
              ? channelColors.get(segment.name) || channelColor
              : modelColorsByName.get(segment.name) || modelColor(segment.name),
        }),
      ),
    sortStacks: mode === "model",
    fallbackBar: mode === "channel",
    formatAxis,
  };
}

// Read both dimensions before writing the backing store. Hover redraws can
// reuse an unchanged surface instead of allocating a new bitmap twice.
export function prepareTimelineCanvas(canvas, ratio) {
  const context = canvas.getContext("2d");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const targetWidth = Math.round(width * ratio);
  const targetHeight = Math.round(height * ratio);
  if (canvas.width === targetWidth && canvas.height === targetHeight && context.reset) {
    context.reset();
  } else {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }
  context.scale(ratio, ratio);
  return { context, width, height };
}

// Axes and labels belong to each view. Keep slot geometry, stack placement
// and hit targets together so the two renderers agree on what a column means.
export function drawTimelineColumns(context, rows, options) {
  const { series, values, ceiling, left, top, height, slotWidth, barWidth, fallbackColor } = options;
  const { focusedSeries = null, mutedAlpha = 0.25, cornerRadius = 0, minimumSegmentHeight = 0.5 } = options;
  const bars = [];
  const bottom = top + height;
  rows.forEach((row, index) => {
    if (row.future) return;
    const value = values[index];
    const slotX = left + index * slotWidth;
    bars.push({ x: slotX, y: top, width: slotWidth, height, row });
    if (!(value > 0)) return;
    const x = slotX + (slotWidth - barWidth) / 2;
    const barHeight = Math.max(2, (value / ceiling) * height);
    const segments = series.segments(row, value);
    if (series.sortStacks) {
      segments.sort((left, right) => right.value - left.value || left.name.localeCompare(right.name));
    }
    const radius = Math.min(cornerRadius, barWidth / 5, barHeight / 2);
    if (radius >= 1) {
      context.save();
      context.beginPath();
      context.roundRect(x, bottom - barHeight, barWidth, barHeight, [radius, radius, 0, 0]);
      context.clip();
    }
    let y = bottom;
    if (series.fallbackBar && !segments.length) {
      context.globalAlpha = focusedSeries === null ? 1 : mutedAlpha;
      context.fillStyle = fallbackColor;
      context.fillRect(x, y - barHeight, barWidth, barHeight);
    }
    for (const segment of segments) {
      if (!(segment.value > 0)) continue;
      const segmentHeight = (segment.value / value) * barHeight;
      y -= segmentHeight;
      context.globalAlpha = focusedSeries === null || segment.name === focusedSeries ? 1 : mutedAlpha;
      context.fillStyle = segment.color;
      context.fillRect(x, y, barWidth, Math.max(minimumSegmentHeight, segmentHeight));
    }
    if (radius >= 1) context.restore();
  });
  context.globalAlpha = 1;
  return bars;
}

// A fractional step is useful for currency. Tokens still land on whole numbers.
export function timelineScale(peak, fractional = false) {
  if (!(peak > 0)) return { count: 1, step: 1, ceiling: 1 };
  const rough = Math.max(fractional ? Number.MIN_VALUE : 1, peak / 5);
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
      .map((factor) => factor * unit)
      .find((value) => (fractional || Number.isInteger(value)) && value >= rough) || rough;
  const count = Math.max(1, Math.ceil(peak / step - 1e-10));
  return { count, step, ceiling: count * step };
}

function drawAxis(context, outline, points) {
  context.beginPath();
  context.moveTo(...points[0]);
  for (const point of points.slice(1)) context.lineTo(...point);
  const drawKey = "__codexUsageChartDraw";
  const hadDraw = Object.hasOwn(context, drawKey);
  const previousDraw = context[drawKey];
  try {
    context[drawKey] = { roleId: outline.roleId, points };
    context.stroke();
  } finally {
    if (hadDraw) context[drawKey] = previousDraw;
    else delete context[drawKey];
  }
}

function plotLabels(rows, range, bucket, context, slotWidth) {
  const sameMonth = rows[0].key?.slice?.(0, 7) === rows.at(-1).key?.slice?.(0, 7);
  const labels = rows.map(({ key }) => {
    const text = shortTimelineLabel(key, bucket, range);
    if (bucket === "hour" && /^\d\d$/.test(text) && slotWidth > 45) return `${text}:00`;
    if (bucket === "day" && range?.preset !== "week" && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
      if (sameMonth && rows.length > 14) return key.slice(8);
      if (rows[0].key.slice(0, 4) === rows.at(-1).key.slice(0, 4)) return key.slice(5).replace("-", "/");
    }
    return text;
  });
  const widths = new Map();
  let longest = 0;
  for (const label of labels) {
    if (!widths.has(label)) widths.set(label, context.measureText(label).width);
    longest = Math.max(longest, widths.get(label));
  }
  // Walk backwards from the last real bucket. On a long range this keeps an
  // even stride and leaves the date nearest the present in view.
  const stride = Math.max(1, Math.ceil((longest + 11) / slotWidth));
  const last = rows.findLastIndex((row) => !row.future);
  const ticks = [];
  for (let i = last; i >= 0; i -= stride) {
    if (!rows[i].future) ticks.push({ index: i, text: labels[i], halfWidth: widths.get(labels[i]) / 2 });
  }
  return ticks;
}

function drawComposition(context, row, series, options) {
  const { width, height, composition, focusedSeries, chartText, fallbackColor, fontFamily } = options;
  const total = series.value(row);
  const segments = series.segments(row, total).filter((part) => part.value > 0);
  if (!segments.length && series.fallbackBar) segments.push({ value: total, color: fallbackColor });
  segments.sort((a, b) => b.value - a.value);
  const barHeight = Math.min(58, height * 0.33);
  const top = (height - barHeight) / 2 + 12;
  const pad = 2;
  const span = width - 2 * pad;
  context.fillStyle = chartText;
  context.font = `550 15px ${fontFamily}`;
  context.textAlign = "left";
  context.fillText(composition.title, pad, top - 23);
  context.textAlign = "right";
  context.fillStyle = options.ink;
  context.font = `600 18px ${fontFamily}`;
  context.fillText(composition.reading, width - pad, top - 23);
  let x = pad;
  context.save();
  context.beginPath();
  context.roundRect(pad, top, span, barHeight, Math.min(12, barHeight / 4));
  context.clip();
  for (const segment of segments) {
    const w = (span * segment.value) / total;
    context.fillStyle = segment.color;
    context.globalAlpha = !focusedSeries || segment.name === focusedSeries ? 1 : 0.18;
    context.fillRect(x, top, Math.max(w - Math.min(2, w / 7), 0.5), barHeight);
    x += w;
  }
  context.restore();
  return [{ row, x: pad, y: top, width: span, height: barHeight }];
}

// All application state, CSS and edition-specific series arrive explicitly from the caller.
export function drawTimelineCanvas(canvas, rows, options) {
  const { styles, palette, outline, ratio, range, bucket, messages, timelineBars, drawnChartBox } = options;
  const { focusedSeries = null, isolatedSeries = null, composition = null } = options;
  const { context, width, height } = prepareTimelineCanvas(canvas, ratio);
  drawnChartBox.set(canvas, { width, height });
  timelineBars.set(canvas, []);
  canvas.dataset.usageTooltip = "true";
  const color = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  const fontFamily = color("--ui-font-sans", 'Inter, "Noto Sans SC", system-ui, sans-serif');
  const chartLine = color("--chart-line", palette.line);
  const chartText = color("--chart-text", palette.text);
  const fallbackColor = color("--blue", palette.fallback);
  const ink = color("--ink", chartText);
  const message = messages.unavailable || (!rows.length ? messages.empty : null);
  const label = message && (messages.unavailable || messages.emptyAria) ? message : messages.aria;
  if (canvas.dataset.chartAriaLabel !== label) {
    canvas.dataset.chartAriaLabel = label;
    canvas.setAttribute?.("aria-label", label);
  }
  if (!width || !height) return;
  if (composition && !message) {
    timelineBars.set(
      canvas,
      drawComposition(context, rows[0], options.series, {
        width,
        height,
        composition,
        focusedSeries: isolatedSeries ?? focusedSeries,
        chartText,
        ink,
        fallbackColor,
        fontFamily,
      }),
    );
    return;
  }

  const series = options.series;
  const values = [];
  const isolated = new Map();
  let max = 0;
  if (!message) {
    for (const row of rows) {
      let value = series.value(row);
      if (isolatedSeries) {
        const matching = series.segments(row, value).filter((segment) => segment.name === isolatedSeries);
        isolated.set(row, matching);
        value = matching.reduce((sum, segment) => sum + segment.value, 0);
      }
      values.push(value);
      if (!row.future && value > max) max = value;
    }
  }
  const scale = series?.scale ? series.scale(max) : timelineScale(max, series?.fractional);
  const yLabels = max
    ? Array.from({ length: scale.count + 1 }, (_, i) => series.formatAxis(i * scale.step, scale.step))
    : [];
  context.font = `12px ${fontFamily}`;
  const axisLabels = options.axisWidthSample ? [options.axisWidthSample, ...yLabels] : yLabels;
  const left = Math.max(42, ...axisLabels.map((text) => Math.ceil(context.measureText(text).width) + 15));
  const right = width - 18;
  const top = 13;
  const bottom = height - 32;
  const chartHeight = bottom - top;
  const chartWidth = right - left;
  if (chartHeight <= 0 || chartWidth <= 0) return;
  const slotWidth = chartWidth / Math.max(rows.length, 1);
  context.strokeStyle = chartLine;
  context.lineWidth = outline.lineWidth;
  context.fillStyle = chartText;
  if (message || !max) {
    context.textAlign = "center";
    context.font = `14px ${fontFamily}`;
    context.fillText(message || messages.noValues || messages.empty, width / 2, height / 2);
    return;
  }
  context.textAlign = "right";
  context.textBaseline = "middle";
  drawAxis(context, outline, [
    [left, bottom],
    [right, bottom],
  ]);
  for (let i = 0; i <= scale.count; i++) {
    const y = bottom - (i / scale.count) * chartHeight;
    if (i && context.setLineDash) {
      context.globalAlpha = 0.48;
      context.setLineDash([3, 5]);
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(right, y);
      context.stroke();
      context.setLineDash([]);
      context.globalAlpha = 1;
    }
    context.fillText(yLabels[i], left - 12, y);
  }
  const bars = drawTimelineColumns(context, rows, {
    series: isolatedSeries ? { ...series, segments: (row) => isolated.get(row), fallbackBar: false } : series,
    values,
    ceiling: scale.ceiling,
    left,
    top,
    height: chartHeight,
    slotWidth,
    barWidth: Math.min(slotWidth, Math.max(1, Math.min(70, slotWidth * (rows.length <= 8 ? 0.53 : 0.65)))),
    cornerRadius: context.roundRect ? 5 : 0,
    fallbackColor,
    focusedSeries,
  });
  timelineBars.set(canvas, bars);
  context.fillStyle = chartText;
  context.textAlign = "center";
  const ticks = plotLabels(rows, range, bucket, context, slotWidth);
  let previousLeft = width;
  for (const tick of ticks) {
    const x = Math.min(width - tick.halfWidth - 1, left + (tick.index + 0.5) * slotWidth);
    if (x + tick.halfWidth > previousLeft) continue;
    context.fillText(tick.text, x, bottom + 20);
    previousLeft = x - tick.halfWidth - 6;
  }
}
