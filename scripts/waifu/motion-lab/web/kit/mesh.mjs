// Loft a small number of editable sections. No per-frame mesh is stored.
import {
  tau,
  PI,
  X,
  Y,
  Z,
  O,
  sin,
  cos,
  abs,
  norm,
  sub,
  add,
  step,
  unit,
  cross,
  mix,
  series,
  tone,
  railFrames,
} from "./space.mjs";
const get = (f, x, t, i) => (typeof f === "function" ? f(x, t, i) : f);
export class Form {
  constructor() {
    this.v = new Float32Array(10 * 36000);
    this.i = new Uint32Array(36 * 10000);
    this.reset();
  }
  reset() {
    this.vertices = this.count = 0;
    this.origins = [];
  }
  polygon(a, b, c) {
    const { v, i } = this;
    i[this.count++] = a;
    i[this.count++] = b;
    i[this.count++] = c;
    a *= 10;
    b *= 10;
    c *= 10;
    const x = v[b] - v[a],
      y = v[b + 1] - v[a + 1],
      z = v[b + 2] - v[a + 2];
    const u = v[c] - v[a],
      w = v[c + 1] - v[a + 1],
      h = v[c + 2] - v[a + 2];
    const nx = y * h - z * w,
      ny = z * u - x * h,
      nz = x * w - y * u;
    const m = 1 / Math.max(1e-12, Math.sqrt(nx * nx + ny * ny + nz * nz));
    for (const p of [a, b, c]) {
      v[p + 3] += nx * m;
      v[p + 4] += ny * m;
      v[p + 5] += nz * m;
    }
  }
  vertex(p, color, shine = 0.05) {
    const { v } = this,
      k = this.vertices * 10;
    v[k] = p[0];
    v[k + 1] = p[1];
    v[k + 2] = p[2];
    v[k + 3] = v[k + 4] = v[k + 5] = 0;
    const c = tone(color);
    v[k + 6] = c[0];
    v[k + 7] = c[1];
    v[k + 8] = c[2];
    v[k + 9] = shine;
    return this.vertices++;
  }
  // Axis increments before section increments in the positive winding.
  grid(rows, cols, pos, color, shine, loop = true) {
    const start = this.vertices,
      m = loop ? cols : cols + 1;
    if (!rows || !cols || start + (rows + 1) * m > this.v.length / 10 || this.count + 6 * cols * rows > this.i.length)
      throw RangeError("Part budget exceeded");
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j < m; j++) {
        const u = i / rows,
          t = j / cols;
        this.vertex(pos(u, t, i, j), get(color, u, t, i), shine);
      }
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const a = start + i * m + j,
          b = start + i * m + ((j + 1) % m);
        this.polygon(a, a + m, b);
        this.polygon(b, a + m, b + m);
      }
    this.origins.push([start, this.vertices]);
  }
  tube(path, radius, color, options = {}) {
    const { front = Z, segments = 10, sheen = 0.1, twist = 0, profile = 1 } = options;
    const basis = railFrames(path, front);
    this.grid(
      path.length - 1,
      segments,
      (u, t, i) => {
        const { center, b, n } = basis[i];
        const w = get(radius, u, t, i);
        const a = t * tau + get(twist, u, t, i);
        return step(step(center, b, cos(a) * w), n, sin(a) * w * get(profile, u, t, i));
      },
      color,
      sheen,
    );
  }
  wire(path, width, color, shine = 0.56, sides = 7) {
    this.tube(path, width, color, { segments: sides, sheen: shine });
  }
  line(a, b, r, c, shine) {
    const path = [a, mix(a, b, 0.012), mix(a, b, 0.988), b];
    this.tube(path, (u) => (u === 0 || u === 1 ? r * 0.002 : r), c, { segments: 14, sheen: shine });
  }
  ball(p, r, c, shine = 0.22, segments = 12, axis = X, top = Y) {
    const [a, b, h] = typeof r === "number" ? [r, r, r] : r;
    const face = cross(axis, top);
    this.grid(
      Math.max(5, segments >> 1),
      segments,
      (u, t) => {
        const v = (u - 0.5) * (PI - 0.0002),
          s = t * tau;
        return step(step(step(p, top, b * sin(v)), axis, a * cos(s) * cos(v)), face, h * sin(s) * cos(v));
      },
      c,
      shine,
    );
  }
  jewel(p, r, edge, fill, axis = X, top = Y) {
    this.ball(p, [r, r, r * 0.41], edge, 0.9, 16, axis, top);
    this.ball(step(p, cross(axis, top), r * 0.26), [r * 0.77, r * 0.77, r * 0.45], fill, 0.97, 10, axis, top);
  }
  ring(p, r, w, c, axis = X, top = Y) {
    const pts = series(30, (t) => step(step(p, axis, r * cos(t * tau)), top, r * sin(t * tau)));
    this.wire(pts, w, c, 0.85);
  }
  star(p, r, c, points = 4, axis = X, top = Y) {
    const front = cross(axis, top);
    this.grid(
      2,
      points * 2,
      (u, t, i, j) => {
        const a = t * tau;
        const d = (i === 1 ? 1 : 0.001) * r * (j % 2 ? 0.37 : 1);
        return step(step(step(p, axis, sin(a) * d), top, cos(a) * d), front, (u - 0.5) * r * 0.48);
      },
      c,
      0.82,
    );
  }
  buffer() {
    const v = this.v.subarray(0, this.vertices * 10);
    const i = this.i.subarray(0, this.count);
    return { v, i, vertices: this.vertices, triangles: this.count / 3, bytes: v.byteLength + i.byteLength };
  }
}
