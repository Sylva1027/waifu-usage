// Artwork units are CSS pixels at the chosen 128 px standing height.
// Paths are painted in local coordinates. Only static ink is cached.
export const TAU = Math.PI * 2;
export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (x) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export const ramp = (t, a, b) => smooth((t - a) / (b - a));
export const angle = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
export const add = ([x, y], [u, v]) => [x + u, y + v];
export const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), y * Math.cos(a) + x * Math.sin(a)];
export const move = (p, x, y, a = 0) => add(p, rot(x, y, a));
export const between = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
export const d = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const ink = "#191323";
export const plum = "#43374f";
export const frost = "#f8f7ff";

export function painter(c) {
  const cache = new Map();
  c.lineCap = "round";
  c.lineJoin = "round";
  function path(data, fill, stroke, width = 0.6) {
    let p = data;
    if (typeof data === "string") {
      p = cache.get(data);
      if (!p) {
        p = new Path2D(data);
        if (cache.size < 320) cache.set(data, p);
      }
    }
    if (fill) {
      c.fillStyle = fill;
      c.fill(p);
    }
    if (stroke && width > 0) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.stroke(p);
    }
    return p;
  }
  function curve(points, closed = false) {
    const p = new Path2D();
    const n = points.length;
    p.moveTo(...points[0]);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = points[i - 1] ?? (closed ? points[n - 1] : points[0]),
        b = points[i];
      const e = points[(i + 1) % n],
        f = points[i + 2] ?? (closed ? points[(i + 2) % n] : e);
      p.bezierCurveTo(
        b[0] + (e[0] - a[0]) / 6,
        b[1] + (e[1] - a[1]) / 6,
        e[0] - (f[0] - b[0]) / 6,
        e[1] - (f[1] - b[1]) / 6,
        ...e,
      );
    }
    if (closed) p.closePath();
    return p;
  }
  function poly(points, closed = true) {
    const p = new Path2D();
    p.moveTo(...points[0]);
    for (let j = 1; j < points.length; j++) p.lineTo(...points[j]);
    if (closed) p.closePath();
    return p;
  }
  function line(points, col = ink, w = 0.55) {
    path(curve(points), null, col, w);
  }
  function blob(points, col, st = ink, w = 0.55) {
    return path(curve(points, true), col, st, w);
  }
  function oval(x, y, rx, ry, fill, stroke, w, a = 0) {
    const p = new Path2D();
    p.ellipse(x, y, Math.max(0.001, rx), Math.max(0.001, ry), a, 0, TAU);
    return path(p, fill, stroke, w);
  }
  function dot(x, y, r, col) {
    oval(x, y, r, r, col);
  }
  function drawAt(point, a, fn, sx = 1, sy = sx) {
    c.save();
    c.translate(...point);
    if (a) c.rotate(a);
    if (sx !== 1 || sy !== 1) c.scale(sx, sy);
    fn();
    c.restore();
  }
  function clip(p, fn) {
    c.save();
    c.clip(p);
    fn();
    c.restore();
  }
  function shade(g, colors) {
    const n = colors.length - 1;
    for (let j = 0; j <= n; j++) {
      const col = colors[j];
      if (Array.isArray(col)) g.addColorStop(...col);
      else g.addColorStop(j / n, col);
    }
    return g;
  }
  const grad = (x1, y1, x2, y2, ...colors) => shade(c.createLinearGradient(x1, y1, x2, y2), colors);
  const radial = (x, y, r, ...colors) => shade(c.createRadialGradient(x, y, 0, x, y, r), colors);
  function jewel(x, y, size, base = "#315bab", a = 0) {
    drawAt(
      [x, y],
      a,
      () => {
        path("M0 -1L.82 0L0 1L-.82 0Z", grad(-1, -1, 1, 1, "#ebe8ff", "#fff", "#68637c", "#fff"), ink, 0.16);
        path("M0 -.71L.55 0L0 .71L-.55 0Z", grad(0, -0.68, 0, 0.68, "#07081a", base, "#d4eaff"));
        path("M0 -.66L0 .12L-.48 0Z", "#eefaff91");
      },
      size,
    );
  }
  function pin(x, y, size, a = 0) {
    drawAt(
      [x, y],
      a,
      () => {
        path("M-3.7 -3.7H3.7V3.7H-3.7Z", grad(-3, -4, 2, 4, "#faf5ff", "#7a7089", "#faf4ff", "#837887"), ink, 0.48);
        path("M-3.05 -3.05H3.05V3.05H-3.05Z", grad(-3, -3, 3, 3, "#554a59", "#191422", "#110f19"));
        path("M-1.82 -2.08H1.75L1.96 -1.24L-.4 1.2L1.93 1.13L1.72 2.08H-1.86L-2 1.19L.31 -1.1H-1.82Z", "#fffdfb");
      },
      size / 7.4,
    );
  }
  return { c, path, curve, poly, line, blob, oval, dot, drawAt, clip, grad, radial, jewel, pin };
}
