import { O, add, step, mul, mix, sub, norm, rx, ry, rz, curve, range, sin, cos, tau, PI } from "./space.mjs";
import { design } from "./spec.mjs";
import { drape } from "./cloth.mjs";
export function pose(spec, p, t, override) {
  const [angle, swing, turn, pulse] = spec.motion.map((k) => curve(k, t));
  const phase = (t * tau) / spec.duration;
  const open = override == null ? angle : range(override);
  const [hx, hy, hz] = p.axis;
  const free = p.id === "fluke" || p.id === "skirt";
  const pitch = hx + 0.09 * sin(phase * 2);
  const yaw = hy + turn * (free ? 0.43 : 0.25);
  const roll = hz + swing * (free ? 0.22 : 0.12);
  const offset = add(p.origin, [0.063 * sin(phase * 2), 0.052 * sin(phase * 3), 0.04 * sin(phase)]);
  const world = (v) => add(offset, ry(rx(rz(v, roll), pitch), yaw));
  const { mount } = p;
  const target = p.rail.map((v, i) => {
    const u = i / (p.rail.length - 1);
    const d = free ? (0.19 * turn + 0.154 * sin(3 * phase - u * 2.2)) * u : 0;
    const bent = ry(rz(v, d), free ? 0.29 * sin(2 * phase - u * 1.66) * u : 0);
    return world(add(mount, bent));
  });
  return { open, swing, turn, pulse, phase, world, target, t, spec, p };
}
// One three-dimensional chain per socket. XPBD for compliant attachment to
// the art guide, rigid distance projections between links, explicit inertia.
// With the root prescribed, exact outward projection is a feasible final pass.
export function chain(spec, p) {
  const dt = 1 / spec.steps,
    n = p.rail.length,
    last = n - 1;
  const length = p.rail.map((q, i) => (i ? norm(sub(q, p.rail[i - 1])) : 0));
  const compliance = p.rail.map((v, i) => 1 / (p.frequency * (1.5 - (0.6 * i) / last) * dt) ** 2);
  const freeze = Math.exp(-dt * p.frequency * 1.55);
  const point = pose(spec, p, 0).target;
  let prior = point.slice(),
    state = point.slice();
  function project(x, i, ratio) {
    const a = x[i - 1],
      b = x[i],
      v = sub(b, a);
    const err = 1 - length[i] / Math.max(0.00000001, norm(v));
    const d = i > 1 ? ratio : 0;
    if (d) x[i - 1] = step(a, v, d * err);
    x[i] = step(b, v, -(1 - d) * err);
  }
  function tick(next, wind = 0) {
    const anchor = next.target;
    const force = [wind * 14 + 6 * next.swing, -p.sag, 3 * next.pulse];
    const x = state.map((v, i) =>
      i ? step(step(v, sub(v, prior[i]), freeze), force, (dt * dt * i) / last) : anchor[0],
    );
    const lambda = Array(n).fill(O);
    for (let k = 0; k < 7; k++) {
      for (let i = 1; i < n; i++) {
        const a = compliance[i];
        const dl = mul(step(sub(anchor[i], x[i]), lambda[i], -a), 1 / (a + 1));
        lambda[i] = add(lambda[i], dl);
        x[i] = add(x[i], dl);
      }
      for (let i = last; i > 0; i--) project(x, i, 0.5);
      for (let i = 1; i < n; i++) project(x, i, k === 6 ? 0 : 0.5);
    }
    prior = state;
    state = x;
    return x;
  }
  function set(c) {
    [state, prior] = c;
  }
  function save() {
    return [state, prior];
  }
  return { save, set, tick, length };
}
export function performanceTrack(p, spec = design) {
  const rod = chain(spec, p);
  const total = spec.steps * spec.duration;
  const ratio = spec.steps / spec.Hz;
  const half = spec.steps / 2;
  const checkpoints = new Map();
  let cursor = 0;
  function advance(start, end) {
    for (let k = start + 1; k <= end; k++) {
      rod.tick(pose(spec, p, k / spec.steps));
      if (k % half === 0) checkpoints.set(k, rod.save());
    }
  }
  // Pre-roll to a stable periodic state without storing any rendered vertex.
  for (let k = 1; k <= total; k++) rod.tick(pose(spec, p, k / spec.steps));
  checkpoints.set(0, rod.save());
  function display(frame, override) {
    const t = range(Math.round(frame) * ratio, 0, total);
    if (t < cursor || t - cursor > half) {
      let key = Math.floor(t / half) * half;
      while (!checkpoints.has(key)) key -= half;
      if (t < cursor || key > cursor) {
        cursor = key;
        rod.set(checkpoints.get(key));
      }
    }
    const replay = t - cursor;
    advance(cursor, t);
    cursor = t;
    const framePose = pose(spec, p, t / spec.steps, override),
      loose = rod.save()[0];
    const guide = p.id === "skirt" ? drape(framePose, loose, rod.length) : loose;
    return { ...framePose, guide, replay };
  }
  return { display, length: rod.length, bytes: () => checkpoints.size * rod.length.length * 6 * 8 };
}
