import { calendarParts, dateKey, rangeCalendarZone } from "./calendar.js";
import { asDate, isQuotaPreset, usageValue } from "./dashboard-render.js";
import { timelineSlotRangeTitle } from "./dashboard-view-utils.js";

// Keep calendar gaps. Only trim the padded tail of an in-progress day/week/month.
// Quota windows have an explicit end, including time still available to spend.
export function elapsedRows(rows, range) {
  if (!range || !["today", "week", "month"].includes(range.preset)) return rows;
  const clock = asDate(range.asOf || range.end);
  if (!clock || !["hour", "day"].includes(range.bucket)) return rows;
  const zone = rangeCalendarZone(range);
  const date = dateKey(clock, zone);
  const cutoff =
    range.bucket === "hour" ? `${date} ${String(calendarParts(clock, zone).hour).padStart(2, "0")}:00` : date;
  const last = rows.findLastIndex((row) => row.key <= cutoff || usageValue(row.total) > 0);
  return rows.slice(0, last + 1);
}

export function intervalLabel(row, range, compact = false) {
  const key = String(row?.key || "");
  const hour = key.match(/^(\d{4}-\d\d-\d\d) (\d\d):00$/);
  if (hour) {
    const start = hour[2];
    const end = String(Number(start) + 1).padStart(2, "0");
    const prefix = compact && range?.preset === "today" ? "" : `${hour[1]}  `;
    return `${prefix}${start}:00–${end}:00`;
  }
  if (row?.slotStartMs != null && row?.slotEndExclusiveMs != null) {
    const zone = rangeCalendarZone(range);
    const time = (ms) => {
      const date = new Date(ms);
      const parts = calendarParts(date, zone);
      const day = dateKey(date, zone).slice(5);
      const clock = [parts.hour, parts.minute].map((part) => String(part).padStart(2, "0")).join(":");
      return { day, clock };
    };
    const a = time(row.slotStartMs);
    const b = time(row.slotEndExclusiveMs);
    return `${a.day} ${a.clock}–${b.day === a.day ? "" : `${b.day} `}${b.clock}`;
  }
  return timelineSlotRangeTitle(row, range) || key || row?.name || "";
}

// Keep native currency buckets separate until their amounts have been converted.
// A record without a usable rate must never turn into a free one on drill-down.
export function seriesReading(row, mode, name, convert) {
  const entries = mode === "channel" ? row.channels : row.models;
  const source = entries?.find((entry) => entry.name === name);
  const tokens = usageValue(source?.total);
  if (mode !== "cost") return { name, tokens, value: tokens, total: usageValue(row.total) };
  let value = 0;
  let total = 0;
  let priced = 0;
  let unpriced = 0;
  for (const [key, cost] of Object.entries(row.costByModel || {})) {
    const amount = convert(cost.totalUsd, cost.currency);
    total += amount;
    if ((cost.model || key) !== name) continue;
    value += amount;
    priced += Number(cost.pricedTokens || 0);
    unpriced += Number(cost.unpricedTokens || 0);
  }
  const unavailable = value === 0 && !priced && (tokens > 0 || unpriced > 0);
  return { name, tokens, value: unavailable ? null : value, total, priced, unpriced };
}

// The selection belongs to a query, not to a DOM node or a canvas pixel.
// Live refreshes advance range.end but the same bucket remains selected.
export function createInspection() {
  let scope;
  const selection = {
    slot: null,
    series: null,
    preview: null,
    hovered: null,
    composition: false,
    sync(summary, sourceIds = []) {
      const range = summary?.range;
      const identity = JSON.stringify([
        range?.preset,
        range?.recentValue,
        range?.bucket,
        range?.start,
        range?.preset === "custom" ? range.end : null,
        range?.calendarZone,
        range?.timeZone,
        [...sourceIds].sort(),
      ]);
      if (identity !== scope) {
        selection.slot = null;
        selection.series = null;
        scope = identity;
      }
      selection.preview = null;
      selection.hovered = null;
      const rows = elapsedRows(summary?.timeline || [], range);
      const active = rows.filter((row) => usageValue(row.total) > 0);
      selection.composition = active.length === 1 && !range?.quotaWindow && !isQuotaPreset(range?.preset);
      const slot = selection.composition ? null : (rows.find((row) => row.key === selection.slot) ?? null);
      selection.slot = slot?.key ?? null;
      return { rows: selection.composition ? active : rows, slot };
    },
  };
  return selection;
}

export function updateCursor(cursor, bars, selection) {
  if (!cursor) return;
  const key = selection.hovered ?? selection.slot;
  const bar = key != null && !selection.composition && bars?.find((entry) => entry.row.key === key);
  if (!bar) {
    cursor.hidden = true;
    return;
  }
  const width = Math.max(4, Math.min(bar.width, 98));
  const left = bar.x + (bar.width - width) / 2;
  const transform = `translate3d(${left}px, ${bar.y - 6}px, 0px)`;
  if (cursor.style.transform !== transform) cursor.style.transform = transform;
  cursor.style.width = `${width}px`;
  cursor.style.height = `${bar.height + 12}px`;
  cursor.toggleAttribute("data-locked", key === selection.slot);
  cursor.hidden = false;
}

export function barAt(bars, canvas, event) {
  if (!bars?.length) return null;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return bars.find((bar) => x >= bar.x && x <= bar.x + bar.width && y >= bar.y && y <= bar.y + bar.height) || null;
}
