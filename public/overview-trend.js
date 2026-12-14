import { getLocale } from "./locale.js";
import { selectOverviewTrendBaseline } from "./overview-trend-data.js";

const DIALOG_MIN_HEIGHT = 340;
const COMPACT_MIN_HEIGHT = 48;
const FALLBACK_WIDTH = 680;
const DIALOG_WIDE_TICK_COUNT = 9;
const controllers = new WeakMap();
let dialogSequence = 0;

const numberFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const historyTickFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const baselineModes = ["yesterday", "sevenDay"];

const COPY = Object.freeze({
  "zh-CN": {
    usageTrend: "用量趋势",
    currentSummary: "当前用量摘要",
    chart: "用量趋势图",
    chartHelp: "用量趋势图。使用左右方向键选择数据点。",
    inspect: "查看模型",
    interval: "时段用量",
    peak: "峰值时段",
    latest: "回到最新",
    unpin: "取消固定时段，恢复跟随",
    close: "关闭趋势",
    totalTokens: "总 tokens",
    pace: "流速",
    openTrend: (title) => `展开${title}趋势`,
    cumulative: "累计",
    average: "平均",
    current: "当前",
    noTrend: "暂无趋势",
    noRecords: "暂无用量记录",
    unavailable: "趋势暂不可用",
    selectablePoints: (count) => `${count} 个可选读数`,
    history: "近30日同期分布",
    baseline: "比较基准",
    yesterday: "昨日平均",
    sevenDay: "7日平均",
    higherThan: (higher, count) => `高于 ${higher} / ${count}`,
    historyIdle: "等待历史数据",
    historyLoading: "正在加载历史数据…",
    historyError: "历史数据加载失败",
    historyEmpty: "暂无可比历史",
    retry: "重试",
    baselineAnnouncement: (label, value) => `${label}，流速 ${value}`,
  },
  "en-US": {
    usageTrend: "Usage trend",
    inspect: "Explore models",
    interval: "Interval usage",
    peak: "Peak interval",
    latest: "Latest interval",
    unpin: "Unpin interval and resume tracking",
    close: "Close trend",
    currentSummary: "Current usage summary",
    chart: "Usage trend chart",
    chartHelp: "Usage trend chart. Use the left and right arrow keys to choose a data point.",
    totalTokens: "Total tokens",
    pace: "Pace",
    openTrend: (title) => `Open ${title} trend`,
    cumulative: "Cumulative",
    average: "Average",
    current: "Current",
    noTrend: "No trend data",
    noRecords: "No usage records",
    unavailable: "Trend unavailable",
    selectablePoints: (count) => `${count} selectable reading${count === 1 ? "" : "s"}`,
    history: "30-day distribution at this time",
    baseline: "Comparison baseline",
    yesterday: "Yesterday avg.",
    sevenDay: "7-day avg.",
    higherThan: (higher, count) => `Above ${higher} / ${count}`,
    historyIdle: "Waiting for history",
    historyLoading: "Loading history…",
    historyError: "Could not load history",
    historyEmpty: "No comparable history",
    retry: "Retry",
    baselineAnnouncement: (label, value) => `${label}, pace ${value}`,
  },
});

const EN_MODEL_LABELS = Object.freeze({
  "总 tokens": "Total tokens",
  累计: "Cumulative",
  总计: "Total",
  当前: "Current",
  平均: "Average",
  昨日平均: "Yesterday avg.",
  上周平均: "Last week avg.",
  上月平均: "Last month avg.",
  上轮平均: "Previous cycle avg.",
  上期平均: "Prior period avg.",
  今日同比: "vs avg.",
  本周同比: "vs avg.",
  本月同比: "vs avg.",
  本轮同比: "vs avg.",
  本期同比: "vs avg.",
});

function copy() {
  return COPY[getLocale() === "en-US" ? "en-US" : "zh-CN"];
}

function isFiniteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string" || value.trim() === "") return false;
  return Number.isFinite(Number(value));
}

function numberOr(value, fallback) {
  return isFiniteNumber(value) ? Number(value) : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function plainText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function modelLabel(value, fallback) {
  const label = plainText(value) || fallback;
  if (getLocale() !== "en-US") return label;
  return EN_MODEL_LABELS[label] || label;
}

function normalizedStatus(model) {
  return model?.status === "ready" || model?.status === "empty" || model?.status === "unavailable"
    ? model.status
    : "unavailable";
}

function tokenParts(value) {
  const number = numberOr(value, null);
  if (number === null) return null;
  const magnitude = Math.abs(number);
  const [scale, unit] =
    magnitude >= 1_000_000_000_000
      ? [1_000_000_000_000, "T"]
      : magnitude >= 1_000_000_000
        ? [1_000_000_000, "B"]
        : magnitude >= 1_000_000
          ? [1_000_000, "M"]
          : magnitude >= 1_000
            ? [1_000, "K"]
            : [1, ""];
  const magnitudeText = unit ? numberFormatter.format(magnitude / scale) : String(Math.round(magnitude));
  return {
    negative: number < 0 && Number(magnitudeText.replaceAll(",", "")) > 0,
    positive: number > 0 && Number(magnitudeText.replaceAll(",", "")) > 0,
    text: magnitudeText,
    unit,
  };
}

function tokenMarkup(value, { sign = false } = {}) {
  const parts = tokenParts(value);
  if (!parts) return "—";
  const prefix = parts.negative ? "−" : sign && parts.positive ? "+" : "";
  return parts.unit ? `${prefix}${parts.text}<small class="metric-unit">${parts.unit}</small>` : prefix + parts.text;
}

function tokenText(value, { sign = false } = {}) {
  const parts = tokenParts(value);
  if (!parts) return "—";
  const prefix = parts.negative ? "−" : sign && parts.positive ? "+" : "";
  return `${prefix}${parts.text} ${parts.unit}`;
}

function percentParts(value) {
  const number = numberOr(value, null);
  if (number === null) return null;
  const magnitudeText = numberFormatter.format(Math.abs(number));
  return {
    negative: number < 0 && Number(magnitudeText.replaceAll(",", "")) > 0,
    positive: number > 0 && Number(magnitudeText.replaceAll(",", "")) > 0,
    text: magnitudeText,
  };
}

function percentMarkup(value) {
  const parts = percentParts(value);
  if (!parts) return "—";
  const prefix = parts.negative ? "−" : parts.positive ? "+" : "";
  return `${prefix}${parts.text}<small class="metric-unit">%</small>`;
}

function percentText(value) {
  const parts = percentParts(value);
  if (!parts) return "—";
  const prefix = parts.negative ? "−" : parts.positive ? "+" : "";
  return `${prefix}${parts.text}%`;
}

function displayedPercentDirection(value) {
  const parts = percentParts(value);
  if (parts?.positive) return "positive";
  if (parts?.negative) return "negative";
  return "neutral";
}

function comparisonPercent(point) {
  return numberOr(point?.baseline, null) === 0 ? null : numberOr(point?.percent, null);
}

function isPositiveTokenDelta(value) {
  return tokenParts(value)?.positive ?? false;
}

function svgTokenMarkup(value, { sign = false } = {}) {
  const parts = tokenParts(value);
  if (!parts) return "—";
  const prefix = parts.negative ? "−" : sign && parts.positive ? "+" : "";
  return `${prefix}${escapeHtml(parts.text)}<tspan class="overview-trend-axis-unit" dx="1">${parts.unit}</tspan>`;
}

function rangeKeyOf(model) {
  if (model?.rangeKey !== null && model?.rangeKey !== undefined) return String(model.rangeKey);
  return [model?.startMs ?? "", model?.endMs ?? "", model?.comparable ? "comparable" : "single"].join(":");
}

function readablePoints(model) {
  if (normalizedStatus(model) !== "ready") return [];
  const rawPoints = Array.isArray(model?.points) ? model.points : [];
  const pointTimes = rawPoints.map((point) => numberOr(point?.timeMs, NaN)).filter(Number.isFinite);
  const startMs = numberOr(model?.startMs, pointTimes.length ? Math.min(...pointTimes) : 0);
  let endMs = numberOr(model?.endMs, pointTimes.length ? Math.max(...pointTimes) : startMs + 1);
  if (endMs <= startMs) endMs = startMs + 1;
  const rawCutoff = numberOr(model?.cutoffMs, NaN);
  const cutoffMs = Number.isFinite(rawCutoff) && rawCutoff >= startMs && rawCutoff <= endMs ? rawCutoff : endMs;
  return rawPoints
    .filter((point) => {
      const timeMs = numberOr(point?.timeMs, NaN);
      return Number.isFinite(timeMs) && timeMs >= startMs && timeMs <= endMs && timeMs <= cutoffMs;
    })
    .slice()
    .sort((left, right) => Number(left.timeMs) - Number(right.timeMs));
}

function effectiveStatus(model) {
  const status = normalizedStatus(model);
  return status === "ready" && readablePoints(model).length ? "ready" : status === "ready" ? "empty" : status;
}

function statusMessage(status) {
  const strings = copy();
  return status === "unavailable" ? strings.unavailable : strings.noRecords;
}

function chooseTicks(ticks, maximum) {
  const valid = ticks
    .filter((tick) => tick && isFiniteNumber(tick.timeMs) && tick.label !== null && tick.label !== undefined)
    .sort((left, right) => Number(left.timeMs) - Number(right.timeMs));
  const unique = valid.filter(
    (tick, index) =>
      !index ||
      Number(tick.timeMs) !== Number(valid[index - 1].timeMs) ||
      String(tick.label) !== String(valid[index - 1].label),
  );
  if (unique.length <= maximum) return unique;
  if (maximum <= 1) return unique.slice(0, maximum);
  const selected = [];
  for (let index = 0; index < maximum; index += 1) {
    const sourceIndex = Math.round((index * (unique.length - 1)) / (maximum - 1));
    if (!selected.includes(unique[sourceIndex])) selected.push(unique[sourceIndex]);
  }
  return selected;
}

function maxTickCount(width, variant) {
  if (variant === "dialog") {
    if (width >= 880) return DIALOG_WIDE_TICK_COUNT;
    if (width >= 650) return 6;
    if (width >= 460) return 5;
    return 3;
  }
  if (width >= 620) return 5;
  if (width >= 440) return 4;
  return 3;
}

function pathFor(coordinates, valueKey, xFor, yFor) {
  return coordinates
    .filter((point) => isFiniteNumber(point[valueKey]))
    .map((point, index) => `${index ? "L" : "M"}${xFor(point.timeMs).toFixed(2)} ${yFor(point[valueKey]).toFixed(2)}`)
    .join(" ");
}

function uniqueCoordinates(coordinates) {
  const sorted = coordinates
    .filter((point) => point && isFiniteNumber(point.timeMs))
    .slice()
    .sort((left, right) => Number(left.timeMs) - Number(right.timeMs));
  return sorted.filter(
    (point, index) =>
      !index || Number(point.timeMs) !== Number(sorted[index - 1].timeMs) || point.kind !== sorted[index - 1].kind,
  );
}

function overlayTransform(x, width) {
  const horizontal = x < 72 ? "0%" : x > width - 72 ? "-100%" : "-50%";
  return `translate(${horizontal}, 0)`;
}

function overlayMarkup({ x, y, width, height, text, className, vertical = "above", offset = 7 }) {
  const left = `${((x / width) * 100).toFixed(4)}%`;
  const top = `${((y / height) * 100).toFixed(4)}%`;
  const verticalTransform = vertical === "below" ? `translateY(${offset}px)` : `translateY(calc(-100% - ${offset}px))`;
  return `<span class="overview-trend-label ${className}" style="left:${left};top:${top};transform:${overlayTransform(
    x,
    width,
  )} ${verticalTransform}">${escapeHtml(text)}</span>`;
}

function lineRange(points, valueKey, { xFor, yFor }, left, right) {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < points.length; index += 1) {
    const from = points[Math.max(0, index - 1)];
    const to = points[index];
    const start = xFor(from.timeMs);
    const end = xFor(to.timeMs);
    if (end < left || start > right) continue;
    let first = yFor(from[valueKey]);
    let last = yFor(to[valueKey]);
    if (end > start) {
      const slope = (last - first) / (end - start);
      last = first + slope * (Math.min(right, end) - start);
      first += slope * (Math.max(left, start) - start);
    }
    top = Math.min(top, first, last);
    bottom = Math.max(bottom, first, last);
  }
  return top <= bottom ? { top, bottom } : null;
}

function placeBaselineLabel(label, currentLabel, layout, baselinePoints, totalPoints) {
  if (!label) return;
  const gap = 5;
  const { xFor, yFor } = layout;
  const width = label.offsetWidth;
  const height = label.offsetHeight;
  const end = baselinePoints.at(-1);
  if (!end) return;
  const left = clamp(xFor(end.timeMs) - width, layout.left, layout.right - width);
  const rangeStart = left - gap;
  const rangeEnd = left + width + gap;
  const baseline = lineRange(baselinePoints, "baseline", layout, rangeStart, rangeEnd);
  const solid = lineRange(totalPoints, "total", layout, rangeStart, rangeEnd);
  const obstacles = [baseline, solid].filter(Boolean);

  if (currentLabel) {
    const stage = label.parentElement.getBoundingClientRect();
    const other = currentLabel.getBoundingClientRect();
    if (other.right - stage.left > rangeStart && other.left - stage.left < rangeEnd) {
      obstacles.push({ top: other.top - stage.top, bottom: other.bottom - stage.top });
    }
  }

  const minTop = 3;
  const maxTop = layout.bottom - height - gap;
  const candidates = [minTop, maxTop, ...obstacles.flatMap(({ top, bottom }) => [top - height - gap, bottom + gap])];
  const preferBelow = yFor(end.baseline) < layout.top + height + gap;
  let bestTop = minTop;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const top of candidates) {
    if (
      top < minTop ||
      top > maxTop ||
      obstacles.some((other) => top < other.bottom + gap && top > other.top - height - gap)
    )
      continue;
    const baselineObstacle = baseline || { top: layout.bottom, bottom: layout.bottom };
    const below = top > baselineObstacle.bottom;
    const distance = below ? top - baselineObstacle.bottom : baselineObstacle.top - top - height;
    const score = distance + (below === preferBelow ? 0 : 0.01);
    if (score < bestDistance) {
      bestTop = top;
      bestDistance = score;
    }
  }
  label.style.left = `${left}px`;
  label.style.top = `${bestTop}px`;
}

function createPlot(host, options = {}) {
  if (host?.nodeType !== 1) {
    throw new TypeError("Overview trend plot requires an element");
  }
  const variant = options.variant === "dialog" ? "dialog" : "compact";
  const documentRef = host.ownerDocument;
  const view = documentRef.defaultView;
  const root = documentRef.createElement("span");
  const hostClasses = ["overview-trend-plot-host", `overview-trend-plot-host--${variant}`];
  hostClasses.forEach((className) => {
    host.classList.add(className);
  });
  root.className = `overview-trend-chart overview-trend-chart--${variant}`;
  root.dataset.variant = variant;
  root.dataset.overviewTrendChart = "";
  root.setAttribute("aria-hidden", "true");
  host.append(root);

  let currentModel = null;
  let visibleEntries = [];
  let selectedTimeMs = null;
  let geometry = null;
  let selectable = false;
  let selectionGroup = null;
  let selectionLine = null;
  let selectionBand = null;
  let selectionTotalDot = null;
  let selectionBaselineDot = null;
  let selectionDifference = null;
  let selectionAnchor = null;
  let resizeObserver = null;
  let resizeFrame = 0;
  let fontLayoutDirty = false;
  let lastWidth = -1;
  let lastHeight = -1;
  let destroyed = false;

  function measuredSize() {
    const rect = host.getBoundingClientRect();
    const minimumHeight = variant === "dialog" ? DIALOG_MIN_HEIGHT : COMPACT_MIN_HEIGHT;
    return {
      width: Math.max(variant === "dialog" ? 300 : 76, Math.round(rect.width || host.clientWidth || FALLBACK_WIDTH)),
      height: Math.max(minimumHeight, Math.round(rect.height || host.clientHeight || minimumHeight)),
    };
  }

  function layoutFor(width, height) {
    if (variant === "compact") return { width, height, left: 5, right: width - 6, top: 6, bottom: height - 5 };
    const inset = numberOr(
      Number.parseFloat(view.getComputedStyle(host).getPropertyValue("--overview-trend-dialog-axis-inset")),
      18,
    );
    return {
      width,
      height,
      left: inset,
      right: Math.max(inset + 1, width - 28),
      top: 28,
      bottom: Math.max(29, height - 34),
    };
  }

  function buildDomain(model) {
    const rawPoints = Array.isArray(model.points) ? model.points : [];
    const pointTimes = rawPoints.map((point) => numberOr(point?.timeMs, NaN)).filter(Number.isFinite);
    const startMs = numberOr(model.startMs, pointTimes.length ? Math.min(...pointTimes) : 0);
    let endMs = numberOr(model.endMs, pointTimes.length ? Math.max(...pointTimes) : startMs + 1);
    if (endMs <= startMs) endMs = startMs + 1;
    const rawCutoff = numberOr(model.cutoffMs, NaN);
    const cutoffValid = Number.isFinite(rawCutoff) && rawCutoff >= startMs && rawCutoff <= endMs;
    const cutoffMs = cutoffValid ? rawCutoff : endMs;
    const entries = rawPoints
      .map((point, index) => ({ point, index }))
      .filter(({ point }) => {
        const timeMs = numberOr(point?.timeMs, NaN);
        return Number.isFinite(timeMs) && timeMs >= startMs && timeMs <= endMs && timeMs <= cutoffMs;
      })
      .sort((left, right) => Number(left.point.timeMs) - Number(right.point.timeMs));
    return { startMs, endMs, cutoffMs, cutoffValid, entries };
  }

  function ticksFor(model, width, domain) {
    const capacity = maxTickCount(width, variant);
    const detailTicks = variant === "dialog" && Array.isArray(model.detailTicks) ? model.detailTicks : null;
    const source = detailTicks?.length ? detailTicks : Array.isArray(model.ticks) ? model.ticks : [];
    const valid = source.filter((tick) => {
      const timeMs = numberOr(tick?.timeMs, NaN);
      return timeMs >= domain.startMs && timeMs <= domain.endMs;
    });
    return chooseTicks(valid, capacity);
  }

  function setSelectionHidden(hidden) {
    selectionGroup?.toggleAttribute("hidden", hidden);
    if (selectionAnchor) selectionAnchor.hidden = hidden;
  }

  function selectionValue() {
    const selected = visibleEntries.find((entry) => numberOr(entry.point.timeMs, NaN) === selectedTimeMs);
    if (!selected || !geometry || !selectable) return null;
    return {
      anchor: selectionAnchor,
      index: selected.index,
      point: selected.point,
      timeMs: selectedTimeMs,
    };
  }

  function renderDifference(x, totalY, baselineY, delta) {
    const upper = Math.min(totalY, baselineY);
    const lower = Math.max(totalY, baselineY);
    const show = Number.isFinite(delta) && delta !== 0 && lower - upper >= 22;
    selectionDifference.toggleAttribute("hidden", !show);
    if (!show) return;

    const side = x <= geometry.right - 90 ? 1 : -1;
    const bracketX = (x + side * 9).toFixed(2);
    const capX = x + side * 15;
    const labelX = x + side * 19;
    const labelY = (upper + lower) / 2;
    selectionDifference.innerHTML = `<path d="M${capX} ${upper}H${bracketX}V${lower}H${capX}"></path>
      <text class="${isPositiveTokenDelta(delta) ? "is-positive" : ""}" x="${labelX}" y="${labelY}"
        text-anchor="${side === 1 ? "start" : "end"}" dominant-baseline="middle">${svgTokenMarkup(delta, { sign: true })}</text>`;
  }

  function renderSelection(notify = false) {
    const selected = selectionValue();
    if (!selected) {
      setSelectionHidden(true);
      delete root.dataset.selectedIndex;
      if (notify) options.onSelect?.(null);
      return;
    }

    const total = numberOr(selected.point.total, NaN);
    const baseline = numberOr(selected.point.baseline, NaN);
    const canShowBaseline = currentModel?.comparable === true && Number.isFinite(baseline);
    const x = geometry.xFor(selected.point.timeMs);
    const totalY = Number.isFinite(total) ? geometry.yFor(total) : geometry.bottom;
    const baselineY = canShowBaseline ? geometry.baselineYAt(selected.point) : geometry.bottom;
    setSelectionHidden(false);
    if (selectionBand) {
      const start = numberOr(selected.point.intervalStartMs, null);
      const left = start == null ? x : geometry.xFor(start);
      selectionBand.setAttribute("x", left.toFixed(2));
      selectionBand.setAttribute("width", Math.max(0, x - left).toFixed(2));
    }
    selectionLine?.setAttribute("d", `M${x.toFixed(2)} ${geometry.top}V${geometry.bottom}`);

    if (selectionTotalDot) {
      selectionTotalDot.toggleAttribute("hidden", !Number.isFinite(total));
      if (Number.isFinite(total)) {
        selectionTotalDot.setAttribute("cx", x.toFixed(2));
        selectionTotalDot.setAttribute("cy", totalY.toFixed(2));
      }
    }
    if (selectionBaselineDot) {
      selectionBaselineDot.toggleAttribute("hidden", !canShowBaseline);
      if (canShowBaseline) {
        selectionBaselineDot.setAttribute("cx", x.toFixed(2));
        selectionBaselineDot.setAttribute("cy", baselineY.toFixed(2));
      }
    }
    const delta = canShowBaseline && Number.isFinite(total) ? numberOr(selected.point.delta, total - baseline) : NaN;
    renderDifference(x, totalY, baselineY, delta);

    const anchorY = Number.isFinite(total) ? totalY : canShowBaseline ? baselineY : geometry.top;
    selectionAnchor.style.left = `${((x / geometry.width) * 100).toFixed(4)}%`;
    selectionAnchor.style.top = `${((anchorY / geometry.height) * 100).toFixed(4)}%`;
    root.dataset.selectedIndex = String(selected.index);
    if (notify) options.onSelect?.(selectionValue());
  }

  function renderState(status) {
    root.dataset.status = status;
    host.dataset.status = status;
    root.innerHTML = `<span class="overview-trend-stage overview-trend-stage--state"><span class="overview-trend-state">${escapeHtml(
      statusMessage(status),
    )}</span></span>`;
    visibleEntries = [];
    geometry = null;
    selectable = false;
    selectedTimeMs = null;
    selectionGroup = null;
    selectionLine = null;
    selectionTotalDot = null;
    selectionBaselineDot = null;
    selectionDifference = null;
    selectionAnchor = null;
    delete root.dataset.selectedIndex;
  }

  function renderChart(model, preservedTime) {
    const size = measuredSize();
    lastWidth = size.width;
    lastHeight = size.height;
    const layout = layoutFor(size.width, size.height);
    const domain = buildDomain(model);
    visibleEntries = domain.entries;
    selectable = variant === "dialog" && domain.cutoffValid && visibleEntries.length > 0;
    if (!visibleEntries.length) {
      renderState("empty");
      return;
    }
    if (selectable) {
      const selected =
        visibleEntries.find(({ point }) => Number(point.timeMs) === preservedTime) || visibleEntries.at(-1);
      selectedTimeMs = Number(selected.point.timeMs);
    }

    const width = layout.width;
    const plotWidth = Math.max(1, layout.right - layout.left);
    const plotHeight = Math.max(1, layout.bottom - layout.top);
    const xFor = (timeMs) =>
      layout.left + clamp((Number(timeMs) - domain.startMs) / (domain.endMs - domain.startMs), 0, 1) * plotWidth;
    const totalCoordinates = visibleEntries
      .filter((entry) => isFiniteNumber(entry.point.total))
      .map((entry) => ({
        timeMs: Number(entry.point.timeMs),
        total: Number(entry.point.total),
        kind: "point",
      }));
    if (model.hasCoveredStart === true) {
      totalCoordinates.unshift({ timeMs: domain.startMs, total: 0, kind: "origin" });
    }

    const showBaseline = variant === "dialog" ? model.comparable === true : model.compactComparable === true;
    const baselineEnd = numberOr(model.baselineEnd, NaN);
    const baselinePathCoordinates =
      showBaseline && Number.isFinite(baselineEnd)
        ? [
            { timeMs: domain.startMs, baseline: 0 },
            { timeMs: domain.endMs, baseline: baselineEnd },
          ]
        : [];
    const totalPathCoordinates = uniqueCoordinates(totalCoordinates);
    const scaleValues = [
      ...totalPathCoordinates.map((point) => point.total),
      ...baselinePathCoordinates.map((point) => point.baseline),
    ].filter(Number.isFinite);
    const statistics = model.detail || model;
    const stableMaximum = variant === "dialog" ? numberOr(statistics.scaleMaximum, 0) : 0;
    const scaleMaximum = Math.max(stableMaximum, 0, ...scaleValues);
    const yFor = (value) =>
      layout.bottom - (scaleMaximum > 0 ? clamp(Number(value), 0, scaleMaximum) / scaleMaximum : 0) * plotHeight;
    geometry = {
      ...layout,
      xFor,
      yFor,
      baselineYAt: (point) =>
        yFor(
          statistics.baselineAvailability
            ? point.baseline
            : (baselineEnd * (point.timeMs - domain.startMs)) / (domain.endMs - domain.startMs),
        ),
      plotWidth,
      plotHeight,
      domainStartMs: domain.startMs,
      domainEndMs: domain.endMs,
    };

    const totalPath = pathFor(totalPathCoordinates, "total", xFor, yFor);
    const baselinePath = pathFor(baselinePathCoordinates, "baseline", xFor, yFor);
    const areaId = options.areaId;
    const shade =
      areaId && totalPath && totalPathCoordinates.length > 1
        ? `<defs><linearGradient id="${areaId}" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-opacity=".21"/><stop offset="1" stop-opacity=".012"/>
        </linearGradient></defs>
        <path class="overview-trend-area" fill="url(#${areaId})" d="${totalPath}V${layout.bottom}H${xFor(totalPathCoordinates[0].timeMs).toFixed(2)}Z"/>`
        : "";
    const grid =
      variant === "dialog" && scaleMaximum > 0
        ? [0.25, 0.5, 0.75]
            .map(
              (fraction) =>
                `<path class="overview-trend-guide" d="M${layout.left} ${yFor(scaleMaximum * fraction).toFixed(2)}H${layout.right}"/>`,
            )
            .join("")
        : "";
    const ticks = variant === "dialog" ? ticksFor(model, width, domain) : [];
    const tickMarkup = ticks
      .map((tick, index) => {
        const x = xFor(tick.timeMs);
        const anchor = index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle";
        return `<text class="overview-trend-tick" x="${x.toFixed(2)}" y="${(layout.bottom + 18).toFixed(
          2,
        )}" text-anchor="${anchor}">${escapeHtml(tick.label)}</text>`;
      })
      .join("");
    const maximumMarkup =
      variant === "dialog"
        ? `<text class="overview-trend-axis-value" x="${(layout.left + 8).toFixed(
            2,
          )}" y="${(layout.top + 0.5).toFixed(2)}" text-anchor="start" dominant-baseline="middle">${
            scaleMaximum === 0 ? "0" : svgTokenMarkup(scaleMaximum)
          }</text>`
        : "";
    const axisPath =
      variant === "dialog"
        ? `M${layout.left} ${layout.top}V${layout.bottom}H${layout.right}`
        : `M${layout.left} ${layout.bottom}H${layout.right}`;

    const lastTotal = totalPathCoordinates.at(-1);
    const lastBaseline = baselinePathCoordinates.at(-1);
    const currentX = lastTotal ? xFor(lastTotal.timeMs) : layout.left;
    const currentY = lastTotal ? yFor(lastTotal.total) : layout.bottom;
    const baselineX = lastBaseline ? xFor(lastBaseline.timeMs) : layout.right;
    const baselineY = lastBaseline ? yFor(lastBaseline.baseline) : layout.bottom;
    const endpointsClose =
      lastTotal && lastBaseline && Math.abs(currentX - baselineX) < 72 && Math.abs(currentY - baselineY) < 24;
    let currentVertical = currentY < layout.top + 21 ? "below" : "above";
    if (variant === "compact" && endpointsClose && (currentY >= layout.top + 21 || baselineY >= layout.top + 21)) {
      currentVertical = baselineY > currentY && baselineY < layout.bottom - 2 ? "above" : "below";
    }
    const currentLabel =
      variant === "compact" && lastTotal
        ? overlayMarkup({
            x: currentX,
            y: currentY,
            width,
            height: layout.height,
            text: modelLabel(model.currentLabel, copy().cumulative),
            className: "overview-trend-label--total",
            vertical: currentVertical,
          })
        : "";
    const averageLabel = modelLabel(model.averageLabel, copy().average);
    const compactBaselineLabel =
      getLocale() === "en-US"
        ? averageLabel.replace(/\s+(?:average|avg\.)$/i, "") || copy().average
        : averageLabel.replace(/平均$/, "") || copy().average;
    const baselineLabelMarkup = lastBaseline
      ? `<span class="overview-trend-label overview-trend-label--baseline">${escapeHtml(
          variant === "dialog" ? averageLabel : compactBaselineLabel,
        )}</span>`
      : "";
    const totalEndDot = lastTotal
      ? `<circle class="overview-trend-endpoint overview-trend-endpoint--total" cx="${xFor(lastTotal.timeMs).toFixed(
          2,
        )}" cy="${yFor(lastTotal.total).toFixed(2)}" r="2.8"></circle>`
      : "";
    const baselineEndDot = lastBaseline
      ? `<circle class="overview-trend-endpoint overview-trend-endpoint--baseline" cx="${xFor(
          lastBaseline.timeMs,
        ).toFixed(2)}" cy="${yFor(lastBaseline.baseline).toFixed(2)}" r="2.35"></circle>`
      : "";

    root.dataset.status = "ready";
    host.dataset.status = "ready";
    root.innerHTML = `<span class="overview-trend-stage">
      <svg class="overview-trend-svg" viewBox="0 0 ${width} ${layout.height}" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        ${grid}${shade}
        <path class="overview-trend-axis" d="${axisPath}"></path>
        ${
          variant === "dialog"
            ? `<path class="overview-trend-axis-tick" d="M${layout.left} ${layout.top}H${layout.left + 4}"></path>`
            : ""
        }
        ${maximumMarkup}
        ${baselinePath ? `<path class="overview-trend-baseline-line" d="${baselinePath}"></path>` : ""}
        ${totalPath ? `<path class="overview-trend-total-line" d="${totalPath}"></path>` : ""}
        ${baselineEndDot}
        ${totalEndDot}
        ${tickMarkup}
        ${
          variant === "dialog"
            ? `<g class="overview-trend-selection" hidden>
                <rect class="overview-trend-selection-band" y="${layout.top}" height="${plotHeight}" rx="3"/>
                <path class="overview-trend-selection-line"></path>
                <circle class="overview-trend-selection-dot overview-trend-selection-dot--baseline" r="3.1" hidden></circle>
                <circle class="overview-trend-selection-dot overview-trend-selection-dot--total" r="4" hidden></circle>
                <g class="overview-trend-selection-difference" hidden></g>
              </g>`
            : ""
        }
      </svg>
      ${baselineLabelMarkup}
      ${currentLabel}
      ${
        variant === "dialog"
          ? '<span class="overview-trend-selection-anchor" data-overview-trend-selected-anchor aria-hidden="true" hidden></span>'
          : ""
      }
    </span>`;

    selectionGroup = root.querySelector(".overview-trend-selection");
    selectionLine = root.querySelector(".overview-trend-selection-line");
    selectionBand = root.querySelector(".overview-trend-selection-band");
    selectionTotalDot = root.querySelector(".overview-trend-selection-dot--total");
    selectionBaselineDot = root.querySelector(".overview-trend-selection-dot--baseline");
    selectionDifference = root.querySelector(".overview-trend-selection-difference");
    selectionAnchor = root.querySelector("[data-overview-trend-selected-anchor]");
    if (lastBaseline) {
      placeBaselineLabel(
        root.querySelector(".overview-trend-label--baseline"),
        root.querySelector(".overview-trend-label--total"),
        geometry,
        baselinePathCoordinates,
        totalPathCoordinates,
      );
    }
    renderSelection();
  }

  function renderNow(preservedTime = selectedTimeMs) {
    if (destroyed) return;
    const model = currentModel || { status: "unavailable" };
    if (normalizedStatus(model) !== "ready") {
      renderState(normalizedStatus(model));
      return;
    }
    renderChart(model, preservedTime);
  }

  function render(model, preservedTime = null) {
    if (destroyed) return;
    currentModel = model && typeof model === "object" ? model : { status: "unavailable" };
    renderNow(preservedTime);
  }

  function selectTime(timeMs, { notify = true } = {}) {
    const target = numberOr(timeMs, NaN);
    const entry = visibleEntries.find((candidate) => Number(candidate.point.timeMs) === target);
    selectedTimeMs = entry && selectable ? target : null;
    renderSelection(notify);
    return Boolean(entry && selectable);
  }

  function clearSelection({ notify = true } = {}) {
    selectedTimeMs = null;
    renderSelection(notify);
  }

  function pointAtClientX(clientX, { clampX = false } = {}) {
    if (destroyed || !selectable || !geometry || !visibleEntries.length || !Number.isFinite(Number(clientX)))
      return null;
    const svg = root.querySelector(".overview-trend-svg");
    const svgRect = svg?.getBoundingClientRect();
    if (!svgRect?.width) return null;
    const svgX = ((Number(clientX) - svgRect.left) / svgRect.width) * geometry.width;
    const firstX = geometry.xFor(visibleEntries[0].point.timeMs);
    const lastX = geometry.xFor(visibleEntries.at(-1).point.timeMs);
    if (!clampX && (svgX < geometry.left - 1 || svgX > lastX + 1)) return null;
    const targetX = clampX ? clamp(svgX, firstX, lastX) : svgX;
    let nearest = visibleEntries[0];
    let nearestDistance = Number.POSITIVE_INFINITY;
    visibleEntries.forEach((entry) => {
      const distance = Math.abs(geometry.xFor(entry.point.timeMs) - targetX);
      if (distance < nearestDistance) {
        nearest = entry;
        nearestDistance = distance;
      }
    });
    return { index: nearest.index, point: nearest.point, timeMs: Number(nearest.point.timeMs) };
  }

  function requestResizeRender() {
    if (destroyed || resizeFrame) return;
    const requestFrame = view.requestAnimationFrame || ((callback) => view.setTimeout(callback, 16));
    resizeFrame = requestFrame(() => {
      resizeFrame = 0;
      if (destroyed || !currentModel) return;
      const size = measuredSize();
      if (!fontLayoutDirty && size.width === lastWidth && size.height === lastHeight) return;
      fontLayoutDirty = false;
      renderNow();
      options.onResize?.();
    });
  }

  if (typeof view.ResizeObserver === "function") {
    resizeObserver = new view.ResizeObserver(requestResizeRender);
    resizeObserver.observe(host);
  }
  view.addEventListener("resize", requestResizeRender);
  const onFontsLoaded = () => {
    fontLayoutDirty = true;
    requestResizeRender();
  };
  documentRef.fonts?.addEventListener("loadingdone", onFontsLoaded);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (resizeFrame) {
      if (view.cancelAnimationFrame) view.cancelAnimationFrame(resizeFrame);
      view.clearTimeout(resizeFrame);
    }
    resizeObserver?.disconnect();
    view.removeEventListener("resize", requestResizeRender);
    documentRef.fonts?.removeEventListener("loadingdone", onFontsLoaded);
    root.remove();
    hostClasses.forEach((className) => {
      host.classList.remove(className);
    });
    delete host.dataset.status;
  }

  return {
    clearSelection,
    destroy,
    pointAtClientX,
    points: () => visibleEntries.map((entry) => entry.point),
    render,
    selection: selectionValue,
    selectTime,
  };
}

function comparisonMarkup(point) {
  const percent = comparisonPercent(point);
  const percentPositive = percentParts(percent)?.positive === true;
  const deltaPositive = isPositiveTokenDelta(point?.delta);
  return `<span class="overview-trend-comparison"><span>(<span class="overview-trend-comparison-percent${
    percentPositive ? " is-positive" : ""
  }">${percentMarkup(percent)}</span>)</span><span class="overview-trend-comparison-delta${
    deltaPositive ? " is-positive" : ""
  }">${tokenMarkup(point?.delta, { sign: true })}</span></span>`;
}

function tooltipMarkup(model, point) {
  const rows = [
    {
      label: copy().totalTokens,
      value: tokenMarkup(point?.total),
    },
  ];
  if (model?.comparable === true) {
    rows.push({
      label: modelLabel(model.averageLabel, copy().average),
      value: tokenMarkup(point?.baseline),
    });
    rows.push({
      label: modelLabel(model.compareLabel, copy().average),
      value: comparisonMarkup(point),
    });
  }
  return `<div class="usage-tooltip-title">${escapeHtml(point?.label || copy().current)}</div>
    <div class="usage-tooltip-grid">${rows
      .map(
        (row) =>
          `<span class="usage-tooltip-label">${escapeHtml(
            row.label,
          )}</span><span class="usage-tooltip-value">${row.value}</span>`,
      )
      .join("")}</div>`;
}

function createTooltip(dialog, unpin) {
  const tooltip = dialog.ownerDocument.createElement("div");
  tooltip.className = "usage-tooltip overview-trend-tooltip";
  tooltip.dataset.glassWindow = "";
  tooltip.dataset.i18nSkip = "";
  tooltip.setAttribute("role", "tooltip");
  tooltip.setAttribute("aria-hidden", "true");
  tooltip.hidden = true;
  const content = dialog.ownerDocument.createElement("div");
  content.className = "overview-trend-tooltip-content";
  tooltip.append(content);
  dialog.append(tooltip);
  let anchor = null;
  let model = null;
  let point = null;

  function bounds() {
    const rect = dialog.getBoundingClientRect();
    const left = rect.left + dialog.clientLeft;
    const top = rect.top + dialog.clientTop;
    return {
      left,
      top,
      right: left + dialog.clientWidth,
      bottom: top + dialog.clientHeight,
    };
  }

  function intersects(rect, other) {
    return rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top;
  }

  function clampRect(rect, area) {
    const edge = 8;
    const left = clamp(rect.left, area.left + edge, area.right - edge - rect.width);
    const top = clamp(rect.top, area.top + edge, area.bottom - edge - rect.height);
    return { left, top, right: left + rect.width, bottom: top + rect.height, width: rect.width, height: rect.height };
  }

  function position() {
    if (!anchor || !point || !dialog.open) return false;
    const anchorRect = anchor.getBoundingClientRect();
    if (!anchorRect.width && !anchorRect.height) return false;
    const area = bounds();
    const availableWidth = Math.max(1, area.right - area.left - 16);
    const availableHeight = Math.max(1, area.bottom - area.top - 16);
    tooltip.style.minWidth = `${Math.min(190, availableWidth)}px`;
    tooltip.style.maxWidth = `${Math.min(320, availableWidth)}px`;
    tooltip.style.maxHeight = `${availableHeight}px`;
    tooltip.hidden = false;
    tooltip.style.visibility = "hidden";
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const gap = 12;
    const centerX = anchorRect.left + anchorRect.width / 2;
    const centerY = anchorRect.top + anchorRect.height / 2;
    const candidates = [
      { left: anchorRect.right + gap, top: anchorRect.top - height - gap },
      { left: anchorRect.left - width - gap, top: anchorRect.top - height - gap },
      { left: anchorRect.right + gap, top: centerY - height / 2 },
      { left: anchorRect.left - width - gap, top: centerY - height / 2 },
      { left: centerX - width / 2, top: anchorRect.top - height - gap },
      { left: centerX - width / 2, top: anchorRect.bottom + gap },
    ];
    const pin = unpin.hidden ? null : unpin.getBoundingClientRect();
    let chosen = null;
    for (const candidate of candidates) {
      const rect = clampRect({ ...candidate, width, height }, area);
      if (!intersects(rect, anchorRect) && !(pin && intersects(rect, pin))) {
        chosen = rect;
        break;
      }
    }
    chosen ||= clampRect({ left: centerX - width / 2, top: anchorRect.top - height - gap, width, height }, area);
    const dialogRect = dialog.getBoundingClientRect();
    let localLeft = chosen.left - dialogRect.left - dialog.clientLeft + dialog.scrollLeft;
    let localTop = chosen.top - dialogRect.top - dialog.clientTop + dialog.scrollTop;
    tooltip.style.left = `${localLeft}px`;
    tooltip.style.top = `${localTop}px`;
    const rendered = tooltip.getBoundingClientRect();
    localLeft += chosen.left - rendered.left;
    localTop += chosen.top - rendered.top;
    tooltip.style.left = `${localLeft}px`;
    tooltip.style.top = `${localTop}px`;
    tooltip.style.visibility = "";
    return true;
  }

  function hide() {
    anchor = null;
    model = null;
    point = null;
    tooltip.classList.remove("is-visible");
    tooltip.hidden = true;
    tooltip.setAttribute("aria-hidden", "true");
  }

  function show(nextModel, nextPoint, nextAnchor) {
    if (
      !dialog.open ||
      !nextPoint ||
      !nextAnchor?.isConnected ||
      !nextAnchor.matches?.("[data-overview-trend-selected-anchor]") ||
      !dialog.contains(nextAnchor)
    ) {
      hide();
      return false;
    }
    model = nextModel;
    point = nextPoint;
    anchor = nextAnchor;
    content.innerHTML = tooltipMarkup(model, point);
    tooltip.hidden = false;
    tooltip.classList.remove("is-visible");
    if (!position()) {
      hide();
      return false;
    }
    tooltip.setAttribute("aria-hidden", "false");
    tooltip.classList.add("is-visible");
    return true;
  }

  function reposition() {
    if (!anchor || !model || !point || !position()) hide();
  }

  dialog.addEventListener("scroll", reposition, { passive: true });
  dialog.ownerDocument.defaultView.addEventListener("resize", hide, { passive: true });
  return { hide, reposition, show, visible: () => !tooltip.hidden };
}

function accessiblePointLabel(model, point) {
  const strings = copy();
  const parts = [`${plainText(point?.label) || strings.current}，${strings.totalTokens} ${tokenText(point?.total)}`];
  if (model?.comparable === true) {
    if (isFiniteNumber(point?.baseline)) {
      parts.push(`${modelLabel(model.averageLabel, strings.average)} ${tokenText(point.baseline)}`);
    }
    const comparison = [];
    const percent = comparisonPercent(point);
    if (percent !== null) comparison.push(percentText(percent));
    if (isFiniteNumber(point?.delta)) comparison.push(tokenText(point.delta, { sign: true }));
    if (comparison.length) {
      parts.push(
        `${modelLabel(model.compareLabel, strings.average)} ${comparison.join(getLocale() === "en-US" ? ", " : "，")}`,
      );
    }
  }
  if (getLocale() === "en-US") {
    return `${strings.chart}: ${parts.join(", ")}. ${strings.chartHelp}`;
  }
  return `${strings.chart}，${parts.join("，")}。${strings.chartHelp}`;
}

function historyTick(value, axisMax) {
  const [scale, unit] =
    axisMax >= 1e12 ? [1e12, "T"] : axisMax >= 1e9 ? [1e9, "B"] : axisMax >= 1e6 ? [1e6, "M"] : [1, ""];
  return value === 0 ? "0" : `${historyTickFormatter.format(value / scale)}${unit}`;
}

function historyPlotMarkup(reference) {
  const { axisMax, bins, currentValue, baselineValue } = reference;
  const width = 1000;
  const bottom = 48;
  const xFor = (value) => (value / axisMax) * width;
  const maxCount = Math.max(...bins.map(({ count }) => count));
  const bars = bins.map(({ start, end, count }) => {
    const height = (count / maxCount) * 37;
    return `<rect data-overview-trend-history-bin data-start="${start}" data-end="${end}" data-count="${count}"
      x="${xFor(start) + 4}" y="${bottom - height}" width="${xFor(end - start) - 8}" height="${height}" rx="4"></rect>`;
  });
  const marker = (kind, value, top) => {
    if (!isFiniteNumber(value)) return "";
    const x = xFor(value);
    return `<line data-overview-trend-history-marker="${kind}" data-value="${value}"
      x1="${x}" x2="${x}" y1="${top}" y2="${bottom}"></line>`;
  };
  const midpoint = bins[Math.floor(bins.length / 2)]?.start;
  const ticks = midpoint > 0 ? [0, midpoint, axisMax] : [0, axisMax];
  return `<svg class="overview-trend-history-svg" viewBox="0 0 ${width} ${bottom + 1}" preserveAspectRatio="none" focusable="false">
      ${bars.join("")}
      <line class="overview-trend-history-axis" x1="0" x2="${width}" y1="${bottom}" y2="${bottom}"></line>
      ${marker("current", currentValue, 3)}
      ${marker("baseline", baselineValue, 12)}
    </svg>
    <div class="overview-trend-history-ticks">${ticks
      .map((value) => `<span style="left:${(value / axisMax) * 100}%">${historyTick(value, axisMax)}</span>`)
      .join("")}</div>`;
}

function createHistoryReference(section, { id, onSelect, onRetry, focusHeading }) {
  section.innerHTML = `<div class="overview-trend-history-heading">
      <h3 id="${id}"></h3>
      <div class="overview-trend-history-baselines" role="radiogroup">
        ${baselineModes
          .map((mode) => `<button type="button" role="radio" data-overview-trend-baseline="${mode}"></button>`)
          .join("")}
      </div>
    </div>
    <div class="overview-trend-history-body">
      <div class="overview-trend-history-rank" hidden>
        <strong data-overview-trend-history-percentile></strong>
        <span data-overview-trend-history-count></span>
      </div>
      <div class="overview-trend-history-plot" data-overview-trend-history-plot aria-hidden="true" hidden></div>
      <div class="overview-trend-history-state" hidden>
        <span data-overview-trend-history-message></span>
        <button type="button" data-overview-trend-history-retry hidden></button>
      </div>
    </div>
    <span class="overview-trend-history-announcement" aria-live="polite" aria-atomic="true"></span>`;
  section.setAttribute("aria-labelledby", id);
  const heading = section.querySelector("h3");
  const group = section.querySelector("[role=radiogroup]");
  const buttons = Array.from(group.querySelectorAll("button"));
  const histogram = section.querySelector("[data-overview-trend-history-plot]");
  const state = section.querySelector(".overview-trend-history-state");
  const message = state.querySelector("[data-overview-trend-history-message]");
  const retry = state.querySelector("[data-overview-trend-history-retry]");
  const rank = section.querySelector(".overview-trend-history-rank");
  const percentile = rank.querySelector("[data-overview-trend-history-percentile]");
  const count = rank.querySelector("[data-overview-trend-history-count]");
  const announcement = section.querySelector(".overview-trend-history-announcement");
  const documentRef = section.ownerDocument;

  function choose(button) {
    if (button.getAttribute("aria-disabled") === "true" || button.getAttribute("aria-checked") === "true") return;
    onSelect(button.dataset.overviewTrendBaseline);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => choose(button));
    button.addEventListener("keydown", (event) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      const other = buttons.find(
        (candidate) => candidate !== button && candidate.getAttribute("aria-disabled") !== "true",
      );
      if (!other) return;
      other.focus({ preventScroll: true });
      choose(other);
    });
  }
  retry.addEventListener("click", () => onRetry?.());

  function render(enabled, model, trend) {
    const focused = documentRef.activeElement;
    section.hidden = !enabled;
    if (!enabled) {
      if (section.contains(focused)) focusHeading();
      return;
    }

    const strings = copy();
    const detail = trend.detail || trend;
    const reference = detail.historyReference;
    const status = model.trendHistoryStatus || (reference ? "ready" : "idle");
    const hasSamples = status === "ready" && reference?.sampleCount > 0;
    const hasHistory = !model.trendHistoryStatus || status === "ready";
    const canRetry = status === "error" && typeof onRetry === "function";
    const selected = detail.baselineAvailability?.[detail.selectedBaseline] ? detail.selectedBaseline : "";
    section.dataset.status = status;
    section.dataset.selectedBaseline = selected;
    group.dataset.selectedBaseline = selected;
    heading.textContent = strings.history;
    group.setAttribute("aria-label", strings.baseline);
    for (const button of buttons) {
      const mode = button.dataset.overviewTrendBaseline;
      const available = (mode === "yesterday" || hasHistory) && detail.baselineAvailability?.[mode] === true;
      const checked = available && mode === selected;
      button.textContent = strings[mode];
      button.setAttribute("aria-checked", String(checked));
      button.setAttribute("aria-disabled", String(!available));
      button.tabIndex = checked ? 0 : -1;
    }

    histogram.hidden = !hasSamples;
    state.hidden = hasSamples;
    rank.hidden = !hasSamples;
    retry.hidden = !canRetry;
    retry.textContent = strings.retry;
    if (hasSamples) {
      histogram.dataset.axisMax = reference.axisMax;
      histogram.innerHTML = historyPlotMarkup(reference);
      percentile.textContent = `P${reference.percentile}`;
      count.textContent = strings.higherThan(reference.higherCount, reference.sampleCount);
      count.dataset.higherCount = reference.higherCount;
      count.dataset.sampleCount = reference.sampleCount;
    } else {
      delete histogram.dataset.axisMax;
      histogram.replaceChildren();
      percentile.textContent = "";
      count.textContent = "";
      delete count.dataset.higherCount;
      delete count.dataset.sampleCount;
      message.textContent =
        { idle: strings.historyIdle, loading: strings.historyLoading, error: strings.historyError }[status] ||
        strings.historyEmpty;
    }
    if (focused === retry && !canRetry) {
      const target = group.querySelector('[aria-checked="true"][aria-disabled="false"]');
      if (target) target.focus({ preventScroll: true });
      else focusHeading();
    }
  }

  return {
    render,
    reset() {
      announcement.textContent = "";
    },
    announce(trend) {
      const strings = copy();
      const mode = (trend.detail || trend).selectedBaseline;
      announcement.textContent = strings.baselineAnnouncement(strings[mode], percentText(trend.averagePercentChange));
    },
  };
}

function createDialog(trigger, homePlotHost, options) {
  const documentRef = trigger.ownerDocument;
  const instance = ++dialogSequence;
  let dialogId = "overviewTrendDialog";
  while (documentRef.getElementById(dialogId)) {
    dialogId = `overviewTrendDialog${instance}-${Date.now()}`;
  }
  const titleId = `${dialogId}Title`;
  const dialog = documentRef.createElement("dialog");
  dialog.id = dialogId;
  dialog.className = "dialog overview-trend-dialog";
  dialog.dataset.overviewTrendDialog = "";
  dialog.dataset.glassWindow = "";
  dialog.dataset.i18nSkip = "";
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.setAttribute("aria-modal", "true");
  dialog.innerHTML = `<header class="overview-trend-heading">
      <h2 id="${titleId}" tabindex="-1"></h2>
      <button type="button" class="window-close trend-close"></button>
    </header>
    <section class="overview-trend-summary">
      <div class="overview-trend-readings">
        <div class="metric overview-trend-reading">
          <span data-overview-trend-summary-total-label></span>
          <strong data-overview-trend-summary-total>—</strong>
        </div>
        <div class="metric overview-trend-reading overview-trend-reading--speed">
          <span data-overview-trend-summary-speed-label></span>
          <strong data-overview-trend-summary-speed data-overview-trend-speed="neutral">—</strong>
        </div>
      </div>
      <section class="overview-trend-history" data-overview-trend-history hidden></section>
    </section>
    <section class="overview-trend-figure">
      <button type="button" class="scope-reset trend-unpin" hidden><span></span></button>
      <div class="overview-trend-dialog-plot" role="group" tabindex="0" data-overview-trend-dialog-plot></div>
      <p class="overview-trend-state-message" role="status" aria-live="polite" hidden></p>
    </section>
    <div class="trend-interval" hidden>
      <span data-interval-range></span>
      <span data-interval-label></span>
      <strong data-interval-amount></strong>
      <button class="trend-peak" type="button" hidden>
        <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path class="peak-mark" d="M3 18 10 5l5 9 3-5 3 9"/><path class="latest-mark" d="M4 12h12m-5-5 5 5-5 5M20 5v14"/></svg>
        <span></span>
      </button>
      <button class="trend-interval-action" type="button"><span data-interval-action></span>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>
      </button>
    </div>`;
  documentRef.body.append(dialog);
  const heading = dialog.querySelector(`#${titleId}`);
  const summary = dialog.querySelector(".overview-trend-summary");
  const totalLabel = dialog.querySelector("[data-overview-trend-summary-total-label]");
  const speedLabel = dialog.querySelector("[data-overview-trend-summary-speed-label]");
  const summaryTotal = dialog.querySelector("[data-overview-trend-summary-total]");
  const summarySpeed = dialog.querySelector("[data-overview-trend-summary-speed]");
  const figure = dialog.querySelector(".overview-trend-figure");
  const dialogPlotHost = dialog.querySelector("[data-overview-trend-dialog-plot]");
  const state = dialog.querySelector(".overview-trend-state-message");
  const close = dialog.querySelector(".trend-close");
  const unpin = dialog.querySelector(".trend-unpin");
  const tooltip = createTooltip(dialog, unpin);
  const pinnedRange = unpin.querySelector("span");
  const interval = dialog.querySelector(".trend-interval");
  const intervalRange = interval.querySelector("[data-interval-range]");
  const inspectButton = interval.querySelector(".trend-interval-action");
  const jump = interval.querySelector(".trend-peak");
  const jumpLabel = jump.querySelector("span");
  let peakPoint = null;
  let latestInterval = null;
  const intervalAmount = interval.querySelector("[data-interval-amount]");
  let fixedSelection = false;
  const compactPlot = createPlot(homePlotHost, { variant: "compact" });
  let model = null;
  let detail = null;
  let baselineMode = "yesterday";
  let currentRangeKey = "";
  let currentScopeKey = "";
  let plot = null;
  let opener = null;
  let selectedTimeMs = null;
  let draggingPointerId = null;
  let downOutside = false;
  const history = createHistoryReference(dialog.querySelector("[data-overview-trend-history]"), {
    id: `${dialogId}History`,
    onRetry: options.onRetryHistory,
    onSelect(mode) {
      baselineMode = mode;
      renderCurrent();
      history.announce(detail);
    },
    focusHeading: () => heading.focus({ preventScroll: true }),
  });

  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", dialogId);
  trigger.setAttribute("aria-expanded", "false");
  trigger.removeAttribute("title");

  function latestPointTime() {
    return numberOr(plot?.points().at(-1)?.timeMs, null);
  }

  function updateTriggerLabel() {
    const title = plainText(model?.title) || copy().usageTrend;
    const label = trigger.querySelector("#paceLabel");
    const reading = trigger.querySelector("#paceValue");
    const speed = numberOr(model?.averagePercentChange, null);
    const action = copy().openTrend(title);
    if (label) label.textContent = speed === null ? copy().usageTrend : copy().pace;
    if (reading) {
      const magnitude = Math.abs(speed ?? 0);
      const compact = magnitude >= 10000 ? tokenParts(speed) : null;
      reading.toggleAttribute("data-wide", magnitude >= 1000);
      reading.innerHTML = compact
        ? `${compact.negative ? "−" : "+"}${compact.text}<small class="metric-unit">${compact.unit}%</small>`
        : speed === null
          ? ""
          : percentMarkup(speed);
      reading.dataset.overviewTrendSpeed = displayedPercentDirection(speed);
    }
    const reference = speed === null ? action : `${copy().pace} ${percentText(speed)} · ${model.averageLabel}`;
    trigger.setAttribute("aria-label", speed === null ? action : `${action} · ${reference}`);
    trigger.title = reference;
  }

  function updateSpeedHook(value) {
    const number = numberOr(value, null);
    const direction = displayedPercentDirection(number);
    summarySpeed.dataset.overviewTrendSpeed = direction;
  }

  function renderSummary() {
    const total = normalizedStatus(detail) === "empty" ? null : detail?.metrics?.total;
    const averagePercentChange = numberOr(detail?.averagePercentChange, null);
    summaryTotal.innerHTML = tokenMarkup(total);
    summarySpeed.innerHTML = averagePercentChange === null ? "—" : percentMarkup(averagePercentChange);
    summaryTotal.style.setProperty("--overview-trend-reading-length", summaryTotal.textContent.length);
    summarySpeed.style.setProperty("--overview-trend-reading-length", summarySpeed.textContent.length);
    updateSpeedHook(averagePercentChange);
  }

  function localizeDialog() {
    const strings = copy();
    const title = plainText(model?.title) || strings.usageTrend;
    heading.textContent = title;
    close.setAttribute("aria-label", strings.close);
    interval.querySelector("[data-interval-action]").textContent = strings.inspect;
    interval.querySelector("[data-interval-label]").textContent = strings.interval;
    totalLabel.textContent = strings.totalTokens;
    speedLabel.textContent = strings.pace;
    summary.setAttribute("aria-label", strings.currentSummary);
    figure.setAttribute("aria-label", strings.chart);
    dialogPlotHost.setAttribute("aria-label", strings.chartHelp);
  }

  function destroyPlot() {
    const current = plot;
    plot = null;
    draggingPointerId = null;
    current?.destroy();
    dialogPlotHost.replaceChildren();
  }

  function clearSelection() {
    selectedTimeMs = null;
    fixedSelection = false;
    unpin.hidden = true;
    plot?.clearSelection({ notify: false });
    dialogPlotHost.setAttribute("aria-label", copy().chartHelp);
  }

  function showState(status) {
    clearSelection();
    interval.hidden = true;
    tooltip.hide();
    destroyPlot();
    if (documentRef.activeElement === dialogPlotHost) heading.focus({ preventScroll: true });
    dialogPlotHost.hidden = true;
    dialogPlotHost.dataset.status = status;
    state.textContent = statusMessage(status);
    state.hidden = false;
    dialog.setAttribute("aria-busy", "false");
    trigger.dataset.status = status;
  }

  function syncSelectedPoint(selection, { reveal = false } = {}) {
    const point = selection?.point;
    const caption = point?.slotKey != null && options.onInspect ? options.intervalLabel?.(point.slotKey) : null;
    unpin.hidden = !fixedSelection || !point;
    if (!unpin.hidden) {
      const range = caption || point.label;
      const title = `${copy().unpin} (${range})`;
      pinnedRange.textContent = range;
      unpin.setAttribute("aria-label", title);
      unpin.title = title;
    }
    interval.hidden = !caption && !peakPoint;
    inspectButton.disabled = !caption;
    if (!caption) {
      delete interval.dataset.slot;
      delete interval.dataset.total;
      intervalRange.textContent = point?.label ?? "—";
      intervalAmount.textContent = "—";
    }
    if (peakPoint) {
      const atPeak = point?.timeMs === peakPoint.timeMs;
      const action = atPeak ? "latest" : "peak";
      const target = atPeak ? latestInterval : peakPoint;
      jump.hidden = !target || target.timeMs === point?.timeMs;
      if (jump.dataset.target !== action || jumpLabel.textContent !== copy()[action]) {
        jump.dataset.target = action;
        jumpLabel.textContent = copy()[action];
      }
    } else jump.hidden = true;
    if (
      caption &&
      (interval.dataset.slot !== String(point.slotKey) ||
        interval.dataset.total !== String(point.intervalTotal) ||
        intervalRange.textContent !== caption)
    ) {
      intervalRange.textContent = caption;
      interval.dataset.slot = String(point.slotKey);
      interval.dataset.total = String(point.intervalTotal);
      intervalAmount.textContent = `${historyTickFormatter.format(point.intervalTotal)} tokens`;
    }
    if (!selection) {
      selectedTimeMs = null;
      dialogPlotHost.setAttribute("aria-label", copy().chartHelp);
      tooltip.hide();
      return;
    }
    selectedTimeMs = numberOr(selection.point?.timeMs, null);
    dialogPlotHost.setAttribute("aria-label", accessiblePointLabel(detail, selection.point));
    if (reveal) tooltip.show(detail, selection.point, selection.anchor);
    else tooltip.hide();
  }

  function renderPlot(resetSelection, reveal) {
    const status = effectiveStatus(detail);
    if (status !== "ready") {
      showState(status);
      return;
    }

    // A live interval's end moves on refresh. Keep its key when pinned, and
    // only import the main chart's selection when opening or changing scope.
    const pinned = resetSelection ? options.selectedSlot?.() : fixedSelection ? plot?.selection()?.point.slotKey : null;
    let preservedTime = selectedTimeMs;
    if (resetSelection || pinned != null) {
      const restored = pinned != null && detail.points.find((point) => point.slotKey === pinned);
      fixedSelection = Boolean(restored);
      preservedTime = restored?.timeMs ?? null;
    } else if (!fixedSelection && selectedTimeMs === latestPointTime()) {
      preservedTime = null;
    }
    dialogPlotHost.hidden = false;
    dialogPlotHost.dataset.status = "ready";
    state.hidden = true;
    state.textContent = "";
    dialog.setAttribute("aria-busy", "false");
    if (!plot) {
      plot = createPlot(dialogPlotHost, {
        variant: "dialog",
        areaId: `${dialogId}Area`,
        onResize() {
          tooltip.hide();
          syncSelectedPoint(plot?.selection());
        },
        onSelect(selection) {
          syncSelectedPoint(selection, { reveal: true });
        },
      });
    }
    plot.render(detail, preservedTime);
    // Use increments from real timeline slots. The highest cumulative point
    // is usually the last point, and gap fillers do not represent a slot.
    const intervals = options.onInspect ? plot.points().filter((point) => point.slotKey != null) : [];
    latestInterval = intervals.at(-1);
    peakPoint = intervals.reduce(
      (peak, point) => (point.intervalTotal > 0 && (!peak || point.intervalTotal >= peak.intervalTotal) ? point : peak),
      null,
    );
    syncSelectedPoint(plot.selection(), { reveal });
  }

  function renderCurrent({ resetSelection = false } = {}) {
    const historyEnabled =
      model?.trendHistoryEnabled ?? (model?.rangePreset === "today" || currentRangeKey.startsWith("today|"));
    const hasHistory = !model?.trendHistoryStatus || model.trendHistoryStatus === "ready";
    const availability = (model?.detail || model)?.baselineAvailability;
    const availableMode = hasHistory && [baselineMode, ...baselineModes].find((mode) => availability?.[mode]);
    detail = historyEnabled ? selectOverviewTrendBaseline(model, availableMode || "yesterday") : model;
    const reveal = !resetSelection && documentRef.activeElement === dialogPlotHost && tooltip.visible();
    tooltip.hide();
    localizeDialog();
    renderSummary();
    history.render(historyEnabled, model, detail);
    renderPlot(resetSelection, reveal);
  }

  function pointerIsInsidePlot(event) {
    const rect = dialogPlotHost.getBoundingClientRect();
    return (
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    );
  }

  function finishDrag(pointerId) {
    if (draggingPointerId !== pointerId) return;
    draggingPointerId = null;
    if (dialogPlotHost.hasPointerCapture(pointerId)) dialogPlotHost.releasePointerCapture(pointerId);
  }

  function selectAtPointer(clientX, clampX, reveal) {
    const hit = plot?.pointAtClientX(clientX, { clampX });
    if (!hit) return false;
    plot.selectTime(hit.timeMs, { notify: false });
    syncSelectedPoint(plot.selection(), { reveal });
    return true;
  }

  function isOutside(event) {
    if (!dialog.open) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
    );
  }

  function open() {
    if (dialog.open) {
      heading.focus({ preventScroll: true });
      return;
    }
    finishClose();
    opener = trigger || documentRef.activeElement;
    baselineMode = "yesterday";
    trigger.setAttribute("aria-expanded", "true");
    dialog.showModal();
    renderCurrent({ resetSelection: true });
    heading.focus({ preventScroll: true });
    options.onOpenChange?.(true);
  }

  function render(nextModel) {
    const nextRangeKey = rangeKeyOf(nextModel);
    const nextScopeKey = nextModel?.trendScopeKey ?? "";
    const rangeChanged = !model || nextRangeKey !== currentRangeKey || nextScopeKey !== currentScopeKey;
    model = nextModel && typeof nextModel === "object" ? nextModel : { status: "unavailable" };
    currentRangeKey = nextRangeKey;
    currentScopeKey = nextScopeKey;
    updateTriggerLabel();
    trigger.dataset.status = effectiveStatus(model);
    compactPlot.render(model);
    if (dialog.open) {
      if (rangeChanged) {
        baselineMode = "yesterday";
        history.reset();
      }
      renderCurrent({ resetSelection: rangeChanged });
    }
  }

  function inspect() {
    const point = plot?.selection()?.point;
    if (interval.hidden || point?.slotKey == null) return;
    dialog.close();
    finishClose();
    options.onInspect(point.slotKey);
  }
  function jumpTo(timeMs, pin) {
    if (!plot?.selectTime(timeMs, { notify: false })) return;
    fixedSelection = pin;
    syncSelectedPoint(plot.selection());
    dialogPlotHost.focus({ preventScroll: true });
  }
  close.addEventListener("click", () => dialog.close());
  inspectButton.addEventListener("click", inspect);
  unpin.addEventListener("click", () => jumpTo(latestPointTime(), false));
  jump.addEventListener("click", () => {
    const peak = jump.dataset.target === "peak";
    const target = peak ? peakPoint : latestInterval;
    if (target) jumpTo(target.timeMs, peak);
  });
  dialogPlotHost.addEventListener("pointerdown", (event) => {
    if (!dialog.open || !plot || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (!selectAtPointer(event.clientX, false, true)) return;
    dialogPlotHost.focus({ preventScroll: true });
    draggingPointerId = event.pointerId;
    dialogPlotHost.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  dialogPlotHost.addEventListener("pointermove", (event) => {
    if (!dialog.open || !plot) return;
    if (draggingPointerId === event.pointerId) {
      selectAtPointer(event.clientX, true, pointerIsInsidePlot(event));
      if (!pointerIsInsidePlot(event)) tooltip.hide();
      event.preventDefault();
      return;
    }
    if (event.pointerType === "mouse" && event.buttons === 0 && !fixedSelection) {
      if (!pointerIsInsidePlot(event) || !selectAtPointer(event.clientX, false, true)) {
        tooltip.hide();
      }
    }
  });

  dialogPlotHost.addEventListener("pointerup", (event) => {
    if (draggingPointerId !== event.pointerId) return;
    fixedSelection = Boolean(options.onInspect);
    selectAtPointer(event.clientX, true, pointerIsInsidePlot(event));
    if (!pointerIsInsidePlot(event)) tooltip.hide();
    finishDrag(event.pointerId);
  });

  dialogPlotHost.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") tooltip.hide();
  });
  dialogPlotHost.addEventListener("blur", () => tooltip.hide());
  dialogPlotHost.addEventListener("pointercancel", (event) => {
    tooltip.hide();
    finishDrag(event.pointerId);
  });
  dialogPlotHost.addEventListener("lostpointercapture", (event) => {
    if (draggingPointerId === event.pointerId) draggingPointerId = null;
  });

  dialogPlotHost.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.repeat && !interval.hidden) {
      event.preventDefault();
      inspect();
      return;
    }
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    )
      return;
    const points = plot?.points() || [];
    if (effectiveStatus(detail) !== "ready" || !points.length) return;
    const currentIndex = points.findIndex((point) => numberOr(point?.timeMs, NaN) === selectedTimeMs);
    const base = currentIndex >= 0 ? currentIndex : points.length - 1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? points.length - 1
          : event.key === "ArrowLeft"
            ? Math.max(0, base - 1)
            : Math.min(points.length - 1, base + 1);
    event.preventDefault();
    fixedSelection = Boolean(options.onInspect);
    plot.selectTime(points[next].timeMs, { notify: false });
    syncSelectedPoint(plot.selection(), { reveal: true });
  });

  dialog.addEventListener(
    "pointerdown",
    (event) => {
      downOutside = isOutside(event);
    },
    true,
  );
  dialog.addEventListener(
    "click",
    (event) => {
      if (downOutside && isOutside(event)) dialog.close();
      downOutside = false;
    },
    true,
  );
  dialog.addEventListener("pointercancel", () => {
    downOutside = false;
  });
  function finishClose() {
    if (dialog.open || !opener) return;
    tooltip.hide();
    clearSelection();
    destroyPlot();
    downOutside = false;
    history.reset();
    trigger.setAttribute("aria-expanded", "false");
    const target =
      opener?.isConnected && !opener.hidden && typeof opener.focus === "function" && opener.getClientRects().length
        ? opener
        : trigger;
    opener = null;
    target?.focus({ preventScroll: true });
    options.onOpenChange?.(false);
  }

  dialog.addEventListener("close", finishClose);

  trigger.addEventListener("click", open);
  return { render };
}

export function createOverviewTrend(trigger, options = {}) {
  if (trigger?.nodeType !== 1 || typeof trigger.querySelector !== "function") {
    throw new TypeError("createOverviewTrend(trigger) requires an existing button");
  }
  const existing = controllers.get(trigger);
  if (existing) return existing;
  const plotHost = trigger.querySelector("[data-overview-trend-plot]");
  if (!plotHost) {
    throw new TypeError("Overview trend trigger requires [data-overview-trend-plot]");
  }
  if (!trigger.ownerDocument?.body) {
    throw new TypeError("Overview trend trigger must be connected to a document");
  }
  trigger.dataset.status = "unavailable";
  const controller = createDialog(trigger, plotHost, options);
  controllers.set(trigger, controller);
  return controller;
}
