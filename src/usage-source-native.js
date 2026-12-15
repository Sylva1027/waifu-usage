import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";

const KIND = "ntfs-usn-v1";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_TOKEN_BYTES = 512;
const ARCHIVE_LOCK_KIND = "windows-archive-read-lock-v2";
const FIXED_TIMEOUT_MS = 3_000;
const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const RESPONSE_DECODER = new TextDecoder("utf-8", { fatal: true });

function candidateExecutables() {
  return [
    path.resolve(MODULE_DIRECTORY, "../native/windows-source-proof/bin/windows-source-proof.exe"),
    path.resolve(MODULE_DIRECTORY, "../native/windows-source-proof/target/release/windows-source-proof.exe"),
  ];
}

export function windowsSourceHelperPath(explicitPath = undefined) {
  if (explicitPath !== undefined) return path.resolve(explicitPath);
  return candidateExecutables().find((candidate) => existsSync(candidate)) || candidateExecutables()[0];
}

function safeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function decimal(value) {
  return typeof value === "string" && /^(?:0|[1-9][0-9]{0,19})$/.test(value);
}

function hex(value, width) {
  return typeof value === "string" && value.length === width && /^[0-9a-f]+$/.test(value);
}

function validObject(value) {
  return (
    value.format === 1 &&
    typeof value.path === "string" &&
    value.path.length > 0 &&
    hex(value.volume, 16) &&
    hex(value.id64, 16) &&
    hex(value.id128, 32) &&
    safeInteger(value.links) &&
    safeInteger(value.attributes) &&
    value.attributes <= 0xffffffff &&
    decimal(value.size)
  );
}

function bigintValue(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function expectedMatches(exactInfo, displayInfo, expectedInfo) {
  if (!expectedInfo || typeof expectedInfo !== "object") return false;
  const size = bigintValue(expectedInfo.size);
  if (size === null || size !== exactInfo.size) return false;
  const expectedMtimeNs = bigintValue(expectedInfo.mtimeNs);
  if (expectedMtimeNs !== null) return expectedMtimeNs === exactInfo.mtimeNs;
  return typeof expectedInfo.mtimeMs === "number" && expectedInfo.mtimeMs === displayInfo.mtimeMs;
}

async function captureExpected(filePath, expectedInfo) {
  const [exactInfo, displayInfo] = await Promise.all([stat(filePath, { bigint: true }), stat(filePath)]);
  if (!exactInfo.isFile() || !displayInfo.isFile() || !expectedMatches(exactInfo, displayInfo, expectedInfo)) {
    return null;
  }
  return {
    info: displayInfo,
    expected: {
      size: exactInfo.size.toString(),
      mtimeNs: exactInfo.mtimeNs.toString(),
    },
  };
}

function validToken(token, offset) {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_BYTES) return false;
  const fields = token.split(":");
  if (fields.length !== 9 || fields[0] !== KIND) return false;
  if (!/^[0-9a-f]{1,16}$/i.test(fields[1]) || !/^[0-9a-f]{1,16}$/i.test(fields[2])) return false;
  if (!/^[0-9a-f]{16}$/i.test(fields[3]) || !/^[0-9a-f]{32}$/i.test(fields[4])) return false;
  if (!/^[0-9a-f]{16}$/i.test(fields[5])) return false;
  if (!/^[0-9a-f]{1,16}$/i.test(fields[6]) || BigInt(`0x${fields[6]}`) !== BigInt(offset)) return false;
  return (
    BigInt(`0x${fields[1]}`) !== 0n &&
    BigInt(`0x${fields[2]}`) !== 0n &&
    /^[0-9a-f]{1,16}$/i.test(fields[7]) &&
    /^[0-9a-f]{1,16}$/i.test(fields[8])
  );
}

function proofResult(response, offset, info, includeKind) {
  if (
    response?.ok !== true ||
    response.available !== true ||
    response.kind !== KIND ||
    response.offset !== offset ||
    !Number.isSafeInteger(response.journalBytes) ||
    response.journalBytes < 0 ||
    !validToken(response.token, offset)
  ) {
    return null;
  }
  const validation = { kind: KIND, offset, token: response.token };
  const result = { validation, readBytes: 0, journalBytes: response.journalBytes };
  return includeKind ? { kind: KIND, offset, ...result, info } : result;
}

function archiveLockResponse(response, token = response?.token) {
  return (
    response?.ok === true &&
    response.available === true &&
    response.kind === ARCHIVE_LOCK_KIND &&
    typeof token === "string" &&
    token.length > 0 &&
    token.length <= MAX_TOKEN_BYTES &&
    response.token === token
  );
}

export function windowsSourceProofPosition(validation) {
  if (validation?.kind !== KIND || !safeInteger(validation.offset) || !validToken(validation.token, validation.offset))
    return null;
  const fields = validation.token.split(":");
  return { volume: fields[3], id64: fields[5], id128: fields[4], seal: BigInt(`0x${fields[2]}`).toString() };
}

/**
 * One lazily-started helper is intended per writer. Create a new instance after
 * close(); malformed helper protocol disables the instance rather than retrying.
 */
export class WindowsSourceProof {
  #executablePath;
  #child = null;
  #buffer = Buffer.alloc(0);
  #pending = null;
  #nextRequestId = 1;
  #tail = Promise.resolve();
  #fatalFailure = null;
  #closed = false;
  #canObserveRollouts = false;
  /** @type {{operation: string, reason: string} | null} */
  lastDirectoryFailure = null;

  constructor(internalExecutablePath) {
    this.#executablePath = windowsSourceHelperPath(internalExecutablePath);
  }

  /**
   * Hold every supplied archive/manifest file; check before and after each consumer.
   * @param {string[]} paths
   * @param {{phase?: string, onFailure?: (detail: string) => void}} [options]
   * @returns {Promise<null | {check(): Promise<boolean>, close(): Promise<void>}>}
   */
  async lockFiles(paths, { phase = "verification", onFailure } = {}) {
    // Keep a refusal with its own lease, even if cleanup or another queued request fails.
    let failure;
    const report = (op) => {
      const cause = failure ?? this.#fatalFailure;
      const origin = cause?.phase && cause.phase !== phase ? ` (first failure during ${cause.phase})` : "";
      const target = `${cause?.op ?? op} "${cause?.path ?? paths?.[0]}"`;
      onFailure?.(`${phase}${origin}: ${target}: ${cause?.reason ?? "native archive lease unavailable"}`);
    };
    const lease = await this.#schedule(async () => {
      if (
        !Array.isArray(paths) ||
        paths.length === 0 ||
        paths.length > 64 ||
        paths.some((file) => typeof file !== "string" || !file || file.includes("\0"))
      )
        return null;
      const files = paths.map((file) => path.resolve(file));
      const locks = [];
      let child = this.#child;
      let closed = false;
      let closing = null;
      const alive = () =>
        child &&
        this.#child === child &&
        !this.#closed &&
        !this.#fatalFailure &&
        !child.killed &&
        child.exitCode === null &&
        child.signalCode === null;
      const request = async (op, lock) => {
        const response = await this.#request({ op, ...lock }, child, phase);
        if (archiveLockResponse(response, lock.token)) return response;
        const reason =
          typeof response?.reason === "string" ? response.reason.slice(0, 512) : `invalid native ${op} response`;
        if (op === "archiveUnlock" || (op === "archiveLock" && response?.ok === true))
          this.#failProtocol(reason, { op, path: lock.path, phase });
        failure ??= this.#fatalFailure ?? { op, path: lock.path, reason };
        return null;
      };
      const release = async () => {
        for (const lock of locks) {
          if (!alive() || !(await request("archiveUnlock", lock))) break;
        }
      };
      for (const file of files) {
        const response = await request("archiveLock", { path: file });
        child ??= this.#child;
        if (!response || locks.some((lock) => lock.token === response.token) || !alive()) {
          if (response)
            this.#failProtocol("invalid native archive lock response", { op: "archiveLock", path: file, phase });
          await release();
          return null;
        }
        locks.push({ path: file, token: response.token });
      }
      return {
        check: async () => {
          const valid = await this.#schedule(async () => {
            if (closed || !alive()) return false;
            for (const lock of locks) {
              if (!(await request("archiveCheck", lock)) || !alive()) {
                closed = true;
                closing = release();
                await closing;
                return false;
              }
            }
            return !closed && Boolean(alive());
          });
          if (valid !== true) report("archiveCheck");
          return valid === true;
        },
        close: async () => {
          if (!closed) {
            closed = true;
            closing = this.#schedule(release);
          }
          await closing;
        },
      };
    });
    if (!lease) report("archiveLock");
    return lease;
  }

  async journal(filePath) {
    return this.#directory(
      { op: "journal", path: path.resolve(filePath) },
      (v) =>
        v.format === 1 &&
        hex(v.volume, 16) &&
        decimal(v.journalId) &&
        decimal(v.firstUsn) &&
        decimal(v.lowestValidUsn) &&
        decimal(v.nextUsn) &&
        BigInt(v.nextUsn) >= BigInt(v.firstUsn) &&
        BigInt(v.nextUsn) >= BigInt(v.lowestValidUsn),
    );
  }

  async object(filePath) {
    return this.#directory({ op: "object", path: path.resolve(filePath) }, validObject);
  }

  // Older helpers reject unknown JSON fields. Only send a batch after the
  // active journal helper explicitly advertised this operation.
  async observeRollouts(files) {
    if (!this.#canObserveRollouts || files.length < 2 || files.length > 64) return null;
    const observations = await Promise.all(
      files.map(async (file) => {
        const resolved = path.resolve(file.filePath);
        const captured = await captureExpected(resolved, file.info);
        return captured && { path: resolved, expected: captured.expected };
      }),
    );
    if (observations.some((item) => !item)) return null;
    const rows = await this.#directory(
      { op: "observeRollouts", observations },
      (value) => Array.isArray(value) && value.length === files.length,
    );
    if (!rows) return null;
    const result = new Map();
    for (const [i, row] of rows.entries()) {
      if (!row || row.path !== observations[i].path || !row.object || !validObject(row.object)) continue;
      const proof = proofResult(row.proof, 0, files[i].info, false);
      if (proof) result.set(files[i], { object: row.object, validation: proof.validation });
    }
    return result;
  }

  async resolve(filePath, fileId) {
    if (!hex(fileId, 16) && !hex(fileId, 32)) return null;
    return this.#directory({ op: "resolve", path: path.resolve(filePath), fileId }, validObject);
  }

  async changes(filePath, cursor) {
    if (!decimal(cursor?.journalId) || !decimal(cursor?.nextUsn)) return null;
    return this.#directory(
      { op: "changes", path: path.resolve(filePath), journalId: cursor.journalId, startUsn: cursor.nextUsn },
      (v) => {
        if (
          v.format !== 1 ||
          v.journalId !== cursor.journalId ||
          v.startUsn !== cursor.nextUsn ||
          !decimal(v.nextUsn) ||
          BigInt(v.nextUsn) < BigInt(v.startUsn) ||
          !safeInteger(v.journalBytes) ||
          v.journalBytes > 4 * 1024 * 1024 ||
          !Array.isArray(v.records) ||
          v.records.length > 2048
        )
          return false;
        let last = BigInt(v.startUsn) - 1n;
        for (const r of v.records) {
          if (
            (!hex(r.id, 16) && !hex(r.id, 32)) ||
            !hex(r.parent, r.id.length) ||
            !decimal(r.usn) ||
            !safeInteger(r.reason) ||
            r.reason > 0xffffffff ||
            BigInt(r.usn) <= last ||
            BigInt(r.usn) >= BigInt(v.nextUsn)
          )
            return false;
          last = BigInt(r.usn);
        }
        return true;
      },
    );
  }

  async #directory(payload, validate) {
    return this.#schedule(async () => {
      this.lastDirectoryFailure = null;
      const response = await this.#request(payload);
      if (
        response?.ok !== true ||
        response.available !== true ||
        response.kind !== "ntfs-usn-directory-v1" ||
        !response.value ||
        !validate(response.value)
      ) {
        this.lastDirectoryFailure = {
          operation: payload.op,
          reason:
            typeof response?.reason === "string"
              ? response.reason.slice(0, 512)
              : this.#fatalFailure?.reason || "invalid directory response",
        };
        return null;
      }
      if (payload.op === "journal") this.#canObserveRollouts = response.rolloutObservation === 1;
      return response.value;
    });
  }

  async begin(filePath, offset, expectedInfo) {
    return this.#schedule(async () => {
      if (!safeInteger(offset) || offset !== 0) return null;
      const resolved = path.resolve(filePath);
      const captured = await captureExpected(resolved, expectedInfo);
      if (!captured) return null;
      const response = await this.#request({
        op: "begin",
        path: resolved,
        offset,
        expected: captured.expected,
      });
      return proofResult(response, offset, captured.info, true);
    });
  }

  async verify(filePath, validation, offset, expectedInfo) {
    return this.#schedule(async () => {
      if (
        !safeInteger(offset) ||
        validation?.kind !== KIND ||
        validation.offset !== offset ||
        !validToken(validation.token, offset)
      ) {
        return null;
      }
      const resolved = path.resolve(filePath);
      const captured = await captureExpected(resolved, expectedInfo);
      if (!captured) return null;
      const response = await this.#request({
        op: "verify",
        path: resolved,
        offset,
        expected: captured.expected,
        token: validation.token,
      });
      return proofResult(response, offset, captured.info, true);
    });
  }

  async advance(filePath, verified, newOffset, expectedInfo) {
    return this.#schedule(async () => {
      if (
        !safeInteger(newOffset) ||
        verified?.kind !== KIND ||
        verified.offset > newOffset ||
        !validToken(verified.validation?.token, verified.offset)
      ) {
        return null;
      }
      const resolved = path.resolve(filePath);
      const captured = await captureExpected(resolved, expectedInfo);
      if (!captured || newOffset > BigInt(captured.expected.size)) return null;
      const response = await this.#request({
        op: "advance",
        path: resolved,
        offset: newOffset,
        expected: captured.expected,
        token: verified.validation.token,
      });
      return proofResult(response, newOffset, captured.info, false);
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#failPending(Object.assign(new Error("native source proof closed"), { code: "NATIVE_PROOF_CLOSED" }));
    this.#stopChild();
  }

  #schedule(operation) {
    if (this.#closed || this.#fatalFailure || process.platform !== "win32") return Promise.resolve(null);
    const task = this.#tail.then(() => {
      if (this.#closed || this.#fatalFailure || process.platform !== "win32") return null;
      return operation();
    });
    this.#tail = task.then(
      () => null,
      () => null,
    );
    return task.catch(() => null);
  }

  #start() {
    const executable = this.#executablePath;
    const isJavaScriptHelper = /\.(?:cjs|mjs|js)$/i.test(executable);
    const command = isJavaScriptHelper ? process.execPath : executable;
    const args = isJavaScriptHelper ? [executable] : [];
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.#child = child;
    this.#buffer = Buffer.alloc(0);

    child.stdout.on("data", (chunk) => this.#onData(chunk));
    child.stderr.on("data", () => {});
    child.on("error", (error) => this.#failProtocol(`native helper start failed (${error.message})`));
    child.on("exit", (code, signal) => {
      if (this.#child !== child) return;
      this.#child = null;
      if (!this.#closed) this.#failProtocol(`native helper exited (${signal || `code ${code}`})`);
    });
  }

  #onData(chunk) {
    if (this.#buffer.length + chunk.length > MAX_RESPONSE_BYTES) {
      this.#failProtocol("native response exceeded byte limit");
      return;
    }
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const lineEnd = this.#buffer.indexOf(0x0a);
    if (lineEnd < 0) return;
    const line = this.#buffer.slice(0, lineEnd);
    this.#buffer = this.#buffer.slice(lineEnd + 1);
    if (this.#buffer.length > 0) {
      this.#failProtocol("extra data after native response");
      return;
    }
    let response;
    try {
      response = JSON.parse(RESPONSE_DECODER.decode(line));
    } catch {
      this.#failProtocol("invalid native response encoding or JSON");
      return;
    }
    const pending = this.#pending;
    if (!pending || response?.id !== pending.id) {
      this.#failProtocol("native response identity mismatch");
      return;
    }
    clearTimeout(pending.timer);
    this.#pending = null;
    pending.resolve(response);
  }

  async #request(payload, expectedChild = null, phase = "") {
    if (this.#closed || this.#fatalFailure || process.platform !== "win32") return null;
    if (expectedChild && this.#child !== expectedChild) return null;
    if (!this.#child) this.#start();
    const child = this.#child;
    if (!child?.stdin.writable) return null;
    const id = this.#nextRequestId++;
    const frame = `${JSON.stringify({ id, ...payload })}\n`;
    if (Buffer.byteLength(frame) > 128 * 1024) return null;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.#failProtocol("native request timed out"), FIXED_TIMEOUT_MS);
      this.#pending = { id, resolve, timer, op: payload.op, path: payload.path, phase };
      child.stdin.write(frame, (error) => {
        if (error) this.#failProtocol(`native request write failed (${error.message})`);
      });
    }).catch(() => null);
  }

  #failPending(error = new Error("native source proof unavailable")) {
    const pending = this.#pending;
    if (!pending) return;
    this.#pending = null;
    clearTimeout(pending.timer);
    pending.resolve(null);
    void error;
  }

  #failProtocol(reason = "native protocol failure", request = this.#pending) {
    this.#fatalFailure ??= { reason, phase: request?.phase, op: request?.op, path: request?.path };
    this.#failPending();
    this.#stopChild();
  }

  #stopChild() {
    const child = this.#child;
    this.#child = null;
    if (child && !child.killed) child.kill();
  }
}
