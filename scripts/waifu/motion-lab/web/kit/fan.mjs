import { PI, tau, X, Y, Z, sub, add, mul, mix, step, unit, sin, cos, bez, at, series, tint, abs } from "./space.mjs";
import { gold, edge, sun, white, dark, velvet, berry, pink, mist, ice, axes, profile, flower } from "./sweep.mjs";

export function fan(m, pose) {
  const { world: w, open, pulse } = pose;
  const [x, y, z] = axes(pose);
  const ribs = 12,
    span = 0.19 + 0.965 * open,
    r = 1.177;
  const blade = (j, v, h = 0) => {
    const a = span * ((j / ribs) * 2 - 1);
    const folded = Math.abs(1 - 2 * (j % 1)) - 0.5;
    return w([v * sin(a), v * cos(a), v * folded * (0.054 + 0.079 * (1 - open)) + h]);
  };
  // One section on each side of the mountain fold. Hard edges on the paper.
  for (let j = 0; j < ribs * 2; j++) {
    const left = j / 2,
      point = (u, t) => blade(left + t * 0.5, at(0.39, r, u));
    m.grid(
      9,
      3,
      point,
      (u, v) => {
        const shadow = at(0.35, 1, open) * (j % 2 ? -0.04 : 0.04);
        return u < 0.44
          ? tint(0x622476, 0xde4d88, u / 0.44 + shadow)
          : tint(0xde4d88, 0xffdfd2, (u - 0.44) / 0.61 + shadow);
      },
      0.06,
      false,
    );
    for (const [hi, b, c] of [
      [r + 0.012, 0.027, velvet],
      [r - 0.024, 0.012, gold],
      [r - 0.11, 0.006, edge],
      [0.398, 0.018, 0xff9d70],
      [0.493, 0.009, gold],
    ]) {
      m.grid(1, 2, (u, t) => blade(left + t * 0.5, hi + (u - 0.5) * 2 * b, 0.004), c, 0.43, false);
    }
    if (j % 2) continue;
    const s = left + 0.5;
    const q = blade(s, r - 0.066, 0.011);
    m.star(q, 0.032 * open + 0.005, gold, 4, x, y);
    const c = blade(s, 0.65 + 0.051 * cos(s * 2.5), 0.014);
    m.star(c, 0.019 * open + 0.002, sun, 4, x, y);
  }
  for (let j = 0; j <= ribs; j++) {
    const border = j === 0 || j === ribs;
    const wood = border ? velvet : 0x7c3856;
    const stick = (v, d = 0.002) => blade(j, v, d);
    m.line(stick(-0.058), stick(border ? r + 0.027 : 0.53), border ? 0.026 : 0.014, wood, 0.3);
    m.line(stick(0.112, 0.018), stick(border ? r - 0.014 : 0.381, 0.022), border ? 0.0065 : 0.0048, gold, 0.88);
    m.ball(stick(0.404, 0.01), 0.0155, sun, 0.4, 7);
    if (border) m.jewel(stick(r + 0.006, 0.015), 0.038, gold, berry, x, y);
  }
  // A flowering branch follows the concertina across the paper.
  const branch = (t) => blade(1.2 + 8.9 * t, 0.705 + 0.23 * t + 0.036 * cos(t * 5), 0.071);
  m.wire(series(38, branch), (u) => 0.003 + 0.012 * u, velvet, 0.2);
  for (const [u, v, g] of [
    [0.04, 0.083, 0.058],
    [0.27, -0.086, 0.083],
    [0.45, 0.156, 0.071],
    [0.66, 0.05, 0.098],
    [0.84, -0.13, 0.057],
  ]) {
    const j = 1.2 + 8.9 * u;
    const t = blade(j - 0.42, 0.705 + 0.23 * u + v, 0.084),
      p = branch(u);
    m.wire([branch(u + 0.101), p, t], 0.005, velvet, 0.34);
    const r = g * (0.07 + 0.93 * open);
    flower(m, t, r, x, y, white, 0xffd1ea, gold);
    m.star(step(t, z, 0.025), r * 0.29, berry, 5, x, y);
  }
  m.ring(w([0, -0.104, 0.034]), 0.052, 0.011, gold, x, y);
  m.jewel(w([0, 0, 0.055]), 0.087, gold, 0x902e72, x, y);
  m.star(w([0, 0, 0.124]), 0.051, sun, 6, x, y);
  m.jewel(w([0, 0, -0.06]), 0.072, gold, berry, x, mul(y, -1));
  const rail = profile(pose, 6);
  const end = Math.round(((rail.length - 1) * 7) / 9);
  const braid = rail.slice(0, end + 1);
  for (let k = 0; k < 3; k++) {
    const strand = braid.map((s, i) => s.radial(i * 1.241 + (k * tau) / 3, 0.51, 0.51));
    m.wire(strand, 0.011, [berry, velvet, gold][k], 0.38, 6);
  }
  const knot = rail[end - 1];
  m.ball(knot.c, 0.056, edge, 0.7, 12);
  m.ring(knot.c, 0.057, 0.009, sun, knot.x, knot.z);
  const gem = rail[Math.round(end * 0.825)];
  m.jewel(gem.c, 0.049, gold, mist, gem.x, mul(gem.t, -1));
  const silk = rail.slice(end);
  for (let i = 0; i < 20; i++) {
    const a = (i * tau) / 20;
    const tail = silk.map((f, j) => f.radial(a + 0.17 * sin(j * 0.43 + a), 0.8, 0.77));
    const c = i % 5 === 0 ? gold : i % 2 ? 0xde4584 : 0x9d236b;
    m.wire(tail, (u) => 0.009 + 0.006 * sin(u * PI), c, 0.34, 6);
  }
  for (const k of [end, end + 2]) {
    const f = rail[k];
    m.ring(f.c, f.r * 0.98, 0.009, gold, f.x, f.z);
  }
}
