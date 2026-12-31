import { camera, local, tint, glow, path, ell, clip, poly, star, gem, ribbon, stroke } from "./paint.mjs";
import { clamp } from "./solve.mjs";
const { cos, sin, sqrt, abs } = Math;
// The cheek and nose plane rotates around the top of the neck. Layer depth is
// authored separately for the brows, globe, fringe and ear on a rounded skull.
function mark(u, v, yaw, pitch, depth = 39) {
  const f = sqrt(Math.max(0.01, 1 - (u / 47) ** 2 * 0.95 - (v / 48) ** 2 * 0.73)) * depth;
  const x = u * cos(yaw) + f * sin(yaw);
  const z = f * cos(yaw) - u * sin(yaw);
  return [x, v * cos(pitch) + z * sin(pitch), z];
}
function eye(g, p, c, d, alt) {
  const closed = clamp(p.blink + (p.wink && d < 0 ? p.wink : 0));
  const open = 1 - closed;
  const k = p.smile;
  const b = 4 + 7 * closed;
  const a = b - 15 * open;
  const bottom = b + 8 * open;
  const archDepth = a - closed * (5.6 + 2.1 * k);
  const rim = `M-10 ${b - closed} C-7 ${archDepth} 5 ${archDepth - 3 * open} 11 ${b - 2}`;
  // A closed eye is a curved stroke. The upper lash remains continuous.
  if (open > 0.072) {
    const lower = bottom - closed * (5.6 + 2.1 * k);
    const mask = path(g, `${rim} C8 ${lower + open} -7 ${lower + 4 * open} -10 ${b - closed}Z`, c.white);
    clip(g, mask, () => {
      ell(g, 0, a + 2, 16, 6, "#b6a7c965");
      const dx = clamp((p.lookX * 3.1 - 0.9 * p.face) * d - 0.78, -3, 2.7);
      const dy = clamp(p.pitch * 4 + p.lookY * 3, -3, 3);
      local(g, dx, dy, () => {
        const rx = alt ? 8.45 : 8.7;
        ell(g, 0, 1.6, rx, 12.1, tint(g, 0, -7, 0, 13, c.sclera, c.iris, c.glow), c.eye, 1);
        ell(g, 0, -1.4, 4.7, 7.9, tint(g, 0, -3, 0, 9, c.eye, c.sclera, c.iris));
        ell(g, -1, -3.2, 9, 4.6, c.eye + "66");
        path(g, "M-6 5Q-.7 11 6 5Q2 14 -3.5 10Z", c.glow + "ce");
        for (let i = 0; i < 6; i++) {
          const a = 0.5 + i * 0.43;
          ell(g, 6.4 * cos(a), 2.6 + 7 * sin(a), 0.48, 1.2, "#fff8c788", null, 0, -a + 1.46);
        }
        ell(g, -d * 3.2, -3, 2.75, 2.6, "#ffffff");
        ell(g, d * 4, -0.9, 0.95, 1.05, "#ffe4cd");
        star(g, 3.55, 6.2, 2.1, "#fffde9");
        ell(g, -2.5, 8.8, 0.91, 0.73, "#fffdf1");
      });
    });
    if (open > 0.48) stroke(g, `M3 ${lower + 0.25} Q7 ${lower + 0.7} 9 ${lower - 2.7}`, c.shadow, 0.72);
  }
  stroke(g, rim, c.eye, 3.2 - 0.57 * closed);
  path(g, `M5 ${b - 3 - 6 * open} Q11 ${b - 1} 15 ${b - 6} Q14 ${b - 2} 10 ${b + 0.5}Z`, c.eye);
  stroke(g, `M9 ${b - 4 * open - 2} l3.9 -4`, c.eye, 1.33);
  if (!alt) stroke(g, `M10 ${b - 1 - 2.3 * open} l4.3 -2.8`, c.eye, 1.27);
  stroke(g, `M-8 ${archDepth + 2} Q-3 ${archDepth - 4} 6 ${archDepth - 2}`, "#8c485d5c", 0.7);
  stroke(g, `M-7 ${-12.6 - k * 2} Q1 ${-16.8 - k} 7 -13.7`, c.under, 1.75);
}
function complexion(g, p, c, alt) {
  const f = p.face,
    q = p.pitch;
  const dx = sin(f) * 12,
    dy = q * 8;
  const cheek = path(
    g,
    `M-43 -6 C-45 18 -34 ${33 + dy} ${dx - 9} ${38 + dy}
 Q${dx} ${41.5 + dy} ${dx + 10} ${38 + dy} C38 31 44 16 43 -8 C41 -51 -43 -52 -43 -6Z`,
    tint(g, 0, -28, 4, 38, "#eda39b", [0.46, "#ffe7ca"], [0.74, "#fff0dc"], "#ffdbbd"),
    c.ink,
    1.45,
  );
  clip(g, cheek, () => {
    ell(g, dx, -28 + dy, 47, 26, "#e8918970");
    ell(g, dx, -30 + dy, 47, 25, "#ca6c7455");
    for (const d of [-1, 1]) {
      const [x, y, z] = mark(19.7 * d, 5, f, q);
      const [cx, cy] = mark(28 * d, 16, f, q);
      const w = clamp(0.46 + (0.64 * z) / 33, 0.45, 1.05);
      local(
        g,
        cx,
        cy,
        () => {
          ell(g, 0, 0, 14, 8, glow(g, 0, 0, 11, "#ff767594", "#ff84825b", "#fa8b8000"));
          for (let i = -1; i <= 1; i++) stroke(g, `M${i * 3 - 1} 2 l1.7 -3`, "#eb7475bd", 0.78);
          ell(g, -4, -1.6, 1.96, 0.65, "#fff9edc2");
        },
        0,
        w,
        1,
      );
      local(g, x, y, () => eye(g, p, c, d, alt), -d * 0.072 + p.face * 0.054, w * d, 1);
    }
    const [x, y] = mark(0, 23, f, q, 35);
    const [nx, ny] = mark(0, 15, f, q, 42);
    stroke(g, `M${nx - 0.91} ${ny + 0.7} l1.38 -.46`, "#cd7c6c", 0.97);
    local(
      g,
      x,
      y,
      () => {
        const k = p.smile;
        if (k > 0.01 || p.air > 0.25) {
          const opening = k * 4.8 + p.air * 2.9;
          const a = path(
            g,
            `M-4 -.6 Q.5 1 4 -.9 Q3 ${opening + 1.7} 0 ${opening + 1} Q-3 ${opening + 1} -4 -.6Z`,
            "#983e56",
            c.ink,
            1,
          );
          clip(g, a, () => ell(g, 0.4, opening + 1, 5, opening * 0.59, "#ff8a89"));
        } else {
          stroke(g, alt ? "M-3 0Q0 2 3 -.3" : "M-4 0Q-2 2.9 0 .4Q2.4 2.8 4 -.5", "#924956", 1.34);
        }
      },
      0.03,
      0.72 + 0.28 * cos(f),
      1,
    );
  });
}
function headFrame(g, r, p, fn) {
  const [x, y] = camera(p.head);
  local(g, x, y, fn, p.nod, r.head);
}
export function backHair(g, r, p) {
  const c = r.colors;
  headFrame(g, r, p, () => {
    const back = tint(g, 0, -54, 0, 47, c.lit, c.hair, c.shadow, c.under);
    path(
      g,
      "M-44 29 C-57 3 -56 -31 -26 -45 C6 -60 42 -39 48 -14 Q59 23 39 34 Q42 41 47 43 Q39 46 31 41 Q18 52 1 48 Q-14 52 -31 40 Q-40 46 -46 40 Q-39 39 -40 32Z",
      back,
      c.ink,
      1.95,
    );
    for (const d of [-1, 1]) {
      const a = d === 1 ? p.secondary.right : p.secondary.left;
      const tip = d === 1 ? p.secondary.rightTip : p.secondary.leftTip;
      const s = r.ponytail === "twist";
      const length = 60 * r.chain,
        half = length * 0.52;
      const root = 43 + 3 * d * sin(p.face),
        start = 8 + 4 * p.pitch;
      const x = half * sin(a + 0.21),
        y = half * cos(a + 0.21);
      const dx = length * 0.51 * sin(a * 0.55 + tip - 0.32),
        dy = length * 0.51 * cos(a * 0.55 + tip - 0.32);
      local(
        g,
        root * d,
        start,
        () => {
          const locks = tint(g, 0, 0, 4, length, c.shadow, c.hair, c.lit, c.shadow);
          // Project each link from its own moving frame so the root stays pinned.
          ribbon(
            g,
            [
              [0, 0, 6],
              [x * 0.46 + 3, y * 0.46, 13],
              [x, y, s ? 9 : 14],
              [x + dx * 0.55 + 2, y + dy * 0.56, 11],
              [x + dx - 5, y + dy, 5],
              [x + dx + 2, y + dy + 9, 0],
            ],
            locks,
            c.ink,
            1.6,
          );
          for (const f of [0.2, 0.45, 0.7]) {
            const w = (f - 0.44) * 20;
            ribbon(
              g,
              [
                [w, -3, 0],
                [x * 0.49 + w + 1, y * 0.53, 2.6],
                [x + w - 2, y, 1.1],
                [x + dx * 0.45 + w + 3, y + dy * 0.47, 1.9],
                [x + dx + w - 2, y + dy + 4, 0],
              ],
              f === 0.45 ? c.lit : c.shadow + "bc",
            );
          }
          if (s)
            for (let i = 0; i < 3; i++) {
              const u = 0.41 + i * 0.235;
              const cx = u < 0.52 ? x * u * 1.9 : x + dx * (u - 0.52) * 2;
              const cy = u < 0.52 ? y * u * 1.9 : y + dy * (u - 0.52) * 2;
              local(
                g,
                cx,
                cy,
                () => {
                  path(
                    g,
                    "M-10 -8 Q-1 -11 11 -5 Q12 4 -6 10 Q-12 6 -10 -8Z",
                    tint(g, -9, 0, 7, 0, c.shadow, c.hair, c.lit),
                    c.under,
                    0.98,
                  );
                  stroke(g, "M-4 4 Q5 0 8 -4", c.flare + "92", 1.2);
                },
                i % 2 ? 0.36 : -0.24,
                i % 2 ? -1 : 1,
                1,
              );
            }
          local(
            g,
            x + dx - 3,
            y + dy,
            () => {
              path(g, "M0 0Q13 0 9 11L4 9L2 14Z", c.accent, c.ink, 1.12);
              path(g, "M0 0Q-6 11 -12 8L-9 4L-13 0Z", c.accent, c.ink, 1.12);
              star(g, 0, 0, 5, c.trim, c.ink, 1);
            },
            -tip,
          );
        },
        0,
        d,
        1,
      );
    }
  });
}
function badge(g, r, p) {
  const c = r.colors,
    alt = r.crest === "moon";
  if (alt) {
    path(
      g,
      "M5 -10 A11 11 0 1 0 10 5 A10 10 0 0 1 5 -10Z",
      tint(g, 0, -10, 0, 10, "#fffdda", c.trim, "#d18157"),
      c.ink,
      1.12,
    );
    star(g, 6, 0, 5.4, c.white, c.ink, 0.69, 0.39);
    star(g, -15, 1, 3.8, c.trim, c.ink, 0.8);
  } else {
    path(
      g,
      "M-4 6 Q-12 -3 -6 -11 Q-3 -6 -1 -6 Q0 -14 9 -17 Q6 -9 5 -8 Q10 -12 15 -11 Q12 -4 5 -2 Q12 -4 12 -2 Q6 5 -4 6Z",
      tint(g, 3, -15, 3, 7, c.white, "#ffe5b8", c.trim),
      c.ink,
      1.1,
    );
    stroke(g, "M-4 4 Q-1 -3 4 -8", "#d2954f", 1.2);
    gem(g, -5, 6, 5, c.iris, c.under);
  }
}
function beret(g, r, p) {
  const c = r.colors,
    alt = r.crest === "moon";
  const d = r.side,
    tuft = p.secondary.tuft,
    ang = sin(p.face) * d;
  const base = alt ? c.cloth : c.accent;
  local(
    g,
    2 * d + ang * 4,
    -36 + 5 * p.pitch,
    () => {
      local(
        g,
        -5,
        -23,
        () => {
          path(g, "M-4 0 Q-7 -6 -1 -10 Q4 -13 8 -11 Q0 -6 2 0 Z", c.trim, c.ink, 1.28);
        },
        tuft * 0.8,
      );
      const top = path(
        g,
        "M-44 0 C-43 -20 -14 -30 11 -27 Q41 -25 46 -12 C53 2 33 4 30 10 Q-6 0 -40 9Z",
        tint(g, -3, -29, 2, 8, alt ? "#baa2ed" : "#ffcab1", base, alt ? "#362b5c" : "#bf3b51"),
        c.ink,
        1.8,
      );
      clip(g, top, () => {
        path(g, "M-45 0 Q-25 -9 -12 -6 Q7 -2 17 -12 Q33 5 51 -4 L49 13 H-50Z", c.ink + "30");
        stroke(g, "M-24 -10 Q-21 -18 -6.5 -25 M23 -8Q18 -22 5 -26", c.ink + "7a", 0.87);
        stroke(g, "M-34 -13Q-26 -22 -8 -24", c.flare + "d5", 1.9);
        stroke(g, "M-45 -3 Q-19 -14 40 -7", c.trim, 1.43);
        star(g, -27, -12.2, 2.86, c.white);
        star(g, -21, -15, 1.38, c.trim);
      });
      path(
        g,
        "M-42 1 Q-14 -9 32 -1 L33 9 Q-7 1 -40 11Z",
        tint(g, -43, 5, 41, 4, c.clothLo, c.clothHi, c.clothLo),
        c.ink,
        1.42,
      );
      stroke(g, "M-39 8 Q-12 -.8 31 6", c.trim, 1.2);
      for (let i = 0; i < 6; i++) star(g, -34 + 7 * i, 4.5 - 4 * Math.sin(i * 0.38), 1.52, c.trim);
      local(g, 26 + 6 * ang, 0, () => badge(g, r, p), 0.16 - tuft * 0.16);
    },
    d * 0.19,
    d,
    1,
  );
}
function fringe(g, r, p) {
  const c = r.colors,
    alt = r.crest === "moon";
  const f = p.face,
    ang = sin(f),
    shift = ang * 21,
    drop = p.pitch * 21;
  const wave = p.secondary.tuft;
  const high = tint(g, 0, -46, 0, 22, c.shadow, c.lit, c.hair, c.shadow);
  for (const d of [-1, 1]) {
    const y = -10 + drop * 0.7;
    const edge = clamp(37 + 8 * d * ang, 27, 44);
    const tip = clamp(edge + 3 + 3 * d * wave, 28, 44);
    local(
      g,
      0,
      0,
      () => {
        const lock = path(
          g,
          `M${edge - 18} -33 Q46 -45 50 -3 Q51 24 ${tip + 8} 35 Q${tip} 44 ${tip - 8} ${alt ? 48 : 38}
       Q${tip} 29 ${edge - 2} 13 C${edge + 3} 2 ${edge - 9} ${y} ${edge - 18} -33Z`,
          high,
          c.ink,
          1.43,
        );
        clip(g, lock, () => {
          ribbon(
            g,
            [
              [42, -28, 0],
              [45, -8, 3],
              [46, 11, 1.2],
              [tip - 1, 34, 0],
            ],
            c.flare + "6c",
          );
          stroke(g, `M45 -25 Q52 18 ${tip - 2} 33`, c.under + "a0", 0.9);
          path(g, "M36 -9L51 -15V-10L39 -3Z", c.flare + "ab");
        });
        if (d === -r.side) {
          local(
            g,
            edge + 3.5,
            -1,
            () => {
              stroke(g, "M-4 -2 L5 1 M-4 1 L4 4", c.ink, 3.4);
              stroke(g, "M-4 -2 L5 1 M-4 1 L4 4", c.trim, 1.9);
              star(g, 5, 2.3, 3.45, c.white, c.ink, 0.6);
            },
            0.21 + ang * 0.22,
          );
        }
      },
      0,
      d,
      1,
    );
  }
  const lock = alt
    ? "M-46 -16 Q-40 -35 -12 -46 L17 -41 Q43 -35 44 -7 Q32 -8 20 -20 Q22 -15 28 -9 Q15 -8 4 -22 Q2 -9 -10 -5 Q-8 -11 -9 -16 Q-23 -4 -29 -6 L-25 -12 Q-42 0 -45 6Z"
    : "M-46 -12 Q-46 -40 -15 -46 L16 -44 Q39 -39 45 -14 Q45 -1 40 4 Q32 -3 27 -18 Q27 -12 30 -9 Q19 -10 11 -20 Q12 -5 1.5 1 Q5 -7 .5 -13 Q-5 -6 -16 -7 Q-13 -9 -12 -15 Q-25 -6 -32 -7 L-27 -14 Q-37 -9 -45 4Z";
  local(
    g,
    shift * 0.77,
    drop,
    () => {
      const arc = path(g, lock, tint(g, -2, -44, 3, 2, c.shadow, c.hair, c.lit, c.hair), c.under, 1.24);
      clip(g, arc, () => {
        path(g, "M-50 -15 Q-20 -35 24 -30 Q-6 -22 -50 -8Z", c.under + "35");
        ribbon(
          g,
          [
            [-26, -29, 0],
            [-18, -26, 3],
            [-20, -13, 1],
            [-32, -6, 0],
          ],
          c.hair + "ce",
        );
        stroke(g, "M5 -31 Q1 -18 -10 -11 M16 -26 Q20 -15 29 -11 M-32 -27 Q-30 -18 -40 -8", c.shadow + "a3", 0.8);
        path(
          g,
          "M-42 -17 Q-29 -25 -11 -23 L-15 -21 L-7 -21 L-12 -16 Q-30 -20 -39 -13Z M1 -21L8 -22L6 -18L0 -18Z M14 -22L24 -20L23 -16L14 -18Z M32 -18L41 -15L40 -11L34 -14Z",
          c.flare + "b4",
        );
        ell(g, -23, -20, 3.3, 1.3, c.flare);
      });
    },
    wave * 0.065,
    1 - 0.19 * abs(ang),
    1,
  );
  beret(g, r, p);
}
export function head(g, r, p) {
  const c = r.colors;
  headFrame(g, r, p, () => {
    for (const d of [-1, 1]) {
      local(
        g,
        d * 40,
        11,
        () => {
          ell(g, 0, 0, 7, 8, "#ffddc0", c.ink, 1.35);
          ell(g, 2, 0, 3, 4, "#f1978e");
          gem(g, 3, 6, 3.3, c.iris, c.ink);
        },
        0,
        d,
        1,
      );
    }
    complexion(g, p, c, r.crest === "moon");
    fringe(g, r, p);
  });
}
