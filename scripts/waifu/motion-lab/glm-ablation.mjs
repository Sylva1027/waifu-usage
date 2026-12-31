import { join } from "node:path";
import { readFileSync as read } from "node:fs";
import { brotliCompressSync as br, constants } from "node:zlib";
import assert from "node:assert/strict";
import { unpack } from "./web/packet.mjs";
const [names, level, ...files] = process.argv.slice(2);
const result = {};
const nameset = names.split(",");
for (const file of files) {
  let before;
  result[file] = {};
  const sizes = result[file];
  for (const v of nameset) {
    const data = read(join(process.env.MOTION_OUT, "glm", v, file + ".bin"));
    const { arrays } = unpack(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    if (before)
      for (const [k, a] of Object.entries(arrays)) assert(Buffer.from(a.buffer).equals(Buffer.from(before[k].buffer)));
    else before = arrays;
    sizes[v] = br(data, { params: { [constants.BROTLI_PARAM_QUALITY]: Number(level) } }).length;
  }
}
console.table(result);
