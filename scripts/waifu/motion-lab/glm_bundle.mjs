// GLM is accounted for separately. Preserve the original materials, all
// interaction sidecars and the complete independent 30 Hz expression table.
import { readFileSync as read, writeFileSync as write, mkdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync as br, brotliDecompressSync as raw } from "node:zlib";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { WAIFU_T1: base, MOTION_OUT: out } = process.env;
const { digest, magic, openPacks } = await import(pathToFileURL(join(base, "../waifu-p9/packs/reader.mjs")));
const name = process.argv[2] || "azure",
  folder = join(out, "other", name);
const root = join(out, "dist-glm-" + name),
  old = openPacks(join(base, "study17/dist/home"), ["glm"]);
const ref = JSON.parse(raw(await old.read("glm", "/glm17/schedule.json")));
const conf = JSON.parse(read(join(folder, "index.json")));
assert.deepEqual(conf.ids, ref.parts);
assert.equal(conf.frames, 7005);
assert.equal(Object.keys(ref.frames).length, 8145);
const { parts, frames, face, staticPaths } = ref;
const objects = [],
  pieces = [],
  sums = {},
  seen = new Map(),
  retained = [];
function add(url, buffer, encoding, section) {
  const hash = digest(buffer);
  if (seen.has(hash)) {
    seen.get(hash).urls.push(url);
    return;
  }
  const body = encoding === "br" ? raw(buffer) : buffer;
  const item = { urls: [url], encoding, wireHash: hash, hash: digest(body), encoded: buffer.length, size: body.length };
  seen.set(hash, item);
  pieces.push(buffer);
  objects.push(item);
  sums[section] = (sums[section] || 0) + buffer.length;
}
const pictures = new Set(Object.values(staticPaths));
for (const [url, meta] of Object.entries(old.index.glm.files)) {
  if (url.startsWith("/glm17/")) continue;
  const bytes = await old.read("glm", url);
  add(url, bytes, meta.encoding, pictures.has(url) ? "static" : "interaction");
  retained.push(url);
}
assert.equal(sums.static, 10399757);
assert.equal(sums.interaction, 2173304);
const header = { parts, frames, face, fps: 30, staticPaths, rig: "GLM-30/1", sizes: conf.sizes };
add("/g30/schedule.json", br(Buffer.from(JSON.stringify(header))), "br", "schedule");
for (const file of conf.files) {
  const b = read(join(folder, file.url + ".br"));
  assert.equal(digest(b), file.hash);
  add("/g30/" + file.url, b, "br", "motion");
}
const index = Buffer.from(JSON.stringify({ role: "glm", format: 2, objects }));
const footer = Buffer.alloc(12);
footer.write(magic);
footer.writeUInt32LE(index.length, 8);
sums.index = index.length + footer.length;
const version = digest(index);
const pack = Buffer.concat([...pieces, index, footer]);
mkdirSync(root, { recursive: true });
write(join(root, "glm-" + version + ".wpack"), pack);
const info = {
  version,
  sha256: digest(pack),
  bytes: pack.length,
  objects: objects.length,
  urls: objects.reduce((s, a) => s + a.urls.length, 0),
};
write(join(root, "current.json"), JSON.stringify({ format: 2, roles: { glm: info } }, null, 2));
const restored = openPacks(root, ["glm"]);
for (const [url, meta] of Object.entries(restored.index.glm.files)) {
  const b = await restored.read("glm", url);
  assert.equal(b.length, meta.encoded);
  const plain = meta.encoding === "br" ? raw(b) : b;
  assert.equal(digest(plain), meta.hash);
  if (retained.includes(url)) assert(b.equals(await old.read("glm", url)));
  else if (url === "/g30/schedule.json") assert.deepEqual(JSON.parse(plain), header);
  else assert(plain.equals(read(join(folder, url.slice(5)))));
}
assert.equal(
  info.bytes,
  Object.values(sums).reduce((n, v) => v + n, 0),
);
write(
  join(out, "bundle-glm-" + name + ".json"),
  JSON.stringify({ ...info, name, sums, parts: parts.length, frames: Object.keys(frames).length }, null, 2),
);
console.log(name, info.bytes, sums, info.urls);
