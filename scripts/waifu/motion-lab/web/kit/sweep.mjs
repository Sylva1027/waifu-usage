import {
  X,
  Y,
  Z,
  O,
  add,
  sub,
  step,
  mix,
  mul,
  unit,
  cross,
  at,
  sin,
  cos,
  min,
  railFrames,
  refine,
  tau,
  series,
} from "./space.mjs";

export const gold = 0xffbf5e,
  edge = 0xac5b36,
  sun = 0xffedac,
  white = 0xfff8ed,
  dark = 0x261d50,
  velvet = 0x502663,
  berry = 0xd44181,
  pink = 0xff93bc,
  ink = 0x20294d,
  blue = 0x3457bc,
  mist = 0x8be1ff,
  ice = 0xe1ffff,
  aqua = 0x26abbf;
export function axes({ world }) {
  const a = world(O);
  return [X, Y, Z].map((v) => unit(sub(world(v), a)));
}
export function profile({ p, guide, world, azimuth }, detail = 3) {
  const { twist, width } = p;
  const pts = refine(guide, detail),
    front = sub(world(Z), world(O));
  const atPoint = (values, index) => {
    const i = min(width.length - 2, Math.floor(index / detail));
    return at(values[i], values[i + 1], index / detail - i);
  };
  const circumferential = azimuth ? refine(azimuth, detail) : null;
  return railFrames(pts, front).map(({ center: c, b, n, t }, i) => {
    if (circumferential) {
      n = unit(cross(t, circumferential[i]));
      b = cross(t, n);
    }
    const a = atPoint(twist, i) * (azimuth ? 0.53 : 1),
      x = add(mul(b, -cos(a)), mul(n, sin(a)));
    const z = unit(cross(t, x)),
      r = atPoint(width, i);
    return {
      c,
      x,
      t,
      z,
      r,
      along: (dx, dy, dz) => step(step(step(c, x, dx), t, dy), z, dz),
      radial: (u, s = 1, d = 1) => step(step(c, x, cos(u) * r * s), z, sin(u) * r * d),
    };
  });
}
export function ribbon(m, rail, color, trim, sheen = 0.33) {
  for (const sign of [-1, 1]) {
    m.grid(rail.length - 1, 6, (u, v, i) => rail[i].radial(sign * v * Math.PI, 1, 0.125), color, sheen, false);
    m.wire(
      rail.map(({ c, x, r }) => step(c, x, r * sign * 0.86)),
      0.0048,
      trim,
    );
  }
}
export function pendant(m, l, r, c, accent) {
  const { c: p, t, x, along } = l;
  const fork = along(0, r * 0.64, 0);
  m.ring(p, 0.29 * r, 0.062 * r, gold, x, t);
  m.grid(
    10,
    9,
    (u, v) => {
      const s = Math.pow(sin(u * Math.PI * 0.999 + 0.001), 0.86) * r * (0.73 + u * 0.32);
      const f = v * tau;
      return along(s * 0.59 * cos(f), r * (0.16 + 1.98 * u), s * 0.48 * sin(f));
    },
    (u, v) => (u < 0.17 || u > 0.94 ? gold : v < 0.55 ? c : accent),
    0.86,
  );
  m.ball(fork, r * 0.12, white, 0.8, 8);
  m.star(along(-0.085 * r, r, 0.44 * r), 0.29 * r, ice, 4, x, mul(t, -1));
}
export function flower(m, p, r, a, b, c1, c2, center, n = 5) {
  const face = cross(a, b);
  for (let j = 0; j < n; j++) {
    const f = (tau * j) / n;
    const t = step(mul(a, sin(f)), b, cos(f)),
      e = cross(t, face);
    m.ball(step(p, t, r * 0.59), [r * (n > 7 ? 0.22 : 0.342), r * 0.49, r * 0.16], j % 2 ? c1 : c2, 0.41, 9, e, t);
  }
  m.ball(step(p, face, r * 0.14), [r * 0.365, r * 0.365, r * 0.19], center, 0.4, 12, a, b);
}
// A curved crescent lofted between two horns. No cut-out texture.
export function crescent(m, p, r, x, y, c = gold) {
  const z = cross(x, y);
  const point = (u, v) => {
    const a = (u - 0.5) * 4.02;
    const outside = step(step(p, x, -r * cos(a)), y, r * sin(a));
    const w = r * 0.44 * sin(u * Math.PI * 0.999 + 0.0004) ** 0.6;
    return step(step(outside, x, w * (1 - cos(v * tau)) * 0.5), z, w * 0.31 * sin(v * tau));
  };
  m.grid(26, 10, point, c, 0.82);
  m.wire(
    series(20, (u) => point(0.12 + 0.76 * u, 0.2)),
    r * 0.016,
    sun,
    0.95,
  );
}
