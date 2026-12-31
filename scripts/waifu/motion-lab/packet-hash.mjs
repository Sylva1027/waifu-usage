// Fingerprint all decoded fields, independent of heap layout and file order.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { unpack } from "./web/packet.mjs";
import assert from "node:assert/strict";
const [mode, ...names] = process.argv.slice(2);
assert(["record", "verify"].includes(mode) && names.length);
const root = process.env.MOTION_OUT;
for (const name of names) {
  const dir = name.startsWith("glm-") ? join(root, "other", name.slice(4)) : join(root, "raw-" + name);
  const sha = createHash("sha256");
  let bytes = 0,
    fields = 0,
    t = 0;
  for (const file of readdirSync(dir)
    .filter((x) => x.endsWith(".bin"))
    .sort()) {
    const src = readFileSync(join(dir, file));
    const start = performance.now();
    const { arrays, meta } = unpack(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
    t += performance.now() - start;
    sha.update(file).update(JSON.stringify(meta));
    for (const [k, x] of Object.entries(arrays)) {
      sha.update(k).update(x.constructor.name).update(x);
      bytes += x.byteLength;
      fields++;
    }
  }
  const elapsed = +t.toFixed(3),
    stats = { fields, bytes, digest: sha.digest("hex") };
  const dest = join(root, "unpacked-" + name + ".json");
  if (mode === "record") writeFileSync(dest, JSON.stringify({ stats, elapsed }));
  else assert.deepEqual(stats, JSON.parse(readFileSync(dest)).stats);
  console.log(name, elapsed, stats.fields, stats.bytes, stats.digest.slice(0, 16));
}
