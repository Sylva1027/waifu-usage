import { X, Y, Z, O, sub, unit, dot, cos, sin, at, range, norm } from "./space.mjs";

// The dynamic chain supplies the azimuth of the loose sash. Place it on a
// smooth envelope of the same pleated surface. Progress along the meridian
// is solved per station, with the rest length of each link prescribed.
export const pleats = 16;
export function bell({ open, phase, turn }, u, a, offset = 0, envelope = false) {
  const ridge = (envelope ? 1 : cos(a * pleats)) * (0.043 + 0.039 * open);
  const q = 1.126 + 0.043 * sin(phase * 3 + a * 2);
  const r = 0.38 + (0.476 + 0.179 * open + ridge) * u ** 1.2 + offset;
  const swing = u * u * (0.081 * sin(phase * 3 + a) - 0.124 * turn);
  const height = -u * q + u * u * (0.105 * sin(phase * 2 + a) + 0.07 * turn * cos(a));
  return [r * sin(a + swing) + swing, height, r * cos(a + swing) + 0.129 * u];
}
export function drape(pose, loose, length) {
  const { world: w, p } = pose;
  const base = w(O),
    x = sub(w(X), base),
    z = sub(w(Z), base);
  const a0 = Math.atan2(p.mount[0], p.mount[2]);
  const line = [loose[0]],
    azimuth = [];
  const tangent = (v, a) => sub(w(bell(pose, v, a + 0.008, 0.07, true)), w(bell(pose, v, a - 0.008, 0.07, true)));
  let u = 0.057,
    angle = a0;
  azimuth.push(tangent(u, angle));
  for (let i = 1; i < loose.length; i++) {
    const d = sub(loose[i], base);
    const free = Math.atan2(dot(d, x), dot(d, z));
    const target = a0 + 0.52 * (free - a0);
    const a = range(target, angle - 0.062, angle + 0.062);
    const previous = line.at(-1);
    const point = (v) => {
      const y = Math.min(v, 1.058);
      const margin = 0.07 + 0.019 * Math.abs(p.twist[i]) + 0.021 * p.width[i];
      const q = bell(pose, y, a, margin, true);
      if (v > y) q[1] -= 1.12 * (v - y);
      return w(q);
    };
    let low = u,
      high = u + 2 * length[i];
    for (let j = 0; j < 38; j++) {
      const mid = (low + high) / 2;
      if (norm(sub(point(mid), previous)) > length[i]) high = mid;
      else low = mid;
    }
    u = (low + high) / 2;
    angle = a;
    line.push(point(u));
    azimuth.push(tangent(Math.min(u, 1.058), angle));
  }
  pose.azimuth = azimuth;
  return line;
}
