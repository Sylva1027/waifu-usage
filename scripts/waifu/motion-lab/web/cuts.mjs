// Check actual displayed pixels, separately from unconstrained shader probes.
// Interpret raw concatenated source reels and normal front-end paths explicitly.
import { stage, fetcher } from "./stage.mjs";
import { pair, atPose } from "./motion.mjs";
export async function test({ q, log }) {
  const use = q.get("use") || "opal-plus";
  const actor = await stage(document.createElement("canvas"), fetcher(use));
  const db = actor.rig.schedule;
  const keyed = new Map();
  for (const [a, items] of Object.entries(db.clips)) {
    if (a in db.eyes) continue;
    for (let b = 1; b <= items.length; b++) {
      const src = atPose(db, { a, b });
      keyed.set(src.take + "/" + src.number, { a, b });
    }
  }
  const x = new Uint8Array(800 * 800 * 4),
    y = new Uint8Array(x.length);
  const read = async (item, out) => {
    await actor.show(item);
    const gl = actor.g;
    gl.readPixels(0, 0, 800, 800, gl.RGBA, gl.UNSIGNED_BYTE, out);
    if (gl.isContextLost() || gl.getError()) throw Error("Lost surface");
  };
  let checks = 0,
    failed = 0,
    peak = 0,
    matched = 0,
    hit = 0;
  const unavailable = [],
    miss = [],
    cases = [];
  for (const [take, indices] of Object.entries(db.cuts)) {
    for (const n of indices) {
      const a = keyed.get(take + "/" + n),
        b = keyed.get(take + "/" + (n + 1));
      if (!a || !b) {
        unavailable.push([take, n]);
        continue;
      }
      matched++;
      for (const [p, r] of [
        [a, b],
        [b, a],
      ]) {
        await read(p, x);
        let active = 0;
        for (let j = 3; j < x.length; j += 4) if (x[j]) active++;
        if (!active) throw Error("No visible surface at " + JSON.stringify(p));
        for (const u of [0.2, 0.4, 0.6, 0.8]) {
          const item = { ...p, next: r, u };
          const resolved = pair(db, item);
          if (!resolved.held || resolved.u) throw Error("Cut became continuous at " + take + " " + n);
          await read(item, y);
          let diff = 0;
          for (let j = 0; j < x.length; j++)
            if (x[j] !== y[j]) {
              diff++;
              peak = Math.max(peak, Math.abs(x[j] - y[j]));
            }
          if (diff) {
            miss.push({ take, n, item, diff });
            failed++;
          }
          hit += active;
          checks++;
        }
      }
      cases.push([take, n, a.a, a.b, b.a, b.b]);
      if (matched % 6 === 0) log("硬切", matched, checks, failed);
    }
  }
  actor.dispose();
  return {
    summary: { use, matched, checks, failed, peak, hit, unavailable: unavailable.length },
    unavailable,
    cases,
    miss,
  };
}
