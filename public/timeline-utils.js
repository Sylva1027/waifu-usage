import { canonicalModelName } from "./model-identity.js";
import { sessionIdentity } from "./usage-fields.js";

import { requireState, finiteStateNumber } from "./timeline-state.js";

const USAGE_FIELDS = ["total", "input", "cached", "output", "reasoning"];

export function rangeHourStart(time, zone) {
  const date = new Date(time);
  const minutes = zone === "utc" ? date.getUTCMinutes() : date.getMinutes();
  return time - minutes * 60000 - date.getSeconds() * 1000 - date.getMilliseconds();
}

/** Product ownership comes from a known home kind, then explicit legacy aliases. */
export function sourceGroup(channel, kind = "") {
  const homeKind = String(kind).toLowerCase();
  if (["main", "jetbrains", "extra", "codex"].includes(homeKind)) return "Codex";
  if (homeKind === "zcode") return "ZCode";
  if (homeKind === "dsh") return "DSH";
  if (homeKind === "opencode") return "OpenCode";
  if (homeKind === "claude") return "Claude";
  if (homeKind === "workbuddy") return "WorkBuddy";
  if (homeKind === "hermes") return "Hermes";
  if (homeKind === "omp") return "Oh My Pi";
  if (homeKind === "antigravity") return "Antigravity";
  const name = String(channel || "Unknown");
  const normalized = name.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (["zcode", "zcode subagent"].includes(normalized)) return "ZCode";
  if (["dsh", "dsh subagent"].includes(normalized)) return "DSH";
  if (normalized === "opencode") return "OpenCode";
  if (["claude", "claude code", "claude code subagent"].includes(normalized)) return "Claude";
  if (normalized === "workbuddy") return "WorkBuddy";
  if (["hermes", "hermes subagent"].includes(normalized)) return "Hermes";
  if (normalized === "oh my pi") return "Oh My Pi";
  if (
    [
      "codex",
      "codex desktop",
      "codex work desktop",
      "codex exec",
      "cli",
      "editor integration",
      "jetbrains pycharm",
    ].includes(normalized)
  )
    return "Codex";
  return name;
}

export function homeSourceKinds(homes = []) {
  return new Map(homes.map((home) => [String(home.id ?? home.homeId ?? ""), home.kind || home.type || ""]));
}

export function channelForRange(channel, range = {}, kind = "") {
  const quota = range.quotaWindow || range.quotaPreset || ["quota_5h", "quota_week"].includes(range.preset);
  return quota ? String(channel || "Unknown") : sourceGroup(channel, kind);
}

export function completedQuotaWindows(observations, limitId, asOfMs, minutes) {
  if (typeof observations?.completedQuotaWindows === "function") {
    return observations.completedQuotaWindows(limitId, asOfMs, minutes);
  }
  const duration = minutes * 60000;
  const tolerance = 2 * 60000;
  const byObservation = new Map();
  for (const row of observations || []) {
    const observed = Number(row.observedAtMs ?? row.observed_at_ms);
    const end = Number(row.resetsAtMs ?? row.resets_at_ms);
    if (
      (row.limitId ?? row.limit_id) !== limitId ||
      Number(row.windowMinutes ?? row.window_minutes) !== minutes ||
      !Number.isFinite(observed) ||
      !Number.isFinite(end) ||
      observed > asOfMs ||
      observed < end - duration - tolerance ||
      observed >= end
    )
      continue;
    const ends = byObservation.get(observed) || new Set();
    ends.add(end);
    byObservation.set(observed, ends);
  }
  const support = new Map();
  for (const [observed, ends] of byObservation) {
    if (Math.max(...ends) - Math.min(...ends) > tolerance) return null;
    for (const end of ends) {
      const point = support.get(end) || { end, count: 0, first: observed };
      point.count += 1;
      point.first = Math.min(point.first, observed);
      support.set(end, point);
    }
  }
  const clusters = [];
  for (const point of [...support.values()].sort((a, b) => a.end - b.end)) {
    if (!clusters.length || point.end - clusters.at(-1)[0].end > tolerance) clusters.push([]);
    clusters.at(-1).push(point);
  }
  const cycles = clusters.map((cluster) => {
    const point = cluster.toSorted((a, b) => b.count - a.count || b.end - a.end)[0];
    return { start: point.end - duration, plannedReset: point.end, first: Math.min(...cluster.map((x) => x.first)) };
  });
  for (let i = 1; i < cycles.length; i += 1) {
    // A later write of an old snapshot must not turn the cycle clock backwards.
    if (cycles[i - 1].first >= cycles[i].start) return null;
  }
  const completed = [];
  for (let i = 0; i < cycles.length; i += 1) {
    const cycle = cycles[i];
    const next = cycles[i + 1];
    const windowEndExclusive = Math.min(cycle.plannedReset, next?.start ?? cycle.plannedReset);
    if (asOfMs < windowEndExclusive) continue;
    completed.push({
      state: "available",
      reason: null,
      windowStart: new Date(cycle.start).toISOString(),
      windowEndExclusive: new Date(windowEndExclusive).toISOString(),
      plannedResetAt: new Date(cycle.plannedReset).toISOString(),
      observedAt: new Date(cycle.first).toISOString(),
      durationMinutes: (windowEndExclusive - cycle.start) / 60000,
    });
  }
  return completed;
}

export function isPreviousWeeklyRange(range) {
  return range?.preset === "recent" && range?.quotaWindow && range?.quotaPreset === "quota_week";
}

export function isPreviousQuotaRange(range) {
  return range?.preset === "recent" && range?.quotaWindow && ["quota_5h", "quota_week"].includes(range?.quotaPreset);
}

export function previousQuotaRange(range, quota, observations) {
  const mode = range?.quotaPreset || range?.preset;
  if (
    (!range?.quotaWindow && !["quota_5h", "quota_week"].includes(range?.preset)) ||
    range?.quotaState !== "available" ||
    !quota?.limitId ||
    !["quota_5h", "quota_week"].includes(mode)
  )
    return null;
  const minutes = mode === "quota_5h" ? 300 : 10080;
  const start = new Date(range.start).getTime();
  const asOf = new Date(range.asOf || quota.asOf).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(asOf)) return null;
  const completed = completedQuotaWindows(observations, quota.limitId, asOf, minutes);
  if (completed === null) return null;
  let window;
  for (const item of completed) {
    if (Date.parse(item.windowEndExclusive) <= start) window = item;
  }
  if (!window) return null;
  const windowStart = new Date(window.windowStart);
  const windowEndExclusive = new Date(window.windowEndExclusive);
  return {
    ...range,
    preset: "recent",
    quotaWindow: true,
    quotaPreset: mode,
    quotaState: "available",
    start: windowStart,
    end: new Date(windowEndExclusive.getTime() - 1),
    windowStart,
    windowEndExclusive,
    asOf: new Date(asOf),
    durationMinutes: window.durationMinutes,
  };
}

// Compare earlier observed reset windows of the same quota bucket. One real
// window can have several reset timestamps a few seconds apart; use its most
// frequently observed endpoint instead of discarding the entire cluster.
export const RECENT_SELECTIONS = Object.freeze(["上一个5h", "上周", "上个月", "今年", "去年"]);

export function resolveNamedRecentRange(value, now, quota, calendarZone = "local") {
  if (!RECENT_SELECTIONS.includes(value)) return null;
  const utc = calendarZone === "utc";
  if (value === "上个月")
    return {
      preset: "recent",
      recentValue: value,
      start: utc
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
        : new Date(now.getFullYear(), now.getMonth() - 1, 1),
      end: new Date(
        (utc
          ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
          : new Date(now.getFullYear(), now.getMonth(), 1).getTime()) - 1,
      ),
      bucket: "day",
    };
  if (value === "今年")
    return {
      preset: "recent",
      recentValue: value,
      start: utc ? new Date(Date.UTC(now.getUTCFullYear(), 0, 1)) : new Date(now.getFullYear(), 0, 1),
      end: utc
        ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999))
        : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
      bucket: "month",
    };
  if (value === "去年") {
    const year = utc ? now.getUTCFullYear() : now.getFullYear();
    return {
      preset: "recent",
      recentValue: value,
      start: utc ? new Date(Date.UTC(year - 1, 0, 1)) : new Date(year - 1, 0, 1),
      end: new Date((utc ? Date.UTC(year, 0, 1) : new Date(year, 0, 1).getTime()) - 1),
      bucket: "month",
    };
  }
  const mode = value === "上一个5h" ? "quota_5h" : "quota_week";
  const window = quota?.previousWindows?.[mode];
  const start = new Date(window?.windowStart || NaN);
  const endExclusive = new Date(window?.windowEndExclusive || NaN);
  const available =
    window?.state === "available" && Number.isFinite(start.getTime()) && endExclusive > start && endExclusive <= now;
  return {
    preset: "recent",
    recentValue: value,
    quotaWindow: true,
    quotaPreset: mode,
    quotaState: available ? "available" : "missing",
    quotaReason: available ? null : "尚未发现上一限额窗口的 Codex 记录。",
    start: available ? start : null,
    end: available ? new Date(endExclusive.getTime() - 1) : null,
    windowStart: available ? start : null,
    windowEndExclusive: available ? endExclusive : null,
    ...(available
      ? { plannedResetAt: window.plannedResetAt, durationMinutes: (endExclusive.getTime() - start.getTime()) / 60000 }
      : {}),
    asOf: now,
    bucket: mode === "quota_5h" ? "quota_30m" : "day",
    rolling: true,
  };
}

// 限额窗口只衡量 Codex 用量：ZCode / DSH / 项目日志来源没有 Codex 限额数据，
// 选中它们不应点亮限额按钮。
const NON_CODEX_SOURCE_KINDS = Object.freeze([
  "zcode",
  "dsh",
  "opencode",
  "claude",
  "workbuddy",
  "hermes",
  "omp",
  "project-log",
  "unsupported",
]);

export function hasSelectedCodexSource(homes = [], excludedIds = []) {
  const excluded = new Set(excludedIds.map(String));
  return homes.some(
    (home) =>
      !excluded.has(String(home.id)) && !NON_CODEX_SOURCE_KINDS.includes(home.kind) && home.status !== "unsupported",
  );
}

export function timelineDateKey(date, calendarZone = "local") {
  const utc = calendarZone === "utc";
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = String((utc ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, "0");
  const day = String(utc ? date.getUTCDate() : date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function timelineBucketKey(value, bucket = "day", calendarZone = "local") {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const utc = calendarZone === "utc";
  if (bucket === "hour") {
    return `${timelineDateKey(date, calendarZone)} ${String(utc ? date.getUTCHours() : date.getHours()).padStart(2, "0")}:00`;
  }
  if (bucket === "month") {
    return timelineDateKey(date, calendarZone).slice(0, 7);
  }
  if (bucket === "week") {
    const start = utc
      ? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
      : new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = (utc ? start.getUTCDay() : start.getDay()) || 7;
    if (utc) start.setUTCDate(start.getUTCDate() - day + 1);
    else start.setDate(start.getDate() - day + 1);
    return timelineDateKey(start, calendarZone);
  }
  return timelineDateKey(date, calendarZone);
}

function asDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date, zone = "local") {
  return zone === "utc"
    ? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
    : new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfWeek(date, zone = "local") {
  const start = startOfDay(date, zone);
  const day = (zone === "utc" ? start.getUTCDay() : start.getDay()) || 7;
  if (zone === "utc") start.setUTCDate(start.getUTCDate() - day + 1);
  else start.setDate(start.getDate() - day + 1);
  return start;
}

function addCalendarDays(date, days, zone = "local") {
  const next = new Date(date);
  if (zone === "utc") next.setUTCDate(next.getUTCDate() + days);
  else next.setDate(next.getDate() + days);
  return next;
}

// 柱数上限法：时间分布粒度取"柱数不超过 31"的最细档（天 → 周 → 月）。
// 该规则复刻所有预设的既有选择（今日 24 小时柱、本月 ≤31 天柱、今年 12 月柱），
// 因此只有全部/自定义/近 N 天里跨度超过 31 天的范围会升档，31 天内逐柱不变。
export const TIMELINE_BAR_LIMIT = 31;
export const TIMELINE_WEEK_SPAN_LIMIT_DAYS = TIMELINE_BAR_LIMIT * 7;

export function deriveTimelineBucket(range, requested = "day") {
  if (isPreviousWeeklyRange(range)) return "day";
  if (isPreviousQuotaRange(range)) return "quota_30m";
  // 非 day 桶都是显式选择（今日小时柱、今年月柱、限额窗口固定槽位），不参与跨度升档。
  if (requested !== "day") return requested;
  const start = asDate(range?.start);
  const end = asDate(range?.end);
  if (!start || !end || end < start) return "day";
  const zone = range?.calendarZone === "utc" ? "utc" : "local";
  const days = Math.round((startOfDay(end, zone).getTime() - startOfDay(start, zone).getTime()) / 86_400_000) + 1;
  if (days <= TIMELINE_BAR_LIMIT) return "day";
  // 同样是 217 天，非周一起始的范围可能跨 32 个自然周。
  // 计算真正的周槽数，避免按天数判断时突破柱数上限。
  const firstWeekday = zone === "utc" ? start.getUTCDay() : start.getDay();
  const daysBeforeFirstMonday = (firstWeekday + 6) % 7;
  const weekSlots = Math.ceil((days + daysBeforeFirstMonday) / 7);
  if (weekSlots <= TIMELINE_BAR_LIMIT && days <= TIMELINE_WEEK_SPAN_LIMIT_DAYS) return "week";
  return "month";
}

export const MAX_TIMELINE_SLOTS = 2_000;

function timelineRangeTooLargeError(limit) {
  /** @type {RangeError & { code?: string }} */
  const error = new RangeError(`Time range exceeds ${limit} timeline slots.`);
  error.code = "TIMELINE_RANGE_TOO_LARGE";
  return error;
}

function appendCalendarKey(keys, key, limit) {
  if (keys.length >= limit) {
    throw timelineRangeTooLargeError(limit);
  }
  keys.push(key);
}

function generateCalendarKeys(start, end, bucket, calendarZone = "local", limit = MAX_TIMELINE_SLOTS) {
  const keys = [];
  if (!start || !end || end < start) return keys;
  const utc = calendarZone === "utc";
  if (bucket === "hour") {
    const cursor = utc
      ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate(), start.getUTCHours()))
      : new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours());
    const last = utc
      ? new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate(), end.getUTCHours()))
      : new Date(end.getFullYear(), end.getMonth(), end.getDate(), end.getHours());
    const seen = new Set();
    while (cursor <= last) {
      const key = timelineBucketKey(cursor, bucket, calendarZone);
      if (!seen.has(key)) {
        seen.add(key);
        appendCalendarKey(keys, key, limit);
      }
      if (utc) cursor.setUTCHours(cursor.getUTCHours() + 1);
      else cursor.setHours(cursor.getHours() + 1);
    }
    return keys;
  }
  if (bucket === "day") {
    let cursor = startOfDay(start, calendarZone);
    const last = startOfDay(end, calendarZone);
    while (cursor <= last) {
      appendCalendarKey(keys, timelineBucketKey(cursor, bucket, calendarZone), limit);
      cursor = addCalendarDays(cursor, 1, calendarZone);
    }
    return keys;
  }
  if (bucket === "week") {
    let cursor = startOfWeek(start, calendarZone);
    const last = startOfWeek(end, calendarZone);
    while (cursor <= last) {
      appendCalendarKey(keys, timelineBucketKey(cursor, bucket, calendarZone), limit);
      cursor = addCalendarDays(cursor, 7, calendarZone);
    }
    return keys;
  }
  if (bucket === "month") {
    const cursor = utc
      ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
      : new Date(start.getFullYear(), start.getMonth(), 1);
    const last = utc
      ? new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1))
      : new Date(end.getFullYear(), end.getMonth(), 1);
    while (cursor <= last) {
      appendCalendarKey(keys, timelineBucketKey(cursor, bucket, calendarZone), limit);
      if (utc) cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
      else cursor.setMonth(cursor.getMonth() + 1, 1);
    }
  }
  return keys;
}

function slotKeys(range, bucket, existingRows) {
  const start = asDate(range?.start);
  const end = asDate(range?.end);
  const preset = range?.preset;
  const zone = range?.calendarZone === "utc" ? "utc" : "local";
  if (bucket === "hour" && preset === "today" && start) {
    const date = timelineDateKey(start, zone);
    return Array.from({ length: 24 }, (_, hour) => `${date} ${String(hour).padStart(2, "0")}:00`);
  }
  if (bucket === "day" && preset === "week" && start) {
    const monday = startOfWeek(start, zone);
    return Array.from({ length: 7 }, (_, index) =>
      timelineBucketKey(addCalendarDays(monday, index, zone), "day", zone),
    );
  }
  if (bucket === "day" && preset === "month" && start) {
    const first =
      zone === "utc"
        ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
        : new Date(start.getFullYear(), start.getMonth(), 1);
    const days =
      zone === "utc"
        ? new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
        : new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    return Array.from({ length: days }, (_, index) =>
      timelineBucketKey(addCalendarDays(first, index, zone), "day", zone),
    );
  }
  if (start && end) return generateCalendarKeys(start, end, bucket, zone);
  return [...existingRows].sort((a, b) => a.key.localeCompare(b.key)).map((row) => row.key);
}

function emptyUsage() {
  return { total: 0, input: 0, cached: 0, output: 0, reasoning: 0 };
}

function emptyRow(key, slot = {}) {
  return {
    key,
    name: key,
    count: 0,
    sessions: 0,
    total: emptyUsage(),
    channels: [],
    models: [],
    ...(slot.slotStartMs === undefined
      ? {}
      : {
          slotStartMs: slot.slotStartMs,
          slotEndExclusiveMs: slot.slotEndExclusiveMs,
          future: Boolean(slot.future),
        }),
  };
}

function addUsage(target, usage = {}) {
  for (const field of USAGE_FIELDS) target[field] += Number(usage[field] || 0);
}

function addSegment(group, event) {
  group.count += 1;
  group.sessions.add(sessionIdentity(event.homeId, event.sessionId));
  addUsage(group.total, event.total || event.usage);
}

export function generateQuotaTimelineSlots(range, bucket) {
  const slotCount = bucket === "quota_30m" ? 10 : bucket === "quota_24h" ? 7 : 0;
  if (!slotCount) return [];
  const slotMs = bucket === "quota_30m" ? 30 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const startMs = asDate(range?.windowStart || range?.start)?.getTime();
  const endMs = asDate(range?.windowEndExclusive)?.getTime();
  const asOfMs = asDate(range?.asOf)?.getTime();
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    !Number.isFinite(asOfMs) ||
    endMs - startMs !== slotCount * slotMs
  ) {
    throw new RangeError("Quota timeline requires an observed window and a fixed asOf time.");
  }
  return Array.from({ length: slotCount }, (_, index) => {
    const slotStartMs = startMs + index * slotMs;
    return {
      key: String(slotStartMs),
      name: new Date(slotStartMs).toISOString(),
      slotStartMs,
      slotEndExclusiveMs: slotStartMs + slotMs,
      future: slotStartMs >= asOfMs,
    };
  });
}

function quotaSlotForEvent(event, slots, range, bucket) {
  const timestampValue = event.timestamp ?? event.timestampMs;
  const timestampMs =
    timestampValue instanceof Date
      ? timestampValue.getTime()
      : typeof timestampValue === "number"
        ? timestampValue
        : Date.parse(timestampValue);
  if (!Number.isFinite(timestampMs) || !slots.length) return null;
  const asOfMs = asDate(range.asOf).getTime();
  const windowEndMs = asDate(range.windowEndExclusive).getTime();
  const startMs = slots[0].slotStartMs;
  const effectiveEndExclusiveMs = Math.min(asOfMs, windowEndMs);
  if (timestampMs < startMs || timestampMs >= effectiveEndExclusiveMs) return null;
  const slotMs = bucket === "quota_30m" ? 30 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return slots[Math.floor((timestampMs - startMs) / slotMs)] || null;
}

function materializeSegments(groups) {
  return [...groups.values()]
    .map((group) => ({
      key: group.key,
      name: group.name,
      count: group.count,
      sessions: group.sessions.size,
      total: { ...group.total },
    }))
    .sort((a, b) => b.total.total - a.total.total || a.name.localeCompare(b.name));
}

function usageFromState(value = {}) {
  requireState(value && typeof value === "object" && !Array.isArray(value), "usage must be an object");
  const usage = emptyUsage();
  for (const field of USAGE_FIELDS) {
    if (value[field] !== undefined) usage[field] = finiteStateNumber(value[field], `usage.${field}`);
  }
  return usage;
}

function segmentFromState(value, scopeKind, rowKey, createSessionSet) {
  requireState(value && typeof value === "object" && !Array.isArray(value), `${scopeKind} entry must be an object`);
  const name = String(value.name ?? "");
  requireState(name, `${scopeKind}.name is required`);
  return {
    key: name,
    name,
    count: finiteStateNumber(value.count, `${scopeKind}.count`),
    sessions: createSessionSet([rowKey, scopeKind, name], value.sessions),
    total: usageFromState(value.total),
  };
}

function sessionState(snapshotSessionSet, set) {
  return snapshotSessionSet ? snapshotSessionSet(set) : set instanceof Set ? [...set] : set.size;
}

function snapshotSegment(group, snapshotSessionSet) {
  return {
    name: group.name,
    count: group.count,
    sessions: sessionState(snapshotSessionSet, group.sessions),
    total: { ...group.total },
  };
}

/**
 * Persistent timeline accumulator. Snapshot contains aggregates and member-set
 * state only; raw events are never retained.
 *
 * @param {Record<string, any>} [range]
 * @param {"day" | "hour" | "week" | "month" | "quota_30m" | "quota_24h" | string} [bucket]
 * @param {Record<string, any>} [options]
 */
export function createTimelineAccumulator(range = {}, bucket = "day", options = {}) {
  const createSessionSet =
    options.createSessionSet || ((_scope, savedState) => new Set(Array.isArray(savedState) ? savedState : []));
  const snapshotSessionSet = options.snapshotSessionSet;
  const sparseRange = isPreviousQuotaRange(range);
  const sparseHalfHour = sparseRange && bucket === "quota_30m";
  const startMs = asDate(range.start)?.getTime();
  const endMs = asDate(range.windowEndExclusive || range.end)?.getTime();
  const hasBoundedRange = Boolean(asDate(range?.start) && asDate(range?.end));
  const quotaSlots =
    !sparseRange && (bucket === "quota_30m" || bucket === "quota_24h")
      ? generateQuotaTimelineSlots(range, bucket)
      : null;
  const rangedKeys = quotaSlots
    ? quotaSlots.map((slot) => slot.key)
    : hasBoundedRange && !sparseRange
      ? slotKeys(range, bucket, [])
      : null;
  const quotaSlotsByKey = quotaSlots ? new Map(quotaSlots.map((slot) => [slot.key, slot])) : null;
  const rowsByKey = new Map();
  const factsByKey = options.factRows ? new Map(options.factRows.map((row) => [row.key, row])) : null;
  const extension = options.extension;
  const stateVersion = options.stateVersion ?? "usage-timeline-v1";
  const modelNameFor = options.modelName || canonicalModelName;
  const newRow = (key, slot = {}, savedSessions) => ({
    ...emptyRow(key, slot),
    ...extension?.create(),
    fact: Boolean(factsByKey?.get(key)),
    channelGroups: new Map(),
    modelGroups: new Map(),
    sessionsSet: createSessionSet([key, "sessions"], savedSessions),
  });

  const savedState = options.state;
  if (savedState !== undefined) {
    requireState(savedState && typeof savedState === "object" && !Array.isArray(savedState), "state must be an object");
    requireState(savedState.version === stateVersion, "unsupported version");
    requireState(savedState.bucket === bucket, "bucket does not match");
    requireState(Array.isArray(savedState.rows), "rows must be an array");
    for (const value of savedState.rows) {
      requireState(value && typeof value === "object" && !Array.isArray(value), "row must be an object");
      const key = String(value.key ?? "");
      requireState(key && !rowsByKey.has(key), `duplicate or missing row key: ${key || "(empty)"}`);
      const slot =
        value.slotStartMs === undefined
          ? {}
          : {
              slotStartMs: finiteStateNumber(value.slotStartMs, "row.slotStartMs"),
              slotEndExclusiveMs: finiteStateNumber(value.slotEndExclusiveMs, "row.slotEndExclusiveMs"),
              future: Boolean(value.future),
            };
      const row = {
        ...newRow(key, slot, value.sessions),
        name: String(value.name ?? key),
        count: finiteStateNumber(value.count, "row.count"),
        total: usageFromState(value.total),
        fact: value.fact === undefined ? Boolean(factsByKey?.get(key)) : Boolean(value.fact),
      };
      requireState(Array.isArray(value.channels), "row.channels must be an array");
      requireState(Array.isArray(value.models), "row.models must be an array");
      for (const channelValue of value.channels) {
        requireState(
          channelValue && typeof channelValue === "object" && !Array.isArray(channelValue),
          "channel must be an object",
        );
        const name = String(channelValue.name ?? "");
        requireState(name && !row.channelGroups.has(name), `duplicate or missing channel: ${name || "(empty)"}`);
        row.channelGroups.set(name, segmentFromState(channelValue, "channel", key, createSessionSet));
      }
      for (const modelValue of value.models) {
        requireState(
          modelValue && typeof modelValue === "object" && !Array.isArray(modelValue),
          "model must be an object",
        );
        const name = String(modelValue.name ?? "");
        requireState(name && !row.modelGroups.has(name), `duplicate or missing model: ${name || "(empty)"}`);
        row.modelGroups.set(name, segmentFromState(modelValue, "model", key, createSessionSet));
      }
      extension?.restore(row, value);
      rowsByKey.set(key, row);
    }
  }

  const add = function add(event, ...providedValues) {
    if (sparseRange) {
      const timestamp = new Date(event.timestamp ?? event.timestampMs).getTime();
      if (
        !Number.isFinite(timestamp) ||
        timestamp < new Date(range.start).getTime() ||
        timestamp > new Date(range.end).getTime()
      )
        return;
    }
    const slotStartMs = sparseHalfHour
      ? startMs + Math.floor((new Date(event.timestamp ?? event.timestampMs).getTime() - startMs) / 1800000) * 1800000
      : null;
    const slot = sparseHalfHour
      ? {
          key: String(slotStartMs),
          slotStartMs,
          slotEndExclusiveMs: Math.min(slotStartMs + 1800000, endMs),
          future: false,
        }
      : quotaSlots
        ? quotaSlotForEvent(event, quotaSlots, range, bucket)
        : null;
    const key = options.eventBucketKey
      ? options.eventBucketKey(event)
      : quotaSlots || sparseHalfHour
        ? slot?.key
        : timelineBucketKey(event.timestamp ?? event.timestampMs, bucket, range?.calendarZone);
    if (!key) return;
    const row = rowsByKey.get(key) || newRow(key, slot || {});
    const modelName = modelNameFor(String(event.model || "Unknown model"));
    // Supplied fact rows already own their token and membership aggregates.
    if (!row.fact) {
      row.count += 1;
      row.sessionsSet.add(sessionIdentity(event.homeId, event.sessionId));
      addUsage(row.total, event.total || event.usage);
      const channelName = channelForRange(event.channel, range, options.sourceKinds?.get(String(event.homeId)));
      const channel = row.channelGroups.get(channelName) || {
        key: channelName,
        name: channelName,
        count: 0,
        sessions: createSessionSet([key, "channel", channelName]),
        total: emptyUsage(),
      };
      addSegment(channel, event);
      row.channelGroups.set(channelName, channel);

      const model = row.modelGroups.get(modelName) || {
        key: modelName,
        name: modelName,
        count: 0,
        sessions: createSessionSet([key, "model", modelName]),
        total: emptyUsage(),
      };
      addSegment(model, event);
      row.modelGroups.set(modelName, model);
    }

    extension?.add(row, event, key, modelName, ...providedValues);
    rowsByKey.set(key, row);
  };

  const result = (rangeOverride) => {
    const rows = [...rowsByKey.values()].map((row) => {
      const factRow = factsByKey?.get(row.key);
      return {
        key: row.key,
        name: row.name,
        count: factRow?.count ?? row.count,
        sessions: factRow?.sessions ?? row.sessionsSet.size,
        total: { ...(factRow?.total ?? row.total) },
        channels: factRow?.channels ?? materializeSegments(row.channelGroups),
        models: factRow?.models ?? materializeSegments(row.modelGroups),
        ...extension?.result(row),
        ...(row.slotStartMs === undefined
          ? {}
          : {
              slotStartMs: row.slotStartMs,
              slotEndExclusiveMs: row.slotEndExclusiveMs,
              future: Boolean(row.future),
            }),
      };
    });
    rows.sort((a, b) =>
      a.slotStartMs !== undefined && b.slotStartMs !== undefined
        ? a.slotStartMs - b.slotStartMs
        : a.key.localeCompare(b.key),
    );

    if (sparseRange) return rows.filter((row) => row.total.total > 0);

    const displayRange = rangeOverride === undefined ? range : rangeOverride;
    const displayBounded = Boolean(asDate(displayRange?.start) && asDate(displayRange?.end));
    const displayKeys =
      rangeOverride === undefined
        ? rangedKeys
        : quotaSlots
          ? quotaSlots.map((slot) => slot.key)
          : displayBounded
            ? slotKeys(displayRange, bucket, [])
            : null;
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const ordered = (displayKeys || slotKeys(displayRange, bucket, rows)).map(
      (key) => byKey.get(key) || { ...emptyRow(key, quotaSlotsByKey?.get(key) || {}), ...extension?.empty() },
    );
    if (ordered.length > MAX_TIMELINE_SLOTS) throw timelineRangeTooLargeError(MAX_TIMELINE_SLOTS);
    const included = new Set(ordered.map((row) => row.key));
    for (const row of rows) {
      if (included.has(row.key)) continue;
      if (ordered.length >= MAX_TIMELINE_SLOTS) throw timelineRangeTooLargeError(MAX_TIMELINE_SLOTS);
      ordered.push(row);
    }
    return ordered;
  };

  const snapshot = () => ({
    version: stateVersion,
    bucket,
    rows: [...rowsByKey.values()].map((row) => ({
      key: row.key,
      name: row.name,
      ...(row.slotStartMs === undefined
        ? {}
        : {
            slotStartMs: row.slotStartMs,
            slotEndExclusiveMs: row.slotEndExclusiveMs,
            future: Boolean(row.future),
          }),
      count: row.count,
      sessions: sessionState(snapshotSessionSet, row.sessionsSet),
      total: { ...row.total },
      channels: [...row.channelGroups.values()].map((group) => snapshotSegment(group, snapshotSessionSet)),
      models: [...row.modelGroups.values()].map((group) => snapshotSegment(group, snapshotSessionSet)),
      ...extension?.snapshot(row),
      fact: row.fact,
    })),
  });

  return { add, result, snapshot };
}

/** @param {Iterable<any>} events */
export function buildTimelineRows(events = [], range = {}, bucket = "day", options = {}) {
  const accumulator = createTimelineAccumulator(range, bucket, options);
  for (const event of events) accumulator.add(event);
  return accumulator.result();
}
