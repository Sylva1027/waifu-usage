// The original pointer spring and reaction thresholds continue to run at event/rAF cadence.
// Resample the resulting pose, never the user's pointer. Only predictable paths are forecast.
import { period } from "./cadence.mjs";
function target(a, n, u, last, loop) {
  const b = Math.floor(n + 1e-7),
    next = b < last ? b + 1 : loop;
  if (u < 1e-7 || !next) return { a, b };
  return { a, b, u, next: { a, b: next } };
}
function tilted(x) {
  const n = 6 + Math.round(Math.min(5, Math.max(-5, x)) * 5) / 5;
  return target("hold", n, n - Math.floor(n + 1e-7), 11);
}
export function airPath(row, elapsed, tag, length, wide = false) {
  const lift = Math.floor(elapsed / period + 1e-6) * 0.8;
  if (tag && row.mode === "hold" && lift < length) {
    return Array.from({ length: 5 }, (_, i) => {
      if (wide && i && lift + i * 0.8 >= length) return tilted(row.tilt || 0);
      const n = Math.min(length, 1 + lift + i * 0.8);
      return target(tag, n, n - Math.floor(n + 1e-7), length);
    });
  }
  if (row.mode === "hold") {
    if (!wide) return [tilted(row.tilt)];
    // Pre-render the closest reachable neighbours, including a reversal.
    const side = row.tilt > 0 ? -1 : 1;
    return [0, 1, -1, 2, -2].map((i) => tilted(row.tilt + i * side * 0.2));
  }
  const [first, repeat, end] = row.bounds;
  const phase = Math.max(0, Math.floor(row.age / period + 1e-6)) * 0.8;
  return Array.from({ length: 5 }, (_, i) => {
    const at = phase + i * 0.8,
      frame = Math.floor(at + 1e-7);
    let n = first + frame;
    if (n > end) n = repeat + ((n - end - 1) % (end - repeat + 1));
    return target("air", n, at - frame, end, repeat);
  });
}
export function pivot(path, item) {
  const { a, b, u, next } = item,
    p = path[a][b].head;
  if (!u || next.b !== b + 1) return p;
  const q = path[next.a][next.b].head;
  return p.map((x, i) => x + (q[i] - x) * u);
}
/** Forecast a short interval of the actual damped spring. The pointer, the
 * physical integrator and the mood recognizer run at their original cadence.
 * Only the displayed pose is latched. Never apply the forecast to the live
 * spring or move a stop/transition later to fill the lookahead. */
export function anticipateTilt(tilt, speed, seconds) {
  // Half a 30 Hz period is three 180 Hz steps. Converting through
  // milliseconds can evaluate to 3.0000000000000004 on the same machine.
  const steps = Math.max(1, Math.ceil(seconds * 180 - 1e-9)),
    dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    speed += (-135 * tilt - 15 * speed) * dt;
    tilt = Math.max(-5, Math.min(5, tilt + speed * dt));
  }
  return tilt;
}
export function springPath(state, row, elapsed, tag, length, wide = true, center = false) {
  const tick = Math.floor(elapsed / period + 1e-6);
  if (row.mode !== "hold") {
    state.tick = null;
    return airPath(row, elapsed, tag, length, wide);
  }
  const lifting = tag && tick * 0.8 < length;
  // A displayed pose will be held for one period. Aim at the centre of
  // that exposure, but never predict a pointer position or a mood change.
  const lead = center ? period * 0.0005 : 0;
  const v = row.velocity || 0;
  if (state.tick !== tick) {
    state.tick = tick;
    state.pose = lifting ? airPath(row, elapsed, tag, length)[0] : tilted(anticipateTilt(row.tilt, v, lead));
  }
  const list = [state.pose],
    keys = new Set([state.pose.a + "." + state.pose.b + "." + Math.round((state.pose.u || 0) * 5)]);
  const add = (pose) => {
    const k = pose.a + "." + pose.b + "." + Math.round((pose.u || 0) * 5);
    if (keys.has(k) || list.length === 5) return;
    keys.add(k);
    list.push(pose);
  };
  const at = (n) => anticipateTilt(row.tilt, v, lead + Math.max(0, ((tick + n) * period - elapsed) * 0.001));
  if (lifting) {
    // Hold the last lift drawing only until the source lift has finished.
    for (const p of airPath(row, elapsed, tag, length, true).slice(1)) {
      if (p.a === tag) add(p);
    }
    if (list.length === 5) return list;
  }
  const next = at(1);
  const sign = v < 0 ? -1 : 1;
  for (const x of [next, row.tilt, at(2), next + 0.2 * sign, next - 0.2 * sign, next + 0.4 * sign, next - 0.4 * sign]) {
    add(tilted(x));
    if (list.length === 5) break;
  }
  return list;
}
