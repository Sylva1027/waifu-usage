// Round trip the actual packaged, compressed files through the browser decoder.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { unpack } from "./web/packet.mjs";
import { staticModel, actionModel, packModes } from "./web/glm-hierarchy.mjs";
import assert from "node:assert/strict";
const use = process.argv[2] || "glacier",
  out = process.env.MOTION_OUT;
const src = join(out, "other", use),
  dest = join(out, "glm", use, "decoded");
mkdirSync(dest, { recursive: true });
const meta = JSON.parse(readFileSync(join(src, "index.json")));
const read = (name) => new Uint8Array(brotliDecompressSync(readFileSync(join(src, name + ".bin.br")))).buffer;
const get = (name) => unpack(read(name));
const start = performance.now();
const model = staticModel(get("bind"), get("patch").arrays.slot, get("parent"));
const packed = packModes(
  model,
  meta.sizes.map((_, i) => get("mode" + i)),
);
writeFileSync(join(dest, "modes.u32"), packed);
writeFileSync(join(dest, "input.i16"), model.input);
writeFileSync(join(dest, "slots.u32"), model.slotMap);
writeFileSync(join(dest, "layout.u32"), model.addresses);
const results = [];
const size = model.control.length;
const table = model.table.at(-1);
const copied = (table.ctrl + 2 + Math.ceil((table.p + table.q) / 4)) * 4;
let total = 0;
for (const key of meta.ids) {
  const action = actionModel(read(key)),
    n = action.meta.frames;
  const data = new Float32Array(n * copied);
  const edits = [];
  for (let k = 0; k < n; k++) {
    const c = model.upload(action, k);
    data.set(c.subarray(0, copied), k * copied);
    const start = action.first[k],
      end = action.first[k + 1];
    for (let j = start; j < end; j++) {
      const id = action.arrays.points[2 * j + 1],
        at = 4 * (model.slotMap[id >>> 1] + (id & 1));
      edits.push(k, id, c[at], c[at + 1], c[at + 2]);
    }
  }
  assert(data.every(Number.isFinite));
  writeFileSync(join(dest, key + ".f32"), data);
  writeFileSync(join(dest, key + ".patch"), new Float32Array(edits));
  results.push([key, n, edits.length / 5]);
  total += n;
}
const report = { elapsed: performance.now() - start, size, copied, results, total, bytes: packed.byteLength };
writeFileSync(join(dest, "index.json"), JSON.stringify(report));
console.log(total, copied, size, packed.byteLength, Math.round(report.elapsed));
