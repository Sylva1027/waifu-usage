import { createReadStream } from "node:fs";

export const CODEX_JSONL_PROGRESS_FORMAT = 4;
export const CODEX_JSONL_PROGRESS_ADAPTER = "codex-jsonl";
export const CODEX_RESPONSE_ID_LIMIT = 256;

export class SourceProgressUnsupportedError extends Error {
  constructor(message) {
    super(message);
    this.name = "SourceProgressUnsupportedError";
    this.code = "SOURCE_PROGRESS_UNSUPPORTED";
  }
}

/** @param {any} value @returns {value is Record<string, any>} */
export function isJsonlRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isUsage(value) {
  return (
    isJsonlRecord(value) &&
    ["total", "input", "cached", "output", "reasoning"].every((field) => isFiniteNumber(value[field]))
  );
}

function isCacheWrite(value) {
  return isJsonlRecord(value) && isFiniteNumber(value.tokens) && typeof value.known === "boolean";
}

function isPendingUsage(value) {
  return (
    isJsonlRecord(value) &&
    isUsage(value.usage) &&
    Number.isSafeInteger(value.detailMask) &&
    isCacheWrite(value.cacheWrite)
  );
}

function isResponseUsage(value) {
  return (
    Array.isArray(value) &&
    value.length === 6 &&
    value.every((tokens, index) => (tokens === null && index === 5) || (Number.isSafeInteger(tokens) && tokens >= 0))
  );
}

function isResponseModelState(value) {
  return (
    isJsonlRecord(value) &&
    Array.isArray(value.seen) &&
    value.seen.length <= CODEX_RESPONSE_ID_LIMIT &&
    value.seen.every((id) => typeof id === "string" && id.length > 0 && id.length <= 1024) &&
    typeof value.ambiguous === "boolean" &&
    (value.candidate === null ||
      (isJsonlRecord(value.candidate) &&
        value.seen.includes(value.candidate.id) &&
        typeof value.candidate.model === "string" &&
        value.candidate.model.length > 0 &&
        value.candidate.model.length <= 1024 &&
        isResponseUsage(value.candidate.single) &&
        isResponseUsage(value.candidate.watermark)))
  );
}

function isGuardianId(value) {
  return typeof value === "string" && value.length <= 1024 && value.trim().length > 0;
}

function isGuardianState(value, threadId) {
  if (
    !isJsonlRecord(value) ||
    (value.threadId !== "" && (!isGuardianId(value.threadId) || value.threadId !== threadId))
  )
    return false;
  if (value.reviewer === null) return value.reviewTurn === null;
  if (
    !isJsonlRecord(value.reviewer) ||
    !isGuardianId(value.threadId) ||
    value.reviewer.threadId !== value.threadId ||
    !isGuardianId(value.reviewer.parentThreadId) ||
    value.reviewer.parentThreadId === value.threadId
  )
    return false;
  return (
    value.reviewTurn === null ||
    (isJsonlRecord(value.reviewTurn) &&
      isGuardianId(value.reviewTurn.turnId) &&
      isGuardianId(value.reviewTurn.parentTurnId))
  );
}

function isGuardianReviewerSource(value) {
  return (
    isJsonlRecord(value) &&
    Object.keys(value).length === 1 &&
    isJsonlRecord(value.subagent) &&
    Object.keys(value.subagent).length === 1 &&
    value.subagent.other === "guardian"
  );
}

/** @param {any} checkpoint */
export function assertCodexJsonlCheckpoint(checkpoint) {
  if (!isJsonlRecord(checkpoint)) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress checkpoint must be an object.");
  }
  if (checkpoint.format !== CODEX_JSONL_PROGRESS_FORMAT || checkpoint.adapter !== CODEX_JSONL_PROGRESS_ADAPTER) {
    throw new SourceProgressUnsupportedError("Unsupported Codex JSONL progress checkpoint version or adapter.");
  }
  if (!Number.isSafeInteger(checkpoint.offset) || checkpoint.offset < 0) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress checkpoint offset is invalid.");
  }
  if (!Number.isSafeInteger(checkpoint.lineNumber) || checkpoint.lineNumber < 0) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress checkpoint lineNumber is invalid.");
  }
  const state = checkpoint.state;
  if (!isJsonlRecord(state) || !isJsonlRecord(state.meta) || !isJsonlRecord(state.quota)) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress checkpoint state is invalid.");
  }
  if (
    !["id", "originator", "cwd"].every((field) => typeof state.meta[field] === "string") ||
    (typeof state.meta.source !== "string" &&
      (!state.guardian?.reviewer || !isGuardianReviewerSource(state.meta.source))) ||
    typeof state.model !== "string" ||
    !isResponseModelState(state.responseModel) ||
    !isGuardianState(state.guardian, state.meta.id) ||
    !isUsage(state.previousCumulative) ||
    (state.previousCumulativeAt !== null && !Number.isSafeInteger(state.previousCumulativeAt)) ||
    !Number.isSafeInteger(state.previousCumulativeMask) ||
    !isCacheWrite(state.previousCumulativeCacheWrite) ||
    !isPendingUsage(state.pending) ||
    !isPendingUsage(state.pendingInTurn) ||
    typeof state.turnId !== "string" ||
    typeof state.previousCumulativeTurn !== "string" ||
    typeof state.baselineLoaded !== "boolean" ||
    typeof state.hasUsageInFile !== "boolean" ||
    typeof state.firstAt !== "string" ||
    typeof state.lastAt !== "string" ||
    typeof state.quota.provider !== "string" ||
    typeof state.quota.hasCredits !== "boolean" ||
    !isFiniteNumber(state.quota.creditsUntil) ||
    state.quota.creditsUntil < 0 ||
    typeof state.quota.recovered !== "boolean"
  ) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress checkpoint parser state is invalid.");
  }
  return checkpoint;
}

function physicalLine(bytes, lineNumber, offset, complete) {
  const text = bytes.toString("utf8");
  if (!text.trim()) return { row: null, parsed: false, lineNumber, offset, complete };
  try {
    const row = JSON.parse(text);
    return { row, parsed: isJsonlRecord(row), lineNumber, offset, complete };
  } catch {
    return { row: null, parsed: false, lineNumber, offset, complete };
  }
}

/**
 * Read physical JSONL lines without crossing a fixed byte boundary.
 * @param {string} filePath
 * @param {{ offset: number, lineNumber: number, endOffset?: number, onSourceBytes?: (bytes: Buffer) => void }} options
 */
export async function* readCodexJsonlProgressRows(filePath, { offset, lineNumber, endOffset, onSourceBytes }) {
  if (endOffset !== undefined && (!Number.isSafeInteger(endOffset) || endOffset < offset)) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress endOffset is invalid.");
  }
  if (endOffset === offset) return;

  const stream = createReadStream(
    filePath,
    endOffset === undefined ? { start: offset } : { start: offset, end: endOffset - 1 },
  );
  let position = offset;
  let fragments = [];
  let fragmentBytes = 0;
  let readBytes = 0;

  try {
    for await (const chunk of stream) {
      readBytes += chunk.length;
      onSourceBytes?.(chunk);
      let from = 0;
      let newline = chunk.indexOf(10);
      while (newline !== -1) {
        let bytes;
        if (fragmentBytes) {
          fragments.push(chunk.subarray(from, newline));
          bytes = Buffer.concat(fragments, fragmentBytes + newline - from);
        } else {
          bytes = chunk.subarray(from, newline);
        }
        position += bytes.length + 1;
        lineNumber += 1;
        yield physicalLine(bytes, lineNumber, position, true);
        fragments = [];
        fragmentBytes = 0;
        from = newline + 1;
        newline = chunk.indexOf(10, from);
      }
      if (from < chunk.length) {
        const fragment = chunk.subarray(from);
        fragments.push(fragment);
        fragmentBytes += fragment.length;
      }
    }

    if (endOffset !== undefined && readBytes < endOffset - offset) {
      throw new SourceProgressUnsupportedError("Codex JSONL stream ended before the requested endOffset.");
    }
    if (fragments.length) {
      const bytes = Buffer.concat(fragments, fragmentBytes);
      position += bytes.length;
      lineNumber += 1;
      yield physicalLine(bytes, lineNumber, position, false);
    }
  } finally {
    stream.destroy();
  }
}
