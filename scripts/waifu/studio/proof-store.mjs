// Lossless authoring I/O for world-space Float32 xyz readbacks. Never part of the player.
import { createHash, randomUUID } from "node:crypto";
import { join, resolve, dirname, basename } from "node:path";
import { openSync, closeSync, readSync, realpathSync, readFileSync, existsSync, lstatSync, readdirSync } from "node:fs";
import { mkdir, link, open, unlink } from "node:fs/promises";
import { gunzipSync, zstdCompress, zstdDecompressSync, constants as z } from "node:zlib";
import { promisify } from "node:util";
import { endianness } from "node:os";

const compress = promisify(zstdCompress);
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isSha = (str) => /^[0-9a-f]{64}$/.test(str);
const tagName = /^[a-z0-9-]{1,56}$/;
const chunkName = /^([a-z0-9-]{1,56})-(\d{3,5})\.bin$/;
const maxBlock = 8 * 1024 * 1024;
const limit = maxBlock + 65536;
function need(ok, why = "Invalid proof") {
  if (!ok) throw new Error(why);
}
function dims(vertices, frames) {
  const size = vertices * frames * 12;
  need(
    endianness() === "LE" &&
      Number.isSafeInteger(vertices) &&
      vertices > 0 &&
      Number.isSafeInteger(frames) &&
      frames >= 1 &&
      frames <= 8 &&
      size <= maxBlock,
    "Invalid vertex block dimensions",
  );
  return size;
}
function exact(path, folder = false) {
  const st = lstatSync(path);
  need(
    !st.isSymbolicLink() && (folder ? st.isDirectory() : st.isFile()) && realpathSync.native(path) === resolve(path),
    "Expected a local regular path",
  );
  return path;
}
function bounded(path, max = limit) {
  exact(path);
  need(lstatSync(path).size <= max, "Proof file too large");
  return readFileSync(path);
}
function words(raw) {
  if (raw.byteOffset % 4) raw = Buffer.from(raw);
  return new Uint32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}
// Work on the original 32-bit words. Even distinct NaNs and signed zeros round-trip.
export async function encodeBlock(raw, vertices) {
  const frames = raw.length / (12 * vertices);
  need(Buffer.isBuffer(raw) && raw.length === dims(vertices, frames));
  const view = words(raw),
    stride = vertices * 3;
  const planes = Buffer.allocUnsafe(raw.length);
  for (let t = 0; t < frames; t++) {
    for (let v = 0; v < vertices; v++) {
      for (let axis = 0; axis < 3; axis++) {
        const i = t * stride + v * 3 + axis;
        const d = (view[i] - (t ? view[i - stride] : 0)) | 0;
        const x = (d << 1) ^ (d >> 31);
        const at = (axis * frames + t) * vertices + v;
        planes[at] = x;
        planes[at + view.length] = x >>> 8;
        planes[at + 2 * view.length] = x >>> 16;
        planes[at + 3 * view.length] = x >>> 24;
      }
    }
  }
  return compress(planes, { params: { [z.ZSTD_c_compressionLevel]: 5 } });
}
export function decodeBlock(payload, vertices, frames, mode, digest) {
  const n = dims(vertices, frames);
  need((mode === 0 || mode === 1) && Buffer.isBuffer(payload) && payload.length <= limit && isSha(digest));
  const planes = zstdDecompressSync(payload, { maxOutputLength: n });
  need(planes.length === n, "Short vertex block");
  const data = Buffer.allocUnsafeSlow(n),
    view = words(data),
    stride = vertices * 3;
  for (let t = 0; t < frames; t++) {
    for (let v = 0; v < vertices; v++) {
      for (let axis = 0; axis < 3; axis++) {
        const i = t * stride + v * 3 + axis;
        const at = axis * frames * vertices + (mode ? v * frames + t : t * vertices + v);
        const x =
          planes[at] |
          (planes[at + view.length] << 8) |
          (planes[at + 2 * view.length] << 16) |
          (planes[at + 3 * view.length] << 24);
        view[i] = ((x >>> 1) ^ -(x & 1)) + (t ? view[i - stride] : 0);
      }
    }
  }
  need(sha(data) === digest, "Damaged vertex block");
  return data;
}
const archives = new Map(),
  blocks = new Map();
function cache(key, load) {
  if (!blocks.has(key)) {
    const value = load();
    if (blocks.size >= 8) blocks.delete(blocks.keys().next().value);
    blocks.set(key, value);
  }
  return blocks.get(key);
}
export function clearProofCache() {
  archives.clear();
  blocks.clear();
}
function archive(dir) {
  const pointer = join(dir, ".frames", "archive.json");
  if (!existsSync(pointer)) return;
  if (archives.has(dir)) return archives.get(dir);
  const { edition, indexHash, format } = JSON.parse(bounded(pointer, 1024));
  need(
    format === "waifu-frames-1" &&
      /^(acts|acts2|acts3)$/.test(edition) &&
      edition === basename(dirname(dir)) &&
      isSha(indexHash),
    "Archive identity",
  );
  const home = process.env.WAIFU_FRAME_ARCHIVE || resolve(dir, "../../../../authoring/archives/waifu-20261230/pearl");
  const bytes = bounded(join(home, edition + ".index.json.gz"), 32 << 20);
  need(sha(bytes) === indexHash, "Wrong archive index");
  const idx = JSON.parse(gunzipSync(bytes, { maxOutputLength: 128 << 20 }));
  need(idx.format === format && idx.edition === edition && idx.blockFrames === 8);
  const src = exact(join(home, edition + ".wpf"));
  const load = (id) =>
    cache(src + ":" + id, () => {
      const [offset, size, frames, mode, digest] = idx.blocks[id];
      need(Number.isSafeInteger(offset) && offset >= 0 && Number.isInteger(size) && size > 0 && size <= limit);
      const data = Buffer.allocUnsafe(size),
        fd = openSync(src, "r");
      try {
        let n = 0;
        while (n < size) {
          const got = readSync(fd, data, n, size - n, offset + n);
          need(got, "Truncated archive");
          n += got;
        }
      } finally {
        closeSync(fd);
      }
      return decodeBlock(data, idx.vertices, frames, mode, digest);
    });
  const store = { idx, load, src };
  archives.set(dir, store);
  return store;
}
function readRef(dir, ref) {
  const { vertices, frames, hash, refs } = ref;
  const bytes = Buffer.allocUnsafeSlow(dims(vertices, frames)),
    stride = 12 * vertices;
  need(ref.format === "waifu-chunk-1" && isSha(hash) && refs.length === frames);
  for (const [j, entry] of refs.entries()) {
    const [digest, frame, length, key] = entry;
    need(isSha(digest) && isSha(key) && Number.isInteger(frame) && frame >= 0 && frame < length);
    const first = frame * stride,
      path = join(dir, ".frames", "objects", digest + ".zst");
    const raw = cache(path + ":" + vertices + ":" + length, () =>
      decodeBlock(bounded(path), vertices, length, 0, digest),
    );
    need(
      raw.length === dims(vertices, length) && sha(raw.subarray(first, first + stride)) === key,
      "Bad frame reference",
    );
    raw.copy(bytes, j * stride, first, first + stride);
  }
  need(sha(bytes) === hash, "Wrong readback order");
  return bytes;
}
export function readProofChunk(file, expected) {
  const dir = dirname(resolve(file)),
    name = basename(file);
  need(chunkName.test(name), "Bad proof filename");
  const store = archive(dir);
  let data;
  if (store && Object.hasOwn(store.idx.files, name)) {
    const [digest, ids] = store.idx.files[name],
      stride = 12 * store.idx.vertices;
    data = Buffer.allocUnsafeSlow(dims(store.idx.vertices, ids.length));
    for (const [j, i] of ids.entries()) {
      need(Number.isSafeInteger(i) && i >= 0);
      const group = store.load(Math.floor(i / 8)),
        start = (i % 8) * stride;
      need(start + stride <= group.length);
      group.copy(data, j * stride, start, start + stride);
    }
    need(sha(data) === digest, "Archived chunk mismatch");
  } else {
    const path = join(dir, ".frames", name + ".json");
    if (existsSync(path)) {
      const ref = JSON.parse(bounded(path, 8192));
      need(ref.name === name);
      data = readRef(dir, ref);
    } else data = bounded(join(dir, name), maxBlock);
  }
  if (expected !== undefined) need(isSha(expected) && sha(data) === expected, "Unexpected proof bytes");
  return data;
}
// Publish complete, synced bytes with no replace. A crash never publishes a partial manifest.
async function publish(file, data) {
  exact(dirname(file), true);
  const temp = join(dirname(file), ".writing-" + randomUUID());
  const f = await open(temp, "wx");
  try {
    try {
      await f.writeFile(data);
      await f.sync();
    } finally {
      await f.close();
    }
    await link(temp, file);
  } finally {
    await unlink(temp);
  }
}
function validateManifest(value, tag, vertices) {
  need(
    tagName.test(tag) &&
      value.tag === tag &&
      value.verts === vertices &&
      ["pearl-world-v1", "waifu-world-v1"].includes(value.format) &&
      Array.isArray(value.rows) &&
      Array.isArray(value.chunks) &&
      value.chunks.length > 0,
  );
  let offset = 0;
  for (const [i, c] of value.chunks.entries()) {
    need(
      c.file === tag + "-" + String(i).padStart(3, "0") + ".bin" && c.start === offset && isSha(c.hash),
      "Invalid chunk sequence",
    );
    dims(vertices, c.frames);
    offset += c.frames;
  }
  need(offset === value.rows.length, "Incomplete capture");
}
export function verifyTag(dir, tag, inventory = new Map()) {
  clearProofCache();
  need(typeof tag === "string" && tagName.test(tag));
  const files = new Map();
  const count = (path) => {
    const key = realpathSync.native(exact(path)),
      size = lstatSync(key).size;
    files.set(key, size);
    inventory.set(key, size);
  };
  count(join(dir, tag + ".json"));
  const json = bounded(join(dir, tag + ".json"), 64 << 20),
    m = JSON.parse(json);
  validateManifest(m, tag, m.verts);
  dir = resolve(dir);
  let rawBytes = 0,
    rawChunks = 0;
  for (const c of m.chunks) {
    const rawPath = join(dir, c.file);
    if (existsSync(rawPath)) {
      rawChunks++;
      count(rawPath);
    }
    const store = archive(dir);
    if (store && Object.hasOwn(store.idx.files, c.file)) {
      if (!files.has(store.src)) {
        count(join(dir, ".frames", "archive.json"));
        count(store.src);
        count(store.src.replace(/\.wpf$/, ".index.json.gz"));
      }
    } else {
      const refPath = join(dir, ".frames", c.file + ".json");
      if (existsSync(refPath)) {
        count(refPath);
        for (const [hash] of JSON.parse(bounded(refPath, 8192)).refs) {
          need(isSha(hash));
          const file = join(dir, ".frames", "objects", hash + ".zst");
          if (!files.has(file)) count(file);
        }
      }
    }
    const b = readProofChunk(join(dir, c.file), c.hash);
    need(b.length === dims(m.verts, c.frames));
    rawBytes += b.length;
  }
  const storedBytes = [...files.values()].reduce((a, b) => a + b, 0);
  return { tag, frames: m.rows.length, chunks: m.chunks.length, rawBytes, rawChunks, storedBytes, manifest: sha(json) };
}
export async function exportTag(dir, tag, target) {
  target = resolve(target);
  need(!existsSync(target) && tagName.test(tag) && /^E:\\/i.test(target), "Use a new E: output folder");
  exact(dirname(target), true);
  const json = bounded(join(dir, tag + ".json"), 64 << 20),
    m = JSON.parse(json);
  validateManifest(m, tag, m.verts);
  await mkdir(target);
  for (const c of m.chunks) {
    const b = readProofChunk(join(dir, c.file), c.hash);
    need(b.length === dims(m.verts, c.frames));
    await publish(join(target, c.file), b);
  }
  await publish(join(target, tag + ".json"), json);
  return verifyTag(target, tag);
}

export async function importTag(directory, tag, target) {
  need(tagName.test(tag));
  const json = bounded(join(directory, tag + ".json"), maxBlock);
  const meta = JSON.parse(json);
  validateManifest(meta, tag, meta.verts);
  const receive = proofReceiver(target, meta.verts);
  for (const c of meta.chunks) await receive(c.file, readProofChunk(join(directory, c.file), c.hash));
  await receive(tag + ".json", json);
  return verifyTag(target, tag);
}

// For new producers. Submit up to eight xyz frames and the unmodified timing/control rows.
// Acknowledgement follows verification of durable compressed data, including an exact retry.
export function createProofCapture(directory, { tag, verts, ...info }) {
  need(typeof tag === "string" && tagName.test(tag) && !Object.hasOwn(info, "chunks") && !Object.hasOwn(info, "rows"));
  const receive = proofReceiver(directory, verts);
  const chunks = [],
    rows = [];
  return {
    async append(bytes, controls) {
      need(Array.isArray(controls) && dims(verts, controls.length) === bytes.length && Buffer.isBuffer(bytes));
      const file = tag + "-" + String(chunks.length).padStart(3, "0") + ".bin";
      const meta = structuredClone(controls),
        hash = sha(bytes);
      await receive(file, bytes);
      chunks.push({ file, hash, start: rows.length, frames: meta.length });
      rows.push(...meta);
    },
    async finish() {
      const value = { ...info, tag, verts, format: "waifu-world-v1", rows, chunks };
      await receive(tag + ".json", Buffer.from(JSON.stringify(value)));
      return value;
    },
  };
}
// One instance per version. All frames are immutable, content-addressed and scoped to this directory.
export function proofReceiver(directory, vertices) {
  const dir = resolve(directory),
    folder = join(dir, ".frames"),
    objects = join(folder, "objects");
  dims(vertices, 1);
  const refs = new Map();
  let ready = false,
    busy = false;
  function remember(ref) {
    for (const item of ref.refs) refs.set(item[3], item);
  }
  async function init() {
    if (ready) return;
    exact(dir, true);
    need(/^E:\\/i.test(dir), "Project storage must be on E:");
    await mkdir(folder, { recursive: true });
    exact(folder, true);
    await mkdir(objects, { recursive: true });
    exact(objects, true);
    for (const f of readdirSync(folder)) {
      if (!f.endsWith(".bin.json") || !chunkName.test(f.slice(0, -5))) continue;
      const ref = JSON.parse(bounded(join(folder, f), 8192));
      need(ref.vertices === vertices && ref.name + ".json" === f, "Use a new edition for different topology");
      remember(ref);
    }
    ready = true;
  }
  async function append(name, data, match) {
    need(
      data.length <= maxBlock && !existsSync(join(dir, name)) && !archive(dir)?.idx.files[name],
      "Raw or archived proof exists",
    );
    const count = data.length / (12 * vertices);
    dims(vertices, count);
    const path = join(folder, name + ".json"),
      hash = sha(data),
      stride = 12 * vertices;
    if (existsSync(path)) {
      const old = JSON.parse(bounded(path, 8192));
      need(old.name === name && old.hash === hash && readRef(dir, old).equals(data), "Conflicting retry");
      return;
    }
    const i = Number(match[2]);
    need(
      match[2] === String(i).padStart(3, "0") &&
        (!i || existsSync(join(folder, match[1] + "-" + String(i - 1).padStart(3, "0") + ".bin.json"))),
      "Chunk out of order",
    );
    const keys = [],
      fresh = new Map();
    for (let j = 0; j < count; j++) {
      const frame = data.subarray(j * stride, (j + 1) * stride),
        key = sha(frame);
      keys.push(key);
      if (!refs.has(key) && !fresh.has(key)) fresh.set(key, frame);
    }
    const added = new Map();
    if (fresh.size) {
      const raw = Buffer.concat([...fresh.values()]),
        digest = sha(raw),
        dest = join(objects, digest + ".zst");
      if (!existsSync(dest)) {
        const encoded = await encodeBlock(raw, vertices);
        try {
          await publish(dest, encoded);
        } catch (e) {
          if (e.code !== "EEXIST") throw e;
        }
      }
      need(decodeBlock(bounded(dest), vertices, fresh.size, 0, digest).equals(raw), "Write check failed");
      let j = 0;
      for (const key of fresh.keys()) added.set(key, [digest, j++, fresh.size, key]);
    }
    const ref = {
      format: "waifu-chunk-1",
      name,
      vertices,
      frames: count,
      hash,
      refs: keys.map((key) => refs.get(key) || added.get(key)),
    };
    need(readRef(dir, ref).equals(data), "Frame roundtrip");
    await publish(path, Buffer.from(JSON.stringify(ref)));
    remember(ref);
  }
  return async function receive(name, data) {
    need(!busy, "Capture writer busy");
    busy = true;
    try {
      const match = chunkName.exec(name);
      const tag = match ? match[1] : name.endsWith(".json") ? name.slice(0, -5) : "";
      need(tagName.test(tag) && Buffer.isBuffer(data) && data.length <= maxBlock, "Bad upload");
      await init();
      const manifest = join(dir, tag + ".json");
      need(!existsSync(manifest), "Tag already committed");
      if (match) return await append(name, data, match);
      const meta = JSON.parse(data);
      if (meta.format === "pearl-world-v1" || meta.format === "waifu-world-v1") {
        validateManifest(meta, tag, vertices);
        need(
          !existsSync(join(folder, tag + "-" + String(meta.chunks.length).padStart(3, "0") + ".bin.json")),
          "Unclaimed chunk",
        );
        // Re-open the committed blocks on disk. An interrupted upload can have
        // references from a previous writer. Don't trust an in-memory decode.
        clearProofCache();
        for (const chunk of meta.chunks) {
          const ref = JSON.parse(bounded(join(folder, chunk.file + ".json"), 8192));
          need(
            ref.name === chunk.file &&
              ref.hash === chunk.hash &&
              ref.vertices === vertices &&
              ref.frames === chunk.frames,
            "Missing or conflicting chunk",
          );
          readRef(dir, ref);
          await new Promise((resolve) => setImmediate(resolve));
        }
      } else {
        need(!existsSync(join(folder, tag + "-000.bin.json")) && !meta.chunks, "Missing capture header");
      }
      await publish(manifest, data);
    } finally {
      busy = false;
    }
  };
}
