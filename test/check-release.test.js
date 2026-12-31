import assert from "node:assert/strict";
import test from "node:test";
import { assertEditionPayload, commonUsageContract } from "../scripts/release-contracts.mjs";

function payload() {
  const total = { total: 120, input: 100, cached: 40, output: 20, reasoning: 5 };
  const group = { key: "source", name: "source", count: 1, sessions: 1, total };
  return {
    usageVersion: "real-publication-1",
    summary: {
      range: { asOf: "clock", start: "start", end: "end" },
      totals: total,
      details: { cacheRateInput: 100, cacheRateCached: 40 },
      cacheHitRate: 0.4,
      comparison: {},
      eventCount: 1,
      sessionCount: 1,
      homeCount: 1,
      timeline: [{ ...group, models: [group], channels: [group] }],
      channels: [group],
      models: [group],
      homes: [],
      projects: [],
      repositories: [],
      timelineError: null,
    },
    periodComparison: { asOf: "clock", periods: [], totals: { all: total }, models: [], repositories: [] },
    metadata: {
      generatedAt: "clock",
      eventCount: 1,
      sessionCount: 1,
      homeCount: 1,
      homes: [],
      warnings: [],
      calendarContext: { timeZone: "Asia/Shanghai" },
      imports: [],
    },
    quota: { asOf: "clock", windows: {} },
  };
}

test("the usage digest covers metrics, timeline, periods and metadata independently of pricing", () => {
  const base = payload(),
    waifu = structuredClone(base);
  waifu.pricingCatalog = {};
  waifu.achievementShareReceipt = null;
  Object.assign(waifu.summary, { costEstimate: { pricedTokens: 120 }, records: {}, rangeMetrics: {} });
  waifu.summary.timeline[0].pricedTokens = 120;
  waifu.metadata.activeHarnessModels = {};
  waifu.periodComparison.asOf = "later";
  assertEditionPayload(waifu);
  assert.deepEqual(commonUsageContract(base), commonUsageContract(waifu));
  for (const mutate of [
    (p) => {
      p.summary.totals.input++;
    },
    (p) => {
      p.summary.cacheHitRate = 0.5;
    },
    (p) => {
      p.summary.timeline[0].sessions++;
    },
    (p) => {
      p.periodComparison.models.push({ key: "other" });
    },
    (p) => {
      p.metadata.eventCount++;
    },
  ]) {
    const changed = structuredClone(waifu);
    mutate(changed);
    assert.notDeepEqual(commonUsageContract(base), commonUsageContract(changed));
  }
});

test("release boundaries reject missing usage fields or absent Waifu calculations", () => {
  const p = payload();
  delete p.metadata.imports;
  assert.throws(() => commonUsageContract(p), /Missing common contract field: imports/);
  assert.throws(() => assertEditionPayload(payload()), /pricingCatalog/);
  const unversioned = payload();
  unversioned.usageVersion = "";
  assert.throws(() => assertEditionPayload(unversioned), /usageVersion/);
});
