import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { windowsSourceHelperPath } from "../usage-source-native.js";

const execute = promisify(execFile);
const MAX_PATHS = 4096;
const MAX_BYTES = 1024 * 1024;

// The native helper reads the same head and tail as the JS fallback. The
// inventory stat alone is never enough evidence of unchanged content.
function fingerprint(file, row) {
  if (
    !row ||
    row.path !== file.filePath ||
    !Number.isSafeInteger(row.size) ||
    row.size < 0 ||
    row.size !== file.info.size ||
    typeof row.mtimeNs !== "string" ||
    !/^[0-9]{1,20}$/.test(row.mtimeNs) ||
    typeof row.digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(row.digest)
  )
    return null;
  const ns = BigInt(row.mtimeNs);
  const ms = Number(ns / 1000000000n) * 1000 + Number(ns % 1000000000n) / 1e6;
  if (ms !== file.info.mtimeMs) return null;
  return `${row.size}:${ms}:${row.digest}`;
}

export async function nativeRolloutFingerprints(paths) {
  const executable = windowsSourceHelperPath();
  if (process.platform !== "win32" || !existsSync(executable)) return null;
  const result = new Map();
  for (let i = 0; i < paths.length; ) {
    const batch = [];
    let bytes = 2;
    while (i < paths.length && batch.length < MAX_PATHS) {
      const filePath = paths[i];
      const extra = Buffer.byteLength(JSON.stringify(filePath)) + 1;
      if (bytes + extra > MAX_BYTES) {
        if (!batch.length) i++;
        break;
      }
      bytes += extra;
      batch.push(filePath);
      i++;
    }
    if (!batch.length) continue;
    try {
      const request = execute(executable, ["rollout-fingerprints"], {
        windowsHide: true,
        timeout: 3000,
        maxBuffer: MAX_BYTES * 3,
        encoding: "utf8",
      });
      // An older helper may exit without consuming the request.
      request.child.stdin.on("error", () => {});
      request.child.stdin.end(JSON.stringify(batch));
      const rows = JSON.parse((await request).stdout);
      if (!Array.isArray(rows) || rows.length !== batch.length) break;
      for (const [index, filePath] of batch.entries()) result.set(filePath, rows[index]);
    } catch {
      break;
    }
  }
  return (file) => fingerprint(file, result.get(file.filePath));
}
