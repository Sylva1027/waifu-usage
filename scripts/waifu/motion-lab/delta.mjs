// Byte-preserving, content-addressed updates. A patch is the replacement index/footer
// following exactly those payloads absent in the old pack (new index order).
import { createHash } from "node:crypto";
import { brotliDecompressSync } from "node:zlib";
import assert from "node:assert/strict";
export const sha = (b) => createHash("sha256").update(b).digest("hex");
export function inspect(pack) {
  const n = pack.readUInt32LE(pack.length - 4);
  assert.equal(pack.toString("ascii", pack.length - 12, pack.length - 4), "WAIFU870");
  assert(n > 0 && n + 12 <= pack.length);
  const footer = pack.subarray(-12 - n);
  const { role, format, objects } = JSON.parse(footer.subarray(0, n));
  assert.equal(format, 2);
  let pos = 0;
  const fields = new Map();
  for (const o of objects) {
    const chunk = pack.subarray(pos, pos + o.encoded);
    assert.equal(sha(chunk), o.wireHash);
    assert.equal(sha(o.encoding === "br" ? brotliDecompressSync(chunk) : chunk), o.hash);
    fields.set(o.wireHash, chunk);
    pos += o.encoded;
  }
  assert.equal(pos + footer.length, pack.length);
  return { objects, fields, footer, role };
}
export function patch(prev, next) {
  const before = inspect(prev),
    after = inspect(next);
  assert.equal(before.role, after.role);
  const changed = after.objects.filter((o) => !before.fields.has(o.wireHash));
  return Buffer.concat([...changed.map((o) => after.fields.get(o.wireHash)), after.footer]);
}
export function reconstruct(prev, delta, expected) {
  const { role, fields } = inspect(prev);
  const n = delta.readUInt32LE(delta.length - 4);
  assert(n > 0 && n + 12 <= delta.length);
  const index = delta.subarray(-12 - n);
  const next = JSON.parse(index.subarray(0, n));
  assert.equal(next.role, role);
  let p = 0;
  const chunks = next.objects.map((o) => {
    const hit = fields.get(o.wireHash);
    if (hit) return hit;
    const bytes = delta.subarray(p, p + o.encoded);
    assert.equal(sha(bytes), o.wireHash);
    p += o.encoded;
    return bytes;
  });
  assert.equal(p + index.length, delta.length);
  const result = Buffer.concat([...chunks, index]);
  assert.equal(sha(result), expected);
  inspect(result);
  return result;
}
