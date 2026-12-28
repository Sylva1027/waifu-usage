// A compact negative membership test for previous response, marker and turn IDs.
// A hit can only force an exact full pass. Never suppress an event on a digest.
// A bounded set of recent turns retains exact IDs and six counters.
import { hash } from "node:crypto";
import { SourceProgressUnsupportedError } from "./usage-jsonl-progress.js";

const WIDTH = 6;
const BLOCK = 128 * WIDTH;
export const MAX_RESPONSES = 65536;
export const MAX_MARKERS = 8192;
const MAX_BYTES = (2 * MAX_RESPONSES + MAX_MARKERS) * WIDTH;
const digest = (data) => hash("sha256", data);
const key = (kind, id) => hash("sha256", kind + id, "buffer").subarray(0, WIDTH);
export function cannotResume() {
  throw new SourceProgressUnsupportedError("Codex response ledger requires a complete source.");
}

export function cursorDigest(checkpoint) {
  // Covers the framing and all parser state. The existing independent file
  // validation and DB binding are still required in the store transaction.
  return digest(
    JSON.stringify([checkpoint.format, checkpoint.adapter, checkpoint.offset, checkpoint.lineNumber, checkpoint.state]),
  );
}

export function openReceiptIndex(saved, cache) {
  const block = saved?.block;
  let packed = Buffer.alloc(0);
  if (block) {
    if (
      !cache ||
      !Number.isSafeInteger(block.size) ||
      block.size <= 0 ||
      block.size > MAX_BYTES ||
      block.size % BLOCK !== 0
    )
      cannotResume();
    const bytes = cache.read(block.size);
    if (!bytes || bytes.byteLength !== block.size || digest(bytes) !== block.digest) cannotResume();
    packed = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  const text = saved?.tail || "";
  if (typeof text !== "string" || text.length > MAX_BYTES * 2) cannotResume();
  const tail = Buffer.from(text, "base64");
  const length = packed.length + tail.length;
  if (
    length > MAX_BYTES ||
    length % WIDTH ||
    tail.toString("base64") !== text ||
    (saved && length !== WIDTH * (saved.responses + saved.markers + saved.turnCount))
  )
    cannotResume();

  // Most appends touch just a handful of IDs. A long suffix switches to
  // a set instead of rescanning the prefix for every record.
  let queries = 0,
    index;
  function absent(kind, id) {
    if (!length) return;
    const k = key(kind, id);
    if (!index && ++queries > 48 && length > 4096) {
      index = new Set();
      for (const b of [packed, tail]) {
        for (let i = 0; i < b.length; i += WIDTH) index.add(b.readUIntLE(i, WIDTH));
      }
    }
    if (index ? index.has(k.readUIntLE(0, WIDTH)) : packed.includes(k) || tail.includes(k)) cannotResume();
  }
  function seal(responses, markers, turns, previousTurns) {
    const count = responses.size + markers.size + turns.size - previousTurns.size;
    if (count === 0 && saved) return { block: block || null, tail: text };
    const suffix = Buffer.allocUnsafe(tail.length + WIDTH * count);
    let i = tail.copy(suffix);
    for (const [kind, ids] of [
      ["r", responses],
      ["m", markers],
      ["t", turns.keys()],
    ]) {
      for (const id of ids) {
        if (kind === "t" && previousTurns.has(id)) continue;
        // Decode only the first six bytes into their final destination.
        // Both sealed blocks and lookups use the same SHA-256 prefix.
        i += suffix.write(hash("sha256", kind + id, "base64"), i, WIDTH, "base64");
      }
    }
    if (i !== suffix.length || i + packed.length > MAX_BYTES) cannotResume();
    if (!cache || i < BLOCK) return { block: block || null, tail: suffix.toString("base64") };
    const cut = i - (i % BLOCK);
    const next = Buffer.concat([packed, suffix.subarray(0, cut)]);
    cache.write(next);
    return { block: { size: next.length, digest: digest(next) }, tail: suffix.toString("base64", cut) };
  }
  return { absent, seal };
}
