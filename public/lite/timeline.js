import { calendarParts, dateKey, rangeCalendarZone } from "../calendar.js";
import { asDate, usageValue } from "../dashboard-render.js";
import {
  drawTimelineColumns,
  prepareTimelineCanvas,
  shortTimelineLabel,
  tokenTimelineSeries,
} from "../dashboard-view-utils.js";

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const axis = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

export function formatAmount(value) {
  if (!Number.isFinite(value)) return "—";
  return Math.abs(value) < 1000 ? String(Math.round(value)) : compact.format(value);
}

// A six-pixel repeat remains recognizable inside both a narrow hour column and a detail bar.
const TILE_SIZE = 6;
const TILE_MARKS = [
  "", // solid
  "M-3 3L3 -3 M-3 9L9 -3 M3 9L9 3", // diagonal
  "M2.9 3h0.2", // dot (round caps)
  "M0 3h6", // horizontal
  "M1.5 0v6 M0 1.5h6", // grid
  "M3 0v6", // vertical
  "M-3 3l6 6 M-3 -3l12 12 M3 -3l6 6", // reverse diagonal
  "M0 1.5h3 M3 4.5h3", // check
];
const chartPatternSlots = { channel: new Map(), model: new Map() };
const chartPatterns = [];

// Reserve remembered patterns for visible names before assigning free ones to newcomers.
export function assignChartPatternSlots(names, slots) {
  const palette = Array.from({ length: TILE_MARKS.length * 2 }, (_, index) => index);
  for (let start = 0; start < names.length; start += palette.length) {
    const free = new Set(palette);
    const pending = names.slice(start, start + palette.length).filter((name) => !free.delete(slots.get(name)));
    const available = [...free];
    for (const [index, name] of pending.entries()) slots.set(name, available[index]);
  }
}

export function chartPattern(name, mode) {
  const slot = chartPatternSlots[mode].get(name) ?? 0;
  if (chartPatterns[slot]) return chartPatterns[slot];
  const mark = slot % TILE_MARKS.length;
  const dark = Boolean((slot + Math.floor(slot / TILE_MARKS.length)) % 2);
  const base = dark ? "#757588" : "#d8d8e5";
  let css = base;
  let paint = base;
  if (mark) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = TILE_SIZE * 2;
    const ctx = tile.getContext("2d");
    ctx.scale(2, 2);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
    ctx.strokeStyle = dark ? "#d5d5e7" : "#555568";
    ctx.lineWidth = mark === 2 || mark === 7 ? 2.5 : 1.4;
    if (mark === 2) ctx.lineCap = "round";
    ctx.stroke(new Path2D(TILE_MARKS[mark]));
    paint = ctx.createPattern(tile, "repeat");
    paint.setTransform(new DOMMatrix().scale(0.5));
    css = `url(${tile.toDataURL()}) 0 0 / ${TILE_SIZE}px ${TILE_SIZE}px repeat`;
  }
  chartPatterns[slot] = { css, paint };
  return chartPatterns[slot];
}

export function assignPatterns(groups, mode) {
  assignChartPatternSlots(
    groups.map((group) => group.name),
    chartPatternSlots[mode],
  );
}

// Calendar queries pad to the end of the day, week or month. Keep every real
// zero within the elapsed time and leave quota windows on their own clock.
export function visibleTimelineRows(rows, range) {
  const { bucket, preset, asOf, end } = range || {};
  let cutoff;
  if (preset === "today" && bucket === "hour" && asOf) {
    const zone = rangeCalendarZone(range);
    const current = asDate(asOf);
    const hour = String(calendarParts(current, zone).hour).padStart(2, "0");
    cutoff = `${dateKey(current, zone)} ${hour}:00`;
  } else if (bucket === "day" && ["week", "month"].includes(preset) && end) {
    cutoff = dateKey(asDate(end), rangeCalendarZone(range));
  } else return rows;
  const last = rows.findLastIndex((row) => row.key <= cutoff || usageValue(row.total) > 0);
  return rows.slice(0, last + 1);
}

// Keep ticks on whole token amounts, favouring four or five equally spaced intervals.
export function axisScale(max) {
  const rough = Math.max(1, max / 5);
  const order = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .map((factor) => factor * order)
    .find((amount) => Number.isInteger(amount) && amount >= rough);
  const count = Math.max(1, Math.ceil(max / step));
  return { step, count, ceiling: step * count };
}

function horizontalLabels(rows, range) {
  // The first retained week can start after its Monday key.
  const firstDay =
    range.coverage && range.bucket === "week" && range.start
      ? dateKey(asDate(range.start), rangeCalendarZone(range))
      : "";
  return rows.map((row, index) => {
    const key = index === 0 && firstDay > row.key ? firstDay : row.key;
    const text = shortTimelineLabel(key, range.bucket, range);
    if (range.bucket === "hour" && /^\d\d$/.test(text)) return `${text}:00`;
    if (range.bucket === "day" && range.preset !== "week" && /^\d{4}-\d{2}-\d{2}$/.test(row.key)) {
      // The month is in the heading. Keep day labels short on a full month.
      if (rows[0].key.slice(0, 4) !== rows.at(-1).key.slice(0, 4)) return text;
      return rows.length > 16 && rows[0].key.slice(0, 7) === rows.at(-1).key.slice(0, 7)
        ? row.key.slice(8)
        : row.key.slice(5).replace("-", "/");
    }
    return text;
  });
}

function drawComposition(context, width, height, segments, total, highlight) {
  let x = 0;
  for (const segment of segments) {
    if (!(segment.value > 0)) continue;
    const span = (segment.value / total) * width;
    const gap = Math.min(1.5, span / 8);
    context.fillStyle = segment.color;
    context.globalAlpha = highlight && segment.name !== highlight ? 0.18 : 1;
    context.fillRect(x + gap, 0, span - 2 * gap, height);
    x += span;
  }
  context.globalAlpha = 1;
}

export function seriesValue(row, mode, name) {
  const members = mode === "model" ? row.models : row.channels;
  return usageValue(members?.find((entry) => entry.name === name)?.total);
}

export function drawTimeline(canvas, { rows, groups, range, mode, pinned, preview, singleInterval }) {
  const styles = getComputedStyle(canvas);
  const { context, width, height } = prepareTimelineCanvas(canvas, window.devicePixelRatio || 1);
  if (!width || !height) return [];
  context.font = `13px ${styles.fontFamily}`;
  context.textBaseline = "middle";
  const color = (token) => styles.getPropertyValue(token).trim();
  const paint = (name) => chartPattern(name, mode).paint;
  const fills = new Map(groups.map(({ name }) => [name, paint(name)]));
  const series = tokenTimelineSeries(mode, {
    channelRows: groups,
    channelColors: fills,
    modelRows: groups,
    modelColorsByName: fills,
    modelColor: paint,
    channelColor: color("--text"),
    formatAxis: (amount) => axis.format(amount),
  });
  if (singleInterval) {
    const row = rows[0];
    drawComposition(context, width, height, series.segments(row), series.value(row), pinned ?? preview);
    return [{ x: 0, y: 0, width, height, row }];
  }
  // Hover keeps the original stacks. Pinning gives even a small series its
  // own baseline and scale, without changing the legend's shares.
  const values = pinned ? rows.map((row) => seriesValue(row, mode, pinned)) : rows.map(series.value);
  const scale = axisScale(values.reduce((max, value) => Math.max(max, value), 0));
  const ticks = Array.from({ length: scale.count + 1 }, (_, i) => series.formatAxis(i * scale.step));
  const widest = (labels) => labels.reduce((w, label) => Math.max(w, context.measureText(label).width), 0);
  const top = 13;
  const bottom = height - 31;
  const left = Math.ceil(widest(ticks)) + 19;
  const right = width - 3;
  const plotHeight = bottom - top;
  const plotWidth = right - left;
  if (plotHeight <= 0 || plotWidth <= 0) return [];
  const slotWidth = plotWidth / rows.length;
  const barWidth = Math.min(rows.length <= 5 ? 90 : 58, slotWidth * (slotWidth < 10 ? 0.82 : 0.6));
  const text = color("--muted");
  const line = color("--chart-line");
  context.textAlign = "left";
  for (const [i, tick] of ticks.entries()) {
    const y = bottom - (i * plotHeight) / scale.count;
    context.fillStyle = text;
    context.fillText(tick, 1, y);
    context.strokeStyle = i ? line : color("--chart-baseline");
    context.setLineDash(i ? [3, 5] : []);
    context.beginPath();
    context.moveTo(left, Math.round(y) + 0.5);
    context.lineTo(right, Math.round(y) + 0.5);
    context.stroke();
  }
  const bars = drawTimelineColumns(context, rows, {
    // A stable vertical order lets the eye follow the same fill across days.
    series: pinned
      ? { segments: (_row, value) => [{ name: pinned, value, color: paint(pinned) }] }
      : { ...series, sortStacks: false },
    values,
    ceiling: scale.ceiling,
    left,
    top,
    height: plotHeight,
    slotWidth,
    barWidth,
    fallbackColor: text,
    focusedSeries: preview,
    mutedAlpha: 0.18,
    cornerRadius: 3,
    minimumSegmentHeight: 0,
  });
  const labels = horizontalLabels(rows, range);
  if (range.preset === "today" && widest(labels) + 10 > slotWidth) {
    for (const [i, label] of labels.entries()) labels[i] = label.slice(0, 2);
  }
  const stride = Math.max(1, Math.ceil((widest(labels) + 10) / slotWidth));
  context.textAlign = "center";
  rows.forEach((row, i) => {
    if ((rows.length - 1 - i) % stride !== 0) return;
    const center = left + (i + 0.5) * slotWidth;
    const label = labels[i];
    const edge = context.measureText(label).width / 2 + 1;
    context.fillStyle = row.future ? color("--quiet") : i === rows.length - 1 ? color("--text") : text;
    context.fillText(label, Math.min(width - edge, Math.max(edge, center)), bottom + 21);
  });
  return bars;
}
