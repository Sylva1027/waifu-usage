// Exact inverse of packet.py. Planar differences use modular integer arithmetic.
import { planar } from "./planar.mjs";
const types = {
  i1: Int8Array,
  u1: Uint8Array,
  i2: Int16Array,
  u2: Uint16Array,
  i4: Int32Array,
  u4: Uint32Array,
  f4: Float32Array,
};
const utf = new TextDecoder();
export function unpack(bytes) {
  const raw = new Uint8Array(bytes);
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (v.getUint32(0, false) !== 0x574d3330) throw Error("Invalid WM30 signature");
  let cursor = v.getUint32(4, true) + 8;
  const [layout, meta] = JSON.parse(utf.decode(raw.subarray(8, cursor)));
  const arrays = Object.create(null);
  let size = 0;
  for (const [key, [type, n, cols, order]] of Object.entries(layout)) {
    const C = types[type],
      width = C?.BYTES_PER_ELEMENT;
    if (
      !width ||
      !Number.isInteger(n) ||
      n < 0 ||
      !Number.isInteger(cols) ||
      cols < 1 ||
      n % cols !== 0 ||
      cursor + width * n > raw.length ||
      (order !== 0 && order !== 1 && order !== 2) ||
      (order && type === "f4")
    )
      throw Error("Invalid field " + key);
    const a = new C(n);
    if (!order) new Uint8Array(a.buffer).set(raw.subarray(cursor, cursor + width * n));
    else if (n) planar(raw, cursor, n, cols, order, a);
    size += n * width;
    cursor += n * width;
    arrays[key] = a;
  }
  if (cursor !== raw.length) throw Error("WM30 length mismatch");
  if (meta.spatial) {
    for (const [field, spans] of Object.entries(meta.spatial)) {
      const a = arrays[field],
        width = layout[field][2];
      for (const [first, count, skip] of spans) {
        if (skip <= 0 || skip >= count || first < 0 || (first + count) * width > a.length)
          throw Error("Invalid prediction range");
        const end = (first + count) * width,
          step = skip * width;
        for (let i = first * width + step; i < end; i++) a[i] += a[i - step];
      }
    }
  }
  if (meta.lift) {
    for (const [field, spans] of Object.entries(meta.lift)) {
      const a = arrays[field],
        width = layout[field][2];
      for (const [first, count, from, to, slope] of spans) {
        if (first < 0 || (first + count) * width > a.length || from < 0 || to < 0 || from >= width || to >= width)
          throw Error("Invalid lift range");
        for (let i = first * width, end = (first + count) * width; i < end; i += width)
          a[i + to] += (slope * a[i + from] + 8) >> 4;
      }
    }
  }
  if (meta.quant) {
    const { cap, max } = meta.quant,
      { s, rows } = arrays;
    if (cap.length !== meta.rank || cap.length * s.length !== rows.length) throw Error("Unexpected fiber dimensions");
    let i = 0;
    for (const val of s) {
      const scale = val * meta.vmax;
      for (const w of cap) {
        let step = 1;
        while (step < 16384 && step * 2 * scale * w <= max) step *= 2;
        rows[i++] *= step;
      }
    }
  }
  if (meta.step > 1) {
    const step = meta.step;
    for (const [key, a] of Object.entries(arrays)) {
      if (!/^(?:extra)?\d+$/.test(key)) continue;
      for (let k = 0; k < a.length; k++) a[k] = Math.min(32767, Math.max(-32767, step * a[k]));
    }
  }
  if (meta.omitted) {
    if (meta.acceleration) {
      const { signs, xyz, qc } = arrays;
      const w = layout.signs[2];
      const a = new Int32Array(w * 3),
        v = new Int32Array(w * 3);
      for (let i = w * 2; i < signs.length; i++) {
        const same = signs[i] === signs[i - w] && signs[i] === signs[i - 2 * w];
        const omit = signs[i] & 3;
        const at = 3 * (i % w);
        for (let j = 0; j < 3; j++) {
          const h = 4 * (i - w) + j + (j >= omit);
          if (same) v[at + j] -= 4 * (qc[h] + qc[h - w * 4]);
          a[at + j] += v[at + j];
          xyz[3 * i + j] += a[at + j];
        }
      }
    }
    // Quaternion interpolation still runs on four continuous components.
    // Decode the signed largest entry once, before any spline evaluation.
    const { signs, xyz } = arrays;
    if (xyz.length !== signs.length * 3) throw Error("Invalid rotation dimensions");
    arrays.q = new Float32Array(signs.length * 4);
    const q = arrays.q;
    const norm = meta.spline.q.scale ** 2;
    for (let i = 0, p = 0; i < signs.length; i++) {
      const j = signs[i] & 3;
      let left = norm;
      for (let k = 0; k < 4; k++)
        if (k !== j) {
          const x = xyz[p++] * meta.omitted;
          q[i * 4 + k] = x;
          left -= x * x;
        }
      if (!(left > 0)) throw Error("Invalid unit rotation");
      q[i * 4 + j] = (signs[i] > 3 ? -1 : 1) * Math.sqrt(left);
    }
    size += q.byteLength - signs.byteLength - xyz.byteLength;
    delete arrays.signs;
    delete arrays.xyz;
  }
  return { meta, arrays, bytes: size };
}

export function expandBank(blob, bank) {
  const { arrays: a, meta: m } = blob;
  if (!a.link) return blob;
  if (!bank || a.link.length !== m.frames.length) throw Error("Missing shared poses");
  const link = a.link;
  for (const [k, base, w] of [
    ["origin", bank.bankO, 3],
    ["coef", bank.bankC, bank.width],
  ]) {
    const local = a[k],
      data = new Int32Array(link.length * w);
    for (let i = 0; i < link.length; i++) {
      const ref = link[i],
        first = (ref < 0 ? -1 - ref : ref) * w;
      const src = ref < 0 ? base : local;
      if (first + w > src.length) throw Error("Invalid pose reference");
      data.set(src.subarray(first, first + w), i * w);
    }
    blob.bytes += data.byteLength - local.byteLength;
    a[k] = data;
  }
  delete a.link;
  blob.bytes -= link.byteLength;
  return blob;
}
export function library(read, signal, limit = 14 * 1024 * 1024, bank) {
  const pending = new Map(),
    held = new Map();
  let used = 0,
    peak = 0,
    loads = 0,
    evictions = 0,
    disposed = false;
  async function get(name) {
    if (disposed || signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const hit = held.get(name);
    if (hit) {
      held.delete(name);
      held.set(name, hit);
      return hit;
    }
    if (pending.has(name)) return pending.get(name);
    loads++;
    const work = (async () => {
      const raw = await read(name, signal);
      const blob = expandBank(unpack(raw), bank);
      if (disposed || signal?.aborted) throw new DOMException("Stopped", "AbortError");
      used += blob.bytes;
      peak = Math.max(peak, used);
      held.set(name, blob);
      while (used > limit && held.size > 1) {
        const [key, old] = held.entries().next().value;
        used -= old.bytes;
        held.delete(key);
        evictions++;
      }
      return blob;
    })();
    pending.set(name, work);
    try {
      return await work;
    } finally {
      pending.delete(name);
    }
  }
  function clear() {
    held.clear();
    used = 0;
    disposed = true;
  }
  signal?.addEventListener("abort", clear, { once: true });
  return { get, clear, stats: () => ({ used, peak, loads, evictions, pending: pending.size }) };
}
