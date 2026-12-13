import assert from "node:assert/strict";
import test from "node:test";
import { barAt, createInspection, elapsedRows, intervalLabel, seriesReading } from "../public/waifu-inspection.js";

const slot = (key, total) => ({ key, total: { total } });
const today = {
  preset: "today",
  bucket: "hour",
  calendarZone: "utc",
  start: "2026-12-13T00:00:00Z",
  end: "2026-12-13T23:59:59Z",
  asOf: "2026-12-13T03:40:00Z",
};
const hours = [7, 0, 9, 0, 0, 0].map((total, i) => slot(`2026-12-13 0${i}:00`, total));

test("Elapsed rows retain quiet gaps, the current bucket, and nonzero late arrivals", () => {
  assert.deepEqual(elapsedRows(hours, today), hours.slice(0, 4));
  assert.deepEqual(elapsedRows([...hours.slice(0, 5), slot(hours[5].key, 8)], today).length, 6);
  const dates = [11, 12, 13, 14].map((d) => slot(`2026-12-${d}`, 0));
  assert.deepEqual(elapsedRows(dates, { ...today, bucket: "day", preset: "week" }), dates.slice(0, 3));
  for (const preset of ["all", "recent", "quota_5h", "quota_week", "custom"])
    assert.equal(elapsedRows(hours, { ...today, preset }), hours);
});

test("Selection survives same-query refresh, and resets on changed scope, sources or time zone", () => {
  const view = createInspection();
  const sync = (changes = {}, sources = ["b", "a"]) =>
    view.sync({ range: { ...today, ...changes }, timeline: hours }, sources);
  sync();
  Object.assign(view, { slot: hours[2].key, series: "m", preview: "other", hovered: hours[0].key });
  const result = sync({ end: "2026-12-13T03:45:00Z" }, ["a", "b"]);
  assert.equal(result.slot, hours[2]);
  assert.equal(view.series, "m");
  assert.equal(view.preview, null);
  assert.equal(view.hovered, null);
  for (const [range, sources] of [
    [{}, ["a"]],
    [{ timeZone: "Asia/Shanghai" }],
    [{ preset: "custom" }],
    [{ preset: "custom", end: "2026-12-13T03:15:00Z" }],
  ]) {
    Object.assign(view, { slot: hours[2].key, series: "m" });
    assert.equal(sync(range, sources).slot, null);
    assert.equal(view.series, null);
  }
  assert.deepEqual(view.sync(null), { rows: [], slot: null });
});

test("One active interval becomes a mix unless the range has a quota clock", () => {
  const view = createInspection();
  const timeline = hours.slice(0, 2);
  assert.deepEqual(view.sync({ timeline, range: today }, []).rows, [hours[0]]);
  assert.ok(view.composition);
  const range = { ...today, preset: "quota_5h", quotaWindow: {} };
  assert.equal(view.sync({ timeline, range }, []).rows, timeline);
  assert.equal(view.composition, false);
  assert.equal(intervalLabel(hours[0], today, true), "00:00–01:00");
  assert.equal(
    intervalLabel(
      { slotStartMs: Date.parse("2026-12-13T23:45Z"), slotEndExclusiveMs: Date.parse("2026-12-14T00:15Z") },
      range,
    ),
    "12-13 23:45–12-14 00:15",
  );
});

test("Locked readout combines currencies by model and distinguishes free, unpriced and absent usage", () => {
  const row = {
    total: { total: 60 },
    channels: [{ name: "A", total: { total: 50 } }],
    models: ["a", "b", "c"].map((name) => ({ name, total: { total: 20 } })),
    costByModel: {
      "a\0USD": { model: "a", totalUsd: 2, pricedTokens: 9, unpricedTokens: 1 },
      "a\0CNY": { model: "a", totalUsd: 7, currency: "CNY", pricedTokens: 10 },
      b: { totalUsd: 0, pricedTokens: 0, unpricedTokens: 20 },
      c: { totalUsd: 0, pricedTokens: 20 },
      d: { totalUsd: 1, pricedTokens: 5 },
    },
  };
  const read = (name) =>
    seriesReading(row, "cost", name, (amount, currency) => (currency === "CNY" ? amount / 7 : amount));
  assert.deepEqual(read("a"), { name: "a", tokens: 20, value: 3, total: 4, priced: 19, unpriced: 1 });
  assert.equal(read("b").value, null);
  assert.equal(read("c").value, 0);
  assert.equal(read("other").value, 0);
  assert.equal(seriesReading(row, "channel", "A").value, 50);
  assert.equal(seriesReading(row, "model", "a").total, 60);
});

test("Hit testing uses the chart origin and excludes the axes", () => {
  const bars = [{ x: 10, y: 4, width: 30, height: 60 }];
  const chart = { getBoundingClientRect: () => ({ left: 150, top: 200 }) };
  assert.equal(barAt(bars, chart, { clientX: 170, clientY: 221 }), bars[0]);
  assert.equal(barAt(bars, chart, { clientX: 170, clientY: 270 }), null);
});
