import {
  PI,
  tau,
  add,
  sub,
  mul,
  step,
  mix,
  unit,
  cross,
  sin,
  cos,
  at,
  series,
  refine,
  tint,
  abs,
  max,
} from "./space.mjs";
import { gold, edge, sun, white, mist, ice, blue, aqua, ink, axes, profile, pendant, crescent } from "./sweep.mjs";

export function fluke(m, pose) {
  const { open, turn, pulse, t } = pose;
  const rail = profile(pose, 4),
    tail = rail.at(-1);
  const water = 0x227ccd;
  const shade = (u, t) => (sin(t * tau) > 0.39 ? tint(0x323aae, water, u) : tint(water, mist, u));
  m.grid(rail.length - 1, 30, (u, v, i) => rail[i].radial(v * tau, 1, 0.89), shade, 0.39);
  m.ball(rail[0].c, [0.194, 0.17, 0.126], blue, 0.6, 18, rail[0].x, rail[0].z);
  // Bright belly band winds up the near side. Follow the transported axes.
  for (const dir of [-1, 1]) {
    m.wire(
      rail.map((r, i) => r.radial(dir * 0.45 + 0.26 * sin(i * 0.188), 1.01, 0.91)),
      0.008,
      gold,
    );
  }
  for (let i = 4; i < rail.length - 4; i += 3) {
    const r = rail[i],
      s = rail[i - 2];
    const front = mul(r.t, -1);
    const p = r.radial(1.15 + 0.53 * sin(i * 0.31), 1.01, 0.945);
    if (i % 2 === 0) m.star(p, r.r * 0.3, sun, 4, r.x, front);
    else m.ball(p, r.r * 0.123, mist, 0.67, 7);
    m.ball(s.radial(2.4, 0.996, 0.93), r.r * 0.106, ice, 0.4, 8);
  }
  for (const i of [1, 3, rail.length - 5, rail.length - 3]) {
    const f = rail[i];
    m.wire(
      series(30, (u) => f.radial(u * tau, 1.016, 0.906)),
      0.011,
      gold,
    );
  }
  m.jewel(tail.along(0, -0.047, tail.r), 0.072, gold, mist, tail.x, mul(tail.t, -1));
  const wing = (dir, u, v, side) => {
    // Leading edge arches out, trailing edge curls toward the peduncle.
    const s = sin(PI * u) ** 0.8,
      h = sin(PI * u);
    const width = 0.15 * (1 - u) + (0.26 + 0.085 * open) * s;
    const run = u * (0.62 + 0.273 * open);
    const z = 0.22 * turn * u * dir + 0.17 * sin(t * PI - u * 1.8) * u + (0.105 - 0.12 * open) * u;
    const arch = 0.005 - 0.48 * u ** 2 + 0.31 * h * u + 0.23 * (1 - open) * u;
    return tail.along(
      dir * (run + 0.074 * (1 - u)),
      arch + width * (v - 0.39) + 0.024 * h * sin(PI * v),
      z + side * (0.072 + 0.022 * s) * (1 - u * 0.96) * sin(PI * v * 0.997 + 0.003) + 0.075 * h * (v - 0.5),
    );
  };
  for (const dir of [-1, 1]) {
    for (const s of [-1, 1]) {
      m.grid(
        28,
        14,
        (u, v) => wing(dir, u, v, s),
        (u, v) =>
          v > 0.78 ? tint(mist, ice, (v - 0.78) * 4.6) : tint(0x2e33a0, 0x32c6f7, u * 0.67 + 0.26 * v + 0.11 * s),
        0.37,
        false,
      );
    }
    for (const v of [0.04, 0.712, 0.957]) {
      m.wire(
        series(25, (u) => step(wing(dir, u, v, 1), tail.z, 0.005)),
        v === 0.04 ? 0.012 : 0.0055,
        v === 0.712 ? ice : gold,
        0.72,
      );
    }
    for (let j = 1; j < 7; j++) {
      const u = 0.117 + j * 0.113,
        v = 0.39 + 0.189 * sin(j * 1.29);
      const p = step(wing(dir, u, v, 1), tail.z, 0.011);
      m.star(p, (j % 2 ? 0.02 : 0.048) * (1 - 0.4 * u), j % 2 ? ice : sun, 4, tail.x, mul(tail.t, -1));
    }
    const tip = wing(dir, 0.994, 0.5, 1);
    m.ball(tip, 0.025, gold, 0.85, 9);
    // Detached droplets are discrete effect particles.
    for (let j = 0; j < 3; j++) {
      const u = (pose.phase / PI + j / 3) % 1;
      const p = step(step(tip, tail.t, -u * 0.42), tail.x, dir * u * 0.12);
      m.ball(p, max(0.0001, 0.035 * sin(u * PI)), j % 2 ? mist : ice, 0.9, 8);
    }
  }
}
export function flute(m, pose) {
  const { world: w, pulse, open } = pose;
  const [x, y, z] = axes(pose);
  const metal = 0xc2d9ec,
    deep = 0x254196;
  const line = (a, b, r, c, shine = 0.85) => m.line(w(a), w(b), r, c, shine);
  const tube = (a, b, r, c) => line([a, 0, 0], [b, 0, 0], r, c);
  tube(-1.16, 1.146, 0.089, metal);
  for (const [a, b] of [
    [-1.16, -0.856],
    [0.274, 0.49],
    [0.91, 1.18],
  ])
    tube(a, b, 0.098, deep);
  for (const k of [-1.16, -1.09, -0.85, -0.42, -0.387, 0.276, 0.301, 0.465, 0.49, 0.874, 0.91, 1.12, 1.18]) {
    const r = abs(k) === 1.18 ? 0.128 : 0.106;
    tube(k - 0.012, k + 0.012, r, gold);
    m.ring(w([k + 0.01, 0, 0]), r, 0.006, sun, y, z);
  }
  const bezel = w([-0.918, 0.014, 0.089]);
  m.ball(bezel, [0.132, 0.074, 0.021], sun, 0.91, 16, x, y);
  m.ball(step(bezel, z, 0.024), [0.081, 0.04, 0.009], ink, 0.16, 14, x, y);
  for (const s of [-1, 1]) {
    const p = w([s > 0 ? 1.193 : -1.176, 0, 0]);
    m.ball(p, [0.081, 0.081, 0.014], ink, 0.3, 15, y, z);
  }
  line([-0.643, 0.09, 0.074], [0.942, 0.09, 0.074], 0.014, sun);
  line([-0.471, 0.122, 0.041], [0.672, 0.122, 0.041], 0.012, metal);
  line([-0.503, -0.081, 0.05], [0.878, -0.081, 0.05], 0.012, gold);
  for (let k = 0; k < 10; k++) {
    const f = 0.68 * (1 - open) + 0.32 * pulse + sin(k + pose.phase * 4) * 0.22;
    const j = -0.605 + k * 0.156;
    const h = 0.078 * max(f, -0.01);
    const a = w([j, 0.091, 0.071]),
      b = w([j, -0.011, 0.115 + h]);
    const normal = unit(cross(x, sub(a, b))),
      top = cross(normal, x);
    m.ball(a, 0.028, gold, 0.8, 9);
    m.line(a, b, 0.012, metal, 0.65);
    m.ball(w([j, -0.021, 0.089]), [0.048, 0.047, 0.011], ink, 0.17, 10, x, y);
    m.ball(b, [0.064, 0.064, 0.017], gold, 0.91, 12, x, top);
    m.ball(step(b, normal, 0.01), [0.049, 0.049, 0.018], k === 6 ? mist : ice, 0.84, 12, x, top);
    if (k % 3 === 0) m.star(step(b, normal, 0.03), 0.028, deep, 4, x, top);
  }
  for (const k of [-1.044, 0.367, 1.028]) {
    m.star(w([k, 0, 0.108]), 0.056, gold, 4, x, y);
  }
  const rope = profile(pose, 3),
    tail = rope.at(-1);
  m.tube(
    rope.map((r) => r.c),
    (u, v, i) => rope[i].r,
    gold,
    { segments: 7, sheen: 0.69 },
  );
  for (let j = 4; j < rope.length; j += 5) m.ball(rope[j].c, 0.033, j % 2 ? mist : sun, 0.7, 10);
  m.ring(w([0.75, -0.082, 0.04]), 0.066, 0.012, sun, x, y);
  const base = tail.along(0.09, 0.19, 0);
  crescent(m, base, 0.205, tail.x, mul(tail.t, -1));
  m.star(step(base, tail.x, 0.04), 0.115, gold, 4, tail.x, mul(tail.t, -1));
  m.jewel(step(base, tail.x, 0.04), 0.054, sun, blue, tail.x, mul(tail.t, -1));
  pendant(
    m,
    { ...tail, c: tail.along(0.022, 0.367, 0), along: (a, b, c) => tail.along(0.022 + a, 0.367 + b, c) },
    0.149,
    0x4183f4,
    mist,
  );
}
