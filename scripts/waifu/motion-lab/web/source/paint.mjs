// Vector primitives in design units. The orthographic camera looks down slightly.
// No bitmaps, sprite sheets, or per-frame geometry tables.
const { sin, cos, hypot, PI } = Math;
export const camera = ([x, y, z]) => [x, -y + 0.13 * z];
export function local(g, x, y, draw, turn = 0, sx = 1, sy = sx) {
  g.save();
  g.translate(x, y);
  if (turn) g.rotate(turn);
  if (sx !== 1 || sy !== 1) g.scale(sx, sy);
  draw();
  g.restore();
}
export function tint(g, x0, y0, x1, y1, ...colors) {
  const gradient = g.createLinearGradient(x0, y0, x1, y1);
  for (const [i, s] of colors.entries()) {
    if (Array.isArray(s)) gradient.addColorStop(s[0], s[1]);
    else gradient.addColorStop(i / (colors.length - 1), s);
  }
  return gradient;
}
export function glow(g, x, y, r, ...colors) {
  const gradient = g.createRadialGradient(x, y, 0.01, x, y, r);
  for (const [i, c] of colors.entries()) gradient.addColorStop(i / (colors.length - 1), c);
  return gradient;
}
export function style(g, p, fill, line, width = 1) {
  if (fill) {
    g.fillStyle = fill;
    g.fill(p);
  }
  if (line) {
    g.strokeStyle = line;
    g.lineWidth = width;
    g.stroke(p);
  }
  return p;
}
export function path(g, s, fill, line, width = 1) {
  return style(g, new Path2D(s), fill, line, width);
}
export function ell(g, x, y, w, h, fill, line, width = 1, theta = 0) {
  const p = new Path2D();
  p.ellipse(x, y, Math.max(0.001, w), Math.max(0.001, h), theta, 0, PI * 2);
  return style(g, p, fill, line, width);
}
export function clip(g, p, f) {
  g.save();
  g.clip(p);
  f();
  g.restore();
}
export function poly(g, points, fill, line, width = 1, close = true) {
  const p = new Path2D();
  points.forEach(([x, y], i) => {
    if (i) p.lineTo(x, y);
    else p.moveTo(x, y);
  });
  if (close) p.closePath();
  return style(g, p, fill, line, width);
}
export function star(g, x, y, r, fill, line, width = 0.75, turn = 0, n = 4) {
  const points = [];
  for (let i = 0; i < 2 * n; i++) {
    const radius = i % 2 ? r * (n === 4 ? 0.38 : 0.55) : r,
      a = turn + (i * PI) / n;
    points.push([x + sin(a) * radius, y - cos(a) * radius]);
  }
  return poly(g, points, fill, line, width);
}
export function gem(g, x, y, r, c = "#4dbabf", edge = "#8b423e") {
  ell(g, x, y, r, r, "#ffdc8a", edge, 0.85);
  ell(g, x, y, r * 0.73, r * 0.73, glow(g, x - r * 0.26, y - r * 0.29, r, "#fcffed", c, edge));
  ell(g, x - r * 0.3, y - r * 0.28, r * 0.2, r * 0.2, "#fffefd");
}
// An extruded, rounded tapered strip through a piecewise cubic centreline.
// The profile is the half width at each knot.
export function ribbon(g, knots, fill, line, width = 0.8) {
  const n = knots.length,
    left = [],
    right = [];
  const k = (i, c) => knots[Math.min(n - 1, Math.max(0, i))][c];
  for (let i = 0; i < n - 1; i++)
    for (let j = i ? 1 : 0; j <= 6; j++) {
      const u = j / 6;
      function evalAt(c) {
        const a = k(i - 1, c),
          b = k(i, c),
          d = k(i + 1, c),
          e = k(i + 2, c);
        const l = (d - a) * 0.5,
          p = a - 2.5 * b + 2 * d - 0.5 * e,
          q = 1.5 * (b - d) + 0.5 * (e - a);
        return [b + u * (l + u * (p + u * q)), l + u * (2 * p + 3 * u * q)];
      }
      const [x, dx] = evalAt(0),
        [y, dy] = evalAt(1);
      const scale = Math.max(0.001, evalAt(2)[0]) / Math.max(0.001, hypot(dx, dy));
      left.push([x + dy * scale, y - dx * scale]);
      right.push([x - dy * scale, y + dx * scale]);
    }
  return poly(g, left.concat(right.reverse()), fill, line, width);
}
export function between(g, a, b, draw) {
  const [x, y] = camera(a),
    [x2, y2] = camera(b);
  const d = Math.max(0.01, hypot(x2 - x, y2 - y));
  local(g, x, y, () => draw(d), Math.atan2(x - x2, y2 - y));
}
// Empty space is intentional between costume details at the 1x dashboard scale.
export const stroke = (g, s, line, width = 1) => path(g, s, null, line, width);
