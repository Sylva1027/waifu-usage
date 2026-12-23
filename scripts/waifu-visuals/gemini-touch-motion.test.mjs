import test from "node:test";
import assert from "node:assert/strict";
import { approach, balance, pendulum, petTrack, siteFor, tailFrames } from "./gemini-touch-motion.mjs";
import { timing as idle } from "./gemini-idle-c-cels.mjs";
import { upper, lower, sleeping } from "./gemini-touch-art.mjs";
import { timing as swing } from "./gemini-swing-cels.mjs";

const options = { left: 32, right: 32, scale: 1 };
const at = (time, x = 0) => ({ time, x });
function sweep(dx, wait, scale = 1) {
  const swing = pendulum({ ...options, scale });
  swing.press(at(0), 1);
  swing.move(at(40, dx * scale));
  swing.up(at(40 + wait, dx * scale), false);
  return Array.from({ length: 240 }, (_, n) => swing.step(40 + wait + (n * 1000) / 60));
}

test("a click gives a small kick; a flick carries its direction and more speed than a slow release", () => {
  const tap = sweep(0, 0);
  assert(tap[6].x > 0 && tap[6].upper < 0 && tap[6].lower > 0);
  assert(Math.max(...tap.map((f) => f.x)) < 15);
  assert(tap.some((f) => f.x < 0));
  assert(
    sweep(0, 650).every((f) => f.atRest),
    "resting a hand on the star isn't a flick",
  );
  const fast = sweep(20, 0);
  const slow = sweep(20, 440);
  const mirrored = sweep(-20, 0);
  assert(fast[0].v > slow[0].v + 50);
  assert(Math.max(...fast.map((s) => s.x)) > Math.max(...slow.map((s) => s.x)));
  assert.deepEqual(sweep(20, 0, 1.5), fast);
  for (const [n, s] of mirrored.entries()) {
    assert(Math.abs(s.x + fast[n].x) < 0.0001);
    assert(Math.abs(s.x) <= 32);
  }
  for (const frames of [tap, fast, slow, mirrored]) {
    assert.deepEqual(frames.at(-1), { x: 0, v: 0, atRest: true, lean: 0, upper: -0, lower: 0 });
  }
});

test("the hand holds against a gust, can re-grab a return and never throws the lower perch into its panel", () => {
  const swing = pendulum({ ...options, right: 4 });
  swing.press(at(0), 1);
  swing.move(at(12, -15));
  for (let t = 24; t <= 400; t += 16) swing.step(t);
  const held = swing.step(405).x;
  swing.wind(6);
  const fixed = swing.step(405);
  assert.equal(fixed.lean, held);
  assert.equal(fixed.x, held - 6);
  for (let t = 420; t < 820; t += 16) swing.step(t);
  assert(Math.abs(swing.step(820).x + 6 - held) < 0.05);
  swing.up(at(822, -15), false);
  const current = swing.step(920);
  swing.press(at(920, 15), -1);
  assert.equal(current.x, swing.step(920).x);
  swing.move(at(932, 900));
  for (let t = 940; t < 1600; t += 20) assert(swing.step(t).x + 6 <= 4);
  swing.up(at(1601, 900), true);
  for (let n = 0; n < 120; n++) assert(swing.step(1601 + n * 70).x <= 4);
  assert(swing.step(10000).atRest);
});

test("all 108 starting drawings have a short return path, never interrupted in midair or while switching hands", () => {
  for (const take of ["slide", "climb", "ledge", "wake"])
    for (let f = 0; f < 256; f++) assert.equal(siteFor(take, f), null);
  assert.equal(siteFor("rest-a", 0), "A");
  assert.equal(siteFor("rest-c", 0), "C");
  assert.equal(siteFor("idle-c", 47), null);
  assert.equal(siteFor("idle-c", 69), null);
  assert.equal(siteFor("idle-c", 70), "C");
  assert.equal(siteFor("nap-c", 85), "C");
  assert.equal(siteFor("sleep", 20), "rim");
  for (let f = 0; f < 108; f++) {
    assert.equal(siteFor("swing", f), "A");
    const path = approach("swing", f, swing.cels);
    assert(path.length <= 3 && path.every((key) => swing.cels.includes(key)));
    if (swing.cels[f] === "lift5") assert.deepEqual(path, ["lift4", "lift3", "lift2"]);
    if (swing.cels[f] === "tuck6") assert.deepEqual(path, ["unfold3", "unfold5", "return6"]);
    assert.equal(path.length === 0, swing.cels[f] === "lift1");
  }
  let current = 0;
  for (const expected of [1, 2, 3, 3]) {
    current = balance(current, { lean: 20, v: 92 });
    assert.equal(current, expected);
  }
  for (const expected of [2, 1, 0, -1, -2, -3]) {
    current = balance(current, { lean: -28, v: 0 });
    assert.equal(current, expected);
  }
  assert.equal(balance(0, { lean: 1, v: 2 }), 0);
});

test("the second swing at C only lifts the tail and leaves the face and hand alone", () => {
  const arc = tailFrames.map((n) => idle.frames[n]);
  assert.deepEqual(
    arc.map((f) => f.tail),
    ["", "tip1", "tip2", "tip5", "tip3"],
  );
  for (const pose of arc) assert(!pose.face && !pose.ear && !pose.hand);
});

test("day, night, both ears, rub reversals and the sleeping variants all resolve to matching cels", () => {
  const records = {
    A: new Set(upper.cels),
    C: new Set([...lower.frames.map((f) => f.cel), "narrow"]),
    rim: new Set(sleeping.keys.flatMap((key) => Array.from({ length: 6 }, (_, i) => key + (i + 1)))),
  };
  for (const [site, valid] of Object.entries(records))
    for (const part of ["head", "ear-left", "ear-right"])
      for (const [day, asleep, quiet] of [
        [false, false, false],
        [true, false, false],
        [true, false, true],
        [true, true, false],
        [false, true, false],
      ])
        for (const right of [true, false]) {
          const track = petTrack({ site, part, day, asleep, quiet, right });
          const all = [...track.enter, ...track.rub(right), ...track.rub(!right), ...track.exit(!right)];
          for (const k of all) assert(valid.has(k), k);
          if (site === "C" && asleep) assert(all.every((k) => k.startsWith("snooze")));
        }
  const night = petTrack({ site: "A", part: "head", day: false, right: true });
  assert(night.rub(true).includes("leanin6"));
  assert(night.rub(false).includes("nuzzle6"));
  for (const site of ["A", "C"]) {
    const stroke = petTrack({ site, part: "head", day: false, right: true });
    for (const right of [true, false]) {
      assert.equal(stroke.rub(right).at(-1).at(-1), "4");
      assert.equal(stroke.rub(!right)[0].at(-1), "4");
    }
  }
  const day = petTrack({ site: "A", part: "head", day: true, right: true });
  assert(day.rub(true).every((k) => k.startsWith("drowse")));
});
