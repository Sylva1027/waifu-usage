import { escapeHtml as esc } from "./html-utils.js";
import { SHARE_METRIC_DEFINITIONS, shareMetricParts, shareTokenParts as parts } from "./share-metrics.js";
import { sharePeriodLabel } from "./share-card-data.js";
import { calendarParts, dateKey, rangeCalendarZone } from "./calendar.js";
import { compactCurrency } from "./currency-display.js";

export { compactCurrency };

export function groupTrend(rows, limit = 7) {
  const size = Math.max(1, Math.ceil(rows.length / limit)),
    groups = [];
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    groups.push({
      key: chunk[0].key,
      endKey: chunk.at(-1).key,
      total: chunk.reduce((sum, row) => sum + row.total, 0),
    });
  }
  return groups;
}

function token(value) {
  return parts(value).join("");
}

function trendDate(key, calendarZone) {
  // Calendar bucket keys already contain the selected wall time; quota keys are epoch milliseconds.
  if (/^\d{4}-\d{2}(?:-\d{2})?(?: \d{2}:\d{2})?$/.test(key))
    return new Date(key.includes(" ") ? `${key.replace(" ", "T")}Z` : key);
  const date = new Date(/^\d{11,}$/.test(key) ? Number(key) : key);
  if (calendarZone === "utc") return date;
  const parts = calendarParts(date, calendarZone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
}

// Sample whole columns, keeping both endpoints and a gap between printed dates.
export function trendBarLabels(length, width, labelWidth) {
  const slot = width / length;
  const half = labelWidth / 2;
  for (let count = Math.min(5, length); count >= 1; count--) {
    const labels = Array.from({ length: count }, (_, i) => {
      const index = count === 1 ? 0 : Math.round(((length - 1) * i) / (count - 1));
      const x = Math.max(half, Math.min(width - half, (index + 0.5) * slot));
      return { index, x };
    });
    if (labels.every(({ x }, i) => !i || x - labels[i - 1].x >= labelWidth + 16)) return labels;
  }
  return [];
}

function trendLabels(rows, range, width, height, portrait) {
  const dateFor = (key) => trendDate(key, rangeCalendarZone(range));
  const span = dateFor(rows.at(-1).endKey) - dateFor(rows[0].key);
  const pad = (n) => String(n).padStart(2, "0");
  const label = (key) => {
    const date = dateFor(key);
    if (!Number.isFinite(date.getTime())) return String(key).slice(-5);
    if (span >= 93 * 86400000) return `${String(date.getUTCFullYear()).slice(-2)}/${pad(date.getUTCMonth() + 1)}`;
    if (span >= 86400000) return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}`;
    return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
  };
  if (!portrait) {
    return rows
      .map((row, i) => {
        const key = i && i === rows.length - 1 ? row.endKey : row.key;
        return `<text x="${((i + 0.5) * width) / rows.length}" y="${height - 6}" text-anchor="middle">${esc(label(key))}</text>`;
      })
      .join("");
  }
  const count = Math.min(4, rows.length);
  return Array.from({ length: count }, (_, i) => {
    const index = count === 1 ? 0 : Math.round(((rows.length - 1) * i) / (count - 1));
    const key = i === count - 1 && count > 1 ? rows[index].endKey : rows[index].key;
    const anchor = count === 1 ? "middle" : i === 0 ? "start" : i === count - 1 ? "end" : "middle";
    const x = count === 1 ? width / 2 : (width * index) / (rows.length - 1);
    return `<text x="${x}" y="${height - 6}" text-anchor="${anchor}">${esc(label(key))}</text>`;
  }).join("");
}
function trendHtml(data, english, portrait) {
  const [w, h] = portrait ? [940, 245] : [435, 180];
  const bottom = h - 43;
  const title = english ? "Trend" : "趋势";
  const source = data.charts?.trend ?? [];
  // No fictitious fall to zero at the end of the portrait trace.
  const zone = rangeCalendarZone(data.range);
  const cutoff = data.range.asOf ? trendDate(data.range.asOf, zone) : null;
  const observed = (row) => !row.future && (!cutoff || row.total > 0 || trendDate(row.key, zone) <= cutoff);
  const rows = groupTrend(portrait ? source.filter(observed) : source, portrait ? 48 : 24);
  if (!rows.length) return '<div class="trend-empty">—</div>';
  const max = Math.max(0, ...rows.map((row) => row.total));
  const peak = rows.findIndex((row) => row.total === max);
  const points = rows.map((row, i) => [
    rows.length === 1 ? w / 2 : (i * w) / (rows.length - 1),
    bottom - (max > 0 ? row.total / max : 0) * (bottom - 15),
  ]);
  let chart;
  if (portrait) {
    const d = points
      .map(([x, y], i) => {
        if (!i) return `M${x} ${y}`;
        const [prevX, prevY] = points[i - 1];
        const mid = (prevX + x) / 2;
        return `C${mid} ${prevY} ${mid} ${y} ${x} ${y}`;
      })
      .join(" ");
    const [px, py] = points[peak < 0 ? 0 : peak];
    chart = `<defs><linearGradient id="usage-area" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".45"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
      <path d="${d} L${points.at(-1)[0]} ${bottom} H${points[0][0]} Z" fill="url(#usage-area)"/>
      <path class="usage-curve" d="${d}" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/>
      <circle cx="${px}" cy="${py}" r="7" stroke="var(--accent)" stroke-width="3" fill="var(--paper)"/>`;
  } else {
    const slot = w / rows.length,
      bw = Math.min(26, slot * 0.63);
    chart = points
      .map(([, y], i) => {
        const row = rows[i];
        const height = row.total > 0 ? Math.max(3, bottom - y) : 0;
        return `<rect class="trend-bar" x="${(i + 0.5) * slot - bw / 2}" y="${bottom - height}" width="${bw}" height="${height}" rx="3" fill="${i === peak ? "var(--accent)" : "var(--bar)"}"><title>${esc(row.key)} — ${esc(row.endKey)}: ${token(row.total)}</title></rect>`;
      })
      .join("");
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}"><path d="M0 ${bottom}H${w}" stroke="var(--line)" stroke-width="2" fill="none"/>${chart}${trendLabels(rows, data.range, w, h, portrait)}</svg>`;
}

function chartHtml(kind, data, english) {
  if (kind === "trend")
    return `<div class="s-chart"><span class="s-chart-title" hidden>${english ? "Trend" : "趋势"}</span>${trendHtml(data, english, false)}</div>`;
  let html = "";
  if (kind === "harnesses") {
    const rows = data.charts?.harnesses || [],
      colors = [
        "var(--blue)",
        "color-mix(in srgb,var(--blue) 70%,var(--muted))",
        "color-mix(in srgb,var(--blue) 40%,var(--muted))",
        "var(--muted)",
        "color-mix(in srgb,var(--blue) 65%,var(--ink))",
        "color-mix(in srgb,var(--muted) 75%,var(--ink))",
        "color-mix(in srgb,var(--blue) 35%,var(--ink))",
      ];
    html = rows.length
      ? `<div class="h-distribution"><div class="h-ribbon">${rows.map((r, i) => `<span style="width:${100 * (r.share || 0)}%;background:${colors[i % colors.length]}"></span>`).join("")}</div><div class="h-legend${rows.length > 4 ? " many-sources" : ""}">${rows.map((r, i) => `<div class="h-item"><i style="background:${colors[i % colors.length]}"></i><span class="h-name" title="${esc(r.name)}">${esc(r.name)}</span><span class="h-share">${r.share > 0 && r.share < 0.01 ? "&lt;1" : (100 * (r.share || 0)).toFixed(0)}%</span></div>`).join("")}</div></div>`
      : `<div class="h-empty">—</div>`;
  } else {
    const values = data.charts?.composition || {},
      entries = [
        [english ? "Uncached" : "未缓存输入", values.uncached, "var(--blue)"],
        [english ? "Cache read" : "缓存读取", values.cached, "var(--c1)"],
        [english ? "Output" : "输出", values.output, "var(--muted)"],
      ],
      sum = entries.reduce((n, r) => n + (r[1] || 0), 0),
      hasDetails = data.totals.total === 0 || (values.total ?? sum) > 0;
    html = `<div class="s-composition"><div class="s-stack">${entries.map((r) => `<span style="width:${sum > 0 ? ((r[1] || 0) / sum) * 100 : 0}%;background:${r[2]}"></span>`).join("")}</div>${entries.map((r) => `<div class="s-composition-row"><span><i style="background:${r[2]}"></i>${r[0]}</span><span>${parts(hasDetails ? r[1] : null).join("")}</span></div>`).join("")}</div>`;
  }
  return `<section class="s-chart compact-chart"><div class="s-chart-title">${kind === "harnesses" ? "Harness" : english ? "Token composition" : "Token 构成"}</div><div class="s-plot">${html}</div></section>`;
}

function readout([value, unit], className) {
  return `<div class="${className}" data-fit><strong>${value}${unit ? `<small>${unit}</small>` : ""}</strong></div>`;
}
function header({ data, brand }) {
  const { range } = data;
  const day = range.asOf ?? range.end ?? range.start;
  const date = day ? dateKey(new Date(day), rangeCalendarZone(range)).replaceAll("-", ".") : "";
  return `<header><div class="share-brand">${brand || "Waifu Usage"}</div><time>${esc(date)}</time></header>`;
}
function shareCost({ amount, currency }) {
  // There is room on both prints to preserve the dashboard's cents.
  if (Math.abs(amount) >= 999.995) return compactCurrency(amount, currency);
  return (currency === "CNY" ? "¥" : "$") + amount.toFixed(2);
}
function hero({ data, english, showCost }, prefix) {
  const period = `<span class="${prefix}-period">${esc(sharePeriodLabel(data, english))}</span>`;
  const heading = english ? `Tokens ${period}` : `${period} Token 用量`;
  const fee =
    showCost && Number.isFinite(data.cost?.amount)
      ? `<div class="${prefix}-fee">${english ? "API estimate" : "估算花销"}<span>${shareCost(data.cost)}</span></div>`
      : "";
  return `<section class="${prefix}-hero"><div class="${prefix}-heading" data-fit><span>${heading}</span></div>${readout(parts(data.totals.total), prefix === "s" ? "s-total" : "p-number")}${fee}</section>`;
}
function stats({ metrics, english, data }, prefix) {
  if (!metrics.length) return "";
  return `<section class="${prefix}-metrics">${metrics
    .map((id) => {
      const metric = SHARE_METRIC_DEFINITIONS.find((m) => m.id === id);
      return `<div class="${prefix}-metric"><span class="${prefix}-label">${esc(english ? metric.en : metric.zh)}</span>${readout(shareMetricParts(id, data.metricValues), `${prefix}-readout`)}</div>`;
    })
    .join("")}</section>`;
}
function modelRing(data, rows) {
  const total = data.totals.total;
  if (!rows.length || !total) return "";
  // Keep the denominator of the headline. Less common models occupy the quiet last arc.
  let end = 0;
  const stops = [];
  rows.forEach((row, i) => {
    if (!row.total) return;
    const start = end;
    end = Math.min(100, end + (100 * row.total) / total);
    const gap = Math.min(0.45, (end - start) / 5);
    stops.push(`var(--c${i}) ${start}% ${end - gap}%`, `transparent ${end - gap}% ${end}%`);
  });
  if (end < 100) stops.push(`var(--other) ${end}% 100%`);
  const first = rows[0],
    percent = ((100 * first.total) / total).toFixed(1);
  const key = rows
    .map(
      (row, i) =>
        `<div class="s-model"><i style="background:var(--c${i})"></i><span class="s-name">${esc(row.name)}</span><span class="s-value">${token(row.total)}</span></div>`,
    )
    .join("");
  return `<section class="s-models"><div class="model-ring"><div class="model-arcs" style="background:conic-gradient(from -12deg,${stops.join(",")})"></div><div class="model-center">${readout([percent, "%"], "model-share")}<span>${esc(first.name)}</span></div></div><div class="s-key">${key}</div></section>`;
}
function modelList(data) {
  const rows = data.models.slice(0, 5);
  const max = rows[0]?.total;
  if (!rows.length) return "";
  return `<section class="p-models">${rows.map((row, i) => `<div class="bar-row"><span class="bar-index">0${i + 1}</span><span class="bar-name">${esc(row.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${max ? (100 * row.total) / max : 0}%"></div></div><span class="bar-value">${token(row.total)}</span></div>`).join("")}</section>`;
}
function cardOpen({ artwork, theme, skinId, colours, english }, prefix, scheme) {
  return `<article class="${prefix}-card skin-preview-scope${artwork ? "" : " no-character"}" data-scheme="${scheme}" data-preview-theme="${theme}" data-preview-skin="${esc(skinId || "classic")}" style="${esc(colours)}" lang="${english ? "en" : "zh-CN"}">${artwork || ""}`;
}
export function landscapeCardHtml(options) {
  const { data, chart, english } = options;
  return `${cardOpen(options, "s", "model-composition")}${header(options)}${hero(options, "s")}${chartHtml(chart, data, english)}${modelRing(data, data.models.slice(0, 5))}${stats(options, "s")}</article>`;
}
export function portraitCardHtml(options) {
  const { data, english } = options;
  return `${cardOpen(options, "p", "daily-curve")}${header(options)}${hero(options, "p")}<div class="p-curve">${trendHtml(data, english, true)}</div>${stats(options, "p")}${modelList(data)}</article>`;
}
