import { people, score, validate } from "./web/source/score.mjs";
import { posed, sub, add, length } from "./web/source/solve.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
export const bodies = [
  [23, 20, 17, 16, 18, 9, 1.1, 1.04],
  [30, 29, 19, 18, 25, 13, 1.02, 1.17],
  [33, 32, 29, 28, 16, 8, 0.82, 0.9],
  [39, 36, 24, 27, 24, 14, 0.89, 0.84],
  [27, 19, 25, 18, 21, 12, 1.16, 0.95],
  [26, 26, 16, 14, 14, 10, 0.93, 1.2],
].map(([thigh, shin, arm, forearm, clavicle, hip, head, reach], i) => ({
  ...people[i % 2],
  id: "stress-" + (i + 1),
  thigh,
  shin,
  arm,
  forearm,
  clavicle,
  hip,
  head,
  reach,
}));
export function audit(r, s = score) {
  validate(r, s);
  let worst = 0,
    miss = 0,
    moved = 0,
    clipped = 0,
    fixed = 0,
    sole = 0,
    slip = 0,
    grips = 0,
    poses = 0,
    joints = 0;
  let last;
  const check = (p) => {
    poses++;
    for (const [side, list, a, b] of [
      ["arms", p.arms, r.arm, r.forearm],
      ["legs", p.legs, r.thigh, r.shin],
    ]) {
      for (const l of list) {
        joints++;
        worst = Math.max(worst, Math.abs(length(sub(l.mid, l.base)) - a), Math.abs(length(sub(l.end, l.mid)) - b));
        miss = Math.max(miss, l.miss);
        if (side === "legs") sole = Math.min(sole, l.end[1] - r.shoe);
        if (!l.held) continue;
        const c = Math.cos(p.letter.turn),
          u = Math.sin(p.letter.turn);
        const goal = add(p.letter.center, [15 * l.side * c + 6 * u, 15 * l.side * u - 6 * c, 0]);
        fixed = Math.max(fixed, length(sub(goal, l.end)));
        grips++;
      }
    }
  };
  for (let i = 0; i <= s.duration * 120; i++) {
    const t = i / 120;
    const p = posed(r, t, s);
    check(p);
    if (last)
      for (let j = 0; j < 2; j++) {
        const l = p.legs[j],
          o = last.legs[j];
        if (l.stance && o.stance) slip = Math.max(slip, length(sub(l.end, o.end)));
      }
    last = p;
    if (p.letter.held && i % 4 === 0) {
      for (const x of [-31, -12, 0, 12, 31])
        for (const y of [-18, 0, 13]) {
          const q = posed(r, t, s, { drag: [x, y] });
          check(q);
          const d = length(sub(q.letter.grip, p.letter.grip));
          if (d + 0.001 < Math.hypot(x, y)) clipped++;
          if (d > 1) moved++;
        }
    }
  }
  const values = { id: r.id, poses, joints, grips, moved, clipped, worst, fixed, miss, slip, sole };
  assert(worst < 1e-7 && fixed < 1e-7 && miss < 1e-7 && slip < 1e-7 && sole >= -1e-7 && moved > 400);
  return values;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const auditAll = [...people, ...bodies].map((r) => audit(r));
  const dst = join(process.env.MOTION_OUT, "original");
  mkdirSync(dst, { recursive: true });
  writeFileSync(join(dst, "stress.json"), JSON.stringify({ bodies, auditAll }, null, 2));
  console.table(auditAll);
}
