import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { availableParallelism, freemem } from "node:os";
import { deserialize, serialize } from "node:v8";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { readRolloutLines } from "../codex-rollout.js";
import { isCodexFactRow, isJsonlRecord } from "../usage-jsonl-progress.js";

const MIB = 1024 * 1024;
const WORKER = "waifu-rollout-decoder";
const MAX_PROJECTED_BYTES = 12 * MIB;

// Decode and validate the entire representation before publishing any of it.
// Cumulative counters, paths, guardian reconciliation and writes stay on the
// store thread, in discovery order. Never queue the decompressed conversation.
async function decode({ filePath, size, digest }) {
  const report = digest === null;
  // Bind the result to bytes actually consumed, even if the file is swapped
  // back before the independent, pre-commit stability check in the store.
  const head = Math.min(size, 64 * 1024);
  const tail = size > head ? size - head : size;
  const probe = Buffer.allocUnsafe(head + (size - tail));
  let offset = 0;
  const onCompressedBytes = (chunk) => {
    const end = offset + chunk.length;
    if (end > size) throw new Error("Rollout grew during prefetch");
    if (offset < head) chunk.copy(probe, offset, 0, Math.min(head - offset, chunk.length));
    if (end > tail) chunk.copy(probe, head + Math.max(0, offset - tail), Math.max(0, tail - offset));
    offset = end;
  };
  const chunks = [];
  let entries = [],
    lineNumber = 0,
    bytes = 0,
    chars = 0;
  let pendingTime = null;
  let seenTime = false;
  function flush() {
    const chunk = serialize(entries);
    chunks.push(chunk);
    bytes += chunk.byteLength;
    entries = [];
    chars = 0;
    return bytes <= MAX_PROJECTED_BYTES;
  }
  for await (const line of readRolloutLines(filePath, {
    projectCodexHistory: true,
    maxProjectedChars: 6 * MIB,
    onCompressedBytes,
  })) {
    lineNumber++;
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (!isJsonlRecord(row)) continue;
    if (!isCodexFactRow(row)) {
      // A compressed stream has no resume checkpoint. Only its last seen
      // timestamp can affect a later fact, and only if that fact lacks one.
      // Still parse every line so malformed input follows the serial path.
      if (row.timestamp) {
        pendingTime = { row: { timestamp: row.timestamp }, lineNumber };
        // Session reports also expose the physical first/last timestamps,
        // including messages before and after all accounting rows.
        if (report && !seenTime) {
          seenTime = true;
          entries.push(pendingTime);
          pendingTime = null;
        }
      }
      continue;
    }
    if (row.timestamp) seenTime = true;
    if (pendingTime && !row.timestamp) entries.push(pendingTime);
    pendingTime = null;
    // Keep turn context at the same shape the fact reader consumes. In
    // particular, long instructions and tool definitions needn't cross
    // threads. Session and guardian metadata retain their full structure.
    if (row.type === "turn_context" && row.payload) {
      const { model, turn_id } = row.payload;
      row.payload = { model, turn_id };
    }
    entries.push({ row, lineNumber });
    // Even a short timestamp can be a slice retaining the entire source line.
    // Serialize incrementally and transfer ownership of the resulting bytes.
    chars += line.length;
    if ((chars >= 256 * 1024 || entries.length >= 512) && !flush()) return null;
  }
  if (report && pendingTime) entries.push(pendingTime);
  if (entries.length && !flush()) return null;
  if (offset !== size || (!report && createHash("sha256").update(probe).digest("hex") !== digest)) return null;
  return chunks;
}

if (!isMainThread && workerData?.kind === WORKER) {
  parentPort.on("message", async (job) => {
    try {
      const chunks = await decode(job);
      parentPort.postMessage(
        chunks,
        chunks?.map((chunk) => /** @type {ArrayBuffer} */ (chunk.buffer)),
      );
    } catch {
      // The serial reader owns the normal error, retry and warning contract.
      parentPort.postMessage(null);
    }
  });
}

function* rows(chunks) {
  for (let i = 0; i < chunks.length; i++) {
    const entries = deserialize(chunks[i]);
    chunks[i] = null;
    yield* entries;
  }
}

function workerLimit(bytes) {
  const available = Math.min(freemem(), process.availableMemory?.() ?? Infinity);
  return Math.min(bytes < 256 * MIB ? 2 : 3, availableParallelism() - 1, Math.floor(available / (512 * MIB)));
}

/** Only large multi-file imports justify a pool. The lookahead is bounded by
 * both the number of workers and the per-file projected byte limit above. */
export function prefetchRollouts(candidates, fingerprints, concurrency = undefined) {
  if (candidates.length < 2) return null;
  const bytes = candidates.reduce((n, file) => n + file.info.size, 0);
  if (bytes < 32 * MIB) return null;
  concurrency ??= workerLimit(bytes);
  if (concurrency < 2) return null;
  const active = new Map();
  const slots = [];
  let next = 0,
    buffered = 0;
  function fill() {
    for (const slot of slots) {
      // Keep the other cores useful during a very long rollout, but bound
      // completed work by bytes as well as file count. Each running worker
      // can contribute at most one additional capped result.
      if (next === candidates.length || active.size >= 64 || buffered >= 16 * MIB) break;
      if (slot.busy || slot.failed) continue;
      const file = candidates[next++];
      active.set(
        file,
        new Promise((resolve) => {
          slot.busy = resolve;
        }),
      );
      try {
        slot.worker.postMessage({
          filePath: file.filePath,
          size: file.info.size,
          digest: fingerprints === null ? null : fingerprints.get(file.filePath).slice(-64),
        });
      } catch {
        slot.fail();
      }
    }
  }
  for (let i = 0; i < Math.min(concurrency, candidates.length); i++) {
    let worker;
    try {
      worker = new Worker(new URL(import.meta.url), {
        workerData: { kind: WORKER },
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 8 },
      });
    } catch {
      break;
    }
    const slot = {
      worker,
      busy: null,
      failed: false,
      fail() {
        slot.failed = true;
        slot.busy?.(null);
        slot.busy = null;
      },
    };
    slots.push(slot);
    worker.on("message", (chunks) => {
      if (chunks) for (const chunk of chunks) buffered += chunk.byteLength;
      slot.busy?.(chunks);
      slot.busy = null;
      if (next === candidates.length) void worker.terminate();
      else fill();
    });
    worker.once("error", slot.fail);
    worker.once("exit", slot.fail);
  }
  fill();
  return {
    async take(file) {
      const result = active.get(file);
      if (!result) return null;
      const chunks = await result;
      active.delete(file);
      if (chunks) for (const chunk of chunks) buffered -= chunk.byteLength;
      fill();
      return chunks ? rows(chunks) : null;
    },
    async [Symbol.asyncDispose]() {
      next = candidates.length;
      active.clear();
      await Promise.allSettled(slots.map(({ worker }) => worker.terminate()));
    },
  };
}

// A raw in-memory report has no durable index fingerprint. Stat each
// candidate before reading, and discard speculative work if the file has
// changed by the time the ordered parser reaches it. Discovery errors and
// malformed rows always go through the ordinary reader and its warnings.
export async function prefetchReportRollouts(paths, concurrency = undefined) {
  const compressed = paths.filter((file) => file.endsWith(".jsonl.zst"));
  if (compressed.length < 2) return null;
  const files = new Map();
  for (let i = 0; i < compressed.length; i += 32) {
    const batch = compressed.slice(i, i + 32);
    const observed = await Promise.allSettled(batch.map((file) => stat(file)));
    for (const [j, result] of observed.entries()) {
      if (result.status === "fulfilled") files.set(batch[j], { filePath: batch[j], info: result.value });
    }
  }
  const pool = prefetchRollouts([...files.values()], null, concurrency);
  if (!pool) return null;
  return {
    async take(filePath) {
      const file = files.get(filePath);
      if (!file) return null;
      const result = await pool.take(file);
      if (!result) return null;
      const now = await stat(filePath).catch(() => null);
      return now &&
        ["size", "mtimeMs", "ctimeMs", "birthtimeMs", "dev", "ino"].every((key) => now[key] === file.info[key])
        ? result
        : null;
    },
    [Symbol.asyncDispose]: () => pool[Symbol.asyncDispose](),
  };
}
