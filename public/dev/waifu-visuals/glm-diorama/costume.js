import { ink, plum, frost, move, add, mix, angle, d, clamp, between } from "./ink.js";

function bow(p, point, tilt, size, button = true) {
  const { path, drawAt, grad, pin, line } = p;
  drawAt(
    point,
    tilt,
    () => {
      for (const side of [-1, 1])
        drawAt(
          [0, 0],
          -0.04,
          () => {
            path(
              "M0 0Q4 3 7.9 8L5 7.3L3.84 9.47L-.25 1Z",
              grad(1, 3, 5, 1, "#191421", "#312841", "#101121"),
              ink,
              0.47,
            );
            path(
              "M.3 .05Q4.2 -3.68 8 -3Q7 -1.78 8.68 3.6Q4.53 1.55 .3 1Z",
              grad(1, 4, 4, -4, "#14152b", "#080913", "#3d3547", "#13131c"),
              ink,
              0.56,
            );
            line(
              [
                [2, 1],
                [5, 1.72],
                [8, 2.95],
              ],
              "#375295",
              0.65,
            );
            line(
              [
                [1, -0.36],
                [4, -2],
                [7, -2.19],
              ],
              "#5771b0",
              0.49,
            );
            path("M1 .39L6 -1.25L5 .2L7.06 1.5Z", "#111122");
            path("M1.2 1L4 3.4L6 7L4.7 5.8Z", "#344276");
          },
          side,
          1,
        );
      if (button) pin(0, 0.2, 5.68, -0.36);
      else p.jewel(0, 0, 2.58);
    },
    size,
  );
}

export function torso(p, a) {
  const { path, drawAt, oval, grad } = p;
  const turn = a.chest || 0;
  const length = d(a.shoulder, a.hip);
  const bend = angle(a.shoulder, a.hip) - Math.PI / 2;
  drawAt(a.shoulder, bend, () => {
    const s = length / 19;
    drawAt(
      [0, 0],
      0,
      () => {
        path(
          "M-9.48 -1Q-6.35 -4.8 -4.9 -3Q-.4 .39 4.71 -3.6Q7.94 -4.67 10.55 .32L8.31 9.1L7.2 17.9H-7.64L-8.43 10.62Z",
          grad(-9, 4, 8, 6, "#877597", "#fff8fd", "#e6ddef", "#fffefc", "#b4a4ca"),
          ink,
          0.84,
        );
        path("M-8.7 7L-4.61 12.4L-6.34 5L-3 9L-1.14 7L5.7 12L8.54 5.3L7.09 18H-7Z", "#695c8267");
        for (let i = 0; i < 3; i++) oval(0.62 - 5.1 * turn, 9.72 + i * 1.88, 0.46, 0.56, "#29407e", plum, 0.24);
        path(
          "M-8.51 10.42L-.5 13.6L8.59 10.54L8.71 18.6L.42 20L-8.64 18.71Z",
          grad(-8, 9, 10, 16, "#120f20", "#453950", "#201928", "#0a0910"),
          ink,
          0.7,
        );
        path("M-8.32 13.11L.6 15L8.76 12.47M-8 15.82L0 17.6L8.74 14.67", null, "#9192bb", 0.37);
        for (const s of [-1, 1])
          drawAt(
            [0, 0],
            0,
            () => {
              for (let j = 0; j < 5; j++) {
                const x = 3.5 + j * 1.6,
                  y = -2 + (0.42 * j) ** 2;
                oval(x, y, 1.7, 2.76, grad(x - 1, y, x + 1, y - 0.4, "#a596bd", "#fff", "#ded4ed"), plum, 0.28, 0.4);
              }
            },
            s,
            1,
          );
      },
      1,
      s,
    );
    bow(p, [1.75 * a.yaw - 4.11 * turn, 0.98 + turn * 1.2], a.fringe - turn * 0.19, 0.99 - 0.13 * turn);
  });
}

export function dress(p, a) {
  const { clip, path, curve, grad, blob, line, drawAt, jewel } = p;
  const l = Math.max(1, d(a.hip, a.hem));
  const [tx, ty] = [(a.hem[0] - a.hip[0]) / l, (a.hem[1] - a.hip[1]) / l];
  const turn = a.turn || 0;
  const lift = a.lift || 0;
  const w = a.skirtWidth,
    ground = a.ground;
  // Project the flared skirt onto its axis. Fabric in contact with the
  // surface changes folds while the waist and jewel stay attached.
  const at = (u, t, delta = 0) => {
    const width = mix(8.63, w, t * (0.66 + 0.34 * t));
    // A high knee pushes the leading pleats up. The train hangs back,
    // then rolls past the belt as the step lands.
    const swing = a.swing || 0;
    const flare = (lift * (1 - u) * 1.82 + swing * u * 1.87 + turn * Math.cos(4 * u + swing) * 1.29) * t * t;
    const dist = t * l + delta - flare + (1 - u * u) * 3.05 * t + Math.sin(u * 17.3 + a.skirtSway) * 0.52 * t;
    const across =
      u * width + Math.sin(t * Math.PI) * (a.skirtSway + u * (1.92 + lift * 2.47)) + 2.7 * lift * u * t * t;
    return [a.hip[0] + tx * dist + ty * across, Math.min(ground - 1.5, a.hip[1] + ty * dist - tx * across)];
  };
  const pointList = (arr) => arr.map(([u, t, k]) => at(u, t, k));
  const panel = (arr, col, st = null, sw = 0.56) => path(p.poly(pointList(arr)), col, st, sw);
  const edge = (a, b, n, t, offset = 0) => Array.from({ length: n + 1 }, (_, i) => at(mix(a, b, i / n), t, offset));
  // Scalloped petticoat
  const n = 22;
  const ruffle = [...edge(-1, 1, n, 0.9), ...edge(1, -1, n, 1, 3)];
  path(curve(ruffle, true), grad(...at(-1, 1), ...at(1, 1), "#272138", "#645578", "#292033", "#514565"), ink, 0.84);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1,
      y = x + 2 / n;
    blob(
      [at(x, 0.88), at(x, 1, 2.84), at(y, 1, 3.56 - (i % 2)), at(y, 0.91)],
      grad(...at(x, 1), ...at(y, 1), "#211d36", "#72637e", "#524866", "#292438"),
      ink,
      0.35,
    );
  }
  const shape = path(
    curve([...edge(-1, 1, 7, 0), at(1, 0.46), ...edge(1, -1, 20, 1), at(-1, 0.52)], true),
    grad(...at(-1, 0.8), ...at(1, 0.8), "#2c233b", "#14111d", "#4b3e52", "#130e1a", "#392a41", "#221b2d", "#100e19"),
    ink,
    0.82,
  );
  clip(shape, () => {
    for (let i = 0; i < 14; i++) {
      const u = -1 + i / 7;
      panel(
        [
          [u, 0.04],
          [u - 0.074, 0.65],
          [u - 0.11, 1.15],
          [u, 0.98],
          [u + 0.08, 1.1],
          [u + 0.028, 0.7],
        ],
        i % 2 ? "#0906139e" : "#e5dbff14",
      );
    }
    line(edge(-1, 1, 14, 0.96), "#dccfe6", 0.52);
    line(edge(-1, 1, 14, 0.93), "#76698d", 0.25);
    const bias = mix(0.19 * a.yaw - 0.065 - 0.27 * turn, -0.25, a.panel);
    const ap = (u, t, yd) => at(u * (1 + 0.27 * a.panel - 0.19 * turn) + bias + t * 0.09 * (a.swing || 0), t, yd);
    const white = path(
      curve(
        [
          ap(-0.31, 0.02),
          ap(0.34, 0.01),
          ap(0.42, 0.62),
          ap(0.43, 1.01),
          ap(0.05, 1.03),
          ap(-0.44, 1),
          ap(-0.43, 0.63),
        ],
        true,
      ),
      grad(...ap(-0.44, 0.53), ...ap(0.42, 0.53), "#9985ac", "#f4eef6", "#fffcff", "#eee6f0", "#b9afcb"),
      ink,
      0.4,
    );
    clip(white, () => {
      for (const u of [-0.36, -0.18, 0.13, 0.25]) {
        path(p.poly([ap(u * 0.48, 0.05), ap(u - 0.09, 0.93), ap(u + 0.029, 0.84)]), "#ac90ad41");
      }
      line([ap(-0.34, 0.44), ap(-0.4, 0.91), ap(0, 0.98), ap(0.32, 0.89), ap(0.33, 0.5)], "#706684", 0.43);
      for (const [u, t, s] of [
        [0, 0.5, 0.72],
        [0, 0.55, 0.45],
        [0, 0.6, 0.32],
      ]) {
        const [px, py] = ap(u, t);
        path(
          p.poly([
            [px - s, py],
            [px, py + s * 1.14],
            [px + s, py],
            [px, py - s * 1.14],
          ]),
          "#493d58",
        );
      }
      for (const [i, row] of ["01010", "00100", "11111", "00100", "01010"].entries()) {
        for (const [j, bit] of [...row].entries()) {
          if (bit === "0") continue;
          const [px, py] = ap(0, 0.746);
          const size = 0.92;
          p.drawAt([px, py], Math.atan2(tx, ty) * -1, () =>
            path(
              p.poly([
                [(j - 2.44) * size, (i - 2.44) * size],
                [(j - 1.56) * size, (i - 2.44) * size],
                [(j - 1.56) * size, (i - 1.56) * size],
                [(j - 2.44) * size, (i - 1.56) * size],
              ]),
              "#21192c",
            ),
          );
        }
      }
      for (const side of [-1, 1]) {
        line([ap(side * 0.32, 0.52), ap(side * 0.32, 0.87), ap(side * 0.12, 0.89)], "#675671", 0.31);
        line([ap(side * 0.23, 0.84), ap(0, 0.94)], "#8f7e91", 0.4);
      }
      jewel(...ap(0, 0.89), 1.86);
    });
    for (const side of [-1, 1]) {
      const pt = (u, t) => at(side * u + bias, t);
      const pts = [pt(0, 0), pt(1.13, -0.08), pt(1.1, 0.47), pt(0.62, 0.79), pt(0.41, 0.46)];
      const white = curve(
        [
          pt(0.46, 0.39),
          pt(0.98, 0.48),
          pt(1.02, 0.82),
          pt(0.88, 0.81),
          pt(0.83, 0.87),
          pt(0.74, 0.79),
          pt(0.68, 0.84),
          pt(0.64, 0.74),
          pt(0.53, 0.78),
        ],
        true,
      );
      path(
        white,
        grad(...pt(0.44, 0.49), ...pt(0.92, 0.75), "#594b69", "#cfc2d7", "#fffafd", "#e0d5e8", "#fff"),
        plum,
        0.35,
      );
      for (const j of [0.6, 0.76, 0.93]) {
        path(p.poly([pt(j - 0.028, 0.54), pt(j - 0.1, 0.79), pt(j + 0.08, 0.71)]), "#95829f64");
        line([pt(j - 0.03, 0.6), pt(j - 0.04, 0.74)], "#a692ac", 0.21);
      }
      path(p.poly(pts), grad(...pt(0.39, 0.69), ...pt(1, 0.2), "#564461", "#191524", "#3b314b", "#131122"), ink, 0.68);
      line([pt(0.4, 0.37), pt(0.64, 0.74), pt(1.09, 0.42)], "#ddd3e7", 0.5);
      path(p.poly([pt(0.71, 0.69), pt(0.94, 0.22), pt(0.95, 0.5)]), "#0a0a1491");
      const [x, y] = pt(0.66, 0.56);
      jewel(x, y, 1.53, "#9787b0");
    }
    const flap = (u, t) => at(u + mix(bias - 0.19, -0.024, a.panel), t);
    path(p.poly([flap(-0.4, -0.05), flap(0.48, 0.01), flap(0.38, 0.32), flap(-0.17, 0.47)]), "#211b2b", ink, 0.51);
    line([flap(-0.41, 0.05), flap(-0.16, 0.42), flap(0.26, 0.31)], "#d9d1ee", 0.42);
  });
  const belt = angle(a.hip, a.hem) - Math.PI / 2;
  for (let i = 0; i < 12; i++) {
    const t = i / 11,
      [x, y] = at(mix(-0.9, 0.33, t), 0.024, Math.sin(Math.PI * t) * 3.25);
    p.oval(x, y, 0.63, 0.46, null, "#e4d9e7", 0.37, belt + t);
  }
  drawAt(at(0.69 + a.panel * 0.14, 0.05 * a.panel), belt * 0.45 + 1.14 * a.low, () => {
    bow(p, [0, 0], -0.11, 0.87);
    const x = a.ribbon * 7.32;
    line(
      [
        [-1, 1],
        [x, 9],
      ],
      "#ada7cf",
      0.64,
    );
    jewel(x * 0.43, 4.24, 1.32);
    jewel(x, 9.42, 1.68, "#315ca4", -a.ribbon);
    path(
      p.poly([
        [x, 10],
        [x + 1.31, 16],
        [x - 0.92, 15.04],
      ]),
      "#dfd6e7",
      ink,
      0.34,
    );
  });
}

export function boot(p, point, side, turn, tilt, profile = 0) {
  const { path, drawAt, line, grad, oval } = p;
  // Keep the heel and toe on the same sole. The toe points through the
  // front view, so a turn doesn't flip a planted boot in one frame.
  const toe = clamp(turn * 1.71 + (side ? 0.17 : -0.32), -1, 1);
  const shift = toe * 1.84;
  drawAt(
    point,
    tilt,
    () => {
      path(
        "M-3.07 -11.87Q-.03 -13.08 2.77 -11.82L2.98 -6.3L2.44 -3.43L-3.3 -4.32Z",
        grad(-4, -8, 3, 0, "#87799c", "#fffaff", "#cec2df", "#e8dfed"),
        ink,
        0.58,
      );
      for (let j = -2; j <= 2; j++)
        oval(j * 1.23, -11.42, 1.37, 1.76, grad(0, -13, 0, -9, "#d2c1df", "#fff", "#8a799d"), plum, 0.29);
      // Three-quarter boot. Hold the heel under the shin as the toe
      // rolls out, and use a darker lace and sole on the far foot.
      if (profile > 0.54) {
        path(
          "M-3 -9 Q-3 -5 -6 -4 Q-9 -2 -6 -.7 L2 -.6 Q4 -3 2.8 -9 Z",
          grad(-6, -6, 3, -3, "#c4b5d8", "#fffbff", side ? "#877297" : "#cdbed7"),
          ink,
          0.54,
        );
        path("M-2.9 -8.9 Q-.3 -8.1 2.73 -8.9 L2.96 -4.1 Q2.1 -2.6 .2 -3.2 L-.7 -6Z", "#76678c88");
        path(
          "M-7 -.54 C-9 -1 -7.28 -4.02 -5.52 -3.94 Q-4 -4 -2.63 -2.83 Q.8 -2.16 2.91 -3.1 L3 -.4 Q1.5 .1 .3 -.25 L-.22 -1.13 Q-4 .1 -7 -.54Z",
          grad(-5, 0, -4, -4, "#090711", "#423750", "#100e1a"),
          ink,
          0.55,
        );
        path("M-7.45 -1.2 Q-4 -.57 -1.3 -1.7 M.68 -1.5 L2.84 -1.76", null, "#c3b6ce", 0.28);
        oval(-6, -2.98, 1, 0.3, side ? "#b5a1c5" : "#fdfaff", null, 0, -0.35);
        for (let j = 0; j < 3; j++) {
          const i = j * 0.6;
          path(
            p.poly(
              [
                [-3.58 - i, -8.9 + j * 1.39],
                [-1.18 - i, -7.8 + j * 1.39],
                [-3.81 - i, -7.48 + j * 1.39],
              ],
              false,
            ),
            null,
            ink,
            0.47,
          );
        }
        bow(p, [-1.9, -10.38], -0.16, 0.43, false);
        return;
      }
      const sole = new Path2D();
      sole.moveTo(-2.8, -8.9);
      sole.quadraticCurveTo(-2.89, -5.92, shift - 3.4, -4.45);
      sole.bezierCurveTo(shift - 4.52, -3.21, shift - 4.88, -0.54, shift - 2.22, -0.33);
      sole.quadraticCurveTo(shift + 4.4, 0.33, shift + 3.69, -3.36);
      sole.lineTo(2.81, -8.9);
      sole.closePath();
      path(sole, grad(-3, -5, 3.2, -7, "#ae9ab6", "#fff8ff", "#fdf5ff", "#b19dc6"), ink, 0.61);
      drawAt([shift, -0.28], 0, () => {
        path(
          "M-3.63 -2.1Q-3.56 -4.01 -.4 -3.92Q3.34 -3.98 3.88 -1.73Q4 -.2 1.99 0L-2.4 .11Q-4.34 0 -3.63 -2.1Z",
          grad(-3, 0.1, 2, -3.2, "#110f19", "#262133", "#0f0b16"),
          ink,
          0.58,
        );
        oval(-1.46, -2.76, 0.91, 0.27, "#faf4ff", null, 0, -0.34);
        path("M-3.6 -1.16Q-.72 -.51 3.62 -1.28", null, "#b6aac5", 0.25);
      });
      for (let i = 0; i < 3; i++) {
        const y = -4.9 - i * 1.53,
          k = (1 - i * 0.29) * shift * 0.74;
        line(
          [
            [k - 1.46, y],
            [k + 1.4, y - 1.31],
          ],
          ink,
          0.48,
        );
        line(
          [
            [k + 1.33, y],
            [k - 1.53, y - 1.4],
          ],
          ink,
          0.48,
        );
        oval(k - 1.41, y, 0.2, 0.25, "#b9aecc");
      }
      bow(p, [shift * 0.48, -10.38], 0, 0.46, false);
    },
    1,
    1,
  );
}

function sleeve(p, from, to, upper, shade) {
  const { path, drawAt, line, grad, oval } = p;
  const len = Math.max(2, d(from, to));
  const w = upper ? 4.52 : 5.52;
  drawAt(
    from,
    angle(from, to),
    () => {
      const shape = new Path2D();
      shape.moveTo(-2.2, 0);
      shape.bezierCurveTo(-1.85, -w - 1, len * 0.58, -w - 2, len - 1.2, -w * 0.61);
      shape.quadraticCurveTo(len + 3, 0, len - 1, w * 0.74);
      shape.bezierCurveTo(len * 0.62, w + 2, -3, w, -2.2, 0);
      path(
        shape,
        grad(
          0,
          -w,
          1.44,
          w,
          ...(shade ? ["#bcaed2", "#e8dced", "#8b80a9"] : ["#e7d9f0", "#fffbff", "#f7edf5", "#bfb3d4"]),
        ),
        ink,
        0.63,
      );
      path(
        p.poly([
          [len * 0.27, -w * 0.91],
          [len * 0.38, -w * 0.65],
          [len * 0.77, -w * 0.83],
          [len * 0.46, -w * 0.49],
          [len * 0.44, -w * 0.1],
        ]),
        "#b2a3c054",
      );
      path(
        p.poly([
          [len * 0.68, 3.1],
          [len * 0.59, 4.48],
          [len * 0.32, 4.33],
          [len * 0.67, 5.28],
          [len - 0.78, 1],
        ]),
        "#6f5d8a41",
      );
      p.clip(shape, () => {
        const edge = (u, v) => [len * u, w * v];
        const fold = (points, color) => path(p.poly(points.map(([u, v]) => edge(u, v))), color);
        fold(
          [
            [0.03, -0.32],
            [0.25, -0.94],
            [0.64, -0.98],
            [0.42, -0.59],
            [0.62, -0.73],
            [0.34, -0.17],
            [0.4, -0.69],
            [0.15, -0.24],
          ],
          "#b8a1c433",
        );
        fold(
          [
            [0.09, 0.46],
            [0.39, 0.12],
            [0.76, 0.09],
            [0.54, 0.24],
            [0.76, 0.37],
            [0.34, 0.2],
            [0.55, 0.51],
          ],
          "#c6b2d333",
        );
        fold(
          [
            [0.16, 0.92],
            [0.42, 0.57],
            [0.82, 0.46],
            [0.62, 0.56],
            [0.59, 0.8],
            [0.91, 0.63],
            [0.78, 1.02],
            [0.34, 1.2],
          ],
          "#84729b56",
        );
        fold(
          [
            [0.03, -0.23],
            [0.23, -0.74],
            [0.19, -0.46],
            [0.46, -0.7],
            [0.32, -0.34],
            [0.13, -0.19],
          ],
          "#fffaff94",
        );
        line([edge(0.42, -0.6), edge(0.53, -0.71), edge(0.81, -0.49)], "#e6d8ee", 0.41);
      });
      if (upper) {
        // Pleats from the shoulder seam fan towards the velvet arm band.
        // Keep them in the upper sleeve's frame as the elbow bends.
        const center = len * 0.61;
        p.clip(shape, () => {
          path(
            p.poly([
              [-1, -3.8],
              [center * 0.11, -2.64],
              [center * 0.33, -3.7],
              [center * 0.86, -4.31],
              [center * 0.31, -2.6],
              [center * 0.21, -1.11],
              [center * 0.16, -1.79],
              [center * 0.41, 2.05],
              [center * 0.03, 0.11],
              [-1.52, 3.44],
            ]),
            "#77658747",
          );
          path(
            p.poly([
              [center - 1.38, 0.62],
              [center * 0.18, 4.14],
              [center * 0.53, 2.06],
              [0.68, 3.11],
              [center * 0.71, 0.64],
              [center - 1.38, -2.36],
            ]),
            "#9c87ac5c",
          );
          line(
            [
              [center * 0.09, 3.51],
              [center * 0.22, 1.37],
              [center * 0.11, -0.76],
            ],
            "#fffdfb",
            0.46,
          );
        });
        path(
          "M-0.84 -3.21Q-3.13 -3.19 -2.92 -1.14Q-4.3 -.21 -3.16 1.43Q-3.48 3.18 -1.5 3.07L.31 4.19Q-1.05 2.69 -.42 1.5L-.91 .28Q-.19 -.79 -.73 -1.9L.47 -3.74Z",
          grad(-3.1, -1.65, 0.49, 2.41, "#c1b3d3", "#fffcff", "#d9cbe2", "#f5eef9", "#91809d"),
          plum,
          0.32,
        );
        path("M-2.87 -1.07L-.79 -1.77L-1.76 -.8ZM-3.23 1.5L-.91 .24L-1.43 1.48Z", "#68557873");
        path(
          p.poly([
            [center - 1.5, -5.24],
            [center + 1, -5.12],
            [center + 1.3, 5.04],
            [center - 1.52, 5.2],
          ]),
          "#261e34",
          ink,
          0.32,
        );
        for (let j = -2; j <= 2; j++)
          oval(
            center + 1.39,
            2.1 * j,
            1.42,
            1.37,
            grad(center, 0.1, center + 3, 0.7, "#1c182b", "#4c4357", "#2b2134"),
            ink,
            0.25,
          );
        p.pin(center, -0.73, 3.49, -0.9);
      } else {
        line(
          [
            [len * 0.27, 3.61],
            [len * 0.52, 4.47],
            [len * 0.72, 4.51],
          ],
          "#b5a3c4",
          0.37,
        );
        for (let j = -2; j <= 2; j++) {
          const x = len - 0.72 + 0.23 * Math.abs(j),
            y = 1.64 * j;
          oval(
            x,
            y,
            1.69,
            1.23,
            grad(x - 1.5, y - 1.3, x + 1.3, y + 1, "#74678c", "#fffbff", "#eee9f5", "#9386a1"),
            plum,
            0.29,
            j * 0.34,
          );
          path(
            p.poly([
              [x + 0.2, y - 0.77],
              [x - 0.64, y + 0.37],
              [x + 0.87, y + 0.77],
            ]),
            "#82719768",
          );
        }
        path(
          p.poly([
            [len - 3, -4.35],
            [len - 1.77, -4.31],
            [len - 2.06, 4.61],
            [len - 3.18, 4.46],
          ]),
          "#43324e",
          ink,
          0.25,
        );
        p.jewel(len - 2.27, 1, 1.12);
      }
    },
    1,
    1,
  );
}

// Endpoint in hand space is the knuckle, so a released palm can open and
// reach beyond it. The elbow follows a two-link solution with a fixed bend.
export function arm(p, a, index) {
  const side = index ? 1 : -1;
  const [x, y, r] = a.hands[index];
  const wrist = move([x, y], -3.05, 0, r);
  const turn = a.chest || 0,
    swing = a.swing || 0;
  const shoulder = add(a.shoulder, [
    side * (9.4 - 5.5 * a.low - 3.6 * turn + 2.9 * swing),
    side * (1.15 * a.low + turn * 0.89 + 1.44 * swing),
  ]);
  const len = d(shoulder, wrist);
  // At full extension advance the shoulder girdle rather than stretching the forearm.
  if (len > 30) {
    const f = clamp((len - 30) / len, 0, 0.35);
    shoulder[0] = mix(shoulder[0], wrist[0], f);
    shoulder[1] = mix(shoulder[1], wrist[1], f);
  }
  const pole = (index ? -1 : 1) * (1 - a.low) + a.low;
  const amplitude = Math.sqrt(Math.max(0, 11.24 ** 2 - (len * 0.47) ** 2));
  const bend = clamp(pole * amplitude, -12.16, 12.16);
  const angled = move(between(shoulder, wrist, 0.47), 0, bend, angle(shoulder, wrist));
  if (turn) {
    const elbowSide = index ? 1 : -1;
    const reach = elbowSide * swing;
    // Lead with the elbow on the backswing, let the wrist trail on
    // the forward swing. Keep the far sleeve behind the bodice.
    angled[0] = mix(angled[0], mix(shoulder[0], wrist[0], 0.47) + 4.8 + reach * 2.2, turn);
    angled[1] = mix(angled[1], mix(shoulder[1], wrist[1], 0.5) + 3.9 - reach * 2.2, turn);
  }
  const [bx, by, , roll] = a.book;
  const contact = move([bx, by], index ? 11.82 : -9.88, index ? 0.64 : 1.15, roll - 0.207);
  const elbow = between(angled, contact, a.hug);
  elbow[1] = Math.min(a.ground - 5.6, elbow[1]);
  sleeve(p, shoulder, elbow, true, index === 1 && a.low > 0.7);
  sleeve(p, elbow, wrist, false, index === 1 && a.low > 0.7);
  hand(p, a, index);
}

export function hand(p, a, index) {
  const [x, y, r, spread] = a.hands[index];
  const { drawAt, path, grad, line, oval } = p;
  drawAt(
    [x, y],
    r,
    () => {
      const fill = grad(0, -2.62, 0, 2.8, "#ffe3db", "#fff3e9", "#f4b7ad");
      const edge = "#8c4246";
      if (spread < 0.17) {
        path(
          "M-3.28 -1.95Q-2.03 -3.17 -.38 -2.73Q.71 -3.38 1.42 -2.45Q2.36 -2.43 2.67 -1.36Q3.62 -.5 2.63 .47Q3.36 2.11 1.27 2.45Q.29 3.17 -1 2.65L-3.36 1.82Z",
          fill,
          edge,
          0.48,
        );
        path("M-.53 -2.7Q-1.42 -.88 .77 -.6", null, "#d48879", 0.31);
      } else {
        for (let k = -2; k <= 2; k++) {
          const dist = k === -2 ? 3.48 : 4.86 - Math.abs(k) * 0.55;
          drawAt([k === -2 ? -0.5 : 0.7, k * 0.86], k * spread * 0.36, () => {
            const finger = new Path2D();
            finger.moveTo(-1, -0.81);
            finger.lineTo(dist * spread - 0.29, -0.65);
            finger.quadraticCurveTo(dist * spread + 1.25, 0, dist * spread - 0.29, 0.68);
            finger.lineTo(-1, 0.83);
            path(finger, fill, edge, 0.37);
          });
        }
        oval(-0.15, 0, 2.61, 2.32, fill);
        path("M-3.08 -1.94Q-2.39 -2.46 -.77 -2.34M-3 1.82Q-1 2.64 .76 2.2", null, edge, 0.41);
        line(
          [
            [-0.42, 0.08],
            [0.57, 0.64],
          ],
          "#c77770",
          0.27,
        );
      }
    },
    1,
    index ? -1 : 1,
  );
}

export function book(p, [x, y, pitch, roll], glow = 0) {
  const { drawAt, path, line, grad, radial } = p;
  const w = 7.37 + pitch * 4.42;
  const h = 9.99 - pitch * 6.34,
    thick = 3.82;
  drawAt([x, y], roll, () => {
    const shape = (dx, dy) => {
      const s = new Path2D();
      s.roundRect(-w + dx, -h + dy, 2 * w, 2 * h, 1);
      return s;
    };
    const dx = 1.63 * (1 - pitch),
      dy = pitch * thick;
    path(shape(dx, dy), ink, ink, 0.72);
    path(shape(dx * 0.77, dy * 0.82), "#fcf6e9", "#5c4b5b", 0.43);
    path(
      p.poly([
        [-w, h - 0.3],
        [w - 0.54, h - 0.3],
        [w + dx * 0.77 - 0.36, h + dy * 0.83],
        [-w + dx * 0.77 + 0.43, h + dy * 0.84],
      ]),
      "#ede4de",
    );
    if (pitch > 0.14) {
      line(
        [
          [-w + 0.72, h + dy * 0.55],
          [w - 0.65, h + dy * 0.55],
        ],
        "#a5909c",
        0.32,
      );
      path(
        p.poly([
          [-w * 0.68, h + 0.34],
          [-w * 0.68, h + dy + 1.38],
          [-w * 0.56, h + dy + 0.61],
          [-w * 0.42, h + dy + 1.44],
          [-w * 0.42, h + 0.34],
        ]),
        "#254688",
        ink,
        0.29,
      );
    }
    path(shape(0, 0), grad(-w, -h, w, h, "#544d5b", "#2b2631", "#0f0e1e"), ink, 0.69);
    const edge = new Path2D();
    edge.roundRect(-w + 1.27, -h + 0.85, w * 2 - 2.16, h * 2 - 1.73, 0.47);
    path(edge, null, "#e3def0", 0.32);
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const xx = i * (w - 1.31),
          yy = j * (h - 1.01);
        line(
          [
            [xx - 1.88 * i, yy],
            [xx - i, yy - j * 0.86],
            [xx, yy - j * 1.67],
          ],
          "#ede6ff",
          0.27,
        );
      }
    drawAt(
      [0.19, -3.56 * (1 - pitch)],
      0,
      () => {
        path("M-2.49 -2.39H2.45L2.58 -1.52L-.6 1.35H2.63L2.17 2.54H-2.51L-2.73 1.62L.56 -1.1H-2.64Z", frost);
        const mark = new Path2D();
        mark.roundRect(-3.56, -3.46, 7.17, 7.06, 0.69);
        path(mark, null, "#cec6d7", 0.24);
      },
      0.68 + 0.57 * pitch,
      0.68 - 0.25 * pitch,
    );
    if (glow > 0.01) {
      p.c.globalAlpha *= glow;
      p.dot(1, -0.1, 8, radial(1, -0.1, 8, "#a5fbffd9", "#509eff77", "#336dff00"));
    }
  });
}
