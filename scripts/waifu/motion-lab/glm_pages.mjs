// Compare every axis and sparse upload window with the full representation.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import assert from "node:assert/strict";
import { unpack } from "./web/packet.mjs";
import { staticModel, actionModel, packModes } from "./web/glm-hierarchy.mjs";
import { pages, sample } from "./web/glm-pages.mjs";
const use = process.argv[2] || "azure",
  out = process.env.MOTION_OUT;
const src = join(out, "other", use),
  dest = join(out, "glm", use, "decoded");
const meta = JSON.parse(readFileSync(join(src, "index.json")));
const read = (name) => new Uint8Array(brotliDecompressSync(readFileSync(join(src, name + ".bin.br")))).buffer;
const get = (name) => unpack(read(name));
const model = staticModel(get("bind"), get("patch").arrays.slot, get("parent"));
const time = performance.now();
const chunks = meta.sizes.map((_, i) => get("mode" + i));
const ref = packModes(model, chunks);
const writer = pages(model);
for (const chunk of chunks) writer.push(chunk);
const { out: data, entries, words } = writer.finish();
const packMs = performance.now() - time;
let count = 0;
for (const [i, { p, q, n, start }] of model.table.entries()) {
  for (let j = 0; j < n; j++)
    for (let k = 0; k < p + q; k++) {
      const u = ref[start + j * (p + q) + k];
      const [x, y, z] = sample(data, model, i, j, k);
      if (x !== (u << 22) >> 22 || y !== (u << 12) >> 22 || z !== (u << 2) >> 22) throw Error([i, j, k, x, y, z, u]);
      count++;
    }
}
assert.equal(count, model.count);
const gpu = new Float32Array(model.control.length);
const full = Math.ceil(model.step / 2048);
let poses = 0,
  bytes = 0,
  calls = 0;
for (const key of meta.ids) {
  const action = actionModel(read(key));
  for (let i = action.meta.frames - 1; i >= 0; i--) {
    const ctrl = model.upload(action, i);
    const set = (a, b) => {
      gpu.set(ctrl.subarray(a, b), a);
      bytes += 4 * (b - a);
      calls++;
    };
    set(0, full * 8192);
    for (let r = full; r < model.high.length; r++)
      if (model.high[r] > model.low[r]) set(8192 * r + 4 * model.low[r], 8192 * r + 4 * model.high[r]);
    assert(Buffer.from(ctrl.buffer).equals(Buffer.from(gpu.buffer)));
    poses++;
  }
}
const result = {
  count,
  entries,
  words,
  packed: data.byteLength,
  dense: ref.byteLength,
  packMs,
  poses,
  bytes,
  calls,
  original: poses * gpu.byteLength,
  elapsed: performance.now() - time,
};
writeFileSync(join(dest, "pages.json"), JSON.stringify(result));
console.log(result);
