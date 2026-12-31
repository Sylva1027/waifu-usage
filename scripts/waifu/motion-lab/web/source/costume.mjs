import { camera, local, tint, glow, path, ell, clip, poly, star, gem, ribbon, between, stroke } from "./paint.mjs";
import { clamp, mix } from "./solve.mjs";
const { sin, cos, PI, abs } = Math;
// Legs are projected from hip, knee and ankle. Sock, boot and sole have
// distinct rest lengths. They foreshorten separately during sitting.
export function legs(g, r, p) {
  const c = r.colors;
  for (const limb of [...p.legs].sort((a, b) => a.end[2] - b.end[2])) {
    const d = limb.side;
    between(g, limb.base, limb.mid, (h) => {
      path(
        g,
        `M-8 0 Q-8 -9 0 -9 Q8 -8 8 0 L7 ${h} A7 7 0 0 1 -7 ${h}Z`,
        tint(g, -9, 0, 9, 0, c.clothLo, c.shadow, c.under),
        c.ink,
        1.48,
      );
    });
    between(g, limb.mid, limb.end, (h) => {
      path(
        g,
        `M-7.8 0 C-7 -10 7 -10 7.8 0 L5 ${h} H-5 Z`,
        tint(g, -8, 0, 8, 0, "#b794ac", c.white, "#efd7dc"),
        c.ink,
        1.4,
      );
      const border = tint(g, -9, 0, 8, 0, c.under, c.accent, "#ffbc91", c.shadow);
      path(g, `M-7.4 2 Q0 5 7.4 2 V6 Q1 9 -7.4 6 Z`, border, c.ink, 0.85);
      for (const y of [1, 8]) stroke(g, `M-7 ${y}q6 3 14 0`, c.clothLo, 0.9);
      const cuff = clamp(h - 13 - p.seat * 2, 6, 14);
      path(
        g,
        `M-6.4 ${cuff} Q1 ${cuff + 4} 6.4 ${cuff} L6.4 ${h + 1} H-6.4 Z`,
        tint(g, -7, 0, 7, 0, c.clothLo, c.clothHi, c.cloth),
        c.ink,
        1.16,
      );
      local(g, 0, cuff - 1, () => {
        path(g, "M-8 0 Q0 3 8 0 L7.6 4 Q0 8 -7.6 4Z", c.cloth, c.ink, 1.05);
        stroke(g, "M-7 2 Q0 5 7 2", c.trim, 1);
        star(g, 6 * d, 2, 2.89, c.trim, c.ink, 0.68, 0.1, 5);
      });
    });
    const [x, y] = camera(limb.end);
    local(
      g,
      x,
      y,
      () => {
        path(
          g,
          "M-7 6 Q-8 -1 -5 -5 Q2 -7 8 -4 Q16 -3 14 5 Q12 10 -7 8Z",
          tint(g, 0, -6, 0, 8, c.clothHi, c.cloth, c.clothLo),
          c.ink,
          1.55,
        );
        path(g, "M-7 4 Q6 7 14 3 Q17 7 11 8 Q0 9 -7 8Z", c.under, c.ink, 1.22);
        stroke(g, "M-5 5 Q6 7 13 4", c.trim, 1.04);
        stroke(g, "M-1 -4L5 0M4 -4L1 -.1", c.white, 0.85);
        ell(g, 9, -0.15, 3, 0.94, "#ffffff75", null, 0, 0.3);
      },
      limb.tilt,
      d,
      r.shoe / 8,
    );
  }
}
// Outer scarf follows the animated shoulder. The swinging ends have a
// different inertia from the braids; their knots remain under the cape.
export function scarf(g, r, p) {
  const c = r.colors;
  const [x, y] = camera(p.neck);
  local(
    g,
    x,
    y,
    () => {
      for (const d of [-1, 1]) {
        const f = p.secondary.ribbon;
        const x = -d * f * 23;
        local(
          g,
          0,
          7,
          () => {
            const strip = tint(g, 0, 12, 4, 70, c.under, c.accent, c.shadow);
            const ax = 21 + x,
              ay = 54 - abs(f) * 7 + 4 * d * sin(p.wave * 4);
            ribbon(
              g,
              [
                [8, -2, 6],
                [19 + x * 0.39, 17, 8.6],
                [ax + 10, ay * 0.61, 9],
                [ax, ay, 8.3],
              ],
              strip,
              c.ink,
              1.32,
            );
            local(
              g,
              ax,
              ay,
              () => {
                path(g, "M-8 -3L8 -2 L6 9L1 4L-7 10Z", c.shadow, c.ink, 1);
                stroke(g, "M-7 -3L6 -2", c.trim, 1.62);
              },
              0.44,
            );
          },
          0,
          d,
          1,
        );
      }
    },
    -0.07 * r.side,
  );
}
function skirt(g, r, p) {
  const c = r.colors,
    twirl = p.secondary.skirt;
  const [x, y] = camera(p.root);
  const u = r.hem,
    seat = p.seat;
  const width = 27 + 13 * twirl + 4 * seat + 3 * (u - 1);
  const h = (17 - 8 * seat - 7 * twirl) * u;
  const hem = (k) => h + (1 - k * k) * (4 + seat * 2) + sin(k * 9 + p.yaw) * 1.1;
  const radius = (k) => k * width + p.secondary.ribbon * 5;
  local(
    g,
    x,
    y,
    () => {
      const segments = 9;
      const border = [];
      for (let j = 0; j <= segments * 4; j++) {
        const k = (2 * j) / (segments * 4) - 1;
        border.push([radius(k), hem(k)]);
      }
      const lace = [
        [-18, -11],
        [18, -11],
        ...border
          .slice()
          .reverse()
          .map(([x, y]) => [x * 0.99, y + 3.8]),
      ];
      poly(g, lace, tint(g, 0, -5, 0, h + 3, c.shadow, c.under, c.clothLo), c.ink, 1.4);
      const l = border
        .slice()
        .reverse()
        .map(([x, y], j) => [x * 0.97, y + 2.2 - 1.2 * cos((j * PI) / 2)]);
      poly(g, [[-17, -8], [17, -8], ...l], c.white, c.ink, 0.72);
      for (let j = 0; j < segments; j++) {
        const k = (j / segments) * 2 - 1,
          n = k + 2 / segments;
        const a = 16 * k,
          b = 16 * n;
        const com = border.slice(j * 4, j * 4 + 5).reverse();
        const shade = tint(g, radius(k), h, radius(n), h, c.clothLo, c.clothHi, c.cloth, c.clothLo);
        poly(g, [[a, -15], [b, -15], ...com], shade, c.ink, 0.68);
        if (j % 2) star(g, (radius(k) + radius(n)) / 2, hem(k) - 5.3, 2.12, c.trim, null, 1, p.yaw);
      }
      poly(
        g,
        border.map(([x, y]) => [x * 0.96, y - 2]),
        null,
        c.trim,
        1.1,
        false,
      );
      poly(g, border, null, c.ink, 1.38, false);
    },
    0.034 * p.speed,
  );
}
function satchel(g, r, p) {
  const c = r.colors;
  const x = -20 + 7 * sin(p.yaw),
    y = r.back - 3;
  ribbon(
    g,
    [
      [14, 5, 2.7],
      [3, 19, 2.7],
      [x + 2, y - 4, 2.9],
    ],
    "#a14a4a",
    c.ink,
    1,
  );
  stroke(g, `M15 6 L4 20 L${x + 2} ${y - 3}`, c.trim, 0.78);
  local(
    g,
    x,
    y,
    () => {
      path(
        g,
        "M-11 -7 Q-11 -11 -7 -11 L9 -11 Q12 -11 12 -8 L11 6 Q10 10 7 10 H-6 Q-10 10 -10 6 Z",
        tint(g, 0, -10, 0, 10, "#9f4752", "#ec925e", "#9c444a"),
        c.ink,
        1.48,
      );
      path(
        g,
        "M-11 -8 Q0 -12 12 -8 L12 0 Q6 5 1 5 Q-5 4 -11 0 Z",
        tint(g, -9, -8, 2, 7, "#ffc179", "#d87451", "#a44247"),
        c.ink,
        1.03,
      );
      stroke(g, "M-9 -5 V-1 Q0 5 10 -.5 V-6", c.trim, 0.98);
      star(g, 1, 3, 4.1, c.trim, c.ink, 0.84, 0.09, 5);
      star(g, 1, 3, 1.75, c.white);
    },
    p.secondary.pendant * 0.38 + 0.18,
  );
}
function coat(g, r, p, h) {
  const c = r.colors;
  const w = r.clavicle + 1;
  const face = sin(p.yaw) * 11;
  const lapel = tint(g, -w, 2, w * 0.9, h, c.clothHi, c.cloth, c.clothLo);
  const outline = path(
    g,
    `M-11 0 Q-${w + 4} 4 -${w} 13 Q-14 23 -19 ${h - 2} Q${face} ${h + 7} 19 ${h - 2} Q15 20 ${w} 13 Q${w + 4} 6 10 1Z`,
    lapel,
    c.ink,
    1.58,
  );
  clip(g, outline, () => {
    path(g, `M${face - 5} 0 L${face + 2} ${h + 4} L${w + 7} ${h + 6} V0Z`, c.clothHi + "6f");
    stroke(g, `M${face} 2 L${face * 0.76} ${h + 2}`, c.trim, 1.15);
    for (const d of [-1, 1]) {
      for (const f of [0.55, 0.71, 0.86]) gem(g, face * 0.82 + 6 * d, h * f, 1.73, c.trim, c.ink);
      path(g, `M${face + 12 * d} 1 L${face + 1 * d} 21 L${face - 5 * d} 0Z`, c.white, c.ink, 0.76);
    }
    path(g, `M-21 ${h - 8} Q0 ${h - 4} 21 ${h - 8} V${h - 2} Q0 ${h + 3} -21 ${h - 2}Z`, "#a44e43", c.ink, 0.85);
    local(g, face * 0.68, h - 3.6, () => {
      path(g, "M-5 -4 H5 V3H-5Z", c.trim, c.ink, 1);
      path(g, "M-3 -1.9H3V1H-3Z", c.under);
    });
  });
  satchel(g, r, p);
  const cape = tint(g, 0, 4, 4, 21, c.clothHi, c.cloth, c.clothLo);
  for (const d of [-1, 1]) {
    local(
      g,
      face * 0.6,
      0,
      () => {
        path(g, `M0 8 Q9 -4 ${w - 2} 2 Q${w + 6} 8 ${w + 4} 19 Q12 23 0 13Z`, cape, c.ink, 1.2);
        stroke(g, `M5 14 Q11 18 ${w + 2} 17`, c.trim, 1.18);
      },
      0,
      d * (1 - 0.25 * d * sin(p.yaw)),
      1,
    );
  }
  local(g, face, 11, () => {
    for (const d of [-1, 1]) {
      local(
        g,
        0,
        0,
        () => {
          path(g, "M-1 0 C7 -10 16 -7 12 6 Q4 6 -1 0Z", c.accent, c.ink, 1.1);
          path(g, "M1 0 Q7 2 8 11 L4 9 L1 13 Q4 5 1 0Z", c.accent, c.ink, 0.86);
          stroke(g, "M0 0 Q3 0 8 -2", c.under, 0.91);
        },
        0,
        d,
        1,
      );
    }
    local(
      g,
      0,
      0,
      () => {
        stroke(g, "M0 0 L0 9", c.trim, 1.3);
        star(g, 0, 10, 3.54, c.trim, c.ink, 0.79, 0.05, 5);
      },
      p.secondary.pendant,
    );
    gem(g, 0, 0, 4.6, c.iris, c.ink);
  });
}
export function outfit(g, r, p) {
  skirt(g, r, p);
  between(g, p.neck, p.root, (h) => coat(g, r, p, h));
}
function glove(g, c, d, held) {
  const shell = tint(g, -3, -5, 1, 6, c.white, "#fee7cf", "#e4adae");
  local(
    g,
    0,
    0,
    () => {
      path(g, "M-4 -3 Q-5 0 -3 4 Q0 9 4 6 Q8 4 5 -3 Q3 -6 -4 -3Z", shell, c.ink, 1.18);
      if (!held) {
        stroke(g, "M.1 4 L.4 6 M2.8 3.8 L3 5.7", "#ce807d", 0.81);
        ell(g, -3, 0.1, 2.4, 3.6, shell, c.ink, 0.88, 0.23);
      }
    },
    0,
    d,
    1,
  );
}
export function sleeve(g, r, p, arm, lower) {
  const { base, mid, end, side: d, active, held } = arm,
    c = r.colors;
  if (!lower) {
    between(g, base, mid, (h) => {
      const sleeve = tint(g, -12, 2, 11, h * 0.36, c.clothLo, c.cloth, c.clothHi, c.cloth);
      path(
        g,
        `M-8 0 Q-2 -10 8 -2 C13 6 10 ${h * 0.9} 6 ${h + 4} Q1 ${h + 8} -6 ${h + 4} Q-11 ${h * 0.6} -8 0Z`,
        sleeve,
        c.ink,
        1.37,
      );
      stroke(
        g,
        `M-7 ${h * 0.52} Q-3 ${h * 0.45} -2 ${h * 0.7} M5 ${h * 0.74} Q7 ${h * 0.54} 9 ${h * 0.46}`,
        c.clothLo,
        0.9,
      );
      star(g, d * 4, h * 0.53, 2.8, c.trim, c.clothLo, 0.67, p.yaw, 5);
    });
  } else {
    between(g, mid, end, (h) => {
      const sleeve = tint(g, -9, 0, 6, h * 0.31, c.cloth, c.clothHi, c.cloth);
      path(g, `M-7 1 Q-6 -6 0 -6 Q6 -6 7 1 L6 ${h - 2} H-6Z`, sleeve, c.ink, 1.31);
      local(
        g,
        0,
        h,
        () => {
          glove(g, c, d, held);
          path(
            g,
            "M-8 -10 Q0 -6 8 -10 L7 -3 Q0 .5 -7 -3Z",
            tint(g, -8, -5, 8, -4, "#eaaa9c", c.white, "#f2d8b8"),
            c.ink,
            1.17,
          );
          stroke(g, "M-7 -7 Q0 -4 7 -7", c.accent, 1.43);
          gem(g, 4 * d, -5, 2.15, c.iris, c.ink);
        },
        -0.043 * active,
      );
    });
  }
}
function envelope(g, c) {
  const paper = tint(g, 0, -11, 0, 11, "#fffada", "#ffe4b8", "#f0bb95");
  path(g, "M-17 -11 H17 Q19 -11 19 -9 V9 Q19 11 17 11 H-17 Q-19 11 -19 9 V-9 Q-19 -11 -17 -11Z", paper, c.ink, 1.21);
  path(g, "M-18 10 L0 -2 L18 10Z", c.white, "#d49c77", 0.83);
  path(g, "M-18 -10H18L2 2Q0 4 -2 2Z", c.white, "#a55752", 1);
  for (const d of [-1, 1]) {
    for (let i = -2; i <= 2; i++) {
      stroke(g, `M${i * 6 - 1.7} ${d * 9.1} l2.8 0`, i % 2 ? c.accent : c.clothHi, 1.16);
    }
  }
  gem(g, 0, 1.2, 4.4, c.accent, c.under);
  star(g, 0, 1, 2.2, "#fff7a6", null, 1, 0.23);
}
export function mail(g, r, p, drawProp) {
  const a = p.letter;
  if (a.opacity < 0.002) return;
  const c = r.colors;
  const [x, y] = camera(a.center);
  local(
    g,
    x,
    y,
    () => {
      g.globalAlpha *= a.opacity;
      const t = sin(p.wave * 15);
      if (!a.held) {
        for (let i = 0; i < 6; i++) {
          const u = (i * 2 * PI) / 6 + p.wave * 4;
          star(g, cos(u) * (25 + t * 3), sin(u) * 18, 2 + 0.92 * sin(u * 6), c.trim, c.shadow, 0.48, p.wave * 2);
        }
      }
      if (drawProp && a.prop) drawProp(g, a.prop);
      else envelope(g, c);
      for (const arm of p.arms)
        if (arm.held) {
          local(
            g,
            arm.side * a.half,
            6,
            () => {
              ell(g, -1.7, 0.7, 3.2, 3.9, c.white, c.ink, 0.91, -0.23);
              stroke(g, "M-3 2 L-.8 1.2", "#dda69c", 0.78);
            },
            0,
            arm.side,
            1,
          );
        }
    },
    -a.turn,
  );
}
