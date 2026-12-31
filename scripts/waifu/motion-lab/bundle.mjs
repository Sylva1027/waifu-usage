/** Write a WAIFU870 container and verify the installed P9 reader sees all its bytes. */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync } from "node:fs";
import { brotliCompress, brotliDecompressSync as inflate, constants } from "node:zlib";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { WAIFU_T1: base, MOTION_OUT: output } = process.env;
const { digest, magic, openPacks } = await import(pathToFileURL(join(base, "../waifu-p9/packs/reader.mjs")));
const role = "gemini";
const p9 = openPacks(undefined, [role]);
const variant = process.argv[2] || "hi";
const raw = join(output, "raw-" + variant),
  dist = join(output, "dist-" + variant);
const mat = readFileSync(join(raw, "materials.bin"));
const direct = Object.hasOwn(JSON.parse(mat.subarray(8, 8 + mat.readUInt32LE(4)))[0], "fixed");
const quality = Number(process.argv[3] || 6);
assert(Number.isInteger(quality) && quality >= 0 && quality <= 11);
const db = JSON.parse(readFileSync(join(raw, "schedule.json")));
const dir = readdirSync(raw).sort();
const required = new Set(["schedule.json", "tail.bin", "face.bin", "rig.bin", "materials.bin", "shapes.bin"]);
const source = (name) => readFileSync(join(raw, name));
for (const [tag, { take, mesh }] of Object.entries(db.segments)) {
  required.add(tag + ".ink.bin");
  required.add(take + ".pose.bin");
  required.add("mesh" + mesh + ".bin");
}
const list = dir.filter((n) => required.has(n));
assert.equal(list.length, required.size);
const br = promisify(brotliCompress);
const start = performance.now();
const encoded = Array(list.length);
let next = 0;
async function encoder() {
  while (next < list.length) {
    const i = next++,
      file = list[i];
    const data = source(file);
    const body = await br(data, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });
    assert(inflate(body).equals(data));
    encoded[i] = {
      data: body,
      key: "/m30/" + file,
      kind: file.endsWith(".ink.bin")
        ? "ink"
        : file.endsWith(".pose.bin")
          ? "poses"
          : file.startsWith("mesh")
            ? "indices"
            : file.split(".")[0],
      encoding: "br",
    };
  }
}
await Promise.all(Array.from({ length: 5 }, encoder));
const byHash = new Map(),
  parts = {},
  sizes = {},
  objects = [],
  payload = [];
function append({ data, key, kind, encoding }) {
  const code = digest(data);
  if (byHash.has(code)) {
    byHash.get(code).urls.push(key);
    return;
  }
  const plain = encoding === "br" ? inflate(data) : data;
  const item = { urls: [key], size: plain.length, hash: digest(plain), encoded: data.length, wireHash: code, encoding };
  objects.push(item);
  byHash.set(code, item);
  payload.push(data);
  sizes[kind] = (sizes[kind] || 0) + data.length;
  parts[key] = { kind, sha: code, bytes: data.length, raw: plain.length };
}
for (const item of encoded) append(item);
for (const [key, meta] of Object.entries(p9.index[role].files)) {
  if (key.endsWith(".webp")) continue;
  if (direct && key.endsWith(".bin")) continue;
  if (direct && key === "/probe/manifest.json") {
    const original = JSON.parse(inflate(await p9.read(role, key)));
    const clips = Object.fromEntries(Object.entries(original.clips).map(([id, { count }]) => [id, { count }]));
    const info = Buffer.from(
      JSON.stringify({ schema: 3, id: role, fps: original.fps, displayHz: 30, hit: "rendered-alpha", clips }),
    );
    append({ data: await br(info), key, kind: "interaction", encoding: "br" });
    continue;
  }
  append({ data: await p9.read(role, key), key, kind: "interaction", encoding: meta.encoding });
}
const index = Buffer.from(JSON.stringify({ role, format: 2, objects }));
const version = digest(index),
  footer = Buffer.alloc(12);
footer.write(magic);
footer.writeUInt32LE(index.length, 8);
const pack = Buffer.concat([...payload, index, footer]);
const name = join(dist, role + "-" + version + ".wpack");
mkdirSync(dist, { recursive: true });
writeFileSync(name, pack);
sizes.index = index.length + 12;
const info = {
  version,
  sha256: digest(pack),
  bytes: pack.length,
  objects: objects.length,
  urls: objects.reduce((n, a) => n + a.urls.length, 0),
};
assert.equal(
  Object.values(sizes).reduce((a, b) => a + b, 0),
  pack.length,
);
writeFileSync(join(dist, "current.json"), JSON.stringify({ format: 2, roles: { [role]: info } }, null, 2));
const packed = performance.now();
const probe = openPacks(dist, [role]);
const files = probe.index[role].files;
for (const [url, item] of Object.entries(files)) {
  const data = await probe.read(role, url);
  assert.equal(data.length, item.encoded);
  const plain = item.encoding === "br" ? inflate(data) : data;
  assert.equal(digest(plain), item.hash);
  if (url.startsWith("/m30/")) assert(source(url.slice(5)).equals(plain));
  else if (!direct || url !== "/probe/manifest.json") assert(data.equals(await p9.read(role, url)));
}
const load = async (url) => JSON.parse(inflate(await probe.read(role, url)));
const manifest = await load("/probe/manifest.json");
let views = 0,
  body = 0,
  eyes = 0;
for (const [k, c] of Object.entries(manifest.clips)) {
  const seq = db.clips[k];
  assert.equal(seq.length, c.count);
  const eye = Object.hasOwn(db.eyes, k);
  if (eye) eyes += seq.length;
  else body += seq.length;
  for (const [tag, i] of seq) {
    assert(db.segments[tag] && i >= 0 && i < db.segments[tag].frames);
    views++;
  }
}
assert.equal(views, 13458);
const end = performance.now();
const report = {
  ...info,
  sizes,
  variant,
  quality,
  body,
  eyes,
  views,
  encodedMs: packed - start,
  readMs: end - packed,
  parts,
};
writeFileSync(join(output, "bundle-" + variant + ".json"), JSON.stringify(report, null, 2));
console.log(variant, info.bytes, sizes, body, eyes, Math.round(packed - start), Math.round(end - packed));
