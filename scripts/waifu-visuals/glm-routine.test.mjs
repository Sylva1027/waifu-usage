import assert from "node:assert/strict";
import test from "node:test";
import { petLimit } from "./diorama-interaction.mjs";
import { hissTrack } from "./gemini-touch-motion.mjs";
import { action, bookend, fps, position, response, still } from "./glm-routine-cels.mjs";
import { positions } from "./glm-routine-poses.mjs";
import { createGlmPolicy } from "./glm-routine-policy.mjs";

const story = { count: 384, frames: Array.from({ length: 103 }, (_, i) => ({ number: i + 1, hold: i ? 3 : 21 })) };
const desk = {
  canPounce: true,
  canClimb: true,
  canSummit: true,
  floor: { x: 165, y: 1027 },
  bedside: { x: 87, y: 1027 },
  pillow: { x: 116, y: 1027 },
  model: { x: 242, y: 659 },
  chart: { x: 239.5, y: 257 },
};

test("a tour visits real adjacent supports in both directions and then resumes floor habits", () => {
  const next = createGlmPolicy(story, () => 0.48, "jump");
  const air = [],
    visits = [];
  for (let n = 0; n < 40; n++) {
    const part = next("dark", desk);
    assert(part.count > 0);
    if (part.launch != null) {
      air.push([part.take, part.site, part.to]);
      assert(!part.touch);
    }
    if (part.take === "page") visits.push(part.site);
    if (part.take === "sit") break;
  }
  assert.deepEqual(air, [
    ["jump", "floor", "model"],
    ["jump", "model", "chart"],
    ["drop", "chart", "model"],
    ["drop", "model", "floor"],
  ]);
  assert.deepEqual(visits, ["model", "chart"]);
  assert.equal(next("light", desk).take, "read");
});
test("a hidden upper corner never becomes a target, even if the first landing already started", () => {
  const next = createGlmPolicy(story, () => 0, "jump");
  assert.equal(next("dark", desk).take, "turn");
  assert.equal(next("dark", desk).to, "model");
  let landed = false;
  for (let n = 0; n < 18; n++) {
    const part = next("light", { ...desk, canSummit: false });
    assert.notEqual(part.to, "chart");
    if (part.take === "drop") {
      assert.equal(part.to, "floor");
      landed = true;
      break;
    }
  }
  assert(landed);
  for (const entry of ["jump", "chart", "model", "pounce"]) {
    const local = createGlmPolicy(story, () => 0, entry);
    for (let n = 0; n < 140; n++) {
      const part = local("dark", { ...desk, canClimb: false, canPounce: false });
      assert(!part.launch && part.take !== "pounce");
    }
  }
});

test("arcs clear the higher step, accelerate downwards, land exactly and follow a moving support", () => {
  for (const [site, take, to] of [
    ["floor", "jump", "model"],
    ["model", "jump", "chart"],
    ["chart", "drop", "model"],
    ["model", "drop", "floor"],
  ]) {
    const p = action(site, take, to);
    assert.deepEqual(position(p, 0, desk), desk[site]);
    assert.deepEqual(position(p, p.land, desk), desk[to]);
    assert.equal(position(p, p.launch, desk).y, desk[site].y);
    assert(p.frames.slice(0, p.launch).some((k) => /^(charge|check|lower)/.test(k)));
    let v = -Infinity,
      previous = desk[site].y,
      highest = Infinity;
    for (let i = 1; i <= 4 * (p.land - p.launch); i++) {
      const { x, y } = position(p, p.launch + i / 4, desk);
      assert(Number.isFinite(x) && y - previous > v);
      highest = Math.min(highest, y);
      v = y - previous;
      previous = y;
    }
    assert(highest < Math.min(desk[site].y, desk[to].y) - 25);
    const moved = { ...desk, [to]: { x: desk[to].x, y: desk[to].y - 40 } };
    assert.deepEqual(position(p, p.land, moved), moved[to]);
  }
});

function sample(theme) {
  let seed = 12345;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const next = createGlmPolicy(story, random);
  let total = 0,
    ground = 0,
    asleep = 0,
    jumps = 0,
    chases = 0;
  const drawings = new Set();
  while (total < 2 * 3600 * fps) {
    const p = next(theme, desk);
    assert(p.count > 0 && p.count < 30 * fps);
    if (p.take === "jump") jumps++;
    if (p.take === "pounce") chases++;
    if (["sleep", "dream", "nod"].includes(p.take)) asleep += p.count;
    if (!p.launch && !["chart", "model"].includes(p.site)) ground += p.count;
    if (p.frames) for (const frame of p.frames) drawings.add(frame);
    total += p.count;
  }
  return { ground: ground / total, sleep: asleep / total, jumps, chases, drawings };
}
test("both schedules favour the floor, with more climbs at night and longer naps by day", () => {
  const night = sample("dark"),
    day = sample("light");
  assert(night.ground > 0.5 && day.ground > night.ground);
  assert(day.sleep > 2 * night.sleep);
  assert(night.jumps > 2 * day.jumps && day.jumps > 0);
  assert(night.chases > day.chases && day.chases > 0);
  for (const site of ["model", "chart", "floor", "pillow"])
    for (const mode of site === "pillow" ? ["sleep"] : site === "floor" ? ["read", "nod", "hug"] : ["read", "nod"])
      for (const kind of ["curl", "head", "notice", "ear", "book"]) {
        const take = still(site, mode, 1);
        assert.equal(take.touch, mode);
        for (const cel of response(site, mode, kind)) night.drawings.add(cel);
      }
  for (const id of [...night.drawings, ...day.drawings]) {
    if (id === "H" || /^P\d+$/.test(id)) continue;
    assert(positions[id.slice(0, -1)]?.[Number(id.at(-1)) - 1], id);
    assert(!["drop1", "drop5", "drop6"].includes(id));
  }
});

test("the mask comes off on the book, the fox stows her book before hiding and opens it again", () => {
  const lie = bookend(story, false),
    wake = bookend(story, true);
  assert.equal(lie.frames.at(-1), "P1");
  const seam = [...new Set(lie.frames)].slice(-22, -17);
  assert.deepEqual(seam, ["nest4", "P21", "P20", "P19", "P18"]);
  assert.deepEqual([...lie.frames].reverse(), wake.frames);
  const curl = response("floor", "read", "curl");
  assert(curl.indexOf("open1") < curl.indexOf("hide1") && curl.lastIndexOf("hide1") < curl.lastIndexOf("open5"));
  assert(curl.includes("peek4"));
  const high = response("chart", "read", "curl");
  assert(high.includes("wary3") && high.includes("swaddle6") && !high.includes("hide6"));
  assert(response("pillow", "sleep", "curl").every((c) => c.startsWith("cocoon")));
  assert(action("floor", "walk", "bedside").frames.every((c) => c.startsWith("amble")));
  assert(action("bedside", "back", "floor").frames.every((c) => c.startsWith("pace")));
});

function trial() {
  const pet = petLimit();
  const normal = { step: () => true, press: () => true };
  const zone = { part: "head", site: "floor" };
  let count = 0;
  const head = (time, pressed = true, part = "head") =>
    pet({ ...zone, part }, { time, x: 100, dx: 6 }, pressed, normal, () => {
      count++;
      return { step: () => true };
    });
  return { head, zone, count: () => count };
}
test("only the third head visit protests, with one counter per pet, including rapid clicks within one take", () => {
  const a = trial(),
    b = trial();
  const action = a.head(0);
  for (const part of ["ear-left", "ear-right", "star", "book"]) a.head(5, true, part);
  b.head(50);
  assert(action.press(a.zone, { time: 85 }));
  assert.equal(a.count(), 0);
  assert(action.press(a.zone, { time: 160 }));
  assert.equal(a.count(), 1);
  assert.equal(b.count(), 0);
  assert(!action.press(a.zone, { time: 222 }));
  a.head(4000);
  a.head(7000);
  a.head(12100);
  assert.equal(a.count(), 1, "old contacts expire individually");
  a.head(13000);
  assert.equal(a.count(), 2);
});
test("a stroke leading straight into a click, a parked pointer and fine jitter cannot add extra visits", () => {
  const a = trial();
  const hand = a.head(0, false);
  hand.stroke(a.zone, { time: 120, x: 104 });
  hand.press(a.zone, { time: 250 });
  for (let n = 0; n < 40; n++) hand.move({ time: 260 + 25 * n, x: 102 + (n % 4) });
  hand.up({ time: 1300 });
  hand.press(a.zone, { time: 1450 });
  assert.equal(a.count(), 0);
  hand.press(a.zone, { time: 1520 });
  assert.equal(a.count(), 1);
  const b = trial(),
    stroke = b.head(0, false);
  for (let i = 1; i <= 5; i++) stroke.stroke(b.zone, { time: 100 * i, x: 100 + 3 * i });
  assert.equal(b.count(), 0);
  stroke.stroke(b.zone, { time: 700, x: 95 });
  stroke.stroke(b.zone, { time: 850, x: 113 });
  assert.equal(b.count(), 1);
});
test("every cat hiss uses the current support's own ears, muzzle and tail", () => {
  for (const [site, sheet] of [
    ["A", "prickle"],
    ["C", "ruffle"],
    ["rim", "sputter"],
  ]) {
    const poses = hissTrack(site);
    assert.deepEqual(
      [...new Set(poses)],
      Array.from({ length: 6 }, (_, i) => sheet + (i + 1)),
    );
    assert.equal(poses.at(-1), `${sheet}1`);
  }
});

test("a long rest includes one small movement and returns to its exact drawing", () => {
  for (const [site, mode, cel] of [
    ["floor", "read", "open6"],
    ["model", "read", "edgeopen6"],
    ["pillow", "sleep", "P1"],
    ["floor", "nod", "dozy6"],
    ["chart", "nod", "edgedozy4"],
  ]) {
    const { frames } = still(site, mode, 8);
    assert.equal(frames.length, 8 * fps);
    assert.equal(frames.at(0), cel);
    assert.equal(frames.at(-1), cel);
    assert(new Set(frames).size > 1);
    if (mode === "nod") {
      assert.equal(action(site, "drowse").frames.at(-1), cel);
      assert.equal(action(site, "rouse").frames.at(0), cel);
      if (site === "chart") assert(frames.every((n) => ["edgedozy3", "edgedozy4"].includes(n)));
    }
    assert.deepEqual(still(site, mode, 0.5).frames, Array(fps / 2).fill(cel));
  }
});

test("the second takeoff keeps a foot on the rim and does not snap back as the boots come forward", () => {
  const p = action("model", "jump", "chart");
  const point = (time) => {
    const key = p.frames[Math.floor(time)];
    const head = positions[key.slice(0, -1)][Number(key.at(-1)) - 1][3];
    const { x } = position(p, time, desk, head);
    return { x, temple: x + head };
  };
  assert.equal(point(p.launch - 2).x, desk.model.x);
  assert.equal(point(p.launch).x, desk.model.x - 2);
  assert.equal(p.frames[p.launch], "leap2");
  assert.equal(p.frames[p.land - 2], "brake1");
  for (let tick = p.launch + 1; tick < p.land; tick++) {
    const step = Math.abs(point(tick - 0.001).temple - point(tick).temple);
    assert(step < 0.1, `temple discontinuity at ${tick} is ${step}`);
  }
  for (let t = p.land - 5; t < p.land; t += 0.125) assert(point(t + 0.125).temple >= point(t).temple);
});
