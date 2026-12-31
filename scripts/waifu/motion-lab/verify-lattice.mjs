import { readFileSync as read, writeFileSync as write, readdirSync } from "node:fs";
import { join } from "node:path";
import { unpack, expandBank } from "./web/packet.mjs";
import assert from "node:assert/strict";
const out = process.env.MOTION_OUT,
  base = process.argv[2] || "iris",
  variants = process.argv.slice(3);
function decoded(label, key) {
  const buf = read(join(out, "raw-" + label, key));
  return unpack(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
function pool(name) {
  const {
    arrays: { bankO, bankC },
    meta: { rank },
  } = decoded(name, "tail.bin");
  return { bankO, bankC, width: 3 * rank };
}
for (const other of variants) {
  const a = pool(base),
    b = pool(other);
  let count = 0,
    total = 0,
    poses = 0;
  for (const f of readdirSync(join(out, "raw-" + base)).filter((n) => n.endsWith(".bin") && n !== "tail.bin")) {
    const x = expandBank(decoded(base, f), a);
    const y = expandBank(decoded(other, f), b);
    for (const k of ["spatial", "lift", "acceleration"]) {
      delete x.meta[k];
      delete y.meta[k];
    }
    assert.deepEqual(x.meta, y.meta);
    assert.deepEqual(Object.keys(x.arrays).sort(), Object.keys(y.arrays).sort());
    for (const [k, v] of Object.entries(x.arrays)) {
      const all = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
      assert.equal(v.constructor, y.arrays[k].constructor);
      assert(all(v).equals(all(y.arrays[k])), other + " " + f + " " + k);
      total += v.byteLength;
      count++;
    }
    if (f.endsWith(".pose.bin")) poses += x.meta.frames.length;
  }
  const result = { base, other, count, total, poses, free: b.bankO?.length / 3 || 0 };
  write(join(out, "verified-" + other + ".json"), JSON.stringify(result));
  console.log(result);
}
