// Reuse eye shape weights on the source NURBS instead of morphing different
// tessellations. Tubes are transported along the centre line in head space.
// A whole facial expression now has one clock, including outline and pupil.
const tables = new Map();
function spline(n) {
  let grid = tables.get(n);
  if (grid) return grid;
  const count = (n - 1) * 4;
  // Uniform, cubic, unit weights, clamped end knots. Evaluate the four
  // nonzero basis functions once per station for each control count.
  grid = new Float64Array(count * 5);
  const end = n - 3;
  const knot = (i) => Math.max(0, Math.min(end, i - 3));
  for (let j = 0; j < count; j++) {
    const u = (j * end) / (count - 1);
    const span = Math.min(n - 1, 3 + Math.floor(u));
    const N = [1, 0, 0, 0];
    for (let k = 1; k <= 3; k++) {
      let saved = 0;
      for (let r = 0; r < k; r++) {
        const right = knot(span + r + 1) - u,
          left = u - knot(span + 1 - k + r);
        const f = N[r] / (left + right);
        N[r] = saved + right * f;
        saved = left * f;
      }
      N[k] = saved;
    }
    grid.set([4 * (span - 3), ...N], 5 * j);
  }
  tables.set(n, grid);
  return grid;
}
function evaluate(dst, n, ctrl) {
  const table = spline(n);
  for (let i = 0, j = 0; i < table.length; i += 5) {
    const a = table[i + 1],
      b = table[i + 2],
      c = table[i + 3],
      d = table[i + 4],
      p = table[i];
    for (let k = p; k < p + 4; k++) dst[j++] = a * ctrl[k] + b * ctrl[k + 4] + c * ctrl[k + 8] + d * ctrl[k + 12];
  }
}
function unit(line, i, src, a, b) {
  const x = src[b] - src[a],
    y = src[b + 1] - src[a + 1],
    z = src[b + 2] - src[a + 2];
  const d = Math.sqrt(x * x + y * y + z * z);
  if (d < 1e-10) {
    line[i] = line[i + 1] = 0;
    line[i + 2] = 1;
    return;
  }
  line[i] = x / d;
  line[i + 1] = y / d;
  line[i + 2] = z / d;
}
function profile(w) {
  const p = new Float64Array(2 * w);
  for (let j = 0; j < w; j++) {
    const angle = ((j + 1) * Math.PI * 2) / w - Math.PI / 2;
    p[2 * j] = Math.cos(angle);
    p[2 * j + 1] = Math.sin(angle);
  }
  return p;
}
const eight = profile(8),
  ten = profile(10);
function localWeight(ink, next, { a, b, u, bridge }, key) {
  const row = -2 - key;
  let left = ink,
    right = next,
    i = a.index,
    j = b.index,
    t = u;
  if (!u || bridge) return left.arrays.penkeys[4 * (row * left.meta.count + i)] / 32760;
  if (a.number > b.number) {
    left = next;
    right = ink;
    i = b.index;
    j = a.index;
    t = 1 - u;
  }
  const src = left.arrays.penkeys,
    o = (row * left.meta.count + i) * 4;
  const a0 = src[o],
    a1 = src[o + 1],
    a2 = src[o + 2],
    a3 = src[o + 3];
  const a4 = right.arrays.penkeys[(row * right.meta.count + j) * 4];
  const x = t * 4;
  const p0 = (x - 1) * (x - 2) * (x - 3) * (x - 4),
    p1 = -4 * x * (x - 2) * (x - 3) * (x - 4);
  const p2 = 6 * x * (x - 1) * (x - 3) * (x - 4),
    p3 = -4 * x * (x - 1) * (x - 2) * (x - 4),
    p4 = x * (x - 1) * (x - 2) * (x - 3);
  return Math.max(0, Math.min(1, (a0 * p0 + a1 * p1 + a2 * p2 + a3 * p3 + a4 * p4) / (24 * 32760)));
}
export function pencil({ meta, arrays }, colors) {
  const common = arrays.pen;
  const pos = new Float32Array(16384 * 6),
    ix = new Uint16Array(98304);
  const ctrl = new Float64Array(512),
    centres = new Float64Array(512),
    directions = new Float64Array(384);
  const line = new Float64Array(384);
  let count = 0,
    nid = 0;
  const inv = 1 / meta.scale;
  function sweep(rgb, n, poly, spec, ink, next, point, motion, closed) {
    const size = 4 * n,
      w = poly ? 10 : 8;
    const ring = w === 8 ? eight : ten;
    function put(start, weight, first) {
      if (weight === 0) return;
      const src = start < 0 ? ink.arrays.pen : common;
      const j = start < 0 ? 4 * (-1 - start) : 4 * start;
      if (first) for (let k = 0; k < size; k++) ctrl[k] = src[j + k] * inv;
      else for (let k = 0; k < size; k++) ctrl[k] += src[j + k] * (weight * inv);
    }
    put(spec[3], 1, true);
    for (let k = 4; k < spec.length; k++) {
      const [start, key, blink] = spec[k];
      const weight =
        closed && blink >= 0
          ? blink
          : key >= 0
            ? motion.shapes[key]
            : key === -1
              ? 0
              : localWeight(ink, next, point, key);
      put(start, weight, false);
    }
    const m = poly ? n : 4 * (n - 1);
    if (!poly) evaluate(centres, n, ctrl);
    const p = poly ? ctrl : centres;
    unit(line, 0, ctrl, 0, 4);
    unit(line, 3 * (m - 1), ctrl, size - 8, size - 4);
    for (let i = 0; i < m - 1; i++) unit(directions, 3 * i, p, 4 * i, 4 * i + 4);
    for (let j = 3; j < 3 * (m - 1); j += 3) {
      const x = directions[j - 3] + directions[j],
        y = directions[j - 2] + directions[j + 1],
        z = directions[j - 1] + directions[j + 2];
      const d = Math.sqrt(x * x + y * y + z * z) || 1;
      line[j] = x / d;
      line[j + 1] = y / d;
      line[j + 2] = z / d;
    }
    let x = line[0],
      y = line[1],
      z = line[2];
    const h = Math.sqrt(x * x + y * y);
    let a = h ? (-x * z) / h : 1,
      b = h ? (-y * z) / h : 0,
      c = h;
    // Shortest-arc rotation between adjacent unit tangents. Keep the section
    // circular as the stroke bends. A vanishing end radius just collapses a ring.
    const start = count;
    for (let i = 0; i < m; i++) {
      if (i) {
        const u = line[3 * i],
          v = line[3 * i + 1],
          s = line[3 * i + 2];
        const denominator = 1 + x * u + y * v + z * s;
        if (denominator > 1e-10) {
          const r = (a * u + b * v + c * s) / denominator;
          a -= r * (x + u);
          b -= r * (y + v);
          c -= r * (z + s);
        }
        x = u;
        y = v;
        z = s;
      }
      const d = y * c - z * b,
        e = z * a - x * c,
        f = x * b - y * a;
      const px = p[4 * i],
        py = p[4 * i + 1],
        pz = p[4 * i + 2],
        radius = p[4 * i + 3];
      for (let k = 0; k < w; k++) {
        const cos = ring[2 * k] * radius,
          sin = ring[2 * k + 1] * radius,
          o = 6 * count++;
        pos[o] = px + a * cos + d * sin;
        pos[o + 1] = py + b * cos + e * sin;
        pos[o + 2] = pz + c * cos + f * sin;
        pos[o + 3] = rgb[0];
        pos[o + 4] = rgb[1];
        pos[o + 5] = rgb[2];
        if (i) {
          const l = count - 1,
            r = l + (k + 1 === w ? 1 - w : 1);
          ix[nid++] = l - w;
          ix[nid++] = r - w;
          ix[nid++] = l;
          ix[nid++] = l;
          ix[nid++] = r - w;
          ix[nid++] = r;
        }
      }
    }
    for (let i = 1; i < w - 1; i++) {
      ix[nid++] = start;
      ix[nid++] = start + i + 1;
      ix[nid++] = start + i;
      ix[nid++] = count - w;
      ix[nid++] = count - w + i;
      ix[nid++] = count - w + i + 1;
    }
  }
  function apply(ink, next, point, motion, observe) {
    const { spin, pen, blink } = ink.meta;
    const { index, closed: eye } = point.a;
    const closed = !!(eye && blink);
    const model = Array.isArray(pen) ? pen : meta.pencil[pen];
    const swirl = spin && index >= spin[0] && index <= spin[1];
    count = nid = 0;
    for (let i = 0; i < model.length; i++) {
      const spec = model[i],
        mode = spec[0];
      if ((mode === 1 && swirl) || (mode === 2 && !swirl)) continue;
      const begin = count;
      sweep(colors[spec[2]], spec[1], mode === 2, spec, ink, next, point, motion, closed);
      if (observe) observe(spec[2], begin, count - begin, mode === 2 ? 10 : 8, i);
    }
    if (count * 6 > pos.length || nid > ix.length) throw Error("Pencil buffer overflow");
    return { pos, ix, count, nid, closed };
  }
  return {
    apply,
    bytes:
      pos.byteLength + ix.byteLength + ctrl.byteLength + centres.byteLength + directions.byteLength + line.byteLength,
  };
}
