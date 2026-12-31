// Fixed-step secondary motion. Retain only spring position/velocity at half
// seconds. Seeking replays at most 59 steps after an already visited checkpoint.
import { score, validate } from "./score.mjs";
import { torso, perform, clamp } from "./solve.mjs";
import { Hz } from "../motion.mjs";
export const rate = 120;
const interval = rate / 2,
  dt = 1 / rate;
const names = ["left", "leftTip", "right", "rightTip", "skirt", "ribbon", "pendant", "tuft"];
export function dynamics(r, s = score) {
  validate(r, s);
  let point = 0,
    body = torso(r, 0, s),
    v = [0, 0, 0],
    state = new Float64Array(names.length * 2);
  const checkpoints = new Map();
  function checkpoint() {
    checkpoints.set(point, { v, state: state.slice() });
  }
  function solve(i, a, w, z, min, max) {
    // Semi-implicit spring with implicit velocity damping.
    const x = state[i * 2],
      velocity = state[i * 2 + 1];
    const next = (velocity + dt * w * w * (a - x)) / (1 + 2 * dt * w * z + dt * dt * w * w);
    const pos = x + dt * next;
    state[2 * i] = clamp(pos, min, max);
    state[2 * i + 1] = pos === state[2 * i] ? next : 0;
    return state[2 * i];
  }
  function integrate() {
    const now = ++point * dt;
    const p = torso(r, now < 0 ? s.duration + now : now, s);
    const u = [(p.head[0] - body.head[0]) * rate, (p.head[1] - body.head[1]) * rate, (p.face - body.face) * rate];
    const impulse = clamp((v[0] - u[0]) * 0.029, -3, 3),
      gravity = clamp((v[1] - u[1]) * 0.014, -2, 2);
    const angular = clamp((v[2] - u[2]) * 0.9, -0.9, 0.9);
    const dye = r.stiff,
      drag = r.drag;
    const cross = -0.19 * p.speed - 0.043 * u[2] + impulse + 0.4 * angular;
    for (const [j, sign] of [
      [0, -1],
      [2, 1],
    ]) {
      // The inward constraint is the cheek and shoulder collider in the hair plane.
      const root = solve(
        j,
        0.083 + sign * (cross + 0.44 * p.nod) + 0.18 * p.air + 0.45 * gravity,
        15 * dye,
        0.43 * drag,
        -0.055,
        0.66,
      );
      const free = 0.54 * root + 0.11 * p.air + sign * (0.54 * cross - 0.03 * u[2]) + 0.46 * gravity;
      solve(j + 1, free, 11 * dye, 0.46 * drag, -0.16, 0.62);
    }
    solve(
      4,
      0.11 * p.spring + 0.24 * p.air + 0.36 * p.seat + 0.23 * gravity + 0.025 * Math.abs(u[2]),
      16,
      0.54,
      0,
      0.54,
    );
    solve(5, -p.speed * 0.57 + impulse - 0.11 * u[2] + 0.34 * angular, 10 * dye, 0.38 * drag, -0.9, 0.9);
    solve(6, -0.22 * p.speed + impulse * 1.8 + angular - 0.17 * u[2], 19 * dye, 0.24 * drag, -0.96, 0.96);
    solve(7, 0.11 * u[2] - 0.23 * gravity + 0.5 * cross, 22 * dye, 0.29 * drag, -0.45, 0.45);
    v = u;
    body = p;
    if (point >= 0 && point % interval === 0 && !checkpoints.has(point)) checkpoint();
  }
  // Warm through the previous cycle's landing and seated rest. This prevents
  // a false kick at the beginning of a loop and needs no baked simulation.
  point = -Math.min(rate * 7, rate * s.duration);
  body = torso(r, s.duration + point * dt, s);
  while (point < 0) integrate();
  function advance(frame, input) {
    const t = clamp(Math.round(frame), 0, s.duration * Hz);
    const target = (t * rate) / Hz;
    const before = point;
    if (target < point || target - point >= interval) {
      let key = Math.floor(target / interval) * interval;
      while (!checkpoints.has(key)) key -= interval;
      if (target < point || key > point) {
        point = key;
        const start = checkpoints.get(key);
        v = start.v;
        state = start.state.slice();
        body = torso(r, key * dt, s);
      }
    }
    const replay = target - point;
    while (point < target) integrate();
    const secondary = Object.fromEntries(names.map((name, i) => [name, state[2 * i]]));
    const result = perform(r, point * dt, s, body, input);
    return { ...result, secondary, frame: t, replay, previous: before };
  }
  function stats() {
    return { checkpoints: checkpoints.size, numericBytes: checkpoints.size * (state.length + 3) * 8 };
  }
  return { advance, stats };
}
