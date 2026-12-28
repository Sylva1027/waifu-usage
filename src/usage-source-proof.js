import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";

const CHUNK_BYTES = 1024 * 1024;
export const USAGE_SOURCE_SHA_KIND = "sha256-prefix-v2";
const SHA_KIND = USAGE_SOURCE_SHA_KIND;

function changed(message, retryable = true) {
  return Object.assign(new Error(message), { code: "LIVE_SOURCE_CHANGED", retryable });
}

export function usageSourceIdentity(info) {
  return JSON.stringify([String(info.dev), String(info.ino), info.birthtimeMs]);
}
const identity = usageSourceIdentity;

function sameSnapshot(left, right) {
  return (
    identity(left) === identity(right) &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

function assertExpected(info, expected) {
  if (
    expected &&
    (info.size !== expected.size ||
      info.mtimeMs !== expected.mtimeMs ||
      (Number.isFinite(expected.ctimeMs) && info.ctimeMs !== expected.ctimeMs))
  ) {
    throw changed("Source changed after discovery");
  }
}

async function hashRange(handle, hash, start, end, scratch = null) {
  if (start === end) return 0;
  // One read can overlap hashing the previous block. The two disjoint
  // halves together stay within the old 1 MiB budget. Both verification
  // phases still read every byte, in order, even after a short read.
  const width = Math.min(CHUNK_BYTES / 2, end - start);
  const length = end - start <= width ? width : 2 * width;
  // Lease only full workspaces from this writer. Concurrent verification
  // must allocate a distinct buffer until the previous read has completed.
  const slot = length === CHUNK_BYTES && scratch && !scratch.closed ? scratch : null;
  const bytes = slot?.bytes ?? Buffer.allocUnsafe(length);
  if (slot) slot.bytes = null;
  let current = bytes.subarray(0, width);
  let spare = bytes.subarray(width);
  let at = start;
  let pending = handle.read(current, 0, width, at);
  for (;;) {
    const { bytesRead } = await pending;
    if (!bytesRead) throw changed("Source ended during prefix verification");
    at += bytesRead;
    const remaining = Math.min(width, end - at);
    if (remaining && spare.length) pending = handle.read(spare, 0, remaining, at);
    hash.update(current.subarray(0, bytesRead));
    if (!remaining) {
      // Failed and outstanding reads never recycle a live buffer.
      // Only a cleared workspace may outlive an operation.
      if (slot && !slot.closed && !slot.bytes) slot.bytes = bytes.fill(0);
      return at - start;
    }
    if (spare.length) [current, spare] = [spare, current];
    else pending = handle.read(current, 0, remaining, at);
  }
}

async function withSnapshot(filePath, expected, work) {
  const handle = await open(filePath, "r");
  try {
    const before = await handle.stat();
    if (!before.isFile() || !Number.isSafeInteger(before.size)) throw changed("Unsupported source file size", false);
    assertExpected(before, expected);
    const result = await work(handle, before);
    const after = await handle.stat();
    const currentPath = await stat(filePath);
    if (!sameSnapshot(before, after) || !sameSnapshot(before, currentPath)) {
      throw changed("Source changed during prefix verification");
    }
    return result;
  } finally {
    await handle.close();
  }
}

/** Full prefix verification is the safe fallback; its I/O grows with prefix size. */
export function verifyUsageSourcePrefix(filePath, validation, offset, expectedInfo) {
  return verifyPrefix(filePath, validation, offset, expectedInfo, null);
}

async function verifyPrefix(filePath, validation, offset, expectedInfo, scratch) {
  if (
    validation?.kind !== SHA_KIND ||
    validation.offset !== offset ||
    !/^[a-f0-9]{64}$/.test(validation.digest || "") ||
    typeof validation.identity !== "string"
  )
    return null;
  return withSnapshot(filePath, expectedInfo, async (handle, info) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > info.size || validation.identity !== identity(info)) {
      return null;
    }
    const hash = createHash("sha256");
    const readBytes = await hashRange(handle, hash, 0, offset, scratch);
    if (hash.copy().digest("hex") !== validation.digest) return null;
    return { kind: SHA_KIND, hash, offset, identity: identity(info), info, readBytes };
  });
}

/** Recheck the certified prefix after parsing; a hash state alone cannot protect the intervening await. */
export function captureUsageSourcePrefix(filePath, offset, expectedInfo, verified = null, parsed = null) {
  return capturePrefix(filePath, offset, expectedInfo, verified, parsed, null);
}

async function capturePrefix(filePath, offset, expectedInfo, verified, parsed, scratch) {
  return withSnapshot(filePath, expectedInfo, async (handle, info) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > info.size || (verified && verified.offset > offset)) {
      throw changed("Parsed source boundary is outside the current file", false);
    }
    if (verified && !sameSnapshot(verified.info, info)) {
      throw changed("Source changed after prefix validation");
    }
    const hash = createHash("sha256");
    let readBytes = 0;
    if (verified) {
      readBytes += await hashRange(handle, hash, 0, verified.offset, scratch);
      if (hash.copy().digest("hex") !== verified.hash.copy().digest("hex")) {
        throw changed("Certified prefix changed during suffix parsing");
      }
    }
    readBytes += await hashRange(handle, hash, verified?.offset || 0, offset, scratch);
    if (parsed) {
      if (
        !Number.isSafeInteger(parsed.offset) ||
        parsed.offset < offset ||
        parsed.offset > info.size ||
        !/^[a-f0-9]{64}$/.test(parsed.digest || "")
      )
        throw changed("Invalid parsed source digest", false);
      const parsedHash = hash.copy();
      readBytes += await hashRange(handle, parsedHash, offset, parsed.offset, scratch);
      if (parsedHash.digest("hex") !== parsed.digest) throw changed("Source bytes changed after parsing");
    }
    return {
      validation: {
        kind: SHA_KIND,
        offset,
        digest: hash.digest("hex"),
        identity: identity(info),
        ctimeMs: info.ctimeMs,
      },
      readBytes,
    };
  });
}

/** One lazy native helper belongs to the writer; unsupported sources retain full-prefix verification. */
export class UsageSourceProof {
  #scratch = { bytes: null, closed: false };

  constructor() {
    this.native = null;
    this.nativePromise = null;
    this.declinedNative = new Map();
    this.providerFailure = null;
    this.closed = false;
  }

  async provider(archiveRequest = null) {
    if (this.closed || process.platform !== "win32") return null;
    this.nativePromise ||= import("./usage-source-native.js")
      .then(({ WindowsSourceProof }) => {
        if (this.closed) return null;
        this.native = new WindowsSourceProof();
        return this.native;
      })
      .catch((error) => {
        const origin = archiveRequest ? ` during ${archiveRequest.phase} for "${archiveRequest.path}"` : "";
        this.providerFailure = `native helper module failed to load${origin}: ${error.message}`;
        return null;
      });
    return this.nativePromise;
  }

  async begin(filePath, expectedInfo, upgrade = false) {
    const native = await this.provider();
    // A failed begin can be expensive on a recently written file.
    // Ask about this path only for an optional upgrade of a growing
    // SHA-covered source. Unknown failures still take the original path.
    const journalInactive =
      upgrade &&
      native?.journal &&
      !(await native.journal(filePath)) &&
      native.lastDirectoryFailure?.operation === "journal" &&
      native.lastDirectoryFailure.reason === "DeviceIoControl failed with Win32 error 1179";
    const fence = journalInactive ? null : (await native?.begin(filePath, 0, expectedInfo)) || null;
    // This cache affects only the optional attempt to upgrade SHA to USN.
    // Never cache a successful proof, nor relax either full hash pass.
    if (native && expectedInfo?.ino) {
      const id = identity(expectedInfo);
      this.declinedNative.delete(id);
      if (!fence) {
        if (this.declinedNative.size >= 256) this.declinedNative.delete(this.declinedNative.keys().next().value);
        this.declinedNative.set(id, performance.now() + 30_000);
      }
    }
    return fence;
  }

  async verify(filePath, validation, offset, expectedInfo) {
    if (validation?.kind === "ntfs-usn-v1") {
      const native = await this.provider();
      return (await native?.verify(filePath, validation, offset, expectedInfo)) || null;
    }
    if (validation?.kind !== SHA_KIND) return null;
    // Only growing SHA files may skip a recent failed probe. Reopening a
    // provider, recertifying an unchanged file and native cursors always probe.
    const retryAt =
      expectedInfo?.ino && expectedInfo.size > offset ? this.declinedNative.get(identity(expectedInfo)) : undefined;
    const fence =
      retryAt > performance.now() ? null : await this.begin(filePath, expectedInfo, expectedInfo?.size > offset);
    const verified = await verifyPrefix(filePath, validation, offset, expectedInfo, this.#scratch);
    return verified ? { ...verified, nativeFence: fence } : null;
  }

  async capture(filePath, offset, expectedInfo, verified = null, parsed = null) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (Number.isSafeInteger(expectedInfo?.size) && offset > expectedInfo.size) ||
      (Number.isSafeInteger(verified?.offset) && verified.offset > offset)
    )
      throw changed("Parsed source boundary is outside the current file", false);
    if (
      parsed &&
      (!Number.isSafeInteger(parsed.offset) ||
        parsed.offset < offset ||
        (Number.isSafeInteger(expectedInfo?.size) && parsed.offset > expectedInfo.size) ||
        !/^[a-f0-9]{64}$/.test(parsed.digest || ""))
    )
      throw changed("Invalid parsed source digest", false);
    const fence = verified?.kind === "ntfs-usn-v1" ? verified : verified?.nativeFence;
    if (fence) {
      const native = await this.provider();
      const result = await native?.advance(filePath, fence, offset, expectedInfo);
      if (!result) throw changed("Source proof could not be completed after parsing");
      const current = await stat(filePath);
      assertExpected(current, expectedInfo);
      if (identity(current) !== identity(fence.info)) throw changed("Source path changed after native verification");
      return { ...result, validation: { ...result.validation, identity: identity(current), ctimeMs: current.ctimeMs } };
    }
    return capturePrefix(filePath, offset, expectedInfo, verified, parsed, this.#scratch);
  }

  close() {
    this.#scratch.closed = true;
    this.#scratch.bytes = null;
    this.declinedNative.clear();
    this.closed = true;
    this.native?.close();
    this.native = null;
  }
}
