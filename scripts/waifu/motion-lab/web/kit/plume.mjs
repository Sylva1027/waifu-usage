import {
  X,
  Y,
  Z,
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
  sqrt,
  at,
  series,
  bez,
  tint,
  abs,
  railFrames,
} from "./space.mjs";
import {
  gold,
  edge,
  sun,
  white,
  dark,
  velvet,
  mist,
  ice,
  ink,
  blue,
  axes,
  profile,
  ribbon,
  pendant,
} from "./sweep.mjs";
import { bell, pleats } from "./cloth.mjs";

export function wing(m, pose) {
  const { world: w, open, turn, pulse, phase } = pose;
  const [x, y, z] = axes(pose);
  for (const side of [-1, 1]) {
    const a = 0.31 + open * 0.73 + 0.123 * sin(phase * 3 + side * 0.53);
    const spread = 0.23 + 0.77 * open;
    const local = (v, h, d) => {
      const yy = v * sin(a * 0.6) + h * cos(a * 0.6);
      const xx = v * cos(a * 0.6) - h * sin(a * 0.6);
      return w([side * (0.03 + xx), yy, d + v * (0.28 * turn * side + 0.315 * (1 - open))]);
    };
    function feather(row, j, count) {
      const u = j / (count - 1);
      const short = row === 1;
      const start = local(0.048 + 0.135 * u, 0.115 - u * 0.173, 0.056 * row);
      const f = spread * (0.44 - 1.2 * u) - 0.153;
      const len = (short ? 0.76 : 1.21) * (0.98 - 0.323 * u + 0.106 * sin(PI * u));
      const lift = 0.082 * sin(phase * 4 - u * 2.1);
      const end = local(len * cos(f), len * sin(f) + 0.16 - 0.16 * u + lift, 0.124 * row - 0.08 * u);
      const inside = local(0.244, 0.32 - 0.44 * u, 0.082 * row - 0.072 * u);
      const tip = local(len * 0.89, len * sin(f) + 0.07 - 0.18 * u + lift * 0.57, 0.061 * row - 0.08 * u);
      const path = series(16, (t) => bez(start, inside, tip, end, t));
      const axis = railFrames(path, z);
      const width = (t) => (short ? 0.123 : 0.154) * sin((0.999 * t + 0.0004) * PI) ** 0.91 * (1.32 - 0.56 * t);
      m.grid(
        16,
        10,
        (t, v, i) => {
          const { center: p, b, n } = axis[i];
          const f = v * tau;
          return step(step(p, b, width(t) * cos(f)), n, width(t) * (0.248 * sin(f) + 0.19 * abs(cos(f))));
        },
        (t, v) => tint(short ? 0x8aaff4 : 0x6289dd, v < 0.253 ? ice : white, t ** 0.58 + 0.128),
        0.32,
      );
      m.wire(
        axis.map(({ center, b, n }, i) => step(center, n, width(i / 16) * 0.29)),
        (t) => 0.003 + 0.005 * (1 - t),
        j === 0 ? gold : 0x9fcfe8,
        0.5,
        5,
      );
    }
    for (let j = 0; j < 8; j++) feather(0, j, 8);
    for (let j = 0; j < 5; j++) feather(1, j, 5);
    const arch = series(25, (t) =>
      bez(
        local(0.052, -0.052, 0.157),
        local(0.263, 0.263, 0.219),
        local(0.817, 0.024, 0.219),
        local(0.845, 0.413, 0.164),
        t,
      ),
    );
    m.wire(arch, (u) => 0.006 + 0.019 * (1 - u), gold, 0.89, 9);
    for (let j = 4; j < 22; j += 4) m.ball(arch[j], j % 8 ? 0.021 : 0.029, ice, 0.89, 10);
    m.star(arch.at(-1), 0.069, sun, 4, x, y);
  }
  m.ring(w([0, 0, 0.072]), 0.189, 0.019, gold, x, y);
  m.jewel(w([0, 0, 0.12]), 0.153, sun, 0x8dd9f9, x, y);
  m.ball(w([-0.037, 0.031, 0.222]), 0.038, white, 0.89, 10);
  m.star(w([0, 0.184, 0.106]), 0.091, gold, 4, x, y);
  m.star(w([0, 0.184, 0.14]), 0.048, ice, 4, x, y);
  const rail = profile(pose);
  m.wire(
    rail.map((f) => f.c),
    (u) => 0.009 + 0.002 * sin(u * PI),
    gold,
  );
  for (let j = 3; j < rail.length; j += 4) m.ball(rail[j].c, rail[j].r, j % 3 ? ice : gold, 0.86, 11);
  pendant(m, rail.at(-1), 0.117, 0x6584f9, mist);
}

export function skirt(m, pose) {
  const { world: w, phase, open, pulse, turn } = pose;
  const [x, y, z] = axes(pose);
  const waves = pleats;
  const cloth = (u, a, offset = 0) => w(bell(pose, u, a, offset));
  const black = 0x1f1941;
  m.panels = [];
  for (let j = 0; j < waves * 2; j++) {
    const start = m.count;
    const part = (u, v, off = 0) => cloth(u, ((j + v) * PI) / waves, off);
    m.grid(
      12,
      4,
      (u, v) => part(u, v),
      (u, v) => tint(j % 2 ? 0x191830 : 0x302745, j % 2 ? 0x3e315e : 0x524574, u * 0.83),
      0.14,
      false,
    );
    m.grid(4, 4, (u, v) => part(0.936 + u * 0.087, v, 0.012), 0x12122e, 0.18, false);
    m.panels.push([start, m.count]);
    for (const h of [0.784, 0.924, 1.018]) {
      m.grid(1, 4, (u, v) => part(h + u * 0.012, v, 0.021), gold, 0.85, false);
    }
    if (j % 2) continue;
    const a = (j * PI) / waves;
    const left = series(14, (t) => cloth(0.38 + 0.41 * t, a - 0.155 * (1 - t), 0.012));
    const right = series(14, (t) => cloth(0.38 + 0.41 * t, a + 0.155 * (1 - t), 0.012));
    m.wire(left, 0.005, gold, 0.65);
    m.wire(right, 0.005, gold, 0.65);
    const q = cloth(0.84, a, 0.047);
    const up = unit(sub(cloth(0.81, a), cloth(0.86, a)));
    const across = unit(sub(cloth(0.84, a + 0.02), cloth(0.84, a - 0.02)));
    m.star(q, 0.058, sun, 4, across, up);
    m.star(step(q, cross(across, up), 0.016), 0.034, 0x3976bb, 4, across, up);
  }
  for (const [b, end] of [
    [-0.16, -0.133],
    [-0.133, 0.034],
    [0.034, 0.052],
    [0.052, 0.086],
    [0.086, 0.113],
  ]) {
    const trim = b === -0.16 || b === 0.034 || b === 0.086;
    const r = trim ? 0.452 : 0.447;
    m.grid(
      3,
      64,
      (u, v) => w([r * sin(v * tau), at(b, end, u), r * cos(v * tau)]),
      trim ? gold : black,
      trim ? 0.72 : 0.13,
    );
  }
  for (const d of [-1, 1]) {
    const pts = series(19, (u) => cloth(0.085 + 0.18 * sin(u * PI), -0.139 + d * 0.94 * u, 0.059));
    m.wire(pts, 0.009, gold);
    for (let i = 2; i < 18; i += 3) m.ball(pts[i], 0.019, sun, 0.7, 8);
  }
  m.jewel(w([-0.062, -0.064, 0.464]), 0.118, gold, 0x4c609b, x, y);
  m.star(w([-0.062, -0.064, 0.548]), 0.079, ice, 4, x, y);
  const rail = profile(pose, 4);
  const before = m.count;
  ribbon(m, rail, (u, v) => tint(0x783814, 0xffc946, 0.73 + 0.27 * cos(v * PI)), sun, 0.55);
  m.ribbonSpan = [before, m.count];
  m.jewel(rail[0].c, 0.083, gold, dark, x, y);
  const t = rail.at(-1);
  m.star(t.c, 0.122, gold, 4, t.x, mul(t.t, -1));
  m.jewel(t.along(0, 0, 0.022), 0.059, sun, blue, t.x, mul(t.t, -1));
}
