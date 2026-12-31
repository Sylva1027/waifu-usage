// Probe the cost of per-segment material grouping, independent of motion.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unpack } from "./web/packet.mjs";
import { triangleMap, expandMaterials, colors } from "./web/motion.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const root = join(process.env.MOTION_OUT, "raw-" + (process.argv[2] || "pulse"));
const read = (file) => readFileSync(join(root, file));
const pack = (name) => unpack(read(name + ".bin"));
const db = JSON.parse(read("schedule.json"));
const { meta: rig } = pack("rig");
const mat = pack("materials");
const shared = expandMaterials(mat);
const expected = new Uint16Array(6 * rig.n);
expected.set(shared.color);
for (let i = shared.color.length; i < expected.length; i += 6) expected.set(mat.meta.extra, i);
const heap = [...new Set(Object.values(db.segments).map((v) => v.mesh))].map((n) => pack("mesh" + n));
assert.deepEqual(expected, colors(rig, shared, heap));
const digest = (a) => createHash("sha256").update(a).digest("hex");
const standard = triangleMap(shared, heap[0]),
  q = new Set(),
  sizes = [];
for (const [i, mesh] of heap.entries()) {
  const start = performance.now(),
    a = triangleMap(shared, mesh);
  const ms = performance.now() - start;
  const key = digest(a);
  let n = 0,
    blocks = 0,
    first = -1,
    last = -2,
    ranges = 0;
  for (let j = 0; j < a.length; j++)
    if (a[j] !== standard[j]) {
      if (first < 0) first = j;
      if (j > last + 96) blocks++;
      n++;
      last = j;
    }
  sizes.push([i, a.length, n, blocks, first, last, mesh.meta.patch, Math.round(ms * 100) / 100]);
  q.add(key);
}
console.log(
  "unique",
  q.size,
  "shapes",
  new Set(sizes.map((q) => q[1])).size,
  "counts",
  sizes.slice(0, 9),
  sizes.at(-1),
);
console.log(
  "changed",
  sizes.reduce((n, v) => n + v[2], 0),
  "blocks",
  sizes.reduce((n, v) => n + v[3], 0),
);
