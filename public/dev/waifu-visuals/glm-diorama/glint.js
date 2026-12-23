import { ramp } from "./ink.js";
import { pulse } from "./motion.js";
import { TRACK } from "./story.js";

export function gleam(p, x, y, r, angle = 0, fill = "#f8fdff") {
  p.drawAt(
    [x, y],
    angle,
    () => {
      p.path(
        "M0 -1.26C.073 -.28 .14 -.12 .84 0C.15 .09 .08 .23 0 1.26C-.07 .19 -.14 .1 -.84 0C-.2 -.08 -.06 -.26 0 -1.26Z",
        fill,
      );
    },
    r,
  );
}
function haze(p, [x, y], w, h, color) {
  p.drawAt(
    [x, y],
    0,
    () => {
      p.dot(0, 0, 1, p.radial(0, 0, 1, color, [0.4, `${color.slice(0, 7)}51`], `${color.slice(0, 7)}00`));
    },
    w,
    h,
  );
}

function spark(p, point, sz, warm = false) {
  const [x, y] = point;
  haze(p, point, sz * 2.7, sz * 2.7, warm ? "#ffefc2ce" : "#6cdfffed");
  const light = warm ? "#ffe5a2" : "#a5eeff";
  p.drawAt(
    point,
    0,
    () => {
      p.path("M0 -1L.77 0L0 1L-.77 0Z", p.grad(0, -1, 0, 1, light, "#ffffff", "#effeff", light), "#f3feff", 0.12);
    },
    sz,
  );
  gleam(p, x, y, sz * 1.59, 0.04);
}

export function lightBehind(p, s, light) {
  const { c } = p;
  const a = s.lamp;
  if (a) {
    const [x, y] = a.point;
    c.save();
    c.globalAlpha *= a.power;
    haze(p, [x, y], 32, 14, light ? "#328becab" : "#399eff9e");
    haze(p, [x, TRACK], 31, 5.84, "#6cd2ffb3");
    if (a.locked < 1) {
      c.save();
      c.globalAlpha *= 1 - a.locked;
      for (let row = 0; row < 3; row++) {
        const line = new Path2D();
        for (let j = 0; j <= 18; j++) {
          const [tx, ty] = a.path(j * 0.009 * (1 - 0.18 * row));
          const yy = ty + (row - 1) * Math.sin(j * 0.26) * (0.37 + j * 0.17);
          if (!j) line.moveTo(tx, yy);
          else line.lineTo(tx, yy);
        }
        p.path(line, null, p.grad(x - 68, y, x, y, "#89adff00", "#76d3ffc1", "#ffffff"), row === 1 ? 1.23 : 0.47);
      }
      c.restore();
    }
    c.restore();
  }
  // Local contact waves only. The cloth underneath the character remains
  // independently filtered by the GLM stage.
  const k = s.impact;
  if (k >= 0 && k <= 0.9) {
    for (const side of [-1, 1]) {
      for (let j = 0; j < 2; j++) {
        const dt = k - 0.081 * j;
        if (dt < 0) continue;
        const reach = 1 - Math.exp(-4.6 * dt);
        c.save();
        c.globalAlpha *= 0.81 * (1 - ramp(dt, 0.02, 0.59)) * (1 - 0.38 * j);
        const x = s.target + side * reach * 78,
          y = TRACK + 3 + 1.82 * j;
        const trace = new Path2D();
        trace.moveTo(x, y);
        trace.quadraticCurveTo(x - side * 8, y - 1.6, x - side * 15, y);
        trace.quadraticCurveTo(x - side * 19, y + 1, x - side * 29, y + 0.53);
        p.path(trace, null, light ? "#3d86da" : "#d9faff", 0.58);
        c.restore();
      }
    }
  }
}

// Used on an isolated actor canvas so bounced light never brightens the
// dashboard. Keep the eyes and the original ink visible through the bloom.
export function rim(p, s, light) {
  const { c } = p;
  c.save();
  c.globalCompositeOperation = "source-atop";

  if (s.lamp) {
    const { point, power, locked } = s.lamp;
    c.globalAlpha *= power * (light ? 0.51 : 0.74);
    const r = 21 + 12 * locked;
    const [x, y] = point;
    const [hx, hy] = s.head;
    const cheek = hx + 8;
    if (locked > 0.5 && Math.hypot(cheek - x, hy + 17 - y) < 26) {
      p.dot(cheek, hy + 22, 10, p.radial(cheek, hy + 22, 10, "#83e9ffbb", "#5cbbf800"));
    }
    p.dot(
      x,
      y,
      r,
      p.radial(x, y, r, "#f6ffffff", [0.1, "#b1f6fffd"], [0.3, "#46cbff8b"], [0.72, "#379dff32"], "#2f74ff00"),
    );
  }
  c.restore();
}

export function lightInFront(p, s, light) {
  const { c } = p;
  const lamp = s.lamp;
  if (lamp) {
    const { point, power, hot, locked } = lamp;
    const [x, y] = point;
    c.save();
    c.globalAlpha *= power;
    if (locked < 1) {
      c.save();
      c.globalAlpha *= 1 - locked;
      for (let i = 0; i < 14; i++) {
        const z = (s.time * 5 + i * 0.151) % 1;
        const [tx, ty] = lamp.path(z * 0.16);
        p.dot(tx, ty + Math.sin(i * 18 + z * 1.4) * 5.6 * z, 0.23 + 0.67 * (1 - z), light ? "#3c94d1" : "#e1fcff");
      }
      c.restore();
    }
    const size = hot * (3.52 - 1.18 * locked + 1.5 * pulse(s.impact, 0, 0.072, 0.24));
    spark(p, point, size);
    if (locked > 0.1) {
      c.save();
      c.globalAlpha *= locked;
      for (let j = 0; j < 4; j++) {
        const angle = 0.67 + j * 1.56 + 0.27 * Math.sin(s.t * 9);
        const len = 7 + 4 * Math.sin(s.t * 9 + j * 1.79);
        const q = [x + Math.cos(angle) * len, y + Math.sin(angle) * len];
        p.line([point, q], p.grad(x, y, ...q, "#f2ffffff", "#8ce4ff00"), 0.72);
      }
      c.restore();
    }
    c.restore();
  }
  // Compress the spray on a catch. A missed stitch leaves longer threads.
  if (s.impact >= 0 && s.impact < 0.83) {
    for (let j = 0; j < 15; j++) {
      const dt = s.impact - (0.093 * (j % 4)) / 4;
      const v = dt / (0.39 + 0.28 * (((j * 13) % 7) / 7));
      if (v < 0 || v >= 1) continue;
      const sign = j % 2 === 0 ? 1 : -1;
      const spread = (9 + ((j * 7) % 53)) * (s.caught ? 0.66 : 1);
      const x = s.target - 5 + sign * (5 + spread * v);
      const y = TRACK - 4 * v * (1 - v) * (7 + ((j * 13) % 21)) + 0.5;
      const size = 0.47 + (j % 4) * 0.44;
      c.save();
      c.globalAlpha *= 1 - ramp(v, 0.24, 1);
      if (j % 3) gleam(p, x, y, size, v * 1.2, light ? "#2874b8" : "#d4f4ff");
      else
        p.line(
          [
            [x - sign * 3.5, y + (1 - v * 2) * 3.2],
            [x, y],
          ],
          light ? "#557fae" : "#87ceff",
          0.66,
        );
      c.restore();
    }
  }
  if (s.touch > 0.03) {
    c.save();
    c.globalAlpha *= s.touch;
    const [x, y] = s.head;
    for (let j = 0; j < 3; j++) {
      gleam(p, x - 23 - j * 6, y - 22 + j * 3 - 6 * (1 - s.touch), 1.64 + j * 0.43, s.t, light ? "#bd7d41" : "#ffe6b0");
    }
    c.restore();
  }
}
