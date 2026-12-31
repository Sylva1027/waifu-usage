// A held prop is one rigid body. Move it along the requested ray only as
// far as the active wrists allow. Each shoulder gives a ball in grip space.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (p, q) => p.map((x, i) => x - q[i]);
const along = (p, v, t) => p.map((x, i) => x + v[i] * t);
export function segment(a, b, centers, radius) {
  const v = sub(b, a),
    k = dot(v, v);
  if (k < 1e-18) return 1;
  let u = 1;
  for (const c of centers) {
    const z = sub(a, c);
    const d = dot(z, v);
    const q = radius * radius - dot(z, z);
    if (q < -0.000001) throw RangeError("Grip is outside reachable space");
    u = Math.min(u, (-d + Math.sqrt(d * d + k * Math.max(0, q))) / k);
  }
  return Math.max(0, u);
}
export function place(a, b, centers, reach) {
  const k = segment(a, b, centers, reach);
  return k >= 1 ? b : along(a, sub(b, a), k);
}
export function anchors(left, right, roll, span = 30) {
  return [[left[0] + span * Math.cos(roll), left[1] + span * Math.sin(roll), left[2]], right];
}
export function guide(grip, drag, left, right, roll, reach, support, rest, span = 30) {
  // Limit vertical travel to clear the eyes and hem when the envelope is in front.
  const v = [Math.min(31, Math.max(-31, drag[0])), Math.min(13, Math.max(-18, drag[1])), 0];
  const b = along(grip, v, 1);
  let t = segment(grip, b, [right], reach - 1e-4);
  if (support > 1e-6) {
    // The approaching hand moves only a fraction of the prop offset. Its
    // reachable ball in prop space expands by the reciprocal of that weight.
    const [c] = anchors(left, right, roll, span);
    const center = along(c, sub(left, rest), 1 / support - 1);
    t = Math.min(t, segment(grip, b, [center], (reach - 1e-4) / support));
  }
  return along(grip, v, t);
}
