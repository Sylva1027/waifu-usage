// One timing contract for every avatar. A source clock owns discrete decisions,
// the display clock chooses a phase along the source path. Never speed up a reel.
import { Hz, period } from "./motion.mjs";
export { Hz, period };
export function duration(rate = 1, fps = 24) {
  if (!(rate > 0 && rate <= Hz / fps)) throw RangeError("Unsupported behaviour rate " + rate + " @ " + fps);
  return 1000 / (rate * fps);
}
export function shift(phase, dwell) {
  const elapsed = phase + period;
  const advance = elapsed >= dwell - 1e-7;
  return { advance, phase: advance ? Math.max(0, elapsed - dwell) : elapsed };
}
export function frameId({ a, b, e, next, u }) {
  const key = a + "." + b + (e ? "+" + e.join(".") : "");
  return next && u
    ? key + "~" + Math.round(u * 1e6) + ">" + next.a + "." + next.b + (next.e ? "+" + next.e.join(".") : "")
    : key;
}
export function forecast(plan, n, phase, fps, lookup, future, count = 21) {
  const out = [];
  let route = plan,
    i = n;
  const item = (p, j) => (p?.list[j - 1] ? lookup(p, j) : null);
  while (route && out.length < count) {
    const current = item(route, i);
    if (!current) break;
    const dwell = duration(route.clock[i - 1]?.rate || 1, fps);
    const next = item(route, i + 1);
    if (phase > 1e-7 && next) {
      current.u = Math.min(1, phase / dwell);
      current.next = next;
    }
    out.push(current);
    const edge = shift(phase, dwell);
    phase = edge.phase;
    if (edge.advance && ++i > route.list.length) {
      route = route === plan && future ? future() : null;
      i = 1;
    }
  }
  return out;
}
export function withinFrame(s, b, u, path) {
  if (!s || !b || !u) return { s, pose: path[s.tag][s.i] };
  const a = path[s.tag][s.i],
    z = path[b.tag][b.i];
  const lerp = (x, y) => x + (y - x) * u;
  const actor = { ...s },
    pose = { ...a };
  // Gaps in gesture state, changes of contact support and wraps never mix indices.
  if (s.tag !== b.tag || s.part !== b.part) return { s, pose: a };
  const loop = s.part === "walk" && s.dir === b.dir && s.total === b.total;
  const repeat = s.tag === "route" && ["climb", "lower"].includes(s.part) && b.j === s.j + 1;
  if (Math.abs(b.i - s.i) > 1 && !loop && !repeat) return { s, pose: a };
  for (const key of ["i", "dx", "dy", "age", "beat", "weight", "progress"]) {
    if (key === "i" && Math.abs(b.i - s.i) > 1) continue;
    if (Number.isFinite(s[key]) && Number.isFinite(b[key])) actor[key] = lerp(s[key], b[key]);
  }
  const place = (x, y) =>
    Array.isArray(x) ? x.map((v, i) => place(v, y?.[i])) : Number.isFinite(x) && Number.isFinite(y) ? lerp(x, y) : x;
  for (const key of ["advance", "lift", "head", "feet", "hands", "grip", "Foot", "chest", "hip", "reach", "pivot"]) {
    if (a[key] != null && z[key] != null) pose[key] = place(a[key], z[key]);
  }
  if (loop) pose.advance += u * (b.prior - s.prior);
  if (repeat) pose.lift += u * 288 * (s.part === "climb" ? 1 : -1);
  return { s: actor, pose };
}
