// Per-field recompression is diagnostic. Only the final container length is a download size.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";
import { join } from "node:path";
const root = process.env.MOTION_OUT,
  variant = process.argv[2] || "hi",
  folder = join(root, "raw-" + variant);
const parts = {};
for (const name of readdirSync(folder).filter((n) => n.endsWith(".bin"))) {
  const b = readFileSync(join(folder, name));
  const group = name.endsWith(".pose.bin")
    ? "pose"
    : name.endsWith(".ink.bin")
      ? "ink"
      : name.startsWith("mesh")
        ? "mesh"
        : name.split(".")[0];
  let pos = 8 + b.readUInt32LE(4);
  const [terms] = JSON.parse(b.subarray(8, pos));
  const add = (k, v) => {
    const id = group + "/" + k.replace(/[0-9]+$/, "");
    parts[id] ??= { raw: 0, estimate: 0 };
    const e = parts[id];
    e.raw += v.length;
    e.estimate += brotliCompressSync(v, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }).length;
  };
  add("_meta", b.subarray(0, pos));
  for (const [k, [kind, n]] of Object.entries(terms)) {
    const end = pos + Number(kind[1]) * n;
    add(k, b.subarray(pos, end));
    pos = end;
  }
}
writeFileSync(join(root, "cost-" + variant + ".json"), JSON.stringify(parts, null, 2));
console.table(
  Object.fromEntries(
    Object.entries(parts)
      .filter(([, a]) => a.estimate > 10000)
      .sort((a, b) => b[1].estimate - a[1].estimate),
  ),
);
