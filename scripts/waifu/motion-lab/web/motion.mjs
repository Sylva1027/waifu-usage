import { forward, detail } from "./joints.mjs";
// The behaviour controller owns the order of poses, the display samples physical time.
export const Hz = 30;
export const period = 1000 / Hz;
const mix = (a, b, k) => a + (b - a) * k;
export function atPose(db, pose) {
  const { a, b, e } = pose;
  const [c, n] = e?.[0] === "eyeears" ? e : [a, b];
  const part = db.clips[c]?.[n - 1];
  if (!part) throw Error("Missing authoring pose " + c + " " + n);
  const [tag, index] = part;
  const seg = db.segments[tag];
  return { tag, index, number: seg.first + index, take: seg.take, mesh: seg.mesh, closed: !!e && e[0] !== "eyeears" };
}
export function pair(db, item) {
  const a = atPose(db, item);
  if (!item.next || !(item.u > 0)) return { a, b: a, u: 0 };
  const b = atPose(db, item.next);
  const low = Math.min(a.number, b.number);
  const ok = a.take === b.take && Math.abs(b.number - a.number) === 1 && !db.cuts?.[a.take]?.includes(low);
  const walk = /^stride[AB]?$/;
  const x = a.number > 67 ? 67 : 0,
    y = b.number > 67 ? 67 : 0;
  // Corresponding left/right walking cycles share the same foot at their seam.
  const step =
    walk.test(a.take) &&
    walk.test(b.take) &&
    x === y &&
    [23, 45].includes(a.number - x) &&
    [24, 46].includes(b.number - y);
  const climb =
    a.take === "route" &&
    b.take === "route" &&
    ((a.number === 191 && b.number === 172) || (a.number === 353 && b.number === 332));
  if (!ok && (step || climb)) return { a, b, u: Math.min(1, item.u), bridge: true };
  if (!ok) return { a, b: a, u: 0, held: true };
  return { a, b, u: Math.min(1, item.u) };
}
export function sample(rig, pose, a, b, u, linear = false) {
  const { arrays: d, meta: m } = pose;
  const i = m.frames.indexOf(a.number),
    j = m.frames.indexOf(b.number),
    n = m.frames.length;
  if (i < 0 || j < 0 || Math.abs(i - j) > 1) throw Error("Bad source indices");
  const base = Math.min(i, j);
  const h = linear ? 0 : 4 * u * (1 - u);
  function field(name, scale) {
    const src = d[name],
      w = src.length / n,
      fix = d[name + "c"],
      s = fix && !m.spline ? h / m.corrections[name] : 0;
    if (m.spline?.[name]) scale = m.spline[name].scale;
    const value = new Float32Array(w);
    for (let k = 0; k < w; k++)
      value[k] = mix(src[i * w + k], src[j * w + k], u) / scale + (s ? s * fix[base * w + k] : 0);
    if (m.spline) detail(pose, name, value, base, j < i ? 1 - u : u, linear);
    return value;
  }
  const q = field("q", 32760),
    t = field("t", 16384);
  const bones = m.spline ? forward(rig, m, q, t) : new Float32Array(rig.bones.length * 8);
  bones[3] = bones[7] = 1;
  if (!m.spline)
    for (let k = 1; k < rig.bones.length; k++) {
      const p = (k - 1) * 4,
        o = 8 * k;
      const inv = 1 / Math.hypot(q[p], q[p + 1], q[p + 2], q[p + 3]);
      for (let j = 0; j < 4; j++) bones[o + j] = q[p + j] * inv;
      for (let j = 0; j < 3; j++) bones[o + 4 + j] = t[(k - 1) * 3 + j];
      bones[o + 7] = rig.scales[k];
    }
  const params = new Float32Array(rig.uniforms);
  for (const [slot, key] of m.params) {
    if (typeof key === "number") {
      params[slot] = key;
      continue;
    }
    const arr = d["k" + key];
    if (!arr || linear || i === j) {
      params[slot] = mix(d[key][i], d[key][j], u);
      continue;
    }
    const x = 8 * (i < j ? u : 1 - u),
      l = Math.min(6, Math.max(1, Math.floor(x))) - 1,
      z = x - l;
    const a = (b) => (b === 0 ? d[key][base] : b === 8 ? d[key][base + 1] : arr[base * 7 + b - 1]);
    params[slot] =
      (-a(l) * (z - 1) * (z - 2) * (z - 3) +
        3 * a(l + 1) * z * (z - 2) * (z - 3) -
        3 * a(l + 2) * z * (z - 1) * (z - 3) +
        a(l + 3) * z * (z - 1) * (z - 2)) /
      6;
  }
  const cam = field("camera", 65536);
  return {
    bones,
    params,
    shapes: field("m", 32760),
    offset: field("offset", 32768),
    tail: field("coef", m.tailScale),
    centre: field("origin", 16384),
    frame: mix(a.number, b.number, u),
    camera: { R: cam.subarray(0, 3), U: cam.subarray(3, 6), center: cam.subarray(6, 9), span: cam[9] },
  };
}
export function loadClip(store, p) {
  const { a, b } = p;
  return Promise.all([
    store.get(a.take + ".pose.bin"),
    store.get(a.tag + ".ink.bin"),
    store.get(b.tag + ".ink.bin"),
    store.get("mesh" + a.mesh + ".bin"),
    p.bridge ? store.get(b.take + ".pose.bin") : null,
  ]);
}
export function bridge(rig, left, right, { a, b, u }) {
  const x = sample(rig, left, a, a, 0),
    y = sample(rig, right, b, b, 0);
  for (let p = 0; p < x.bones.length; p += 8) {
    let dot = 0;
    for (let j = 0; j < 4; j++) dot += x.bones[p + j] * y.bones[p + j];
    let len = 0;
    for (let j = 0; j < 4; j++) {
      const i = p + j;
      x.bones[i] = mix(x.bones[i], dot < 0 ? -y.bones[i] : y.bones[i], u);
      len += x.bones[i] ** 2;
    }
    for (let j = 0; j < 4; j++) x.bones[p + j] /= Math.sqrt(len);
    for (let j = 4; j < 7; j++) x.bones[p + j] = mix(x.bones[p + j], y.bones[p + j], u);
  }
  const blend = (l, r) => {
    for (let k = 0; k < l.length; k++) l[k] = mix(l[k], r[k], u);
  };
  for (const key of ["tail", "offset", "centre"]) blend(x[key], y[key]);
  if (a.take === b.take) {
    blend(x.shapes, y.shapes);
    blend(x.params, y.params);
  }
  for (const key of ["center", "R", "U"]) blend(x.camera[key], y.camera[key]);
  x.camera.span = mix(x.camera.span, y.camera.span, u);
  return x;
}
export function restoreRig(rig, src) {
  if (!rig.second) return;
  for (const id of rig.second) {
    const [start, n] = rig.objects[id],
      size = (3 * n) / 2,
      from = 3 * start;
    for (let j = 0; j < size; j++) src.p[from + size + j] += src.p[from + j];
  }
  if (rig.skin !== 65535) {
    const m = 65535 / rig.skin;
    for (let j = 0; j < src.w.length; j += 2) {
      src.w[j] = Math.round(m * src.w[j]);
      src.w[j + 1] = Math.min(65535 - src.w[j], Math.round(m * src.w[j + 1]));
    }
  }
}
export function expandMaterials(packet) {
  if (packet.arrays.ink) {
    const { ink, fixed } = packet.arrays,
      { bits, vertices, spans, pigments } = packet.meta;
    const color = new Uint16Array(vertices * 6);
    if (bits)
      for (let k = 0; k < 6; k++) {
        const scale = 1 / ((1 << bits[k]) - 1);
        for (let i = k; i < ink.length; i += 6) {
          const q = ink[i] * scale;
          ink[i] = Math.round(65535 * (k < 3 ? q * q : q));
        }
      }
    let a = 0,
      b = 0;
    for (const [n, repeat] of spans) {
      const sub = ink.subarray(a, a + 6 * n);
      color.set(sub, b);
      b += 6 * n;
      if (repeat) {
        color.set(sub, b);
        b += 6 * n;
      }
      a += 6 * n;
    }
    if (a !== ink.length || b !== color.length) throw Error("Incomplete shell table");
    return { color, indices: fixed, sparse: true, paint: pigments };
  }
  const { paint, tris, fixed } = packet.arrays,
    n = paint.length / 12,
    t = tris ? tris.length / 2 : 0;
  const color = new Uint16Array(n * 6),
    indices = new Uint16Array(t);
  for (let j = 0; j < 6; j++)
    for (let i = 0; i < n; i++) color[i * 6 + j] = paint[j * 2 * n + i] | (paint[(j * 2 + 1) * n + i] << 8);
  let prev = 0;
  for (let i = 0; i < t; i++) {
    const z = tris[i] | (tris[i + t] << 8);
    prev += (z >>> 1) ^ -(z & 1);
    indices[i] = prev;
  }
  return { color, indices: fixed || indices, sparse: !!fixed, paint: packet.meta.pigments };
}
// One mutable index array. Revert just the previous patch before applying the
// next, and coalesce small gaps to avoid a driver call for every corner.
export function patcher(base) {
  let previous;
  return function change(packet, update) {
    const { at, value } = packet.arrays;
    const prev = previous?.at;
    if (prev) for (let i = 0; i < prev.length; i++) base[prev[i]] -= previous.value[i];
    for (let i = 0; i < at.length; i++) base[at[i]] += value[i];
    let l = 0,
      r = 0,
      begin = -1,
      end = -1;
    while (l < at.length || r < (prev?.length || 0)) {
      const pos = !prev || r >= prev.length || at[l] < prev[r] ? at[l++] : prev[r++];
      if (pos - end > 4096 && begin >= 0) {
        update(begin, end + 1);
        begin = -1;
      }
      if (begin < 0) begin = pos;
      end = pos;
    }
    if (begin >= 0) update(begin, end + 1);
    previous = packet.arrays;
  };
}
export function triangleMap(shared, packet) {
  const {
    meta: m,
    arrays: { patch },
  } = packet;
  const n = m.triangles * 3;
  const ids = new Uint16Array(n);
  ids.set(shared.indices.subarray(0, n));
  if (m.patch) {
    const view = new DataView(patch.buffer, patch.byteOffset);
    let pos = Math.max(0, m.patch * 8);
    for (let q = 0; q < (m.patch < 0 ? 1 : m.patch); q++) {
      const first = m.patch < 0 ? 0 : view.getUint32(q * 8, true);
      const count = m.patch < 0 ? n : view.getUint32(q * 8 + 4, true);
      for (let i = 0; i < count; i++) {
        const z = patch[pos + i] | (patch[pos + i + count] << 8);
        ids[first + i] += (z >>> 1) ^ -(z & 1);
      }
      pos += 2 * count;
    }
    if (pos !== patch.length) throw Error("Invalid triangle patch");
  }
  const map = new Uint32Array(m.vertices),
    abs = new Uint32Array(n);
  for (const [from, to, num] of m.mapping) for (let j = 0; j < num; j++) map[from + j] = to + j;
  for (const { base, first, length } of m.segments)
    for (let i = first; i < first + length; i++) abs[i] = map[base + ids[i]];
  return abs;
}
export function colors(rig, shared, meshes) {
  const full = new Uint16Array(6 * rig.n);
  const seen = new Uint8Array(rig.n);
  for (const { meta: m } of meshes) {
    const colors = new Uint16Array(6 * m.vertices);
    if (m.ranges) {
      for (const [dst, num, source] of m.ranges) {
        if (typeof source === "number") colors.set(shared.color.subarray(6 * source, 6 * (source + num)), dst * 6);
        else for (let i = 0; i < num; i++) colors.set(source, (dst + i) * 6);
      }
    } else colors.set(shared.color);
    for (const [from, to, num] of m.mapping) {
      full.set(colors.subarray(from * 6, (from + num) * 6), to * 6);
      seen.fill(1, to, to + num);
    }
  }
  if (seen.includes(0)) throw Error("Incomplete material assignment");
  return full;
}
