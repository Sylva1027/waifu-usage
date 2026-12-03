import { formatTokenMillions, renderBarListHtml, renderPeriodComparisonTableHtml } from "/dashboard-render.js";
import { drawTimelineCanvas, renderTokenMetricHtml } from "/dashboard-view-utils.js";
import { buildOverviewTrend } from "/overview-trend-data.js";
import { createOverviewTrend } from "/overview-trend.js";

const million = 1_000_000;
const days = [10, 14, 11, 19, 18, 22, 26].map((value, i) => ({
  key: `2026-11-${23 + i}`,
  total: { total: value * million },
}));
const weekTotal = days.reduce((sum, day) => sum + day.total.total, 0);
const range = {
  start: "2026-11-23T00:00:00Z",
  end: "2026-11-29T23:59:59.999Z",
  asOf: "2026-11-29T23:59:59.999Z",
  preset: "week",
  bucket: "day",
  calendarZone: "utc",
};
const channels = [
  ["Codex", 0.6],
  ["Claude Code", 0.25],
  ["Gemini", 0.15],
];

function comparisonRows(names, fractions) {
  return names.map((name, i) => ({
    name,
    key: name,
    kind: "git",
    periods: {
      today: { total: days.at(-1).total.total * fractions[i] },
      week: { total: weekTotal * fractions[i] },
      month: { total: weekTotal * 3 * fractions[i] },
      all: { total: weekTotal * 12 * fractions[i] },
    },
  }));
}

export async function mount() {
  const response = await fetch("/index.html");
  if (!response.ok) throw new Error(`首页模板加载失败 (${response.status})`);
  const template = document.createElement("template");
  template.innerHTML = await response.text();
  const source = template.content;
  const shell = document.querySelector(".shell");
  document.body.prepend(source.querySelector("#wordmark-recess").closest("svg"));
  for (const selector of [".topbar", ".overview-trends", ".main-grid", ".period-comparison-grid"]) {
    shell.append(source.querySelector(selector));
  }
  const note = document.createElement("span");
  note.className = "sample-note";
  note.textContent = "本周 · 示例数据";
  shell.querySelector(".topbar-actions").replaceWith(note);
  shell.querySelector("#timelineModes button").classList.add("active");
  shell.querySelector("#rangeLabel").textContent = "2026-11-23 至 2026-11-29";
  shell.querySelector("#totalTokens").innerHTML = renderTokenMetricHtml(weekTotal);
  shell.querySelector("#outputTokens").innerHTML = renderTokenMetricHtml(3.6 * million);
  shell.querySelector("#cacheHitRate").innerHTML = '92.40<small class="metric-unit">%</small>';
  shell.querySelector("#totalCost").textContent = "$68.40";
  shell.querySelector("#priceModelCount").textContent = "3";
  shell.querySelector("#sessionCount").textContent = "28";
  const names = ["gpt-6.2-sol", "claude-sonnet", "gemini-pro"];
  for (const [kind, rows] of [
    [
      "model",
      comparisonRows(
        names,
        channels.map(([, fraction]) => fraction),
      ),
    ],
    ["repository", comparisonRows(["waifu-usage", "dashboard", "studio"], [0.53, 0.32, 0.15])],
  ]) {
    shell.querySelector(`#${kind}ComparisonTable`).innerHTML = renderPeriodComparisonTableHtml(rows, { kind });
  }
  const trend = createOverviewTrend(shell.querySelector("#comparisonSummary"));
  trend.render(
    buildOverviewTrend(
      {
        range,
        timeline: days,
        eventCount: 28,
        totals: { total: weekTotal },
        comparison: {
          previousRange: { start: "2026-11-16T00:00:00Z", end: "2026-11-22T23:59:59.999Z" },
          previousTotals: { total: 96 * million },
          previousEventCount: 24,
          averageBaselineTotal: 96 * million,
          averageDelta: 24 * million,
          averagePercentChange: 25,
        },
      },
      null,
      "zh-CN",
    ),
  );

  const canvas = shell.querySelector("#timelineChart");
  const timelineBars = new WeakMap();
  const drawnChartBox = new WeakMap();
  let palette;
  function draw() {
    if (!palette || !canvas.clientWidth) return;
    const defaults =
      document.documentElement.dataset.theme === "dark"
        ? ["#60a5fa", "#fb923c", "#c084fc"]
        : ["#2563eb", "#c2410c", "#7c3aed"];
    const colors = new Map(channels.map(([name], i) => [name, palette.chartSeries?.[i] ?? defaults[i]]));
    drawTimelineCanvas(canvas, days, {
      styles: getComputedStyle(shell),
      ratio: devicePixelRatio,
      palette: palette.tokens,
      range,
      bucket: range.bucket,
      outline: { lineWidth: 1 },
      messages: { aria: "本周用量分布" },
      timelineBars,
      drawnChartBox,
      series: {
        value: (row) => row.total.total,
        formatAxis: formatTokenMillions,
        segments: (row) =>
          channels.map(([name, fraction]) => ({ name, value: row.total.total * fraction, color: colors.get(name) })),
      },
    });
    shell.querySelector("#detailList").innerHTML = renderBarListHtml(
      channels.map(([name, fraction]) => ({ name, total: { total: weekTotal * fraction } })),
      colors,
    );
    shell.querySelector("#timelineLegend").innerHTML = channels
      .map(
        ([name]) =>
          `<span class="timeline-legend-item"><i class="timeline-legend-swatch" style="background:${colors.get(name)}"></i>${name}</span>`,
      )
      .join("");
  }
  new ResizeObserver(draw).observe(canvas);
  return (currentPalette) => {
    palette = currentPalette;
    draw();
  };
}
