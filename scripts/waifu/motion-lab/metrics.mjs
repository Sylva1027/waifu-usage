// Headless geometry checks. They intentionally make no assertion about art direction.
import { people, score, validate } from "./web/source/score.mjs";
import { dynamics, rate } from "./web/source/clock.mjs";
import { posed, add, sub, length, mul } from "./web/source/solve.mjs";
import { Hz } from "./web/cadence.mjs";
import { brotliCompressSync as br } from "node:zlib";
import { writeFileSync as write, mkdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const dist = join(process.env.MOTION_OUT, "original");
mkdirSync(dist, { recursive: true });
function send(name, data) {
  const b = Buffer.from(JSON.stringify(data));
  write(join(dist, name + ".json"), b);
  const compressed = br(b);
  write(join(dist, name + ".json.br"), compressed);
  return { raw: b.length, brotli: compressed.length };
}
const hash = (a) => createHash("sha256").update(JSON.stringify(a)).digest("hex");
const digest = (p) => hash([p.frame, p.head, p.legs, p.arms, p.secondary]);
function metrics(r) {
  validate(r, score);
  const n = rate * score.duration;
  let previous, last;
  const out = {
    n: n + 1,
    peakLinkError: 0,
    maxMiss: 0,
    gripError: 0,
    grips: 0,
    maxSlip: 0,
    seatDrift: 0,
    lowestSole: Infinity,
    maxWristSpeed: 0,
    maxElbowSpeed: 0,
    maxKneeSpeed: 0,
    peakTorsoSpeed: 0,
    ballisticError: 0,
    highest: 0,
  };
  const listen = (key, x) => {
    assert(Number.isFinite(x));
    out[key] = Math.max(out[key], x);
  };
  for (let j = 0; j <= n; j++) {
    const t = j / rate,
      p = posed(r, t);
    if (p.seat === 1) listen("seatDrift", Math.abs(p.root[1] - 8 - p.chair));
    for (const [side, leg] of p.legs.entries()) {
      const hand = p.arms[side];
      for (const [obj, a, b] of [
        [leg, r.thigh, r.shin],
        [hand, r.arm, r.forearm],
      ]) {
        listen("peakLinkError", Math.abs(length(sub(obj.mid, obj.base)) - a));
        listen("peakLinkError", Math.abs(length(sub(obj.end, obj.mid)) - b));
        listen("maxMiss", obj.miss);
      }
      if (hand.held) {
        const u = p.letter.turn,
          c = Math.cos(u),
          s = Math.sin(u);
        const target = add(p.letter.center, [hand.side * 15 * c + 6 * s, hand.side * 15 * s - 6 * c, 0]);
        listen("gripError", length(sub(hand.end, target)));
        out.grips++;
      }
      out.lowestSole = Math.min(out.lowestSole, leg.end[1] - r.shoe);
      if (previous) {
        const foot = previous.legs[side];
        if (foot.stance && leg.stance) listen("maxSlip", length(sub(foot.end, leg.end)));
        listen("maxWristSpeed", rate * length(sub(previous.arms[side].end, hand.end)));
        listen("maxElbowSpeed", rate * length(sub(previous.arms[side].mid, hand.mid)));
        listen("maxKneeSpeed", rate * length(sub(foot.mid, leg.mid)));
        listen("peakTorsoSpeed", rate * length(sub(previous.root, p.root)));
      }
    }
    if (last?.air && p.air && previous.air) {
      const a = (p.root[1] - 2 * previous.root[1] + last.root[1]) * rate ** 2;
      listen("ballisticError", Math.abs(a + score.gravity));
      listen("highest", p.root[1] - r.shoe - r.thigh - r.shin + 2);
    }
    last = previous;
    previous = p;
  }
  const player = dynamics(r);
  const source = Array.from({ length: score.duration * Hz + 1 }, (_, i) => player.advance(i));
  const bounds = {};
  for (const k in source[0].secondary) {
    const series = source.map((p) => p.secondary[k]);
    bounds[k] = [Math.min(...series), Math.max(...series), Math.abs(series[0] - series.at(-1))];
  }
  const records = source.map(digest);
  let seed = 9873,
    maxReplay = 0;
  for (let i = 0; i < 440; i++) {
    seed = (seed * 48271) % 2147483647;
    const k = seed % records.length;
    const p = player.advance(k);
    maxReplay = Math.max(maxReplay, p.replay);
    assert.equal(digest(p), records[k]);
  }
  const refresh = {};
  for (const hz of [60, 75, 120, 144, 165, 240]) {
    const sim = dynamics(r);
    const m = [];
    for (let i = 0; i < score.duration * hz; i++) {
      const k = Math.floor((i * Hz) / hz + 1e-8);
      if (k < m.length) continue;
      m.push(digest(sim.advance(k)));
    }
    assert.deepEqual(m, records.slice(0, -1));
    refresh[hz] = m.length;
  }
  return { ...out, bounds, maxReplay, stats: player.stats(), refresh, signature: hash(records) };
}
const report = { score: send("letter", score), people: {} };
for (const r of people) {
  report.people[r.id] = { cost: send(r.id, r), ...metrics(r) };
  const obj = report.people[r.id];
  const { bounds, refresh, signature, ...brief } = obj;
  console.log(r.id, brief, bounds);
}
write(join(dist, "checks.json"), JSON.stringify(report, null, 2));
for (const k of Object.values(report.people)) {
  for (const field of ["peakLinkError", "maxMiss", "gripError", "maxSlip", "seatDrift", "ballisticError"])
    assert(k[field] < 1e-6, field + " " + k[field]);
  assert(k.lowestSole >= -1e-6 && k.grips > 600);
  assert(k.maxReplay < 60);
  for (const [name, [, , jump]] of Object.entries(k.bounds)) assert(jump < 1e-7, name + " loop " + jump);
}
console.log("score", report.score);
