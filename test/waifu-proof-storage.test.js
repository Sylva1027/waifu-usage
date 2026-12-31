import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { mkdtempDisposable, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { plan, audit, roles } from "../scripts/waifu/studio/audit.mjs";
import {
  sha,
  encodeBlock,
  decodeBlock,
  proofReceiver,
  createProofCapture,
  verifyTag,
  readProofChunk,
  clearProofCache,
  exportTag,
  importTag,
} from "../scripts/waifu/studio/proof-store.mjs";

const e = process.env.WAIFU_OUTPUT_ROOT;
const skip = /^E:\\/i.test(e || "") ? false : "Requires the local E: studio volume";
const fresh = async (t) => {
  const root = await mkdtempDisposable(join(e, "studio-proof-test-"));
  t.after(() => root.remove());
  return root.path;
};
const json = (v) => Buffer.from(JSON.stringify(v));
const name = "action-000.bin";
const sample = Buffer.from(
  new Uint32Array([
    0x80000000, 0, 0x7fc00001, 0x7f800000, 0xffffffff, 0xdeadbeef, 0x7fffffff, 1, 0x7fc00002, 0xff800000, 0x80000000, 0,
  ]).buffer,
);
function header(b = sample) {
  return {
    tag: "action",
    format: "waifu-world-v1",
    verts: 2,
    rows: [{ t: 0 }, { t: 1 / 30 }],
    chunks: [{ file: name, hash: sha(b), start: 0, frames: 2 }],
  };
}
test("every role starts with its own lossless capture list", () => {
  for (const id of Object.keys(roles)) {
    const store = plan(id).proofStorage;
    assert.equal(store.format, "waifu-chunk-1");
    store.captures.push(1);
    assert.deepEqual(plan(id).proofStorage.captures, []);
  }
});
test("exact UInt32 roundtrip, including signed zero, NaN payloads and delta overflow", async () => {
  for (const n of [1, 3, 8]) {
    const b = Buffer.concat(Array(n).fill(sample));
    const encoded = await encodeBlock(b, 4);
    assert.deepEqual(decodeBlock(encoded, 4, n, 0, sha(b)), b);
    assert.throws(() => decodeBlock(encoded, 4, n, 0, "0".repeat(64)));
    assert.throws(() => decodeBlock(encoded.subarray(1), 4, n, 0, sha(b)));
  }
  await assert.rejects(encodeBlock(sample, 7));
});
test("uploads can restart, but cannot replace a frame, skip a block or publish a short manifest", {
  skip,
}, async (t) => {
  const root = await fresh(t);
  let push = proofReceiver(root, 2);
  await assert.rejects(push("../" + name, sample));
  await assert.rejects(push("action-001.bin", sample));
  await assert.rejects(push("action.json", json(header())));
  await push(name, sample);
  push = proofReceiver(root, 2);
  await push(name, sample);
  await assert.rejects(push(name, Buffer.alloc(sample.length)));
  await assert.rejects(push("action.json", json({ ...header(), rows: [] })));
  await assert.rejects(push("action.json", json(header(Buffer.alloc(2)))));
  assert(!existsSync(join(root, "action.json")));
  await push("action.json", json(header()));
  assert.equal(verifyTag(root, "action").rawChunks, 0);
  await assert.rejects(push("action.json", json(header())));
  await assert.rejects(push(name, sample));
  await assert.rejects(proofReceiver(root, 4)("more-000.bin", sample));
});
test("frame sharing preserves timing, controls and branches across actions, import and export", { skip }, async (t) => {
  const root = await fresh(t);
  const raw = join(root, "raw"),
    other = join(root, "new-edition");
  await mkdir(other);
  for (const tag of ["walk", "interrupt"]) {
    const writer = createProofCapture(root, { tag, verts: 2, displayHz: 30 });
    await writer.append(sample, [{ t: 0 }, { t: 1 / 30 }]);
    await writer.append(sample, [{ t: 2 / 30, branch: tag }, { t: 3 / 30 }]);
    const info = await writer.finish();
    assert.equal(info.rows.length, 4);
    assert.equal(info.rows[2].branch, tag);
    assert.equal(info.chunks[1].start, 2);
    assert(!existsSync(join(root, info.chunks[0].file)));
    assert.deepEqual(readProofChunk(join(root, info.chunks[1].file)), sample);
  }
  assert.equal((await readdir(join(root, ".frames/objects"))).length, 1);
  const exported = await exportTag(root, "walk", raw);
  assert.equal(exported.rawChunks, 2);
  await assert.rejects(exportTag(root, "walk", raw));
  const copy = await importTag(raw, "walk", other);
  assert.equal(copy.manifest, exported.manifest);
  assert.equal(copy.rawChunks, 0);
  assert.deepEqual(await readFile(join(other, "walk.json")), await readFile(join(raw, "walk.json")));
  const spec = plan("kimi");
  const file = join(root, "role.json");
  spec.proofStorage.captures = ["walk", "interrupt"].map((tag) => ({
    directory: ".",
    tag,
    manifest: verifyTag(root, tag).manifest,
  }));
  spec.limits.proofBytes = 1;
  await writeFile(join(root, "published.pack"), Buffer.alloc(17));
  spec.files.pack = ["published.pack"];
  await writeFile(file, json(spec));
  const result = await audit(file);
  assert(result.errors.some((v) => v.includes("proofBytes")));
  assert(result.values.proofBytes < result.captures.reduce((s, x) => s + x.storedBytes, 0));
  assert.equal(result.values.payloadBytes, 17);
});
test("a damaged object blocks final publication and a subsequent verification", { skip }, async (t) => {
  const root = await fresh(t);
  const push = proofReceiver(root, 2),
    folder = join(root, ".frames/objects");
  await push(name, sample);
  const file = join(folder, (await readdir(folder))[0]);
  const original = await readFile(file);
  await writeFile(file, Buffer.from("damaged"));
  await assert.rejects(push("action.json", json(header())));
  assert(!existsSync(join(root, "action.json")));
  await writeFile(file, original);
  await push("action.json", json(header()));
  await writeFile(file, Buffer.from("damaged"));
  assert.throws(() => verifyTag(root, "action"));
  clearProofCache();
});
