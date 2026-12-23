import { mix, TAU, painter } from "./ink.js";
import { gleam } from "./glint.js";
import { TRACK } from "./story.js";

import { PERIOD, ANCHOR } from "./keys.js";

function ornament(p, x, y, size, light, moon) {
  const { drawAt, grad, path, c } = p;
  const line = light ? "#7d8caf8c" : "#bccfe980";
  const fabric = light ? ["#e2c095", "#fff7e0", "#bd935c"] : ["#ffebbb", "#e7c493", "#fff4d4", "#dbad7b"];
  const star = light ? ["#8fa3c7", "#fcfcff", "#9ba9c4"] : ["#abc3e9", "#f9fdff", "#b4d4fa"];
  drawAt([x, y], 0, () => {
    const highlight = grad(-size, 0, size * 0.5, size, ...(moon ? fabric : star));
    p.line(
      [
        [0, -360],
        [0, -size - 1],
      ],
      grad(0, -y, 0, -size, light ? "#7d8caf00" : "#bccfe900", line, line),
      0.24,
    );
    p.oval(0, -size - 1, 0.92, 1.18, null, highlight, 0.49);
    p.dot(0, -size - 5, 0.51, highlight);
    p.dot(0, -size - 8, 0.66, highlight);
    if (moon) {
      drawAt(
        [0, 0],
        -0.43,
        () => {
          path("M.45 -.88A1 1 0 1 0 .96 .27A.83 .83 0 0 1 .45 -.88Z", highlight, light ? "#b49773" : "#b79468", 0.025);
          c.setLineDash([0.11, 0.06]);
          path("M.01 -.908A.919 .919 0 1 0 .72 .56", null, "#735935a3", 0.031);
        },
        size,
      );
      gleam(p, size * 0.63, -size * 0.34, size * 0.29, 0.15, highlight);
    } else {
      drawAt(
        [0, 0],
        0,
        () => {
          path("M0 -1L.23 -.23L.84 0L.23 .23L0 1L-.23 .23L-.84 0L-.23 -.23Z", highlight);
          path("M0 -.6L0 0L-.48 0L-.09 -.1ZM.11 .09L.42 0L0 0L0 .7Z", "#6f7fad73");
        },
        size,
      );
    }
  });
}

export function backing(width, height, scale, floor, x0, swatch, light) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const c = layer.getContext("2d", { alpha: false });
  const p = painter(c);
  const theme = (dark, pale) => (light ? pale : dark);
  const fill = (col) => {
    c.fillStyle = col;
    c.fillRect(0, 0, width, height);
  };
  fill(theme("#182238", "#ced9e9"));
  const r = Math.max(width / swatch.width, height / swatch.height);
  c.globalAlpha = theme(0.79, 0.69);
  c.drawImage(
    swatch,
    (width - swatch.width * r) / 2,
    (height - swatch.height * r) / 2,
    swatch.width * r,
    swatch.height * r,
  );
  c.globalAlpha = 1;
  fill(
    p.grad(
      0,
      0,
      0,
      height,
      ...theme(
        ["#0a1024c4", "#10234271", "#1728484c", "#090f25a3"],
        ["#eff3fc90", "#dde7ff32", "#bdcce333", "#c5d0e7c2"],
      ),
    ),
  );
  const x = x0 + scale * 101;
  fill(
    p.radial(
      x,
      floor * 0.68,
      width * 0.49,
      ...theme(
        ["#78b2ee5a", "#698bc135", "#6589cc09", "#06112342"],
        ["#fffcf9c5", "#f1f5ff77", "#edf6ff00", "#9fb3d031"],
      ),
    ),
  );
  c.save();
  c.translate(x0, floor);
  c.scale(scale, scale);
  // Stitched constellations on the backing, away from the reading area.
  const left = -x0 / scale,
    right = (width - x0) / scale;

  const string = theme("#c5d9ff29", "#6a7b9b41");
  const silver = theme("#d4e6ff85", "#869abe95");
  const embroidery = (points) => {
    c.save();
    c.setLineDash([1.6, 1.3]);
    p.path(p.poly(points, false), null, string, 0.24);
    c.restore();
    for (const [i, [x, y]] of points.entries()) {
      if (i % 3 === 0) {
        gleam(p, x, y, 1.69, 0, silver);
        p.oval(x, y, 3, 3, null, string, 0.22);
      } else p.dot(x, y, 0.6, silver);
    }
  };
  const span = right - left;
  embroidery([
    [left + 3, -45],
    [left + 0.063 * span, -61],
    [left + 0.13 * span, -56],
    [left + 0.205 * span, -85],
    [left + 0.24 * span, -80],
  ]);
  embroidery([
    [right - 7, -92],
    [right - 0.08 * span, -80],
    [right - 0.14 * span, -93],
    [right - 0.176 * span, -56],
    [right - 0.24 * span, -59],
    [right - 0.27 * span, -46],
  ]);
  let seed = 155;
  const unit = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 87; i++) {
    const x = mix(left, right, unit()),
      y = mix(top * 0.85, -10, unit());
    const n = unit();
    c.globalAlpha = 0.22 + n * 0.57;
    if (n > 0.84) gleam(p, x, y, 0.56 + unit() * 1.26, n * 0.24, silver);
    else p.dot(x, y, 0.15 + unit() * 0.26, silver);
  }
  c.restore();
  return layer;
}

export function dust(p, s, light, left, right, top) {
  const { c } = p;
  const beat = (TAU * s.time) / PERIOD;
  c.save();
  const span = right - left;
  const hanging = [
    [left + span * 0.125, top * 0.63, 10.7, true],
    [left + span * 0.074, top * 0.52, 4.4, false],
    [left + span * 0.172, top * 0.75, 3.55, false],
    [right - span * 0.185, top * 0.72, 4.86, false],
    [right - span * 0.119, top * 0.575, 6.8, false],
    [right - span * 0.077, top * 0.711, 3.24, false],
  ];

  c.globalAlpha = 0.82;
  for (const [i, [x, y, size, moon]] of hanging.entries()) {
    const dt = s.impact - (0.04 * Math.abs(x - s.target)) / 72;
    const inertia = dt < 0 ? 0 : Math.sin(dt * (4.9 + (i % 2))) * Math.exp(-1.78 * dt);
    const roll = 0.013 * Math.sin(beat * (3 + (i % 2)) + i * 1.78) + 0.031 * inertia;
    p.drawAt([x, top], roll, () => ornament(p, 0, y - top, size, light, moon));
  }
  for (let j = 0; j < 26; j++) {
    const x = mix(left, right, ((j * 11.97) % 26) / 26) + 5 * Math.cos(j * 1.3 + beat * (1 + (j % 2)));
    const y = -30 - ((j * 39.41) % 94) + 5 * Math.sin(beat * (2 + (j % 2)) + j);
    const glow = (0.5 + 0.5 * Math.cos(beat * (3 + (j % 4)) + 13 * j)) ** 3;
    c.globalAlpha = glow * 0.84;
    if (j % 4 === 0) gleam(p, x, y, 0.86 + (j % 3) * 0.49, 0.11 * Math.sin(beat), light ? "#f9fcff" : "#e1edff");
    else p.dot(x, y, 0.3 + 0.23 * glow, light ? "#7488b4" : "#e3f6ff");
  }
  c.restore();
}

// Keep the woven edge and all stitches in the same fixed cloth coordinates.
function bandY(x) {
  return TRACK + 0.55 * Math.sin(0.04 * (x - ANCHOR)) * Math.sin((x - 90.5) * 0.016);
}

function thread(p, from, to, dy, col, width) {
  const path = new Path2D();
  for (let x = from; x <= to + 4; x += 4) {
    const y = bandY(x) + dy;
    if (x === from) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  p.path(path, null, col, width);
}

function motif(p, x, y, size, dye, edge) {
  p.drawAt(
    [x, y],
    0,
    () => {
      const { path } = p;
      path("M-1 0L0 -.8L1 0L0 .8Z", null, dye, 0.083);
      path("M-.72 0L0 -.57L.72 0L0 .57Z", null, dye, 0.044);
      path("M-.5 0L0 -.41L.5 0L0 .41Z", dye);
      path("M0 -.29L.33 0L0 .29L-.33 0Z", edge);
      path("M0 -.18L.21 0L0 .18L-.21 0Z", dye);
      for (const i of [-1, 1])
        for (const j of [-1, 1]) {
          p.dot(i * 0.54, j * 0.42, 0.086, dye);
        }
    },
    size,
  );
}

// Only the lamp moves across the close-up trim. The dashboard uses its own cloth.
export function trim(p, { lamp }, light, left, right) {
  const { c, grad } = p;
  const dark = light ? "#687d9f" : "#121a31";
  const dye = light ? "#879bb7" : "#6b83b0";
  const silver = light ? "#fcfcffb8" : "#b5cef990";
  const edge = light ? "#bacce1" : "#384b75";
  const wave = c.createLinearGradient(0, -30, 0, 20);
  const colors = light
    ? ["#829ab900", "#b9cde3a1", "#e8f0fb9e", "#a4b4d080", "#758dae00"]
    : ["#070d2300", "#0c193593", "#43629992", "#1e2e4f74", "#090e2200"];
  for (const [i, v] of colors.entries()) wave.addColorStop(i / 4, v);
  c.fillStyle = wave;
  c.fillRect(left, -30, right - left, 50);
  c.save();
  c.lineCap = "round";
  for (const sign of [-1, 1]) {
    const offset = sign * 14.85;
    thread(p, left, right, offset + 0.41, dark, 0.94);
    thread(p, left, right, offset, dye, 0.55);
    c.setLineDash([2.3, 0.86]);
    thread(p, left, right, offset + sign * 1.71, silver, 0.52);
    c.setLineDash([0.49, 0.82]);
    thread(p, left, right, offset - sign * 1.64, dye, 0.47);
    c.setLineDash([]);
  }
  const dx = ANCHOR - 90.5;
  for (let i = -6; i <= 6; i++) {
    const x = ANCHOR + i * dx;
    if (x < left - 25 || x > right + 25) continue;
    const r = i % 2 === 0 ? 5.03 : 12.26;
    const y = bandY(x);
    const intensity = lamp ? lamp.power * (1 - lamp.locked) * Math.exp(-(((x - lamp.point[0]) / 25) ** 2)) : 0;
    motif(p, x, y, r, dye, edge);
    if (intensity > 0.015) {
      c.save();
      c.globalAlpha *= intensity;
      p.dot(x, y, r * 2, p.radial(x, y, r * 2, "#6acbffcb", "#5bb3ff00"));
      motif(p, x, y, r, "#effdff", "#7ecdfb");
      c.restore();
    }
    for (const side of [-1, 1]) {
      for (let j = 0; j < 4; j++) {
        const u = x + side * (r + 6 + j * 5.8);
        const dx = 1.72 - (j % 2) * 0.85;
        p.drawAt([u, bandY(u)], 0, () => p.path("M-1 0L0 -.8L1 0L0 .8Z", dye), dx);
      }
    }
  }
  if (lamp && lamp.locked < 1) {
    const [x] = lamp.point;
    c.globalAlpha *= lamp.power * (1 - lamp.locked);
    const sheen = grad(x - 91, 0, x + 18, 0, "#c3f1ff00", "#9ce2ff79", [0.82, "#ffffff"], "#b8edff00");
    for (const sign of [-1, 1]) thread(p, x - 92, x + 20, sign * 14.85, sheen, 1.1);
  }
  c.restore();
}
