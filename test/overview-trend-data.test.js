import assert from "node:assert/strict";
import test from "node:test";

import { buildOverviewTrend } from "../public/overview-trend-data.js";
import { summarizeUsage } from "../src/usage-core.js";

const SHANGHAI = { calendarContext: { timeZone: "Asia/Shanghai" } };
const NEW_YORK = { calendarContext: { timeZone: "America/New_York" } };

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

test("today's right tick displays the last minute without changing the plot boundary", () => {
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
    ["12:00", "23:59"],
  );
  assert.equal(model.ticks.at(-1).timeMs, Date.parse("2026-12-01T00:00:00Z"));
  assert.equal(model.detailTicks.at(-1).label, "23:59");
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
