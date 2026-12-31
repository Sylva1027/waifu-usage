/** Report compressed fields in isolation for attribution. Use bundle.mjs for physical bytes. */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompress, constants } from "node:zlib";
import { promisify } from "node:util";
const out = process.env.MOTION_OUT,
  variant = process.argv[2] || "jade",
  level = Number(process.argv[3] || 9);
const dir = join(out, "raw-" + variant),
  br = promisify(brotliCompress);
const records = {},
  queue = [];
for (const file of readdirSync(dir).sort()) {
  if (!file.endsWith(".bin")) continue;
  const data = readFileSync(join(dir, file)),
    kind = file.endsWith(".ink.bin")
      ? "ink"
      : file.endsWith(".pose.bin")
        ? "poses"
        : file.startsWith("mesh")
          ? "indices"
          : file.split(".")[0];
  if (data.readUInt32BE(0) !== 0x574d3330) continue;
  let cursor = data.readUInt32LE(4) + 8;
  const [layout] = JSON.parse(data.subarray(8, cursor));
  const fields = {};
  fields.metadata = [data.subarray(0, cursor)];
  for (const [name, [type, n]] of Object.entries(layout)) {
    const bytes = Number(type[1]) * n;
    const group = name.replace(/\d+$/, "") || "fields";
    fields[group] ??= [];
    fields[group].push(data.subarray(cursor, cursor + bytes));
    cursor += bytes;
  }
  if (cursor !== data.length) throw Error(file);
  for (const [key, list] of Object.entries(fields)) queue.push([kind + "." + key, Buffer.concat(list)]);
}
let i = 0;
async function worker() {
  while (i < queue.length) {
    const [key, data] = queue[i++];
    records[key] ??= { raw: 0, encoded: 0 };
    const entry = records[key];
    entry.raw += data.length;
    const compressed = await br(data, { params: { [constants.BROTLI_PARAM_QUALITY]: level } });
    entry.encoded += compressed.length;
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
const distributions = Object.entries(records).sort((a, b) => b[1].encoded - a[1].encoded);
writeFileSync(
  join(out, "fields-" + variant + "-" + level + ".json"),
  JSON.stringify(Object.fromEntries(distributions)),
);
for (const [key, v] of distributions) console.log(key, v.raw, v.encoded);
