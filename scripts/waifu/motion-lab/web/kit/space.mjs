// Authoring units, Y up, orthographic camera toward -Z. Mesh generation is
// independent of display time and transport. Reuse these operations in Node.
export const PI = Math.PI,
  tau = 2 * PI;
export const { sin, cos, sqrt, abs, min, max, hypot } = Math;
export const at = (a, b, t) => a + (b - a) * t;
export const range = (x, l = 0, h = 1) => min(h, max(l, x));
export const soft = (t) => t * t * (3 - 2 * t);
export const add = (p, q) => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
export const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
export const mul = (p, k) => [p[0] * k, p[1] * k, p[2] * k];
export const step = (p, q, k) => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
export const mix = (p, q, k) => step(p, sub(q, p), k);
export const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
export const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
export const norm = (p) => sqrt(dot(p, p));
export const unit = (p) => mul(p, 1 / max(1e-12, norm(p)));
export const X = [1, 0, 0],
  Y = [0, 1, 0],
  Z = [0, 0, 1],
  O = [0, 0, 0];
export const rz = ([x, y, z], a) => [cos(a) * x - sin(a) * y, sin(a) * x + cos(a) * y, z];
export const rx = ([x, y, z], a) => [x, cos(a) * y - sin(a) * z, sin(a) * y + cos(a) * z];
export const ry = ([x, y, z], a) => [cos(a) * x + sin(a) * z, y, cos(a) * z - sin(a) * x];
export const bez = (a, b, c, d, t) => mix(mix(mix(a, b, t), mix(b, c, t), t), mix(mix(b, c, t), mix(c, d, t), t), t);
export const series = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n, i));
export const pos = (x, y, z) => [x, y, z];
const normalPart = (a, t) => step(a, t, -dot(a, t));
export function perpendicular(t, hint = Z) {
  const p = normalPart(hint, t);
  return unit(norm(p) > 0.00001 ? p : normalPart(abs(t[0]) > 0.75 ? Y : X, t));
}
// Parallel transport of a material direction. Shortest-arc rotation, with
// a defined axis for a numerical reversal. Twist is a separate authored DOF.
export function railFrames(p, front = Z) {
  let n, previous;
  return p.map((center, i) => {
    const t = unit(sub(p[min(i + 1, p.length - 1)], p[max(i - 1, 0)]));
    if (!i) n = perpendicular(t, front);
    else {
      const v = cross(previous, t),
        d = 1 + dot(previous, t);
      if (d > 1e-6) n = add(n, add(cross(v, n), mul(cross(v, cross(v, n)), 1 / d)));
      n = perpendicular(t, n);
    }
    previous = t;
    return { center, t, n, b: cross(t, n) };
  });
}
export function refine(p, parts = 3) {
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i],
      b = p[i + 1],
      c = p[max(0, i - 1)],
      d = p[min(i + 2, p.length - 1)];
    const q = step(a, sub(b, c), 1 / 6),
      r = step(b, sub(a, d), 1 / 6);
    for (let j = 1; j <= parts; j++) out.push(bez(a, q, r, b, j / parts));
  }
  return out;
}
export function rgb(h) {
  return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
}
export const tint = (a, b, u) => mix(rgb(a), rgb(b), range(u));
export const tone = (x) => (typeof x === "number" ? rgb(x) : x);
export function curve(keys, t) {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const [a, y] = keys[i],
    [b, z] = keys[i + 1];
  return at(y, z, soft(range((t - a) / (b - a))));
}
