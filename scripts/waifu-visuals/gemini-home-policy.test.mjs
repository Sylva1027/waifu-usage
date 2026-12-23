import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { timing as climb } from "./gemini-climb-cels.mjs";
import { createGeminiPolicy } from "./gemini-home-policy.mjs";
import { timing as idle } from "./gemini-idle-c-cels.mjs";
import { timing as ledge } from "./gemini-ledge-cels.mjs";
import { timing as slide } from "./gemini-slide-cels.mjs";
import { timing as swing } from "./gemini-swing-cels.mjs";
import { timing as wake } from "./gemini-wake-cels.mjs";

function roundTrip(next, theme, canUseLedge = false) {
  const takes = [];
  do {
    assert.ok(takes.length < 26, "a return to A must be possible even with a constant random source");
    takes.push(next(theme, canUseLedge));
  } while (!["climb", "wake"].includes(takes.at(-1).take));
  return takes;
}

const elapsed = (takes, end) => takes.slice(0, end).reduce((total, part) => total + part.count, 0) / 12;

test("the first night visit shows each action and varies the time of departure", () => {
  for (const [roll, leaveA, leaveC] of [
    [0, 10, 32],
    [1 - Number.EPSILON, 13, 39.5],
  ]) {
    const trip = roundTrip(createGeminiPolicy(() => roll));
    assert.deepEqual(
      trip.map((part) => part.take),
      ["swing", "rest-a", "slide", "rest-c", "idle-c", "rest-c", "climb"],
    );
    assert.equal(elapsed(trip, 2), leaveA);
    assert.equal(elapsed(trip, -1), leaveC);
  }
});

test("in light mode she lingers on A and dozes soon after landing on C", () => {
  for (const [roll, leaveA, doze] of [
    [0, 13.5, 22.75],
    [1 - Number.EPSILON, 16, 25.75],
  ]) {
    const trip = roundTrip(
      createGeminiPolicy(() => roll),
      "light",
    );
    assert.deepEqual(
      trip.slice(0, 5).map((part) => part.take),
      ["swing", "rest-a", "slide", "rest-c", "nap-c"],
    );
    assert.equal(elapsed(trip, 2), leaveA);
    assert.equal(elapsed(trip, 4), doze);
  }
});

test("every take starts on the current star and runs to the last frame before a new decision", () => {
  const durations = { swing, slide, "idle-c": idle, climb, "nap-c": { fps: 12, count: 240 } };
  const options = { A: ["rest-a", "swing", "slide"], C: ["rest-c", "idle-c", "nap-c", "climb"] };
  const gusts = new Set();
  const naps = new Set();
  for (const roll of [0, 0.25, 0.5, 1 - Number.EPSILON]) {
    const next = createGeminiPolicy(() => roll);
    roundTrip(next);
    for (const theme of ["dark", "light", "light", "dark"]) {
      const trip = roundTrip(next, theme);
      let star = "A";
      for (const { take, count } of trip) {
        assert.ok(options[star].includes(take));
        assert.ok(Number.isInteger(count) && count > 0);
        if (take.startsWith("rest-")) assert.ok(count <= 8 * 12);
        else {
          assert.equal(durations[take].fps, 12);
          assert.equal(count, durations[take].count);
        }
        if (take === "slide") star = "C";
        if (take === "climb") star = "A";
      }
      const occurrences = (name) => trip.filter(({ take }) => take === name).length;
      assert.equal(occurrences("slide"), 1);
      assert.ok(occurrences("idle-c") <= 1);
      if (theme === "light") {
        assert.equal(occurrences("swing"), 1);
        naps.add(occurrences("nap-c"));
      } else {
        assert.equal(occurrences("nap-c"), 0);
        gusts.add(occurrences("swing"));
      }
    }
  }
  assert.deepEqual(gusts, new Set([1, 2, 3]));
  assert.deepEqual(naps, new Set([1, 2, 3]));
});

test("a theme change at C reassesses the next action without restarting on A", () => {
  const next = createGeminiPolicy(() => 0.9);
  for (const take of ["swing", "rest-a", "slide", "rest-c"]) assert.equal(next("dark").take, take);
  assert.deepEqual(next("light"), { take: "nap-c", count: 240 });
  const wake = next("dark");
  assert.equal(wake.take, "rest-c");
  assert.ok(wake.count <= 18);
  assert.deepEqual(next("dark"), { take: "climb", count: 180 });
  assert.equal(next("light").take, "rest-a");
  assert.equal(next("light").take, "swing");
  assert.ok(next("dark").count <= 48);
  assert.equal(next("dark").take, "swing");
});

test("the first day visit links one C nap to the chart, then returns to A on the wake-up drawing", () => {
  for (const [roll, cycles] of [
    [0, 6],
    [1 - Number.EPSILON, 12],
  ]) {
    const next = createGeminiPolicy(() => roll);
    for (const take of ["swing", "rest-a", "slide", "rest-c", "nap-c", "rest-c"])
      assert.equal(next("light", true).take, take);
    assert.deepEqual(next("light", true), { take: "ledge", count: ledge.sleepLoop });
    for (let i = 0; i < cycles; i++)
      assert.deepEqual(next("light", true), { take: "sleep", count: ledge.count - ledge.sleepLoop });
    assert.deepEqual(next("light", true), { take: "wake", count: wake.count });
    assert.equal(next("light", true).take, "rest-a");
  }
});

test("a theme change shortens or extends the nap, and the return waits for the chain to be within reach", () => {
  const next = createGeminiPolicy(() => 0);
  const night = roundTrip(next, "dark", true);
  assert.equal(night.at(-1).take, "climb");
  for (const take of ["rest-a", "swing", "rest-a", "slide", "rest-c", "idle-c", "rest-c", "ledge", "sleep"])
    assert.equal(next("dark", true).take, take);
  assert.equal(next("light", true).take, "sleep");
  for (let i = 0; i < 12; i++) assert.equal(next("dark", false).take, "sleep");
  assert.equal(next("dark", true).take, "wake");
  assert.equal(next("dark", true).take, "rest-a");

  const day = createGeminiPolicy(() => 0.99);
  for (const take of ["swing", "rest-a", "slide", "rest-c", "nap-c", "rest-c", "ledge", "sleep"])
    assert.equal(day("light", true).take, take);
  assert.equal(day("dark", true).take, "wake");
});

function seededRandom() {
  let seed = 42;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test("daytime favours a long sleep on the chart, with occasional short night visits", () => {
  for (const [theme, chance, min, max] of [
    ["light", 0.7, 6, 12],
    ["dark", 0.1, 1, 3],
  ]) {
    const next = createGeminiPolicy(seededRandom());
    roundTrip(next, theme, true);
    let visits = 0;
    for (let i = 0; i < 1000; i++) {
      const trip = roundTrip(next, theme, true).map((part) => part.take);
      const index = trip.indexOf("ledge");
      if (index < 0) {
        assert.equal(trip.at(-1), "climb");
        continue;
      }
      visits++;
      assert.equal(trip[index - 1], "rest-c");
      const loops = trip.slice(index + 1, -1);
      assert.ok(loops.length >= min && loops.length <= max && loops.every((take) => take === "sleep"));
      assert.equal(trip.at(-1), "wake");
    }
    assert.ok(Math.abs(visits / 1000 - chance) < 0.05);
  }
});

test("the standalone page policy spends more time sleeping in light mode than travelling", () => {
  const embedded = runInNewContext(`(${createGeminiPolicy.toString()})`);
  function sample(theme) {
    const next = embedded(seededRandom());
    const stats = { total: 0, travel: 0, sleep: 0 };
    for (let i = 0; i < 1000; i++) {
      for (const { take, count } of roundTrip(next, theme)) {
        stats.total += count;
        if (take === "nap-c") stats.sleep += count;
        if (take === "slide" || take === "climb") stats.travel += count;
      }
    }
    return stats;
  }
  const night = sample("dark");
  const day = sample("light");
  assert.equal(night.sleep, 0);
  assert.ok(day.sleep > day.travel);
  assert.ok(day.total > night.total);
});

test("direct previews only choose the opening perch and cannot put her on an unreachable rim", () => {
  const lower = createGeminiPolicy(() => 0.5, "c");
  assert.deepEqual(
    roundTrip(lower, "dark", true).map((p) => p.take),
    ["rest-c", "idle-c", "rest-c", "climb"],
  );
  assert.equal(lower("dark", true).take, "rest-a");
  assert.equal(lower("dark", true).take, "swing");
  const asleep = createGeminiPolicy(() => 0, "sleep");
  const takes = roundTrip(asleep, "light", true);
  assert.equal(takes.length, 7);
  assert(takes.slice(0, -1).every((p) => p.take === "sleep"));
  assert.equal(takes.at(-1).take, "wake");
  assert.equal(asleep("light", true).take, "rest-a");
  assert.equal(createGeminiPolicy(() => 0, "sleep")("light", false).take, "swing");
  assert.equal(createGeminiPolicy(() => 0, "other")("light", true).take, "swing");
});
