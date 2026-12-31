// The file representation is mode-major. Pack 32 neighbours of one lane
// together for the GPU. Each signed axis has its own minimal width. Records
// start on word boundaries, so a random vertex needs at most two data words.
// The directory for one block fits in the same texture as the data.
const width = (x) => 33 - Math.clz32(x);
export function pages(model) {
  const saved = [];
  let j = 0,
    at = 0,
    lane = 0,
    page,
    pos,
    entries = 0,
    total = 0;
  function push(chunk) {
    const a = chunk.arrays.mode;
    let cursor = 0;
    while (cursor < a.length) {
      if (j >= model.blocks) throw Error("Too many GLM lanes");
      const { p, q, n, from } = model.table[j],
        rank = p + q;
      if (!rank) {
        j++;
        continue;
      }
      const count = Math.min(rank - lane, (a.length - cursor) / (n * 3));
      if (!Number.isInteger(count)) throw Error("Page split within lane");
      const stride = (rank + 3) & ~3;
      if (!lane) {
        if (rank > 255 || from >= 1 << 23) throw RangeError("GLM block too large for compact addressing");
        const groups = Math.ceil(n / 32);
        pos = groups * stride;
        page = new Uint32Array(pos + groups * rank * 30);
        entries += pos;
        const record = 4 * j;
        model.addresses[record] = total;
        model.addresses[record + 1] = p | (from << 8);
        model.addresses[record + 2] = q | (model.step << 8);
      }
      for (let k = lane; k < lane + count; k++) {
        for (let i = 0; i < n; i += 32) {
          const end = cursor + 3 * Math.min(n - i, 32);
          let x = 0,
            y = 0,
            z = 0;
          for (let r = cursor; r < end; r += 3) {
            const u = a[r],
              v = a[r + 1],
              w = a[r + 2];
            x |= u ^ (u >> 31);
            y |= v ^ (v >> 31);
            z |= w ^ (w >> 31);
          }
          const bx = width(x),
            by = width(y),
            bz = width(z),
            bits = bx + by + bz;
          if (bits > 30 || pos >= 1 << 20) throw RangeError("GLM page overflow");
          page[(i >> 5) * stride + k] = (pos << 12) | (bx << 8) | (by << 4) | bz;
          const mx = (1 << bx) - 1,
            my = (1 << by) - 1,
            mz = (1 << bz) - 1;
          for (let b = 0; cursor < end; b += bits) {
            const t = (a[cursor++] & mx) | ((a[cursor++] & my) << bx) | ((a[cursor++] & mz) << (bx + by));
            const target = pos + (b >> 5),
              shift = b & 31;
            page[target] |= t << shift;
            if (shift + bits > 32) page[target + 1] |= t >>> (32 - shift);
          }
          pos += bits;
        }
      }
      at += n * count;
      lane += count;
      if (lane === rank) {
        const padded = (pos + 3) & ~3;
        saved.push(page.slice(0, padded));
        total += padded;
        page = null;
        lane = 0;
        j++;
      }
    }
  }
  function finish() {
    if (model.count !== at || lane) throw Error("Incomplete GLM pages");
    if (model.step >= 1 << 23) throw RangeError("GLM control size");
    for (let k = 0; k < model.vertex; k++) {
      const id = model.slotMap[k];
      const code = id ? (id - model.step) / 2 + 1 : 0;
      if (code > 65535) throw RangeError("Too many GLM correction slots");
      model.input[8 * k + 7] = code;
    }
    const out = new Uint32Array(Math.ceil((total + 4) / 8192) * 8192);
    let p = 0;
    for (const block of saved) {
      out.set(block, p);
      p += block.length;
    }
    saved.length = 0;
    return { out, entries, words: total };
  }
  return { push, finish };
}
// Reference reader, also checks sign extension across machine words.
export function sample(data, model, block, vertex, lane) {
  const a = block * 4;
  const base = model.addresses[a],
    { p, q } = model.table[block];
  const rank = (p + q + 3) & ~3;
  const item = data[base + (vertex >> 5) * rank + lane];
  const x = (item >> 8) & 15,
    y = (item >> 4) & 15,
    z = item & 15;
  const bits = (vertex & 31) * (x + y + z),
    at = base + (item >>> 12) + (bits >> 5);
  const shift = bits & 31;
  const t = (data[at] >>> shift) | (shift ? data[at + 1] << (32 - shift) : 0);
  return [(t << (32 - x)) >> (32 - x), (t << (32 - x - y)) >> (32 - y), (t << (32 - x - y - z)) >> (32 - z)];
}
