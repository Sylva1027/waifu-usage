// Compare entire WM30 packets, including metadata. Prefer unchanged .br when
// the alternative is larger. The tiny per-file selector is included in costs.
import { readFileSync as read, writeFileSync as save, readdirSync } from "node:fs";
import { join } from "node:path";
import { compress, expand } from "./range.mjs";
import assert from "node:assert/strict";
const [name, options, ...selected] = process.argv.slice(2);
const out = process.env.MOTION_OUT,
  roles = name.startsWith("glm-");
const dir = roles ? join(out, "other", name.slice(4)) : join(out, "raw-" + name);
const meta = JSON.parse(read(join(out, "bundle-" + name + ".json")));
const sizes = new Map(
  roles
    ? JSON.parse(read(join(dir, "index.json"))).files.map((f) => [f.url, f.wire])
    : Object.entries(meta.parts).map(([k, v]) => [k.split("/").at(-1), v.bytes]),
);
const result = [];
const files = selected.length
  ? selected.map((m) => m + ".bin")
  : readdirSync(dir).filter((f) => f.endsWith(".bin") && sizes.has(f));
const choices = options.split(",").map((o) => o.split("-").map(Number));
for (const key of files) {
  const src = read(join(dir, key)),
    ref = sizes.get(key);
  assert(ref && src.readUInt32BE(0) === 0x574d3330);
  const entries = [];
  for (const [mode, style] of choices) {
    const t = performance.now();
    const bytes = compress(src, mode, style);
    const mid = performance.now();
    const decoded = expand(bytes, src.length, mode, style);
    const end = performance.now();
    assert(src.equals(decoded));
    entries.push({ mode, style, bytes: bytes.length + 1, encode: mid - t, decode: end - mid });
  }
  const v = entries.reduce((a, b) => (a.bytes <= b.bytes ? a : b));
  result.push({ key, raw: src.length, ref, selected: v.bytes < ref ? v : null, entries });
  if (selected.length)
    console.log(
      key,
      ref,
      entries.map((e) => e.bytes),
      Math.round(v.decode * 10) / 10,
    );
}
const take = (key) => result.reduce((t, r) => t + key(r), 0);
const overview = {
  files: files.length,
  original: take((r) => r.ref),
  alternative: take((r) => r.selected?.bytes ?? r.ref),
  n: take((r) => +!!r.selected),
  raw: take((r) => r.raw),
  replaced: take((r) => (r.selected ? r.raw : 0)),
  ms: take((r) => r.selected?.decode || 0),
};
console.log(overview);
save(
  join(out, "range-" + name + (selected.length ? "-subset" : "") + ".json"),
  JSON.stringify({ overview, result }, null, 2),
);
