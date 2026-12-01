import { isPreviousQuotaRange } from "./timeline-utils.js";

const HOUR_MS = 60 * 60 * 1000;
const formatterCache = new Map();

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timeMs(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const number = Number(value);
  if (Number.isFinite(number) && String(value).trim() !== "") return number;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeLocale(locale) {
  return locale === "en-US" ? "en-US" : "zh-CN";
}

function isUtcZone(zone) {
  return String(zone || "").toUpperCase() === "UTC";
}

function formatterFor(locale, zone, options) {
  const key = `${locale}|${zone}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeZone: zone, ...options });
    formatterCache.set(key, formatter);
  }
  return formatter;
}

function calendarParts(ms, zone) {
  if (isUtcZone(zone)) {
    const date = new Date(ms);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      weekday: date.getUTCDay(),
    };
  }
  const parts = Object.fromEntries(
    formatterFor("en-US", zone, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(ms))
      .map(({ type, value }) => [type, Number(value)]),
  );
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(),
  };
}

function zoneOffsetMs(ms, zone) {
  if (isUtcZone(zone)) return 0;
  const parts = calendarParts(ms, zone);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - ms;
}

function wallTimeMs(year, month, day, hour = 0, minute = 0, zone = "UTC") {
  const wallMs = Date.UTC(year, month - 1, day, hour, minute);
  if (isUtcZone(zone)) return wallMs;
  const offsets = new Set([-36, -24, -12, 0, 12, 24, 36].map((hours) => zoneOffsetMs(wallMs + hours * HOUR_MS, zone)));
  let firstMatch = Infinity;
  let before = -Infinity;
  let after = Infinity;
  for (const offset of offsets) {
    const candidate = wallMs - offset;
    const candidateWallMs = candidate + zoneOffsetMs(candidate, zone);
    if (candidateWallMs === wallMs) firstMatch = Math.min(firstMatch, candidate);
    else if (candidateWallMs < wallMs) before = Math.max(before, candidate);
    else after = Math.min(after, candidate);
  }
  if (firstMatch !== Infinity) return firstMatch;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;

  // Both boundaries of a skipped hour resolve to the same transition instant.
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (middle + zoneOffsetMs(middle, zone) < wallMs) before = middle;
    else after = middle;
  }
  return after;
}

function resolveTimeZone(summary, metadata) {
  const range = summary?.range || {};
  const candidate =
    range.calendarZone === "utc"
      ? "UTC"
      : range.timeZone || metadata?.calendarContext?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    formatterFor("en-US", candidate || "UTC", { year: "numeric" }).format(new Date(0));
    return candidate || "UTC";
  } catch {
    return "UTC";
  }
}

function addCalendarDaysMs(ms, days, zone) {
  const parts = calendarParts(ms, zone);
  return wallTimeMs(parts.year, parts.month, parts.day + days, 0, 0, zone);
}

function nextCalendarMonthMs(ms, zone) {
  const parts = calendarParts(ms, zone);
  return wallTimeMs(parts.year, parts.month + 1, 1, 0, 0, zone);
}

function bucketBounds(key, bucket, zone) {
  const value = String(key || "").trim();
  if (bucket === "quota_30m" || bucket === "quota_24h") {
    const start = timeMs(value);
    const duration = bucket === "quota_30m" ? HOUR_MS / 2 : 24 * HOUR_MS;
    return [start, start === null ? null : start + duration];
  }
  const match = value.match(/^(\d{4})-(\d{2})(?:-(\d{2})(?:[ T](\d{2}):(\d{2}))?)?$/);
  if (!match) return [null, null];
  const [, year, month, day = "1", hour = "0", minute = "0"] = match;
  const start = wallTimeMs(+year, +month, +day, +hour, +minute, zone);
  const end = wallTimeMs(
    +year,
    +month + (bucket === "month" ? 1 : 0),
    +day + (bucket === "week" ? 7 : bucket === "day" ? 1 : 0),
    +hour + (bucket === "hour" ? 1 : 0),
    0,
    zone,
  );
  return [start, end];
}

function fullEndMs(range, startMs, zone) {
  const windowEnd = timeMs(range?.windowEndExclusive);
  if (windowEnd !== null) return windowEnd;
  if (range?.preset === "today" && startMs !== null) return addCalendarDaysMs(startMs, 1, zone);
  if (range?.preset === "week" && startMs !== null) return addCalendarDaysMs(startMs, 7, zone);
  if (range?.preset === "month" && startMs !== null) return nextCalendarMonthMs(startMs, zone);
  const inclusiveEnd = timeMs(range?.end);
  return inclusiveEnd === null ? null : inclusiveEnd + 1;
}

function isQuotaRange(range) {
  return Boolean(
    range?.quotaWindow ||
      ["quota_5h", "quota_week"].includes(range?.preset) ||
      ["quota_5h", "quota_week"].includes(range?.quotaPreset),
  );
}

function quotaMode(range) {
  if (["quota_5h", "quota_week"].includes(range?.quotaPreset)) return range.quotaPreset;
  if (["quota_5h", "quota_week"].includes(range?.preset)) return range.preset;
  return null;
}

function resolvedCutoffMs(range, startMs, endMs) {
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  if (range?.preset === "all") return endMs;
  const quota = isQuotaRange(range);
  const inclusiveEnd = timeMs(range?.end);
  const windowEnd = timeMs(range?.windowEndExclusive);
  const asOf = timeMs(range?.asOf);
  let cutoff = windowEnd ?? (inclusiveEnd === null ? endMs : inclusiveEnd + 1);
  if (quota) {
    if (asOf !== null) cutoff = Math.min(cutoff, asOf);
  } else if (asOf !== null) {
    cutoff = Math.min(cutoff, asOf + 1);
  }
  return Math.min(endMs, Math.max(startMs, cutoff));
}

function comparisonModel(summary) {
  const comparison = summary?.comparison;
  const previousStart = timeMs(comparison?.previousRange?.start);
  const previousEnd = timeMs(comparison?.previousRange?.end);
  const previousTotal = finiteNumber(comparison?.previousTotals?.total);
  const averageBaselineTotal = finiteNumber(comparison?.averageBaselineTotal);
  const averageDelta = finiteNumber(comparison?.averageDelta);
  const averagePercentChange =
    comparison?.averagePercentChange === null || comparison?.averagePercentChange === undefined
      ? null
      : finiteNumber(comparison.averagePercentChange);
  const previousEventCount = finiteNumber(comparison?.previousEventCount);
  const structuralEvidence =
    comparison?.currentAvailable !== false &&
    previousStart !== null &&
    previousEnd !== null &&
    previousEnd >= previousStart &&
    previousTotal !== null &&
    previousTotal >= 0 &&
    averageBaselineTotal !== null &&
    averageDelta !== null;
  const comparable = structuralEvidence && (previousEventCount > 0 || previousTotal > 0 || isQuotaRange(summary.range));
  return {
    comparable,
    previousStart,
    previousEnd,
    previousTotal,
    averageBaselineTotal,
    averageDelta,
    averagePercentChange,
  };
}

function labelsFor(range, locale) {
  const english = locale === "en-US";
  const preset = range?.preset;
  const recentValue = String(range?.recentValue || "");
  const mode = quotaMode(range);
  if (mode) {
    const duration = mode === "quota_5h" ? "5h" : "7d";
    const historical = preset === "recent";
    const currentLabel = english
      ? `${historical ? "Previous" : "Current"} ${duration} window`
      : `${historical ? "上一个" : "本轮"} ${duration}`;
    return {
      title: english ? `${currentLabel} usage` : `${currentLabel}用量`,
      currentLabel,
      averageLabel: english ? "Previous window avg." : "上轮平均",
      compareLabel: english ? "vs avg." : "本轮同比",
    };
  }
  if (preset === "today") {
    return {
      title: english ? "Today's usage" : "今日用量",
      currentLabel: english ? "Today" : "今日",
      averageLabel: english ? "Yesterday avg." : "昨日平均",
      compareLabel: english ? "vs avg." : "今日同比",
    };
  }
  if (preset === "week") {
    return {
      title: english ? "This week's usage" : "本周用量",
      currentLabel: english ? "This week" : "本周",
      averageLabel: english ? "Last week avg." : "上周平均",
      compareLabel: english ? "vs avg." : "本周同比",
    };
  }
  if (preset === "month") {
    return {
      title: english ? "This month's usage" : "本月用量",
      currentLabel: english ? "This month" : "本月",
      averageLabel: english ? "Last month avg." : "上月平均",
      compareLabel: english ? "vs avg." : "本月同比",
    };
  }
  if (preset === "all") {
    return {
      title: english ? "All-time usage" : "全部用量",
      currentLabel: english ? "All time" : "全部",
      averageLabel: english ? "Previous period avg." : "上期平均",
      compareLabel: english ? "vs avg." : "本期同比",
    };
  }
  if (preset === "custom") {
    return {
      title: english ? "Custom range usage" : "自定义用量",
      currentLabel: english ? "Custom range" : "自定义",
      averageLabel: english ? "Previous period avg." : "上期平均",
      compareLabel: english ? "vs avg." : "本期同比",
    };
  }

  const recentEnglish = {
    上一个5h: "Previous 5h window",
    上周: "Previous 7d window",
    上个月: "Last month",
    今年: "This year",
    去年: "Last year",
    "1天": "Last day",
  };
  const recentChinese = {
    上一个5h: "上一个 5h",
    上周: "上一个 7d",
    上个月: "上个月",
    今年: "今年",
    去年: "去年",
    "1天": "近 1 天",
  };
  const dayMatch = recentValue.match(/^(\d+)天$/);
  const monthMatch = recentValue.match(/^(\d+)个月$/);
  const currentLabel = english
    ? recentEnglish[recentValue] ||
      (dayMatch ? `Last ${dayMatch[1]} days` : monthMatch ? `Last ${monthMatch[1]} months` : "Recent range")
    : recentChinese[recentValue] ||
      (dayMatch ? `近 ${dayMatch[1]} 天` : monthMatch ? `近 ${monthMatch[1]} 个月` : "最近范围");
  return {
    title: english ? `${currentLabel} usage` : `${currentLabel}用量`,
    currentLabel,
    averageLabel: english ? "Previous period avg." : "上期平均",
    compareLabel: english ? "vs avg." : "本期同比",
  };
}

function dateLabel(ms, locale, zone, includeYear = false) {
  const parts = calendarParts(ms, zone);
  if (locale === "zh-CN") {
    return `${includeYear ? `${parts.year}年` : ""}${parts.month}月${parts.day}日`;
  }
  return formatterFor("en-US", zone, {
    ...(includeYear ? { year: "numeric" } : {}),
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

function timeLabel(ms, locale, zone) {
  return formatterFor(locale, zone, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

function dateTimeLabel(ms, locale, zone, includeYear) {
  return `${dateLabel(ms, locale, zone, includeYear)} ${timeLabel(ms, locale, zone)}`;
}

function monthLabel(ms, locale, zone) {
  const parts = calendarParts(ms, zone);
  if (locale === "zh-CN") return `${parts.year}年${parts.month}月`;
  return formatterFor("en-US", zone, { year: "numeric", month: "short" }).format(new Date(ms));
}

function crossedYear(startMs, endMs, zone) {
  return calendarParts(startMs, zone).year !== calendarParts(Math.max(startMs, endMs - 1), zone).year;
}

function pointLabel(rowStartMs, pointMs, bucket, model, zone) {
  const includeYear = crossedYear(model.startMs, model.endMs, zone);
  if (bucket === "hour" || bucket === "quota_30m") {
    return dateTimeLabel(pointMs, model.locale, zone, includeYear);
  }
  if (bucket === "month") return monthLabel(rowStartMs, model.locale, zone);
  if (bucket === "week") {
    const startMs = Math.max(model.startMs, rowStartMs);
    const endMs = Math.max(startMs, pointMs - 1);
    const start = dateLabel(startMs, model.locale, zone, includeYear);
    const end = dateLabel(endMs, model.locale, zone, includeYear && crossedYear(startMs, pointMs, zone));
    return start === end ? start : `${start}${model.locale === "en-US" ? " to " : " 至 "}${end}`;
  }
  return dateLabel(rowStartMs, model.locale, zone, includeYear);
}

function percentChange(current, baseline) {
  if (!baseline) return null;
  return Math.round(((current - baseline) / baseline) * 10_000) / 100;
}

function baselineAt(pointMs, model, previousStart, previousEnd, previousTotal) {
  if (!model.comparable || previousStart === null || previousEnd === null || previousTotal === null) return null;
  const previousDuration = previousEnd - previousStart + 1;
  if (previousDuration <= 0) return null;
  const elapsed = Math.max(0, Math.min(pointMs, model.endMs) - model.startMs);
  return (previousTotal * elapsed) / previousDuration;
}

function chooseTicks(ticks) {
  return ticks.filter(
    (tick, index, values) =>
      Number.isFinite(tick.timeMs) &&
      tick.label &&
      (index === 0 || tick.timeMs !== values[index - 1].timeMs || tick.label !== values[index - 1].label),
  );
}

function ticksFor(model, fullEndMs, cutoffMs, zone) {
  if (model.status !== "ready" || model.startMs === null || model.endMs === null || model.endMs <= model.startMs) {
    return [];
  }
  const inProgress = cutoffMs !== null && cutoffMs < fullEndMs;
  const bucket = model.bucket;
  const preset = model.rangePreset;
  const quota = quotaMode({ preset, quotaPreset: model.quotaMode });
  const start = model.startMs;
  const end = model.endMs;
  const middle = start + (end - start) / 2;
  const currentLabel = model.locale === "en-US" ? "Now" : "当前";
  if (preset === "week" && (model.comparable || !inProgress)) {
    const weekdays =
      model.locale === "en-US"
        ? { start: "Mon", middle: "Thu", end: "Sun" }
        : { start: "周一", middle: "周四", end: "周日" };
    return chooseTicks([
      { timeMs: start, label: weekdays.start },
      { timeMs: middle, label: weekdays.middle },
      { timeMs: end, label: weekdays.end },
    ]);
  }
  const clockOnlyAxis = preset === "today" || quota === "quota_5h";
  const monthDayAxis = quota === "quota_week";
  const tickAt = (value, edge) => {
    if (clockOnlyAxis) return timeLabel(preset === "today" && edge === "end" ? value - 1 : value, model.locale, zone);
    if (bucket === "hour") return dateTimeLabel(value, model.locale, zone, false);
    if (monthDayAxis) return dateLabel(edge === "end" ? value - 1 : value, model.locale, zone, false);
    return dateLabel(edge === "end" ? value - 1 : value, model.locale, zone, false);
  };
  const startTick = { timeMs: start, label: tickAt(start, "start") };
  const middleTick = { timeMs: middle, label: tickAt(middle, "middle") };
  const endTick = {
    timeMs: end,
    label: inProgress && !model.comparable ? currentLabel : tickAt(end, "end"),
  };
  const ticks = [startTick];
  if (middleTick.label !== startTick.label && middleTick.label !== endTick.label) ticks.push(middleTick);
  ticks.push(endTick);
  return chooseTicks(ticks);
}

function detailTicksFor(model, zone) {
  if (model.status !== "ready" || model.startMs === null || model.endMs === null) return [];
  if (model.rangePreset !== "today" || !model.comparable) return model.ticks;
  const ticks = [];
  for (let index = 0; index < 9; index += 1) {
    const time =
      index === 8
        ? Math.max(model.startMs, model.endMs - 1)
        : model.startMs + ((model.endMs - model.startMs) * index) / 8;
    ticks.push({ timeMs: time, label: timeLabel(time, model.locale, zone) });
  }
  return chooseTicks(ticks);
}

function rangeKeyFor(range, zone) {
  return [
    range?.preset || "",
    range?.recentValue || "",
    range?.quotaPreset || "",
    range?.start || "",
    range?.windowEndExclusive || range?.end || "",
    range?.bucket || "",
    zone,
  ].join("|");
}

function baseModel(summary, metadata, locale) {
  const range = summary?.range || {};
  const zone = resolveTimeZone(summary, metadata);
  const labels = labelsFor(range, locale);
  const startMs = timeMs(range.start);
  const endMs = fullEndMs(range, startMs, zone);
  const cutoffMs = resolvedCutoffMs(range, startMs, endMs);
  const total = finiteNumber(summary?.totals?.total);
  return {
    rangeKey: rangeKeyFor(range, zone),
    status: "unavailable",
    title: labels.title,
    currentLabel: labels.currentLabel,
    averageLabel: labels.averageLabel,
    compareLabel: labels.compareLabel,
    startMs,
    endMs,
    cutoffMs,
    comparable: false,
    hasCoveredStart: false,
    baselineEnd: null,
    averagePercentChange: null,
    metrics: { total },
    points: [],
    ticks: [],
    detailTicks: [],
  };
}

function normalizedRows(timeline, bucket, zone) {
  const rows = [];
  for (const row of timeline) {
    let startMs = finiteNumber(row?.slotStartMs);
    let endMs = finiteNumber(row?.slotEndExclusiveMs);
    const total = finiteNumber(row?.total?.total);
    if (startMs === null || endMs === null) {
      const [bucketStart, bucketEnd] = bucketBounds(row?.key, bucket, zone);
      if (bucketStart !== null && bucketStart === bucketEnd && total === 0 && !(row?.count > 0)) continue;
      startMs ??= bucketStart;
      endMs ??= bucketEnd;
    }
    if (startMs === null || endMs === null || endMs <= startMs || total === null || total < 0) return null;
    rows.push({ startMs, endMs, total, future: row?.future === true });
  }
  rows.sort((left, right) => left.startMs - right.startMs);
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index].startMs <= rows[index - 1].startMs) return null;
  }
  return rows;
}

function pointsFor(model, rows, zone, fillGaps) {
  const points = [];
  let cumulative = 0;
  let previousPointMs = model.startMs;
  function appendPoint(timeMs, labelStartMs) {
    points.push({
      timeMs,
      total: cumulative,
      baseline: null,
      delta: null,
      percent: null,
      label: pointLabel(labelStartMs, timeMs, model.bucket, model, zone),
    });
    previousPointMs = timeMs;
  }
  for (const row of rows) {
    if (row.startMs >= model.cutoffMs || row.future) continue;
    const pointMs = Math.min(row.endMs, model.cutoffMs);
    if (pointMs <= previousPointMs) return null;
    if (fillGaps && row.startMs > previousPointMs) appendPoint(row.startMs, row.startMs - 1);
    cumulative += row.total;
    appendPoint(pointMs, row.startMs);
  }
  if (fillGaps && model.cutoffMs > previousPointMs) appendPoint(model.cutoffMs, model.cutoffMs - 1);
  return points;
}

function statusModel(base, status) {
  return { ...base, status };
}

export function buildOverviewTrend(summary, metadata, locale) {
  const selectedLocale = normalizeLocale(locale);
  const base = baseModel(summary, metadata, selectedLocale);
  if (!summary || typeof summary !== "object" || !summary.range || typeof summary.range !== "object") {
    return statusModel(base, "unavailable");
  }
  if (summary.timelineError) return statusModel(base, "unavailable");
  const eventCount = finiteNumber(summary.eventCount);
  const total = finiteNumber(summary.totals?.total);
  if (eventCount === 0 && total === 0) return statusModel(base, "empty");
  if (eventCount === null || total === null) return statusModel(base, "unavailable");
  if (base.startMs === null || base.endMs === null || base.cutoffMs === null) {
    return statusModel(base, eventCount === 0 ? "empty" : "unavailable");
  }
  if (!Array.isArray(summary.timeline)) return statusModel(base, "unavailable");

  const zone = resolveTimeZone(summary, metadata);
  const comparison = comparisonModel(summary);
  const fullEnd = base.endMs;
  const cutoff = base.cutoffMs;
  const model = {
    ...base,
    endMs: comparison.comparable || cutoff >= fullEnd ? fullEnd : cutoff,
    comparable: comparison.comparable,
    compactComparable:
      comparison.comparable && ["quota_5h", "quota_week", "today", "week", "month"].includes(summary.range.preset),
    averagePercentChange: comparison.comparable ? comparison.averagePercentChange : null,
    locale: selectedLocale,
    rangePreset: summary.range.preset,
    quotaMode: quotaMode(summary.range),
    bucket: summary.range.bucket || "day",
  };
  if (model.endMs <= model.startMs) return statusModel(base, "unavailable");

  const fillGaps = isPreviousQuotaRange(summary.range);
  model.hasCoveredStart = (summary.range.preset === "all" || fillGaps) && eventCount > 0;

  const rows = normalizedRows(summary.timeline, model.bucket, zone);
  if (!rows) return statusModel(base, "unavailable");
  const points = pointsFor(model, rows, zone, fillGaps);
  if (!points?.length) {
    return statusModel(base, eventCount === 0 ? "empty" : "unavailable");
  }
  const latest = points.at(-1);
  if (latest.total !== total) return statusModel(base, "unavailable");

  if (comparison.comparable) {
    model.baselineEnd = baselineAt(
      model.endMs,
      model,
      comparison.previousStart,
      comparison.previousEnd,
      comparison.previousTotal,
    );
    for (const point of points) {
      if (point.timeMs === cutoff) {
        point.baseline = comparison.averageBaselineTotal;
        point.delta = comparison.averageDelta;
        point.percent = comparison.averagePercentChange;
        continue;
      }
      const reference = baselineAt(
        point.timeMs,
        model,
        comparison.previousStart,
        comparison.previousEnd,
        comparison.previousTotal,
      );
      if (reference === null) return statusModel(base, "unavailable");
      const baseline = Math.round(reference);
      point.baseline = baseline;
      point.delta = point.total - baseline;
      point.percent = percentChange(point.total, baseline);
    }
  }

  model.points = points;
  model.status = "ready";
  model.ticks = ticksFor(model, fullEnd, cutoff, zone);
  model.detailTicks = detailTicksFor(model, zone);
  delete model.locale;
  delete model.rangePreset;
  delete model.quotaMode;
  delete model.bucket;
  return model;
}
