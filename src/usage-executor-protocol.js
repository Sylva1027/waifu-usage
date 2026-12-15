import { createUsageStringPool } from "./usage-string-pool.js";

// Low-level clients and workers share the same fallback. An entry can bind its own
// timings on both ends without changing IPC, admission, or verification handoff.
export const DEFAULT_EXECUTOR_LIFECYCLE = Object.freeze({
  requestTimeoutMs: 900_000,
  idleTimeoutMs: 200,
  closeTimeoutMs: 5_000,
});

export function activityKind(type) {
  if (type === "checkSources" || type === "validateAcquisition") return "check";
  if (type === "sync") return "sync";
  if (type === "historyArchiveImport" || type === "historyArchiveEventCommit") return "import";
  return "statistics";
}

export function activityPhase(type) {
  if (type === "sync" || activityKind(type) === "check") return "checking";
  if (activityKind(type) === "import" || type.startsWith("publishedUsage")) return "reading";
  return "statistics";
}

/**
 * 结果里可能带**类实例**（如 tier resolver）⇒ `postMessage` 的 structured clone 会抛
 * `could not be cloned`。HTTP 层本来就只 `JSON.stringify` 这些结果，因此这里做同样的 JSON 往返，
 * 保证跨线程传的就是"HTTP 会发出的那份数据"（语义等价、且不引入第二套形状）。
 */
export function toWire(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

// A complete published report is request-owned and may be much larger than the
// IPC pipe. Keep only one serialized batch in flight. The final response carries
// exact counts in place of streamed arrays and commits all fields together.
const REPORT_FIELDS = ["events", "rateLimitObservations", "sessions"];
const REPORT_BATCH = 1024;

export async function sendReportParts(send, id, report) {
  const result = { ...report };
  for (const field of REPORT_FIELDS) {
    const rows = report[field];
    if (!Array.isArray(rows) || rows.length <= REPORT_BATCH) continue;
    result[field] = rows.length;
    for (let offset = 0; offset < rows.length; offset += REPORT_BATCH) {
      const end = Math.min(offset + REPORT_BATCH, rows.length);
      await send({ type: "report-part", id, field, offset, rows: rows.slice(offset, end) });
      rows.fill(null, offset, end);
    }
  }
  return result;
}

export function acceptReportPart(entry, { field, offset, rows }) {
  entry.parts ??= new Map();
  const { parts } = entry;
  const items = parts.get(field) ?? [];
  if (
    entry.type !== "publishedUsageReport" ||
    !REPORT_FIELDS.includes(field) ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > REPORT_BATCH ||
    offset !== items.length
  )
    throw executorError(new Error("Invalid report batch"), "EXECUTOR_BAD_MESSAGE");
  // Structured clone reconstructs repeated paths and identifiers for every
  // row. Keep the dictionary local to this request and cap its cardinality.
  entry.share ??= createUsageStringPool();
  const { share } = entry;
  if (field === "events") {
    for (const row of rows) {
      if (row.sessionId) row.sessionId = share(row.sessionId);
      if (row.cwd) row.cwd = share(row.cwd);
      if (row.repositoryPath) row.repositoryPath = share(row.repositoryPath);
      if (row.repositoryKey) row.repositoryKey = share(row.repositoryKey);
      if (row.project) row.project = share(row.project);
      if (row.model) row.model = share(row.model);
    }
  } else if (field === "rateLimitObservations") {
    for (const row of rows) {
      if (row.sourcePath) row.sourcePath = share(row.sourcePath);
    }
  }
  items.push(...rows);
  parts.set(field, items);
}

export function completeReport(entry, result) {
  for (const field of REPORT_FIELDS) {
    const items = entry.parts?.get(field);
    if (!items && Array.isArray(result[field])) continue;
    if (!items || items.length !== result[field]) {
      throw executorError(new Error("Incomplete report"), "EXECUTOR_BAD_MESSAGE");
    }
    result[field] = items;
  }
  return result;
}

export function executorError(error, code) {
  const wrapped = new Error(error?.message ?? String(error));
  // `checkJs` 的 `Error` 类型上没有这些字段：用一次 JSDoc 断言把它们显式化，
  // **运行期行为逐字不变**（只是让 tsc 看得见 `code/statusCode/quota/retryable`）。
  const detail =
    /** @type {{ code?: string, errcode?: number, statusCode?: number, quota?: unknown, retryable?: boolean }} */ (
      wrapped
    );
  detail.code = error?.code ?? code ?? "EXECUTOR_ERROR";
  if (error?.errcode !== undefined) detail.errcode = error.errcode;
  // 保留 HTTP 层需要的字段（`QUOTA_WINDOW_UNAVAILABLE` 的 409 + quota 载荷全靠它）。
  if (error?.statusCode !== undefined && error.statusCode !== null) detail.statusCode = error.statusCode;
  if (error?.quota !== undefined) detail.quota = error.quota;
  detail.retryable = detail.statusCode === undefined;
  return wrapped;
}
