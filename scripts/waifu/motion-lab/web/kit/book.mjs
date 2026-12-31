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
  sqrt,
  at,
  series,
  bez,
  tint,
  abs,
} from "./space.mjs";
import {
  gold,
  edge,
  sun,
  white,
  dark,
  velvet,
  berry,
  pink,
  ice,
  mist,
  axes,
  profile,
  ribbon,
  flower,
} from "./sweep.mjs";

export const pageAngle = (open) => 0.059 + (1 - open) * 1.29;
// Front edge of the page block. Keep both contacts in the material frame.
export const pageGrip = [0.81, -0.0495, 0.611];
// Hinge along local Z. Uniform-curvature strip integrated analytically in X/Y.
// All points on a ruling share a transform, so the page cannot stretch across Z.
export function book(m, pose) {
  const { open, world: w, pulse, turn, phase } = pose;
  const [x, y, z] = axes(pose);
  const tan = 0x9d4c2a,
    leather = 0x8d3131,
    page = 0xffebc3;
  const a = pageAngle(open);
  m.grips = [];
  m.rim = [];
  m.line(w([0, -0.097, -0.675]), w([0, -0.097, 0.675]), 0.088, leather, 0.16);
  for (const s of [-1, 1]) {
    const u = add(mul(x, s * cos(a)), mul(y, sin(a)));
    const n = add(mul(x, -s * sin(a)), mul(y, cos(a)));
    const base = w([s * 0.015, 0, 0]);
    const on = (v, h, d) => step(step(step(base, u, v), n, h), z, d);
    m.grips.push(on(...pageGrip));
    const square = (start, end, h, k, d, c) => {
      const ring = (v, t) => {
        const z1 = ((t * 8) | 0) % 8;
        const coords = [
          [start + 0.026, -d],
          [end - 0.026, -d],
          [end, -d + 0.024],
          [end, d - 0.024],
          [end - 0.026, d],
          [start + 0.026, d],
          [start, d - 0.023],
          [start, -d + 0.024],
        ];
        const [a, b] = coords[z1];
        const scale = v === 0 || v === 1 ? 0.0002 : v === 0.25 || v === 0.75 ? 0.989 : 1;
        return on(at((start + end) / 2, a, scale), v < 0.5 ? h : v > 0.5 ? k : (h + k) * 0.5, b * scale);
      };
      m.grid(4, 8, ring, c, 0.17);
    };
    square(0.013, 0.938, -0.168, -0.112, 0.657, leather);
    m.rim.push([m.vertices + 20, m.vertices + 21]);
    square(0.015, 0.886, -0.111, 0.012, 0.611, page);
    for (const f of [0.148, 0.31, 0.39, 0.483, 0.585, 0.666, 0.83]) {
      const h = at(-0.108, 0.008, f);
      m.wire(
        [on(0.024, h, 0.611), on(0.861, h, 0.611), on(0.886, h, 0.586), on(0.886, h, -0.587)],
        0.0026,
        0xd4a269,
        0.18,
      );
    }
    const decorate = (side, h) => {
      const top = mul(z, -s * side);
      for (const f of [0.015, 0.04]) {
        const r = 0.918 - f,
          d = 0.631 - f,
          l = 0.045 + f;
        m.wire(
          [
            [l, -d],
            [r, -d],
            [r, d],
            [l, d],
            [l, -d],
          ].map(([v, d]) => on(v, h, d)),
          f === 0.04 ? 0.004 : 0.008,
          gold,
          0.88,
        );
      }
      flower(m, on(0.481, h, 0), 0.295, u, top, 0xff9d22, 0xffd143, tan, 13);
      m.jewel(on(0.481, h + 0.06 * side, 0), 0.104, gold, 0x873a27, u, top);
      for (const c of [-1, 1]) {
        m.star(on(0.472, h, c * 0.472), 0.064, sun, 4, u, top);
        m.wire([on(0.212, h, c * 0.472), on(0.369, h, c * 0.472)], 0.009, sun);
        m.wire([on(0.582, h, c * 0.472), on(0.742, h, c * 0.472)], 0.009, sun);
        m.star(on(0.793, h, c * 0.525), 0.044, gold, 4, u, top);
      }
    };
    decorate(-1, -0.175);
    for (const f of [-1, 1]) {
      const q = (d) => on(0.118, 0.02, d);
      m.wire([q(f * 0.548), on(0.803, 0.02, f * 0.548)], 0.005, tan);
      m.star(on(0.759, 0.025, f * 0.487), 0.043, 0xcd793d, 4, u, mul(z, -s));
    }
    if (s > 0) {
      // Small printed sun illustration and marginalia.
      flower(m, on(0.475, 0.022, -0.118), 0.249, u, mul(z, -1), 0xf98a18, 0xffbf3d, tan, 12);
      for (let i = 0; i < 3; i++)
        m.wire([on(0.268, 0.027, 0.247 + i * 0.064), on(0.694 - i * 0.066, 0.027, 0.247 + i * 0.064)], 0.009, tan);
    } else {
      for (let i = 0; i < 10; i++) {
        const d = -0.353 + i * 0.085;
        const l = 0.156 + 0.052 * sin(i * 7);
        m.wire([on(l, 0.027, d), on(0.473, 0.027, d)], 0.009, tan, 0.13);
        m.wire([on(0.51, 0.027, d), on(0.747 - 0.05 * (i % 3), 0.027, d)], 0.009, tan, 0.13);
      }
      m.star(on(0.472, 0.03, -0.464), 0.072, gold, 8, u, z);
    }
  }
  // Turning folio. Ends lie above the two stacks rather than inside them.
  const fraction = 0.5 + 0.49 * sin(phase * 2 - 0.67);
  const theta = at(a + 0.126, PI - a - 0.126, fraction);
  const bend = 0.54 * sin(PI * fraction) * (0.26 + open) * cos(phase * 2 - 0.67) + 0.013;
  const arc = (u, d, h = 0) => {
    const s = 0.808 * u;
    const q = theta + (s - 0.404) * bend;
    const q0 = theta - 0.404 * bend;
    const k = (q + q0) / 2,
      v = (q - q0) / 2;
    const l = s * (abs(v) < 0.0001 ? 1 : sin(v) / v);
    return w([l * cos(k) - h * sin(q), 0.056 + l * sin(k) + h * cos(q), d]);
  };
  m.grid(
    15,
    6,
    (u, v) => arc(u, (v - 0.5) * 1.185),
    (u, v) => tint(0xeab579, 0xfff9de, sqrt(u)),
    0.09,
    false,
  );
  for (const f of [-1, 1]) {
    m.wire(
      series(16, (u) => arc(u, 0.545 * f, 0.004)),
      0.006,
      0xd69544,
    );
    for (let j = 0; j < 6; j++) {
      const d = j * 0.073 - 0.052;
      m.wire(
        series(11, (u) => arc(0.12 + u * (0.686 - 0.046 * (j % 3)), d, 0.006 * f)),
        0.009,
        0xa85837,
        0.06,
      );
    }
    const left = unit(sub(arc(0.525, 0), arc(0.49, 0)));
    m.star(arc(0.501, -0.256, f * 0.007), 0.112, 0xe78b33, 8, left, mul(z, -f));
    m.jewel(arc(0.501, -0.256, f * 0.012), 0.045, gold, leather, left, mul(z, -f));
  }
  const silk = profile(pose);
  ribbon(m, silk, 0xd53740, gold);
  const t = silk.at(-1);
  m.jewel(t.c, 0.065, gold, leather, t.x, mul(t.t, -1));
  m.star(t.along(0, 0, 0.052), 0.034, sun, 4, t.x, mul(t.t, -1));
}
