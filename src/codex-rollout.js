import { createReadStream } from "node:fs";
import { PassThrough, Readable, Writable } from "node:stream";
import { createZstdDecompress } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { CodexGiantLine, GIANT_CODEX_LINE } from "./codex-giant-line.js";

const ROLLOUT_CHUNK_BYTES = 512 * 1024;
// Keep large input reads, but bound decoded strings retained by line slices
// and TextDecoder across the concurrent readers.
const DECODE_CHUNK_BYTES = 128 * 1024;

/** @param {AsyncIterable<Buffer>} source @param {(chunk: Buffer) => unknown} onChunk
 * @param {(chunk: Buffer) => void} [onCompressedBytes] */
async function decodeVerifiedZstd(source, onChunk, onCompressedBytes) {
  // Node 23/24 can silently accept truncated frames and stop after the first frame.
  const iterator = source[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0),
    at = 0,
    frames = 0;
  let start = 0;
  let ranges = [];
  async function take(size, allowEnd = false, skip = false) {
    if (at + size <= chunk.length) {
      at += size;
      return skip ? null : chunk.subarray(at - size, at);
    }
    const parts = [];
    let left = size;
    while (left) {
      if (at === chunk.length) {
        if (ranges && start < at) ranges.push(chunk.subarray(start, at));
        const next = await iterator.next();
        if (next.done) {
          if (allowEnd && left === size) return null;
          throw new Error("TRUNCATED_FRAME");
        }
        chunk = next.value;
        onCompressedBytes?.(chunk);
        at = start = 0;
        if (!chunk.length) continue;
      }
      const n = Math.min(left, chunk.length - at);
      if (!skip) parts.push(chunk.subarray(at, at + n));
      at += n;
      left -= n;
    }
    return skip ? null : parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
  }
  try {
    while (true) {
      start = at;
      ranges = [];
      const magicBytes = await take(4, true);
      if (magicBytes === null) break;
      const magic = magicBytes.readUInt32LE();
      if (magic >= 0x184d2a50 && magic <= 0x184d2a5f) {
        ranges = null;
        const size = (await take(4)).readUInt32LE();
        await take(size, false, true);
        frames++;
        continue;
      }
      if (magic !== 0xfd2fb528) throw new Error("UNKNOWN_FRAME_OR_TRAILING_BYTES");
      const descriptorBytes = await take(1),
        descriptor = descriptorBytes[0];
      if (descriptor & 8) throw new Error("RESERVED_HEADER_BIT");
      const singleSegment = Boolean(descriptor & 32);
      let window = Infinity;
      if (!singleSegment) {
        const wd = await take(1);
        const base = 2 ** (10 + (wd[0] >> 3));
        window = base + (base / 8) * (wd[0] & 7);
      }
      await take([0, 1, 2, 4][descriptor & 3], false, true);
      const sizeField = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >> 6];
      const sizeBytes = await take(sizeField);
      let expectedSize = null;
      if (sizeField === 8) {
        const big = sizeBytes.readBigUInt64LE();
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("UNSUPPORTED_CONTENT_SIZE");
        expectedSize = Number(big);
      } else if (sizeField) expectedSize = sizeBytes.readUIntLE(0, sizeField) + (sizeField === 2 ? 256 : 0);
      if (singleSegment) window = expectedSize;
      const maximumBlockSize = Math.min(window, 131072);
      let frameOutput = 0,
        frameInput = 0;
      async function* frameChunks() {
        // Keep one view of each original input buffer. Only a header that
        // straddles buffers needs copying. Never pass the next frame to zlib.
        let last = false;
        while (!last) {
          const header = await take(3),
            value = header.readUIntLE(0, 3);
          last = Boolean(value & 1);
          const kind = (value >> 1) & 3,
            size = value >>> 3;
          if (kind === 3) throw new Error("RESERVED_BLOCK_TYPE");
          if (size > maximumBlockSize) throw new Error("OVERSIZED_BLOCK");
          await take(kind === 1 ? 1 : size, false, true);
          if (ranges.length) {
            for (const range of ranges) {
              frameInput += range.length;
              yield range;
            }
            ranges = [];
          }
        }
        if (descriptor & 4) await take(4, false, true);
        if (start < at) ranges.push(chunk.subarray(start, at));
        for (const range of ranges) {
          frameInput += range.length;
          yield range;
        }
      }
      const decoder = createZstdDecompress({ chunkSize: DECODE_CHUNK_BYTES });
      await pipeline(
        Readable.from(frameChunks(), { objectMode: false }),
        decoder,
        new Writable({
          write(bytes, _encoding, done) {
            frameOutput += bytes.length;
            Promise.resolve()
              .then(() => onChunk(bytes))
              .then(() => done(), done);
          },
        }),
      );
      if (decoder.bytesWritten !== frameInput) throw new Error("UNCONSUMED_FRAME_BYTES");
      if (expectedSize !== null && frameOutput !== expectedSize) throw new Error("CONTENT_SIZE_MISMATCH");
      frames++;
    }
    if (!frames) throw new Error("EMPTY_COMPRESSED_INPUT");
  } finally {
    await iterator.return?.(undefined);
  }
}

export function plainRolloutPath(filePath) {
  return filePath.endsWith(".jsonl.zst") ? filePath.slice(0, -4) : filePath;
}

export function openRolloutStream(filePath, onCompressedBytes = undefined) {
  if (!filePath.endsWith(".jsonl.zst")) return createReadStream(filePath, { encoding: "utf8" });
  const source = createReadStream(filePath, { highWaterMark: ROLLOUT_CHUNK_BYTES });
  // In text mode pass the validated string to the consumer directly. Avoid
  // encoding and decoding the entire decompressed stream a second time.
  const output = new PassThrough({ decodeStrings: false, highWaterMark: ROLLOUT_CHUNK_BYTES });
  const text = new TextDecoder("utf-8", { fatal: true });
  output.on("close", () => source.destroy());
  void decodeVerifiedZstd(
    source,
    (chunk) =>
      new Promise((resolve, reject) => {
        const decoded = text.decode(chunk, { stream: true });
        output.write(decoded, (error) => (error ? reject(error) : resolve(undefined)));
      }),
    onCompressedBytes,
  )
    .then(() => output.end(text.decode()))
    .catch((error) => output.destroy(error));
  return output;
}

export async function* readRolloutLines(
  filePath,
  {
    projectCodexHistory = false,
    maxProjectedChars = Infinity,
    onCompressedBytes = undefined,
    onUnterminated = undefined,
  } = {},
) {
  const input = openRolloutStream(filePath, onCompressedBytes).setEncoding("utf8");
  let fragments = [];
  let fragmentChars = 0;
  let projection = null;
  try {
    for await (const chunk of input) {
      let from = 0;
      let end = chunk.indexOf("\n");
      // JSON allows U+2028/U+2029 inside strings; readline splits those into false records.
      while (end !== -1) {
        const tail = chunk.slice(from, end);
        let line = tail;
        if (projectCodexHistory && !projection && fragmentChars + tail.length >= GIANT_CODEX_LINE) {
          projection = new CodexGiantLine(maxProjectedChars);
          for (const part of fragments) projection.feed(part);
        }
        if (projection) {
          projection.feed(tail);
          line = projection.finish();
        } else if (fragments.length) {
          fragments.push(tail);
          line = fragments.join("");
        }
        projection = null;
        fragments = [];
        fragmentChars = 0;
        yield line;
        from = end + 1;
        end = chunk.indexOf("\n", from);
      }
      if (from < chunk.length) {
        const fragment = chunk.slice(from);
        if (projection) {
          projection.feed(fragment);
        } else {
          fragments.push(fragment);
          if (projectCodexHistory) {
            fragmentChars += fragment.length;
            if (fragmentChars >= GIANT_CODEX_LINE) {
              projection = new CodexGiantLine(maxProjectedChars);
              for (const part of fragments) projection.feed(part);
              fragments = [];
            }
          }
        }
      }
    }
    if (projection || fragments.length) onUnterminated?.();
    if (projection) yield projection.finish();
    else if (fragments.length) yield fragments.join("");
  } finally {
    input.destroy();
  }
}
