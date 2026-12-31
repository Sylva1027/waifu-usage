// Independent budget before the complete pack. Compress the real streams,
// verify a byte-for-byte round trip, and preserve them for browser tests.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompress, brotliDecompressSync, constants as z } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const variant = process.argv[2],
  level = Number(process.argv[3] || 6);
const out = process.env.MOTION_OUT;
const dir = join(out, "glm", variant),
  dst = join(out, "other", variant);
mkdirSync(dst, { recursive: true });
const hash = (data) => createHash("sha256").update(data).digest("hex");
const conf = JSON.parse(readFileSync(join(dir, "codec.json")));
const names = ["bind", "parent", "patch", ...conf.sizes.map((_, i) => "mode" + i), ...conf.ids];
const br = promisify(brotliCompress);
const files = new Array(names.length),
  t0 = performance.now();
let at = 0;
async function task() {
  while (at < names.length) {
    const i = at++,
      name = names[i],
      url = name + ".bin";
    const data = readFileSync(join(dir, url));
    const bytes = await br(data, { params: { [z.BROTLI_PARAM_QUALITY]: level } });
    assert(brotliDecompressSync(bytes).equals(data));
    files[i] = { url, wire: bytes.length, raw: data.length, hash: hash(bytes) };
    writeFileSync(join(dst, url), data);
    writeFileSync(join(dst, url + ".br"), bytes);
  }
}
await Promise.all(Array.from({ length: 4 }, task));
const sums = {};
let total = 0;
for (const { url, wire } of files) {
  const k = url.startsWith("mode")
    ? "vectors"
    : conf.ids.includes(url.replace(".bin", ""))
      ? "tracks"
      : url.split(".")[0];
  sums[k] = (sums[k] || 0) + wire;
  total += wire;
}
const meta = { ...conf, sums, files, level, total, msec: Math.round(performance.now() - t0) };
writeFileSync(join(dst, "index.json"), JSON.stringify(meta));
writeFileSync(join(dir, "sizes.json"), JSON.stringify(meta, null, 2));
console.log(variant, meta.frames, files.length, level, total, sums, meta.msec);
