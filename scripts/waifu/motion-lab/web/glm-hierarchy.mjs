// A transform predictor learned from a calibration subset. Parent observations
// are reconstructed first. No pose in this tree depends on the previous frame.
import { unpack } from "./packet.mjs";
function rotate(out, k, a, b, c, d, x, y, z) {
  const u = b * z - c * y + d * x,
    v = c * x - a * z + d * y,
    t = a * y - b * x + d * z;
  out[k] += x + 2 * (b * t - c * v);
  out[k + 1] += y + 2 * (c * u - a * t);
  out[k + 2] += z + 2 * (a * v - b * u);
}
export function articulated(packet, face) {
  const {
    arrays: { fixed, order, moving, small },
    meta: { qt, ct },
  } = packet;
  const local = new Int32Array(fixed);
  const world = new Float64Array(face.length * 8 + 8);
  world[3] = 1;
  if (order.length !== face.length * 2 || local.length !== face.length * 7) throw Error("Mismatched object map");
  function decode(data, index) {
    const {
      arrays: { fine, big },
      meta: { frames },
    } = data;
    let f = index,
      b = index;
    for (let j = 0; j < moving.length; j++) {
      const id = moving[j];
      let residual;
      if (small[j]) {
        residual = fine[f];
        f += frames;
      } else {
        residual = big[b];
        b += frames;
      }
      local[id] = fixed[id] + residual;
    }
    if (f - index !== fine.length || b - index !== big.length) throw Error("Mismatched transform columns");
    for (let i = 0; i < face.length; i++) {
      const k = 7 * i,
        head = order[2 * i],
        dst = 8 * (head + 1),
        p = 8 * (order[2 * i + 1] + 1);
      const x = local[k],
        y = local[k + 1],
        z = local[k + 2],
        w = local[k + 3];
      const a = world[p],
        b = world[p + 1],
        c = world[p + 2],
        d = world[p + 3];
      const u = a * w + b * z - c * y + d * x,
        v = b * w + c * x - a * z + d * y,
        h = c * w + a * y - b * x + d * z,
        e = d * w - a * x - b * y - c * z;
      const inv = 1 / Math.sqrt(u * u + v * v + h * h + e * e);
      world[dst] = u * inv;
      world[dst + 1] = v * inv;
      world[dst + 2] = h * inv;
      world[dst + 3] = e * inv;
      const scale = ct / (face[head] ? 3 : 1);
      world[dst + 4] = world[p + 4];
      world[dst + 5] = world[p + 5];
      world[dst + 6] = world[p + 6];
      rotate(world, dst + 4, a, b, c, d, local[k + 4] * scale, local[k + 5] * scale, local[k + 6] * scale);
    }
    return world;
  }
  return decode;
}
export function staticModel(bind, slots, parents) {
  const {
    meta: { vertex, blocks },
    arrays: { base, block, face, gain, patch },
  } = bind;
  const input = new Int16Array(vertex * 8),
    addresses = new Uint32Array(blocks * 4);
  const patchMap = new Int32Array(vertex).fill(-1);
  const groupForSlot = new Uint16Array(slots.length);
  for (let i = 0; i < slots.length; i++) patchMap[slots[i]] = i;
  const decode = articulated(parents, face);
  let w = 0,
    v0 = 0,
    step = 0;
  const ctrlStart = [],
    table = [];
  for (let j = 0; j < blocks; j++) {
    const [parent, n, p, q] = block.subarray(j * 4, j * 4 + 4);
    const lanes = p + q;
    table.push({ parent, n, p, q, start: w, ctrl: step, from: v0 });
    ctrlStart.push(step);
    addresses.set([w, p, q, step], 4 * j);
    for (let i = 0; i < n; i++) {
      const k = v0 + i,
        h = k * 8,
        b = k * 6,
        slot = patchMap[k];
      input[h] = base[b];
      input[h + 1] = base[b + 1];
      input[h + 2] = base[b + 2];
      input[h + 3] = j;
      input[h + 4] = base[b + 3];
      input[h + 5] = base[b + 4];
      input[h + 6] = base[b + 5];
      input[h + 7] = i;
      if (slot >= 0) groupForSlot[slot] = j;
    }
    step += 2 + Math.ceil(lanes / 4);
    v0 += n;
    w += n * lanes;
  }
  if (v0 !== vertex) throw Error("Wrong vertex count");
  const control = new Float32Array(Math.ceil((step + 2 * slots.length) / 2048) * 8192);
  const rows = control.length / 8192;
  const low = new Int32Array(rows).fill(2048),
    high = new Int32Array(rows);
  const previous = [];
  function touch(t) {
    const row = t >> 11,
      x = t & 2047;
    if (low[row] > x) low[row] = x;
    if (high[row] <= x) high[row] = x + 1;
  }
  const editsAt = new Int32Array(slots.length);
  for (let i = 0; i < slots.length; i++) editsAt[i] = step + 2 * i;
  function upload(model, index) {
    const world = decode(model, index);
    const {
      meta: { frames },
      arrays: { coeff, points, deltas },
    } = model;
    if (!Number.isInteger(index) || index < 0 || index >= frames) throw RangeError("Pose out of bounds " + index);
    let src = index,
      s = 0;
    for (const { parent, ctrl, p, q } of table) {
      const dst = ctrl * 4,
        o = 8 * (parent + 1);
      for (let j = 0; j < 7; j++) control[dst + j] = world[o + j];
      for (let j = 0; j < p + q; j++) {
        control[dst + 8 + j] = gain[s++] * coeff[src];
        src += frames;
      }
    }
    if (s !== gain.length || src - index !== coeff.length) throw Error("Bad coefficient shape");
    low.fill(2048);
    high.fill(0);
    for (const t of previous) {
      control.fill(0, 4 * t, 4 * t + 3);
      touch(t);
    }
    previous.length = 0;
    const { first } = model;
    for (let i = first[index], end = first[index + 1]; i < end; i++) {
      const id = points[2 * i + 1],
        slot = patchMap[id >>> 1],
        side = id & 1;
      const target = 4 * (editsAt[slot] + side),
        scale = patch[2 * groupForSlot[slot] + side];
      previous.push(target >> 2);
      touch(target >> 2);
      for (let k = 0; k < 3; k++) control[target + k] = deltas[3 * i + k] * scale;
    }
    return control;
  }
  const slotMap = Uint32Array.from(patchMap, (v) => (v >= 0 ? step + 2 * v : 0));
  return { vertex, blocks, input, addresses, slotMap, control, upload, table, count: w, step, low, high };
}
export function actionModel(source) {
  const a = unpack(source);
  const { frames } = a.meta,
    { points } = a.arrays;
  a.first = new Int32Array(frames + 1);
  const first = a.first;
  for (let k = 0; k < points.length; k += 2) first[points[k] + 1]++;
  for (let k = 0; k < frames; k++) first[k + 1] += first[k];
  return a;
}
export function packModes(model, source) {
  // Convert mode-major 10-bit triples to vertex-major R32UI addresses.
  let j = 0,
    at = 0,
    lane = 0;
  const out = new Uint32Array(Math.ceil(model.count / 8192) * 8192);
  for (const chunk of source) {
    const a = chunk.arrays.mode;
    let cursor = 0;
    while (cursor < a.length) {
      const { p, q, n, start } = model.table[j],
        rank = p + q;
      if (!rank) {
        j++;
        continue;
      }
      const end = Math.min(rank - lane, (a.length - cursor) / (n * 3));
      if (!Number.isInteger(end)) throw Error("Mode split inside atom");
      for (let k = lane; k < lane + end; k++) {
        for (let i = 0; i < n; i++) {
          out[start + i * rank + k] =
            (a[cursor++] & 1023) | ((a[cursor++] & 1023) << 10) | ((a[cursor++] & 1023) << 20);
        }
      }
      at += n * end;
      // A file boundary may occur between position and normal fields.
      lane += end;
      if (lane === rank) {
        lane = 0;
        j++;
      }
    }
  }
  if (model.count !== at) throw Error("Mode count " + at);
  return out;
}
