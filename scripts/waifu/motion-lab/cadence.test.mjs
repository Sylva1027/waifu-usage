import test from "node:test";
import assert from "node:assert/strict";
import { Hz, period, duration, shift, forecast, withinFrame, frameId } from "./web/cadence.mjs";
import { pair } from "./web/motion.mjs";
import { airPath, pivot, springPath, anticipateTilt } from "./web/suspended.mjs";
import { atTime } from "./web/sets.mjs";

test("source phase survives an hour of mixed authored tempos", () => {
  assert.equal(Hz, 30);
  assert.throws(() => duration(1.3, 24));
  for (const rate of [1, 0.85, "pattern"]) {
    let phase = 0,
      source = 0,
      time = 0,
      slow = 0;
    for (let i = 0; i < 108000; i++) {
      const stretch = rate === "pattern" ? (source % 123 < 11 ? 0.85 : 1) : rate;
      const d = duration(stretch);
      assert(phase >= 0 && phase < d);
      assert(Math.abs(time + phase - i * period) < 0.00005);
      const step = shift(phase, d);
      phase = step.phase;
      if (step.advance) {
        source++;
        time += d;
        if (stretch < 1) slow++;
      }
    }
    if (rate === 1) assert.equal(source, 86400);
    else if (rate === 0.85) assert.equal(source, 73440);
    else assert(slow > 0 && source > 73440 && source < 86400);
  }
});
test("ideal vsync at different refresh rates selects the same 30 Hz poses", () => {
  const n = 3600;
  for (const hz of [60, 75, 90, 120, 144, 165, 240, 320]) {
    let k = -1;
    for (let i = 0; i < hz * n; i++) {
      const t = i / hz,
        next = Math.floor(t * Hz + 1e-7);
      if (next === k) continue;
      assert.equal(next, k + 1);
      assert(t - next / Hz < 1 / hz + 1e-9);
      k = next;
      const point = atTime(t, 30, 1, n * 24);
      assert(Math.abs(point.b + point.u - 1 - Math.min((24 * k) / 30, n * 24 - 1)) < 1e-7);
    }
    assert.equal(k + 1, 108000);
  }
});
test("lookahead crosses decisions without interpolating unrelated actions", () => {
  const plan = (a, count, rate) => ({ a, list: Array(count).fill(1), clock: Array(count).fill({ rate }) });
  const a = plan("a", 3, 1),
    b = plan("b", 2, 0.85);
  const items = forecast(
    a,
    1,
    0,
    24,
    (p, j) => ({ a: p.a, b: j }),
    () => b,
  );
  assert.deepEqual(items.map(frameId), [
    "a.1",
    "a.1~800000>a.2",
    "a.2~600000>a.3",
    "a.3",
    "b.1~170000>b.2",
    "b.1~850000>b.2",
    "b.2",
  ]);
  const db = {
    segments: { x: { first: 1, take: "x" }, y: { first: 1, take: "y" } },
    clips: {
      c: [
        ["x", 1],
        ["x", 2],
        ["x", 3],
        ["y", 0],
      ],
    },
    cuts: { x: [2] },
  };
  const point = (b, next) => pair(db, { a: "c", b, u: 0.4, next: { a: "c", b: next } });
  assert.equal(point(1, 2).held, true);
  assert.equal(point(3, 4).held, true);
  assert.equal(point(2, 3).u, 0.4);
  assert.equal(point(3, 2).u, 0.4);
  assert.equal(point(1, 3).u, 0);
});
test("walk wrap, climbing loop and head pivots retain their anchors", () => {
  const path = {
    s: { 23: { advance: 99, head: [0, 1] }, 2: { advance: 1, head: [4, 5] } },
    route: { 191: { lift: 286 }, 172: { lift: 2 } },
  };
  const s = { tag: "s", i: 23, part: "walk", dir: 1, total: 33, prior: 0 };
  const w = withinFrame(s, { ...s, i: 2, prior: 100 }, 0.5, path);
  assert.equal(w.pose.advance, 100);
  assert.deepEqual(w.pose.head, [2, 3]);
  assert.equal(w.s.i, 23);
  const c = { tag: "route", part: "climb", i: 191, j: 4 };
  assert.equal(withinFrame(c, { ...c, i: 172, j: 5 }, 0.5, path).pose.lift, 288);
  assert.equal(withinFrame(c, { ...c, part: "land", i: 172, j: 5 }, 0.5, path).pose.lift, 286);
  const [a] = airPath({ mode: "hold", tilt: 1 }, period, "lift", 12);
  assert.equal(a.u, 0.8);
  assert.deepEqual(pivot({ lift: [null, { head: [10, 10] }, { head: [15, 0] }] }, a), [14, 2]);
  for (let i = 0; i < 500; i++) {
    const [p] = airPath({ mode: "fuss", age: i * period, bounds: [30, 62, 101] }, 0, null, 0);
    assert(p.b >= 30 && p.b <= 101);
    if (p.next) assert(p.next.b === (p.b < 101 ? p.b + 1 : 62));
  }
});
test("reversing a grab primes valid neighbours without moving the requested pose", () => {
  for (const n of [0, 13, 17])
    for (let k = 0; k < 32; k++)
      for (let j = -200; j <= 200; j++) {
        const r = { mode: "hold", tilt: j / 40 };
        const base = airPath(r, k * period, n ? "lift" : null, n);
        const warm = airPath(r, k * period, n ? "lift" : null, n, true);
        assert.equal(frameId(base[0]), frameId(warm[0]));
        for (const x of warm) {
          assert(x.b >= 1 && x.b <= (x.a === "lift" ? n : 11));
          if (x.next) {
            assert(x.next.b <= (x.a === "lift" ? n : 11));
            assert(x.next.b === x.b + 1 && x.u >= 0 && x.u < 1);
          }
        }
      }
});
test("optional drag pose controller samples the spring at exactly 30 Hz without delaying a mood cut", () => {
  for (const hz of [60, 75, 90, 120, 144, 165, 240])
    for (const length of [0, 13]) {
      const s = {},
        ids = new Map();
      for (let i = 0; i < hz * 3; i++) {
        const elapsed = (1000 * i) / hz;
        const tick = Math.floor(elapsed / period + 1e-6);
        const tag = length ? "lift" : null;
        const r = { mode: "hold", tilt: 5 * Math.sin(0.018 * elapsed), velocity: 60 * Math.cos(0.018 * elapsed) };
        const list = springPath(s, r, elapsed, tag, length);
        assert(list.length >= 1 && list.length <= 5);
        assert.equal(new Set(list.map(frameId)).size, list.length);
        const key = frameId(list[0]);
        if (!ids.has(tick)) ids.set(tick, frameId(airPath(r, elapsed, tag, length)[0]));
        assert.equal(ids.get(tick), key);
        for (const p of list) {
          assert(p.b >= 1 && p.b <= (p.a === "lift" ? length : 11));
          if (p.next) assert.equal(p.next.b, p.b + 1);
        }
      }
      assert.equal(ids.size, 90);
      const reaction = { mode: "cling", age: 0, bounds: [61, 70, 80] };
      assert.deepEqual(springPath(s, reaction, 2999, null, 0), airPath(reaction, 2999, null, 0));
    }
  assert.equal(anticipateTilt(0, 0, 0.033), 0);
  assert(anticipateTilt(5, 0, 0.033) < 5);
  assert(anticipateTilt(5, 60, 0.033) <= 5);
});
test("short and deep landings retain contact time across the exit.44 → .57 cut", () => {
  for (const deep of [false, true]) {
    const ids = Array.from({ length: 82 }, (_, i) => i + 1).filter((n) => deep || n <= 44 || n >= 57);
    const path = { exit: Object.fromEntries(ids.map((i) => [i, { head: [i, i] }])) };
    const list = ids.map((i) => ({ part: "exit", tag: "exit", i }));
    const plan = { list, clock: list.map(() => ({ rate: 1 })) };
    const frames = forecast(plan, 28, 0, 24, (p, j) => ({ a: "exit", b: p.list[j - 1].i }), null, deep ? 46 : 31);
    for (const [tick, f] of frames.entries()) {
      const i = ids.indexOf(f.b),
        u = f.u || 0;
      assert(Math.abs(i + 1 + u - (28 + tick * 0.8)) < 1e-6);
      const q = withinFrame(list[i], list[i + 1], u, path);
      if (!deep && f.b === 44) assert.equal(q.pose.head[0], 44);
      else assert(Math.abs(q.pose.head[0] - f.b - u) < 1e-6);
    }
    assert.equal(frames.at(-1).b, 64);
    assert.equal(frames.at(-1).u || 0, 0);
  }
});
test("optional bounded recovery repays four gaps without skipping or running a burst", async () => {
  const { pace, gapFixture } = await import("./web/pace.mjs");
  for (const hz of [60, 75, 90, 120, 144, 165, 240]) {
    const gap = gapFixture(),
      c = pace();
    let due = period,
      n = 0,
      last = 0,
      stalls = 0;
    for (let i = 0; i <= hz * 40; i++) {
      const t = (1000 * i) / hz;
      if (t + 1e-8 < due || gap(t)) continue;
      if (t - last > 65) stalls++;
      if (last) assert(t - last > period * 0.97 - 1000 / hz - 1e-6);
      last = t;
      const next = c.after(due + period, t);
      assert(next - due >= period * 0.97 - 1e-6);
      due = next;
      n++;
    }
    assert.equal(stalls, 4);
    assert.equal(n, 1200);
    assert.equal(c.debt, 0);
    c.after(800, 5000);
    assert(c.debt > 0 && c.debt <= 1000);
    c.reset();
    assert.equal(c.debt, 0);
  }
});
test("centred hold sampling predicts only angle, respects limits and never delays a release", () => {
  for (const speed of [-64, -20, 0, 15, 64])
    for (let j = -100; j <= 100; j++) {
      const tilt = j / 20;
      const state = {};
      const row = Object.freeze({ mode: "hold", tilt, velocity: speed });
      const [p] = springPath(state, row, 0, null, 0, true, true);
      assert.equal(p.a, "hold");
      assert(p.b >= 1 && p.b <= 11);
      if (p.next) assert.equal(p.next.b, p.b + 1);
      const predicted = anticipateTilt(tilt, speed, 1 / 60);
      assert(Math.abs(p.b + (p.u || 0) - 6 - predicted) <= 0.100001);
      const next = springPath(state, { ...row, tilt: 0 }, 20, null, 0, true, true);
      assert.equal(frameId(next[0]), frameId(p));
      const cut = { mode: "fuss", bounds: [1, 10, 37], age: 0 };
      assert.equal(springPath(state, cut, 21, null, 0, true, true)[0].a, "air");
      const [back] = springPath(state, { ...row, tilt: 0, velocity: 0 }, 22, null, 0, true, true);
      assert.equal(frameId(back), "hold.6");
    }
});
