// Replay every topology change against the original partitioned stream, in both directions.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { unpack } from "./web/packet.mjs";
import { restoreRig, expandMaterials, triangleMap, patcher } from "./web/motion.mjs";
import assert from "node:assert/strict";
const out = process.env.MOTION_OUT;
const read = (tag, name) => readFileSync(join(out, "raw-" + tag, name));
const asset = (tag, name) => unpack(read(tag, name + ".bin"));
const schedule = (tag) => JSON.parse(read(tag, "schedule.json"));
const ref = existsSync(join(out, "raw-reference", "schedule.json"));
const orig = ref ? "reference" : "pulse",
  dup = ref ? "duplicate" : "fold";
const old = expandMaterials(asset(orig, "materials")),
  zero = asset(orig, "rig");
const db = schedule(orig);
const rig = asset(dup, "rig");
restoreRig(rig.meta, rig.arrays);
const folded = expandMaterials(asset(dup, "materials"));
const buf = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
for (const k of ["p", "w"]) assert(buf(zero.arrays[k]).equals(buf(rig.arrays[k])));
assert(buf(old.color).equals(buf(folded.color)));
const tag = process.argv[2] || "mint",
  source = schedule(tag),
  m = expandMaterials(asset(tag, "materials"));
const dst = m.indices.slice(),
  apply = patcher(m.indices);
let updates = 0,
  total = 0,
  transferred = 0;
const keys = Object.keys(db.segments);
for (const segment of [...keys, ...keys.slice().reverse()]) {
  const a = asset(orig, "mesh" + db.segments[segment].mesh);
  const b = asset(tag, "mesh" + source.segments[segment].mesh);
  const r = triangleMap(old, a);
  assert.deepEqual(a.meta.batches, b.meta.batches);
  apply(b, (start, end) => {
    dst.set(m.indices.subarray(start, end), start);
    updates++;
    transferred += end - start;
  });
  total += r.length;
  assert(buf(dst.subarray(0, r.length)).equals(buf(r)), segment);
}
const result = { tag, shells: rig.meta.second.length, segments: keys.length, passes: 2, total, updates, transferred };
console.log(result);
mkdirSync(join(out, "checks"), { recursive: true });
writeFileSync(join(out, "checks", "static-" + tag + ".json"), JSON.stringify(result));
