import assert from "node:assert/strict";
import test from "node:test";

import { buildOverviewTrend, selectOverviewTrendBaseline, trendIntervalLabel } from "../public/overview-trend-data.js";
import { summarizeUsage } from "../src/usage-core.js";
import { TREND_AS_OF, TREND_EVENTS, TREND_HISTORY, TREND_TOTAL } from "../test-support/trend-history-fixture.js";

const SHANGHAI = { calendarContext: { timeZone: "Asia/Shanghai" } };
const NEW_YORK = { calendarContext: { timeZone: "America/New_York" } };

test("trend intervals use the selected time zone and repeat dates only across days", () => {
  const range = { timeZone: "Asia/Shanghai" };
  const slot = { slotStartMs: Date.parse("2026-12-14T00:00Z"), slotEndExclusiveMs: Date.parse("2026-12-15T00:00Z") };
  assert.equal(trendIntervalLabel(slot, range, "zh-CN"), "12月14日 08:00 → 12月15日 08:00");
  assert.equal(trendIntervalLabel(slot, range, "en-US"), "Dec 14 08:00 → Dec 15 08:00");
  slot.slotEndExclusiveMs = Date.parse("2026-12-14T00:30Z");
  assert.equal(trendIntervalLabel(slot, range, "zh-CN"), "12月14日 08:00 → 08:30");
  slot.slotStartMs = Date.parse("2026-12-31T15:55Z");
  slot.slotEndExclusiveMs = Date.parse("2026-12-31T16:10Z");
  assert.equal(trendIntervalLabel(slot, range, "zh-CN"), "2026年12月31日 23:55 → 2027年1月1日 00:10");
  assert.equal(trendIntervalLabel(slot, { calendarZone: "utc" }, "en-US"), "Dec 31 15:55 → 16:10");
  assert.equal(trendIntervalLabel({}, range, "zh-CN"), null);
});

function row(key, total, extra = {}) {
  return { key, total: { total }, ...extra };
}

function comparison(overrides = {}) {
  return {
    previousRange: null,
    previousTotals: { total: 0 },
    previousEventCount: 0,
    totalDelta: 0,
    percentChange: null,
    averageBaselineTotal: 0,
    averageDelta: 0,
    averagePercentChange: null,
    ...overrides,
  };
}

function summaryFromEvents(filters, usage, rateLimitObservations = []) {
  return summarizeUsage(
    {
      generatedAt: filters.now,
      homes: [{ id: "main", kind: "main" }],
      rateLimitObservations,
      events: usage.map(([timestamp, total], index) => ({
        timestamp,
        homeId: "main",
        sessionId: String(index),
        channel: "CLI",
        model: "gpt-6",
        quotaSource: "unknown",
        total: { total, input: total, cached: 0, output: 0, reasoning: 0 },
      })),
    },
    filters,
  );
}

function quotaObservation(start, observedAt, windowMinutes) {
  return {
    sourcePath: "limits",
    lineNumber: Date.parse(observedAt),
    role: windowMinutes === 300 ? "primary" : "secondary",
    limitId: "codex",
    windowMinutes,
    observedAtMs: Date.parse(observedAt),
    resetsAtMs: Date.parse(start) + windowMinutes * 60_000,
    usedPercent: 10,
  };
}

test("only the five active presets expose a comparable baseline on the homepage", () => {
  const start = "2026-11-30T00:00:00.000Z";
  const end = "2026-11-30T23:59:59.999Z";
  const asOf = "2026-12-01T00:00:00.000Z";
  const cases = [
    ["quota_5h", undefined, true],
    ["quota_week", undefined, true],
    ["today", undefined, true],
    ["week", undefined, true],
    ["month", undefined, true],
    ["custom", undefined, false],
    ["recent", undefined, false],
    ["recent", "quota_5h", false],
  ];
  for (const [preset, quotaPreset, compactComparable] of cases) {
    const model = buildOverviewTrend(
      {
        range: { preset, quotaPreset, start, end, asOf, bucket: "day", calendarZone: "utc" },
        totals: { total: 42 },
        eventCount: 1,
        timeline: [row("2026-11-30", 42)],
        comparison: comparison({
          previousRange: { start: "2026-11-29T00:00:00.000Z", end: "2026-11-29T23:59:59.999Z" },
          previousTotals: { total: 84 },
          previousEventCount: 1,
          averageBaselineTotal: 84,
          averageDelta: -42,
          averagePercentChange: -50,
        }),
      },
      null,
      "zh-CN",
    );
    assert.equal(model.status, "ready", preset);
    assert.equal(model.comparable, true, preset);
    assert.equal(model.compactComparable, compactComparable, preset);
    assert.equal(model.points.at(-1).delta, -42, preset);
  }
});

test("consumes the current summarizeUsage timeline contract without a sample adapter", () => {
  const summary = summarizeUsage(
    {
      generatedAt: "2026-11-30T11:38:00.000Z",
      homes: [{ id: "main", kind: "main" }],
      rateLimitObservations: [],
      events: [
        {
          timestamp: "2026-11-30T01:00:00.000Z",
          homeId: "main",
          sessionId: "one",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 5, input: 5, cached: 0, output: 0, reasoning: 0 },
        },
        {
          timestamp: "2026-11-30T11:15:00.000Z",
          homeId: "main",
          sessionId: "two",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 37, input: 37, cached: 0, output: 0, reasoning: 0 },
        },
        {
          timestamp: "2026-11-30T11:55:00.000Z",
          homeId: "main",
          sessionId: "future-hour",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 13, input: 13, cached: 0, output: 0, reasoning: 0 },
        },
        {
          timestamp: "2026-11-30T15:00:00.000Z",
          homeId: "main",
          sessionId: "future",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 22, input: 22, cached: 0, output: 0, reasoning: 0 },
        },
      ],
    },
    { preset: "today", bucket: "hour", calendarZone: "utc", now: "2026-11-30T11:38:00.000Z" },
  );
  const model = buildOverviewTrend(summary, { calendarContext: { timeZone: "UTC" } }, "en-US");

  assert.equal(summary.timeline.length, 24);
  assert.equal(summary.totals.total, 42);
  assert.equal(summary.eventCount, 2);
  assert.equal(model.status, "ready");
  assert.equal(model.points[0].timeMs, Date.parse("2026-11-30T01:00:00.000Z"));
  assert.equal(model.points[0].total, 0);
  assert.equal(model.points.at(-1).total, summary.totals.total);
  assert.equal(model.points.at(-1).timeMs, Date.parse(summary.range.asOf) + 1);
  assert.equal(model.comparable, false);
});

test("all history ends at its real final bucket instead of the current clock", () => {
  const asOf = "2026-12-01T12:00:00.000Z";
  const summary = summarizeUsage(
    {
      generatedAt: asOf,
      homes: [{ id: "main", kind: "main" }],
      rateLimitObservations: [],
      events: [
        {
          timestamp: "2026-11-29T22:00:00.000Z",
          homeId: "main",
          sessionId: "one",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 5, input: 5, cached: 0, output: 0, reasoning: 0 },
        },
        {
          timestamp: "2026-11-30T10:00:00.000Z",
          homeId: "main",
          sessionId: "two",
          channel: "CLI",
          model: "gpt-6",
          total: { total: 37, input: 37, cached: 0, output: 0, reasoning: 0 },
        },
      ],
    },
    { preset: "all", bucket: "hour", calendarZone: "utc", now: asOf },
  );
  const model = buildOverviewTrend(summary, { calendarContext: { timeZone: "UTC" } }, "en-US");
  const historicalEnd = Date.parse(summary.range.end) + 1;

  assert.equal(model.status, "ready");
  assert.equal(model.hasCoveredStart, true);
  assert.equal(model.cutoffMs, historicalEnd);
  assert.equal(model.endMs, historicalEnd);
  assert.equal(model.points.at(-1).timeMs, historicalEnd);
  assert.equal(model.points.at(-1).total, summary.totals.total);
  assert.ok(model.cutoffMs < Date.parse(asOf));

  const earlierSnapshot = { ...summary, range: { ...summary.range, asOf: "2026-11-30T00:00:00.000Z" } };
  const complete = buildOverviewTrend(earlierSnapshot, { calendarContext: { timeZone: "UTC" } }, "en-US");
  assert.equal(complete.status, "ready");
  assert.equal(complete.points.at(-1).timeMs, historicalEnd);
  assert.equal(complete.points.at(-1).total, summary.totals.total);
});

test("today keeps the real fact cutoff while retaining the complete calendar endpoint", () => {
  const summary = {
    range: {
      preset: "today",
      start: "2026-11-29T16:00:00.000Z",
      end: "2026-11-30T15:59:59.999Z",
      asOf: "2026-11-30T03:38:00.000Z",
      bucket: "hour",
      calendarZone: "local",
      timeZone: "Asia/Shanghai",
    },
    totals: { total: 42 },
    eventCount: 2,
    timeline: [row("2026-11-30 00:00", 5), row("2026-11-30 11:00", 37)],
    comparison: comparison(),
  };

  const model = buildOverviewTrend(summary, SHANGHAI, "zh-CN");
  assert.equal(model.status, "ready");
  assert.equal(model.startMs, Date.parse("2026-11-29T16:00:00.000Z"));
  assert.equal(model.cutoffMs, Date.parse("2026-11-30T03:38:00.001Z"));
  assert.equal(model.endMs, model.cutoffMs);
  assert.equal(model.points.at(-1).timeMs, model.cutoffMs);
  assert.equal(model.points.at(-1).total, 42);
  assert.match(model.points.at(-1).label, /11月30日 11:38/);
  assert.equal(model.ticks.at(-1).label, "当前");
  assert.equal(model.hasCoveredStart, false);
  assert.deepEqual(model.detailTicks, model.ticks);
});

test("today's compact and detail axes end at 24:00 on the day boundary", () => {
  const summary = summaryFromEvents(
    { preset: "today", bucket: "hour", calendarZone: "utc", now: "2026-11-30T11:38:00Z" },
    [
      ["2026-11-29T11:15:00Z", 120],
      ["2026-11-30T11:15:00Z", 30],
    ],
  );
  const model = buildOverviewTrend(summary, null, "en-US");
  assert.equal(model.comparable, true);
  assert.match(model.ticks[0].label, /^0{1,2}:00$/);
  assert.deepEqual(
    model.ticks.slice(1).map(({ label }) => label),
    ["12:00", "24:00"],
  );
  assert.equal(model.ticks.at(-1).timeMs, Date.parse("2026-12-01T00:00:00Z"));
  assert.deepEqual(model.detailTicks.at(-1), model.ticks.at(-1));
});

test("weekly buckets label only the dates inside a custom selection", () => {
  const summary = summaryFromEvents(
    {
      preset: "custom",
      startDate: "2026-11-12",
      endDate: "2026-12-31",
      bucket: "day",
      calendarZone: "utc",
      now: "2027-01-02T00:00:00Z",
    },
    [["2026-11-12T12:00:00Z", 30]],
  );
  assert.equal(summary.range.bucket, "week");
  const model = buildOverviewTrend(summary, null, "zh-CN");
  assert.equal(model.points[0].label, "11月12日 至 11月15日");
  assert.equal(model.points.at(-1).label, "12月28日 至 12月31日");
});

test("week centers Thursday and copies the latest server average comparison", () => {
  const previousStart = "2026-11-22T16:00:00.000Z";
  const previousEnd = "2026-11-29T15:59:59.999Z";
  const summary = {
    range: {
      preset: "week",
      start: "2026-11-29T16:00:00.000Z",
      end: "2026-12-03T15:59:59.999Z",
      asOf: "2026-12-03T04:00:00.000Z",
      bucket: "day",
      calendarZone: "local",
      timeZone: "Asia/Shanghai",
    },
    totals: { total: 42 },
    eventCount: 4,
    timeline: [row("2026-11-30", 10), row("2026-12-01", 10), row("2026-12-02", 10), row("2026-12-03", 12)],
    comparison: comparison({
      previousRange: { start: previousStart, end: previousEnd },
      previousTotals: { total: 700 },
      previousEventCount: 4,
      totalDelta: -658,
      percentChange: -94,
      averageBaselineTotal: 500,
      averageDelta: -458,
      averagePercentChange: -91.6,
    }),
  };

  const model = buildOverviewTrend(summary, SHANGHAI, "zh-CN");
  assert.equal(model.status, "ready");
  assert.equal(model.comparable, true);
  assert.equal(model.endMs, Date.parse("2026-12-06T16:00:00.000Z"));
  assert.equal(model.cutoffMs, Date.parse("2026-12-03T04:00:00.001Z"));
  assert.deepEqual(
    model.ticks.map((tick) => tick.label),
    ["周一", "周四", "周日"],
  );
  assert.equal(model.ticks[1].timeMs, (model.startMs + model.endMs) / 2);
  assert.deepEqual(
    {
      total: model.points.at(-1).total,
      baseline: model.points.at(-1).baseline,
      delta: model.points.at(-1).delta,
      percent: model.points.at(-1).percent,
    },
    { total: 42, baseline: 500, delta: -458, percent: -91.6 },
  );
  assert.equal(model.averagePercentChange, -91.6);
  assert.equal(model.baselineEnd, 700);
});

test("zero previous records do not manufacture a baseline, while a real zero-token observation can", () => {
  const previousStart = "2026-11-28T16:00:00.000Z";
  const previousEnd = "2026-11-29T15:59:59.999Z";
  const base = {
    range: {
      preset: "today",
      start: "2026-11-29T16:00:00.000Z",
      end: "2026-11-30T15:59:59.999Z",
      asOf: "2026-11-30T03:38:00.000Z",
      bucket: "hour",
      calendarZone: "local",
      timeZone: "Asia/Shanghai",
    },
    totals: { total: 12 },
    eventCount: 1,
    timeline: [row("2026-11-30 11:00", 12)],
  };
  const zeroWithoutRecords = comparison({
    previousRange: { start: previousStart, end: previousEnd },
    previousTotals: { total: 0 },
    previousEventCount: 0,
    averageBaselineTotal: 0,
    averageDelta: 12,
  });
  const model = buildOverviewTrend({ ...base, comparison: zeroWithoutRecords }, SHANGHAI, "zh-CN");
  assert.equal(model.comparable, false);
  assert.equal(model.points.at(-1).baseline, null);
  assert.equal(model.baselineEnd, null);

  const observedZero = buildOverviewTrend(
    {
      ...base,
      comparison: {
        ...zeroWithoutRecords,
        previousEventCount: 1,
      },
    },
    SHANGHAI,
    "zh-CN",
  );
  assert.equal(observedZero.comparable, true);
  assert.equal(observedZero.points.at(-1).baseline, 0);
  assert.equal(observedZero.points.at(-1).delta, 12);
  assert.equal(observedZero.points.at(-1).percent, null);
});

test("5h ticks are clock-only across midnight and stop at the fact cutoff without a comparison", () => {
  const summary = {
    range: {
      preset: "quota_5h",
      quotaPreset: "quota_5h",
      quotaWindow: true,
      start: "2026-12-31T14:35:00.000Z",
      end: "2026-12-31T16:19:59.999Z",
      windowStart: "2026-12-31T14:35:00.000Z",
      windowEndExclusive: "2026-12-31T19:35:00.000Z",
      asOf: "2026-12-31T16:20:00.000Z",
      bucket: "quota_30m",
      calendarZone: "local",
      timeZone: "Asia/Shanghai",
    },
    totals: { total: 20 },
    eventCount: 2,
    timeline: [
      row("1767191700000", 5, {
        slotStartMs: Date.parse("2026-12-31T14:35:00.000Z"),
        slotEndExclusiveMs: Date.parse("2026-12-31T15:05:00.000Z"),
      }),
      row("1767197100000", 15, {
        slotStartMs: Date.parse("2026-12-31T16:05:00.000Z"),
        slotEndExclusiveMs: Date.parse("2026-12-31T16:35:00.000Z"),
      }),
    ],
    comparison: comparison(),
  };

  const model = buildOverviewTrend(summary, SHANGHAI, "zh-CN");
  assert.equal(model.status, "ready");
  assert.equal(model.cutoffMs, Date.parse("2026-12-31T16:20:00.000Z"));
  assert.equal(model.endMs, model.cutoffMs);
  assert.equal(model.points.at(-1).timeMs, model.cutoffMs);
  assert.match(model.ticks[0].label, /^\d{1,2}:\d{2}$/);
  assert.match(model.ticks[1].label, /^\d{1,2}:\d{2}$/);
  assert.equal(model.ticks.at(-1).label, "当前");
  assert.ok(model.ticks.every((tick) => !/[年月日]/.test(tick.label)));
});

test("7d ticks keep month-day labels across a year boundary", () => {
  const previousStart = "2026-12-22T14:35:00.000Z";
  const previousEnd = "2026-12-29T14:34:59.999Z";
  const summary = {
    range: {
      preset: "quota_week",
      quotaPreset: "quota_week",
      quotaWindow: true,
      start: "2026-12-29T14:35:00.000Z",
      end: "2027-01-01T08:59:59.999Z",
      windowStart: "2026-12-29T14:35:00.000Z",
      windowEndExclusive: "2027-01-05T14:35:00.000Z",
      asOf: "2027-01-01T09:00:00.000Z",
      bucket: "quota_24h",
      calendarZone: "local",
      timeZone: "Asia/Shanghai",
    },
    totals: { total: 42 },
    eventCount: 1,
    timeline: [
      row("2026-12-29", 42, {
        slotStartMs: Date.parse("2026-12-29T14:35:00.000Z"),
        slotEndExclusiveMs: Date.parse("2026-12-30T14:35:00.000Z"),
      }),
    ],
    comparison: comparison({
      previousRange: { start: previousStart, end: previousEnd },
      previousTotals: { total: 700 },
      previousEventCount: 1,
      averageBaselineTotal: 100,
      averageDelta: -58,
      averagePercentChange: -58,
    }),
  };

  const model = buildOverviewTrend(summary, SHANGHAI, "zh-CN");
  assert.equal(model.status, "ready");
  assert.equal(model.endMs, Date.parse("2027-01-05T14:35:00.000Z"));
  assert.match(model.ticks[0].label, /^12月29日$/);
  assert.match(model.ticks.at(-1).label, /^1月5日$/);
  assert.ok(model.ticks.every((tick) => !tick.label.includes("年")));
});

test("fall-back hour keys use absolute bucket boundaries and merge the repeated hour", () => {
  const summary = {
    range: {
      preset: "custom",
      start: "2026-11-01T04:00:00.000Z",
      end: "2026-11-02T04:59:59.999Z",
      asOf: "2026-11-02T12:00:00.000Z",
      bucket: "hour",
      calendarZone: "local",
      timeZone: "America/New_York",
    },
    totals: { total: 6 },
    eventCount: 3,
    timeline: [row("2026-11-01 00:00", 1), row("2026-11-01 01:00", 2), row("2026-11-01 02:00", 3)],
    comparison: comparison(),
  };

  const model = buildOverviewTrend(summary, NEW_YORK, "en-US");
  assert.equal(model.status, "ready");
  assert.deepEqual(
    model.points.map((point) => point.timeMs),
    [
      Date.parse("2026-11-01T05:00:00.000Z"),
      Date.parse("2026-11-01T07:00:00.000Z"),
      Date.parse("2026-11-01T08:00:00.000Z"),
    ],
  );
  assert.equal(model.points.at(-1).total, 6);
});

test("spring-forward keeps real hours from the production summary", (t) => {
  const originalZone = process.env.TZ;
  t.after(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  for (const [zone, now, eventTime, firstIncreaseAt] of [
    ["America/New_York", "2026-03-08T06:30:00Z", "2026-03-08T06:15:00Z", "2026-03-08T06:30:00.001Z"],
    ["America/New_York", "2026-03-08T08:30:00Z", "2026-03-08T06:15:00Z", "2026-03-08T07:00:00Z"],
    ["Australia/Lord_Howe", "2026-10-03T20:15:00Z", "2026-10-03T15:45:00Z", "2026-10-03T16:00:00Z"],
    ["America/Santiago", "2026-09-06T03:59:59.999Z", "2026-09-06T03:30:00Z", "2026-09-06T04:00:00Z"],
  ]) {
    process.env.TZ = zone;
    const summary = summaryFromEvents({ preset: "today", bucket: "hour", now }, [[eventTime, 7]]);
    const model = buildOverviewTrend(summary, { calendarContext: { timeZone: zone } }, "en-US");
    assert.equal(summary.timeline.length, 24, zone);
    assert.equal(model.status, "ready", zone);
    assert.equal(model.points.find((point) => point.total > 0)?.timeMs, Date.parse(firstIncreaseAt), zone);
    assert.equal(model.points.at(-1).total, 7, zone);
    assert.equal(model.points.at(-1).timeMs, Date.parse(now) + 1, zone);
  }
});

const hourlyObservations = [
  quotaObservation("2026-09-25T00:00:00Z", "2026-09-25T03:00:00Z", 300),
  quotaObservation("2026-09-25T05:00:00Z", "2026-09-25T08:00:00Z", 300),
  quotaObservation("2026-09-25T09:00:00Z", "2026-09-25T11:00:00Z", 300),
];
const history5h = { preset: "recent", recentValue: "上一个5h", calendarZone: "utc", now: "2026-09-25T11:15:00Z" };

test("spaced historical 5h buckets keep their own comparisons through the real cutoff", () => {
  const summary = summaryFromEvents(
    history5h,
    [
      ["2026-09-25T01:00:00Z", 5_000_000],
      ["2026-09-25T05:10:00Z", 6_000_000],
      ["2026-09-25T06:10:00Z", 9_000_000],
    ],
    hourlyObservations,
  );
  const model = buildOverviewTrend(summary, null, "en-US");
  assert.equal(model.status, "ready");
  assert.equal(model.compactComparable, false);
  assert.equal(model.currentLabel, "Previous 5h window");
  assert.equal(model.title, "Previous 5h window usage");
  assert.equal(buildOverviewTrend(summary, null, "zh-CN").title, "上一个 5h用量");
  assert.deepEqual(
    model.points.map(({ timeMs, total, baseline, delta, percent }) => [
      new Date(timeMs).toISOString().slice(11, 16),
      total / 1e6,
      baseline / 1e6,
      delta / 1e6,
      percent,
    ]),
    [
      ["05:30", 6, 0.5, 5.5, 1100],
      ["06:00", 6, 1, 5, 500],
      ["06:30", 15, 1.5, 13.5, 900],
      ["09:00", 15, 4, 11, 275],
    ],
  );
});

test("spaced historical 7d buckets end at their day boundary and close at the real reset", () => {
  const summary = summaryFromEvents(
    { preset: "recent", recentValue: "上周", calendarZone: "utc", now: "2026-11-28T12:00:00Z" },
    [
      ["2026-11-10T12:00:00Z", 10_000_000],
      ["2026-11-16T12:00:00Z", 5_000_000],
      ["2026-11-20T12:00:00Z", 9_000_000],
    ],
    [
      quotaObservation("2026-11-09T09:00:00Z", "2026-11-15T13:00:00Z", 10080),
      quotaObservation("2026-11-16T09:00:00Z", "2026-11-21T14:00:00Z", 10080),
      quotaObservation("2026-11-23T09:00:00Z", "2026-11-28T11:00:00Z", 10080),
    ],
  );
  const model = buildOverviewTrend(summary, null, "en-US");
  assert.equal(model.status, "ready");
  assert.equal(model.currentLabel, "Previous 7d window");
  assert.equal(model.title, "Previous 7d window usage");
  assert.equal(buildOverviewTrend(summary, null, "zh-CN").title, "上一个 7d用量");
  assert.deepEqual(
    model.points.map(({ timeMs, total }) => [new Date(timeMs).toISOString().slice(5, 16), total]),
    [
      ["11-17T00:00", 5_000_000],
      ["11-20T00:00", 5_000_000],
      ["11-21T00:00", 14_000_000],
      ["11-23T09:00", 14_000_000],
    ],
  );
  assert.equal(model.points[0].baseline, 892_857);
  assert.equal(model.points.at(-1).baseline, 10_000_000);
});

test("an observed zero quota comparison and a populated zero-token window stay readable", () => {
  const active = { ...history5h, preset: "quota_5h" };
  const usage = [["2026-09-25T09:10:00Z", 54]];
  const observed = buildOverviewTrend(summaryFromEvents(active, usage, hourlyObservations), null, "en-US");
  assert.equal(observed.comparable, true);
  assert.equal(observed.title, "Current 5h window usage");
  assert.equal(observed.ticks.at(-1).label, "14:00");
  assert.equal(observed.baselineEnd, 0);
  assert.equal(observed.points.at(-1).delta, 54);
  assert.equal(observed.points.at(-1).percent, null);
  const unobserved = buildOverviewTrend(summaryFromEvents(active, usage, hourlyObservations.slice(-1)), null, "en-US");
  assert.equal(unobserved.comparable, false);

  const zeroUsage = summaryFromEvents(history5h, [["2026-09-25T06:10:00Z", 0]], hourlyObservations);
  assert.equal(zeroUsage.eventCount, 1);
  assert.deepEqual(zeroUsage.timeline, []);
  const zeroModel = buildOverviewTrend(zeroUsage, null, "en-US");
  assert.equal(zeroModel.status, "ready");
  assert.equal(zeroModel.hasCoveredStart, true);
  assert.equal(zeroModel.points.at(-1).total, 0);
  assert.equal(zeroModel.points.at(-1).timeMs, Date.parse("2026-09-25T09:00:00Z"));
});

test("timeline errors, true empty data, and inconsistent timeline totals stay distinct", () => {
  const range = {
    preset: "today",
    start: "2026-11-29T16:00:00.000Z",
    end: "2026-11-30T15:59:59.999Z",
    asOf: "2026-11-30T03:38:00.000Z",
    bucket: "hour",
    calendarZone: "local",
    timeZone: "Asia/Shanghai",
  };
  const empty = buildOverviewTrend(
    { range, totals: { total: 0 }, eventCount: 0, timeline: [], comparison: comparison() },
    SHANGHAI,
    "zh-CN",
  );
  assert.equal(empty.status, "empty");

  const unavailable = buildOverviewTrend(
    {
      range,
      totals: { total: 79_710_000 },
      eventCount: 1,
      timeline: [],
      timelineError: "too many slots",
      comparison: comparison(),
    },
    SHANGHAI,
    "zh-CN",
  );
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.metrics.total, 79_710_000);
  assert.equal(buildOverviewTrend({ range, timelineError: true }, SHANGHAI, "zh-CN").metrics.total, null);

  const inconsistent = buildOverviewTrend(
    {
      range,
      totals: { total: 10 },
      eventCount: 1,
      timeline: [row("2026-11-30 11:00", 8)],
      comparison: comparison(),
    },
    SHANGHAI,
    "zh-CN",
  );
  assert.equal(inconsistent.status, "unavailable");
  assert.equal(inconsistent.metrics.total, 10);
});

function fixtureTrendSummary(today = TREND_TOTAL) {
  const todayDate = TREND_AS_OF.slice(0, 10);
  const events = TREND_EVENTS.flatMap((event) => {
    if (!event.timestamp.startsWith(todayDate)) return [event];
    return today === null ? [] : [{ ...event, total: today }];
  });
  const summary = summaryFromEvents(
    { preset: "today", bucket: "hour", calendarZone: "utc", now: TREND_AS_OF },
    events.map(({ timestamp, total }) => [timestamp, total]),
  );
  return { ...summary, trendHistory: TREND_HISTORY };
}

test("the two detail baselines share the fixture distribution and axes", () => {
  const compact = buildOverviewTrend(fixtureTrendSummary(), null, "en-US");
  const yesterday = selectOverviewTrendBaseline({ ...compact }, "yesterday");
  const sevenDay = selectOverviewTrendBaseline(yesterday, "sevenDay");
  const expected = [
    [yesterday, "yesterday", 679_780_000, 339_890_000, 138_980_000, 40.89],
    [sevenDay, "sevenDay", 752_840_000, 376_420_000, 102_450_000, 27.22],
  ];

  for (const [model, mode, baselineEnd, baseline, delta, percent] of expected) {
    const { detail, points, startMs, endMs } = model;
    const { historyReference } = detail;
    assert.deepEqual(detail.baselineAvailability, { yesterday: true, sevenDay: true });
    assert.equal(detail.selectedBaseline, mode);
    assert.equal(detail.scaleMaximum, 752_840_000);
    assert.equal(model.baselineEnd, baselineEnd);
    assert.equal(model.averagePercentChange, percent);
    assert.deepEqual(detail.delta, {
      averageLabel: model.averageLabel,
      compareLabel: model.compareLabel,
      baseline,
      delta,
      percent,
    });
    assert.equal(historyReference.currentValue, TREND_TOTAL);
    assert.equal(historyReference.baselineValue, baseline);
    assert.equal(historyReference.higherCount, 27);
    assert.equal(historyReference.sampleCount, 30);
    assert.equal(historyReference.percentile, 90);
    assert.equal(historyReference.axisMax, 700_000_000);
    assert.deepEqual(
      historyReference.bins,
      [1, 4, 7, 10, 6, 1, 1].map((count, index) => ({
        start: index * 100_000_000,
        end: (index + 1) * 100_000_000,
        count,
      })),
    );
    assert.equal(model.detailTicks.at(-1).label, "24:00");
    assert.equal(points.at(-1).timeMs, Date.parse(TREND_AS_OF) + 1);
    assert.deepEqual(
      points.map(({ timeMs, total, label }) => ({ timeMs, total, label })),
      compact.points.map(({ timeMs, total, label }) => ({ timeMs, total, label })),
    );
    for (const point of points) {
      assert.equal(point.baseline, Math.round(baselineEnd * ((point.timeMs - startMs) / (endMs - startMs))));
      assert.equal(point.delta, point.total - point.baseline);
      assert.equal(point.percent, point.baseline ? Math.round((point.delta / point.baseline) * 10_000) / 100 : null);
    }
  }

  assert.equal(compact.detail.selectedBaseline, "yesterday");
  assert.equal(compact.points.at(-1).baseline, 339_890_000);
  assert.equal(yesterday.endMs, sevenDay.endMs);
  assert.deepEqual(yesterday.detailTicks, sevenDay.detailTicks);
  assert.strictEqual(yesterday.detail.historyReference.bins, sevenDay.detail.historyReference.bins);
  assert.deepEqual(selectOverviewTrendBaseline(sevenDay, "yesterday").points, yesterday.points);
});

test("confirmed missing evidence suppresses dialog baselines while keeping the compact yesterday reading", () => {
  const summary = fixtureTrendSummary();
  const days = TREND_HISTORY.days.map((day, index, all) =>
    index === all.length - 1 ? { ...day, atCutoff: null, dayTotal: null, evidence: "incomplete" } : day,
  );
  const compact = buildOverviewTrend({ ...summary, trendHistory: { ...TREND_HISTORY, days } }, null, "en-US");
  const detail = selectOverviewTrendBaseline(compact, "yesterday");

  assert.equal(compact.compactComparable, true);
  assert.equal(compact.points.at(-1).baseline, 339_890_000);
  assert.deepEqual(detail.detail.baselineAvailability, { yesterday: false, sevenDay: false });
  assert.equal(detail.comparable, false);
  assert.equal(detail.endMs, detail.cutoffMs);
  assert.equal(detail.baselineEnd, null);
  assert.equal(detail.points.at(-1).delta, null);
  assert.equal(detail.detail.historyReference.baselineValue, null);
  assert.equal(detail.detail.historyReference.sampleCount, 29);
});

test("the seven-day baseline requires each recent date while the eligible yesterday and other samples remain", () => {
  const summary = fixtureTrendSummary();
  const built = buildOverviewTrend(
    {
      ...summary,
      trendHistory: { ...TREND_HISTORY, days: TREND_HISTORY.days.filter((_, index) => index !== 23) },
    },
    null,
    "en-US",
  );
  const selected = selectOverviewTrendBaseline(built, "sevenDay");
  assert.deepEqual(selected.detail.baselineAvailability, { yesterday: true, sevenDay: false });
  assert.equal(selected.detail.selectedBaseline, "sevenDay");
  assert.equal(selected.detail.historyReference.sampleCount, 29);
  assert.equal(selected.detail.historyReference.baselineValue, null);
  assert.equal(selected.baselineEnd, null);
  assert.equal(selected.endMs, built.endMs);
  assert.equal(selected.detailTicks.at(-1).label, "24:00");

  const days = TREND_HISTORY.days.map((day, index) => (index === 23 ? { ...day, atCutoff: null } : day));
  const onlyCutoffMissing = selectOverviewTrendBaseline(
    buildOverviewTrend(
      {
        ...summary,
        trendHistory: { ...TREND_HISTORY, days },
      },
      null,
      "en-US",
    ),
    "sevenDay",
  );
  assert.equal(onlyCutoffMissing.detail.historyReference.sampleCount, 29);
  assert.equal(onlyCutoffMissing.detail.historyReference.baselineValue, 376_420_000);
});

test("plain summaries and mismatched history fall back to original yesterday evidence", () => {
  const summary = fixtureTrendSummary();
  const histories = [
    undefined,
    { ...TREND_HISTORY, asOf: "2026-12-03T12:00:00.000Z" },
    { ...TREND_HISTORY, timeZone: "Asia/Shanghai" },
    { ...TREND_HISTORY, days: [...TREND_HISTORY.days, { ...TREND_HISTORY.days[0], day: "2026-12-03" }] },
  ];
  for (const trendHistory of histories) {
    const model = selectOverviewTrendBaseline(
      buildOverviewTrend({ ...summary, trendHistory }, null, "en-US"),
      "yesterday",
    );
    assert.equal(model.detail.historyReference, null);
    assert.deepEqual(model.detail.baselineAvailability, { yesterday: true, sevenDay: false });
    assert.equal(model.points.at(-1).baseline, 339_890_000);
  }

  const confirmedEmpty = buildOverviewTrend(
    {
      ...summary,
      trendHistory: { ...TREND_HISTORY, days: [] },
    },
    null,
    "en-US",
  );
  assert.equal(confirmedEmpty.detail.historyReference, null);
  assert.deepEqual(confirmedEmpty.detail.baselineAvailability, { yesterday: false, sevenDay: false });
  assert.equal(selectOverviewTrendBaseline(confirmedEmpty, "yesterday").points.at(-1).baseline, null);
});

test("a runtime history state without scope confirmation keeps only the ordinary yesterday evidence", () => {
  const model = buildOverviewTrend(fixtureTrendSummary(), null, "en-US");
  for (const trendHistoryStatus of ["idle", "loading", "error"]) {
    const selected = selectOverviewTrendBaseline({ ...model, trendHistoryStatus }, "yesterday");
    assert.deepEqual(selected.detail.baselineAvailability, { yesterday: true, sevenDay: false });
    assert.equal(selected.detail.historyReference, null);
    assert.equal(selected.points.at(-1).baseline, 339_890_000);
  }
  const ready = selectOverviewTrendBaseline({ ...model, trendHistoryStatus: "ready" }, "sevenDay");
  assert.equal(ready.detail.historyReference.baselineValue, 376_420_000);
});

test("observed zero today remains readable and only admissible day evidence contributes", () => {
  const summary = fixtureTrendSummary(0);
  const days = TREND_HISTORY.days.map((day, index) => {
    const evidence = ["unknown", "incomplete", "observed"][index] ?? "complete";
    return { ...day, atCutoff: evidence === "incomplete" ? 1 : 0, dayTotal: index < 3 ? 10 : 0, evidence };
  });
  const compact = buildOverviewTrend(
    { ...summary, timeline: [], trendHistory: { ...TREND_HISTORY, days } },
    null,
    "en-US",
  );
  const zero = selectOverviewTrendBaseline(compact, "yesterday");
  const { historyReference } = zero.detail;
  assert.equal(zero.status, "ready");
  assert.equal(zero.hasCoveredStart, true);
  assert.equal(zero.points.at(-1).total, 0);
  assert.equal(zero.points.at(-1).baseline, 0);
  assert.equal(zero.points.at(-1).delta, 0);
  assert.equal(zero.points.at(-1).percent, null);
  assert.equal(zero.baselineEnd, 0);
  assert.equal(historyReference.higherCount, 0);
  assert.equal(historyReference.sampleCount, 28);
  assert.equal(historyReference.percentile, 0);
  assert.ok(historyReference.axisMax > 0);
  assert.equal(historyReference.bins[0].count, 28);

  const empty = buildOverviewTrend(fixtureTrendSummary(null), null, "en-US");
  assert.equal(empty.status, "empty");
  assert.equal(empty.detail.historyReference, null);
  assert.equal(empty.points.length, 0);
});

test("histogram boundary and outlier samples keep their exact rank and bin", () => {
  const summary = fixtureTrendSummary(100);
  const samples = [0, 100, 100, 800];
  const days = TREND_HISTORY.days.slice(-4).map((day, index) => ({
    ...day,
    atCutoff: samples[index],
    dayTotal: samples[index],
    evidence: "complete",
  }));
  const model = buildOverviewTrend({ ...summary, trendHistory: { ...TREND_HISTORY, days } }, null, "en-US");
  const { historyReference } = model.detail;
  assert.equal(historyReference.axisMax, 800);
  assert.equal(historyReference.percentile, 25);
  assert.deepEqual(
    historyReference.bins.map(({ count }) => count),
    [1, 2, 0, 0, 0, 0, 0, 1],
  );
});

test("a single sample keeps its denominator and a histogram axis that includes both baseline markers", () => {
  const days = TREND_HISTORY.days.slice(-7).map((day, index) => ({
    ...day,
    atCutoff: index === 0 ? 80 : null,
    dayTotal: index === 6 ? 600 : 16_000,
  }));
  const compact = buildOverviewTrend(
    { ...fixtureTrendSummary(100), trendHistory: { ...TREND_HISTORY, days } },
    null,
    "en-US",
  );
  const yesterday = selectOverviewTrendBaseline(compact, "yesterday").detail.historyReference;
  const sevenDay = selectOverviewTrendBaseline(compact, "sevenDay").detail.historyReference;
  assert.equal(yesterday.baselineValue, 300);
  assert.equal(sevenDay.baselineValue, 6_900);
  assert.equal(yesterday.axisMax, 7_000);
  assert.equal(sevenDay.axisMax, yesterday.axisMax);
  assert.equal(yesterday.sampleCount, 1);
  assert.equal(yesterday.percentile, 100);
});

test("today uses its 23-hour day with one final rounding for the seven-day mean", () => {
  const asOf = "2026-03-08T16:29:59.999Z";
  const yesterdayRange = { start: "2026-03-07T05:00:00.000Z", end: "2026-03-08T04:59:59.999Z" };
  const dayTotals = [8, 7, 7, 7, 7, 7, 5];
  const summary = {
    range: {
      preset: "today",
      start: "2026-03-08T05:00:00.000Z",
      end: "2026-03-09T03:59:59.999Z",
      asOf,
      bucket: "hour",
      calendarZone: "local",
      timeZone: "America/New_York",
    },
    totals: { total: 10 },
    eventCount: 1,
    timeline: [row("2026-03-08 03:00", 10)],
    comparison: comparison({
      previousRange: yesterdayRange,
      previousTotals: { total: 5 },
      previousEventCount: 1,
      averageBaselineTotal: 2,
      averageDelta: 8,
      averagePercentChange: 400,
    }),
    trendHistory: {
      asOf,
      timeZone: "America/New_York",
      days: dayTotals.map((dayTotal, index) => ({
        day: `2026-03-0${index + 1}`,
        atCutoff: null,
        dayTotal,
        evidence: "observed",
      })),
    },
  };

  const compact = buildOverviewTrend(summary, NEW_YORK, "en-US");
  const sevenDay = selectOverviewTrendBaseline(compact, "sevenDay");
  assert.equal(sevenDay.endMs - sevenDay.startMs, 23 * 60 * 60 * 1000);
  assert.equal(sevenDay.cutoffMs - sevenDay.startMs, (sevenDay.endMs - sevenDay.startMs) / 2);
  assert.equal(compact.baselineEnd, 5);
  assert.equal(compact.points.at(-1).baseline, 3);
  assert.equal(compact.points.at(-1).percent, 233.33);
  assert.equal(sevenDay.baselineEnd, 7);
  assert.equal(sevenDay.points.at(-1).baseline, 3);
  assert.equal(sevenDay.detail.historyReference, null);
  assert.equal(sevenDay.detail.delta.delta, 7);
});
