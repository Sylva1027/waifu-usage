// Frame-local sparse deformation. CPU builds only the active morphs and post-skin exceptions.
import { pencil } from "./pencil.mjs";
const blend = (a, b, k) => a + (b - a) * k;
export function layout(rig, pose) {
  const map = new Float32Array(Math.ceil((rig.objects.length * 3) / 2048) * 2048 * 4);
  const byStart = new Map();
  let local = 0,
    world = pose.meta.stream;
  for (let i = 0; i < rig.objects.length; i++) {
    const [start, n, x, y, z, s, mode, ids, offset] = rig.objects[i];
    byStart.set(start, i);
    const [a = 0, b = 0, c = 0] = ids;
    map.set([x, y, z, s, a, b, c, mode, 0, -1, -1, offset - start], 12 * i);
  }
  const active = [];
  for (const [i, events, ops] of pose.meta.changes) {
    const [start, n] = rig.objects[i];
    let bits = 0;
    for (const op of ops) bits |= 1 << op;
    map[12 * i + 8] = bits;
    if (!events.length) continue;
    map[12 * i + 9] = local - start;
    map[12 * i + 8] += 1 << 16;
    active.push({ n, at: local * 4, events });
    local += n;
  }
  const exceptions = [];
  for (const [i, rows] of pose.meta.post) {
    const [start, n] = rig.objects[i];
    map[12 * i + 10] = world - start;
    map[12 * i + 8] += 1 << 17;
    exceptions.push({ at: world * 4, rows });
    world += n;
  }
  if (local !== pose.meta.stream || world !== local + pose.meta.world) throw Error("Invalid morph layout");
  const surface = new Float32Array(Math.max(1, Math.ceil(world / 2048)) * 2048 * 4);
  return { map, byStart, active, exceptions, surface, last: [] };
}
export function updateGeometry(config, bank, pose, motion, closed, hidden) {
  const { map, byStart, active, exceptions, surface, last } = config;
  for (const id of last) map[12 * id + 8] -= 1 << 18;
  last.length = 0;
  for (const [start] of hidden || []) {
    const id = byStart.get(start);
    if (id == null) throw Error("Unknown visibility mask");
    map[12 * id + 8] += 1 << 18;
    last.push(id);
  }
  surface.fill(0);
  for (const { n, at, events } of active) {
    for (const [index, channel, blink] of events) {
      const amount = (closed && blink >= 0 ? blink : motion.shapes[channel]) / 32767;
      if (!amount) continue;
      const q = bank[index] || pose.arrays["extra" + index];
      for (let i = 0, p = at; i < 3 * n; p += 4) {
        surface[p] += q[i++] * amount;
        surface[p + 1] += q[i++] * amount;
        surface[p + 2] += q[i++] * amount;
      }
    }
  }
  for (const { at, rows } of exceptions) {
    for (const [frame, index, a, b] of rows) {
      const amount = (1 - Math.abs(frame - motion.frame)) / 16384;
      if (amount <= 0) continue;
      const q = pose.arrays["b" + index];
      for (let i = 0, p = at + a * 4; i < 3 * (b - a); p += 4) {
        surface[p] += q[i++] * amount;
        surface[p + 1] += q[i++] * amount;
        surface[p + 2] += q[i++] * amount;
      }
    }
  }
}

export function prepareFace({ meta, arrays }, colors) {
  if (meta.pencil) return pencil({ meta, arrays }, colors);
  const { tri, bank } = meta;
  const indices = new Uint16Array(arrays.tri);
  for (const [start, n, previous] of tri) {
    if (previous >= 0) for (let i = 0; i < n; i++) indices[start + i] += indices[previous + i];
  }
  const parts = bank.map(([n, label, scales], i) => ({ n, ink: colors[label], basis: arrays["p" + i], scales }));
  const pos = new Float32Array(16384 * 6),
    ix = new Uint16Array(98304),
    temp = new Float32Array(4096 * 3);
  function points(one, reference, closed) {
    const k = closed && one.meta.frames[1][0].length ? 1 : 0;
    const [group, col] = one.meta.frames[k];
    const ids = one.arrays["i" + k],
      w = one.arrays["w" + k];
    const result = new Map();
    for (let j = 0; j < group.length; j++) {
      const [id, c] = group[j];
      const it = ids[reference.index * group.length + j];
      if (it) result.set(id, { ix: it - 1, w, start: reference.index * col + c });
    }
    return result;
  }
  function apply(ink, next, { a, b, u }) {
    let count = 0,
      nid = 0;
    const closed = a.closed && !!ink.meta.frames[1][0].length;
    const left = points(ink, a, closed);
    const right = u ? points(next, b, closed) : null;
    for (const [id, ref] of left) {
      const { n, ink: rgb } = parts[id];
      const basis = ink.arrays["line" + id] || parts[id].basis;
      const scales = ink.meta.local?.[id] || parts[id].scales;
      const match = right?.get(id);
      const extra = ref.ix >= tri.length;
      const [first, size, prev] = extra ? ink.meta.tri[ref.ix - tri.length] : tri[ref.ix];
      const width = n * 3;
      temp.set(basis.subarray(0, width));
      for (let k = 0; k < scales.length; k++) {
        const y = ref.w[ref.start + k];
        const a = (match ? blend(y, match.w[match.start + k], u) : y) * scales[k];
        if (a === 0) continue;
        for (let i = 0, p = (k + 1) * width; i < width; i++) temp[i] += a * basis[p + i];
      }
      if (extra) {
        const more = ink.arrays.more;
        for (let i = 0; i < size; i++) ix[nid++] = more[first + i] + (prev < 0 ? 0 : indices[prev + i]) + count;
      } else for (let i = 0; i < size; i++) ix[nid++] = indices[first + i] + count;
      for (let i = 0; i < width; ) {
        const p = 6 * count++;
        pos[p] = temp[i++] / 16384;
        pos[p + 1] = temp[i++] / 16384;
        pos[p + 2] = temp[i++] / 16384;
        pos[p + 3] = rgb[0];
        pos[p + 4] = rgb[1];
        pos[p + 5] = rgb[2];
      }
    }
    if (count * 6 > pos.length || nid > ix.length) throw Error("Curve buffer overflow");
    return { pos, ix, count, nid, closed };
  }
  return { apply, bytes: indices.byteLength + pos.byteLength + ix.byteLength + temp.byteLength };
}
