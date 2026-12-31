// Compare real page-block vertex edges to projected IK wrists. No hand
// coordinates are used in the mesh generator. Stress drag limits separately.
import { people, score } from "./web/source/score.mjs";
import { posed, sub, length } from "./web/source/solve.mjs";
import { booklet, paperRig, generateBook } from "./web/source/binding.mjs";
import { camera } from "./web/source/paint.mjs";
import { Form } from "./web/kit/mesh.mjs";
import { bodies } from "./source-check.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { accept } from "./web/kit/spec.mjs";
import { join } from "node:path";
import assert from "node:assert/strict";

const design = accept(JSON.parse(readFileSync(join(process.env.MOTION_OUT, "other/author.json"), "utf8")));
const m = new Form(),
  sample = paperRig(design);
const anchors = [];
let narrow = Infinity,
  wide = 0,
  edgeDistance = 0;
for (let k = 0; k <= score.duration * 30; k++) {
  const prop = booklet(k / 30);
  const { v } = generateBook(m, sample(prop));
  const loc = (i) => Array.from(v.subarray(i * 10, i * 10 + 3));
  const projected = [];
  for (const [i, indices] of m.rim.entries()) {
    const [a, b] = indices.map(loc);
    const x = m.grips[i];
    const u = (x[0] - a[0]) / (b[0] - a[0]);
    assert(u >= 0 && u <= 1);
    const near = a.map((x, j) => x + u * (b[j] - x));
    edgeDistance = Math.max(edgeDistance, length(sub(x, near)));
    projected.push([near[0] * prop.scale, prop.dy - near[1] * prop.scale]);
  }
  anchors.push(projected);
  narrow = Math.min(narrow, prop.half * 2);
  wide = Math.max(wide, prop.half * 2);
}
const checks = [];
for (const r of [...people, ...bodies]) {
  let count = 0,
    grips = 0,
    active = 0,
    both = 0,
    miss = 0,
    slip = 0,
    moved = 0,
    limit = 0,
    extension = 0;
  for (let k = 0; k <= score.duration * 30; k++) {
    const t = k / 30,
      prop = booklet(t);
    const base = posed(r, t, score, { prop });
    function check(p) {
      const { letter, arms } = p,
        c = Math.cos(letter.turn),
        s = Math.sin(letter.turn);
      const [ox, oy] = camera(letter.center);
      count++;
      if (letter.both) both++;
      for (const arm of arms) {
        miss = Math.max(miss, arm.miss);
        extension = Math.max(
          extension,
          Math.abs(length(sub(arm.mid, arm.base)) - r.arm),
          Math.abs(length(sub(arm.end, arm.mid)) - r.forearm),
        );
        if (!arm.held) continue;
        const [x, y] = anchors[k][arm.side < 0 ? 0 : 1];
        const [a, b] = camera(arm.end);
        slip = Math.max(slip, Math.hypot(ox + c * x + s * y - a, oy - s * x + c * y - b));
        grips++;
      }
    }
    check(base);
    if (base.letter.held) {
      active++;
      for (const x of [-31, -12, 0, 12, 31])
        for (const y of [-18, 0, 13]) {
          const p = posed(r, t, score, { prop, drag: [x, y] });
          check(p);
          const d = length(sub(p.letter.grip, base.letter.grip));
          if (d > 1) moved++;
          if (d + 0.001 < Math.hypot(x, y)) limit++;
        }
    }
  }
  checks.push({ id: r.id, count, active, grips, both, miss, slip, extension, moved, limit });
}
console.table(checks);
console.log("bound to actual edge", edgeDistance, "width", narrow, wide);
const dst = join(process.env.MOTION_OUT, "original");
mkdirSync(dst, { recursive: true });
writeFileSync(join(dst, "binding.json"), JSON.stringify({ checks, narrow, wide, edgeDistance }, null, 2));
assert.ok(edgeDistance < 1e-6 && wide - narrow > 10);
for (const v of checks) assert.ok(v.slip < 1e-5 && v.extension < 1e-7 && v.miss < 1e-7 && v.moved > 500);
