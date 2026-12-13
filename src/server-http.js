import { createHash } from "node:crypto";
import v8 from "node:v8";
import { isQuotaPreset, USAGE_PRESETS } from "./usage-query.js";
import { calendarContext } from "./calendar-context.js";

const MIN_FULL_DETAIL_HEAP_BYTES = 512 * 1024 * 1024;
export function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function isValidDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function requestFilters(url) {
  const preset = url.searchParams.get("preset") || "all";
  const requestedBucket = url.searchParams.get("bucket") || "day";
  const recentValue = url.searchParams.get("recentValue") || "";
  const recentBucket =
    preset === "recent"
      ? { 上一个5h: "quota_30m", 上周: "quota_24h", 上个月: "day", 今年: "month", 去年: "month" }[recentValue]
      : null;
  if (!USAGE_PRESETS.includes(preset)) {
    throw httpError(400, `Invalid preset: ${preset}.`, "INVALID_PRESET");
  }
  const bucket = isQuotaPreset(preset)
    ? preset === "quota_5h"
      ? "quota_30m"
      : "quota_24h"
    : recentBucket || requestedBucket;
  const startDate = url.searchParams.get("startDate") || "";
  const endDate = url.searchParams.get("endDate") || "";
  const calendarZone = "local";
  const excludeHomes = (url.searchParams.get("exclude") || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 200);

  if (!isQuotaPreset(preset) && !recentBucket && !["hour", "day", "week", "month"].includes(bucket)) {
    throw httpError(400, "Invalid bucket.", "INVALID_BUCKET");
  }
  if (preset === "custom") {
    if ((startDate && !isValidDateOnly(startDate)) || (endDate && !isValidDateOnly(endDate))) {
      throw httpError(400, "Invalid custom date.", "INVALID_DATE");
    }
    if (startDate && endDate && startDate > endDate) {
      throw httpError(400, "Start date must not be after end date.", "INVALID_DATE_RANGE");
    }
  }
  return {
    preset,
    bucket,
    startDate,
    endDate,
    recentValue,
    excludeHomes,
    calendarZone,
    calendarContext: calendarContext(),
  };
}

/** Exclude selected homes from public usage events and sessions. */
export function withoutExcludedHomes(report, excludeHomes = []) {
  const excluded = new Set(excludeHomes.map(String));
  if (!excluded.size) {
    return report;
  }
  return {
    ...report,
    events: report.events.filter((event) => !excluded.has(String(event.homeId))),
    sessions: report.sessions.filter((session) => !excluded.has(String(session.homeId))),
  };
}

export function isFullDetailHeapAvailable(heapSizeLimitBytes = v8.getHeapStatistics().heap_size_limit) {
  return heapSizeLimitBytes >= MIN_FULL_DETAIL_HEAP_BYTES;
}

export function clientFingerprint(
  sourceFingerprint,
  contextVersion = "",
  asOf = null,
  timeZone = calendarContext().timeZone,
) {
  return createHash("sha256")
    .update(String(sourceFingerprint ?? ""))
    .update("\0")
    .update(String(contextVersion ?? ""))
    .update(
      asOf ? `${new Intl.DateTimeFormat("en-CA", { timeZone }).format(asOf)}:${asOf.toISOString().slice(0, 10)}` : "",
    )
    .update("\0")
    .update(timeZone)
    .digest("hex");
}

export function httpError(statusCode, message, code) {
  /** @type {Error & { statusCode?: number, code?: string }} */
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

export async function readJsonBody(
  request,
  { maxBytes = 16_384, allowEmpty = false, mediaTypeCode = "JSON_BODY_REQUIRED" } = {},
) {
  const { headers } = request;
  if (
    (!allowEmpty || Number(headers["content-length"]) > 0 || headers["transfer-encoding"] !== undefined) &&
    (!/^application\/json(?:[ \t]*;|$)/i.test(headers["content-type"] || "") ||
      request.headersDistinct?.["content-type"]?.length > 1)
  )
    throw httpError(415, "JSON required", mediaTypeCode);

  const chunks = [];
  let byteLength = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += buffer.length;
    if (byteLength > maxBytes) {
      throw httpError(413, "Request body too large");
    }
    chunks.push(buffer);
  }
  if (!byteLength) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw httpError(400, "Request body must be a JSON object.");
    }
    return body;
  } catch (error) {
    if (error.statusCode) throw error;
    throw httpError(400, "Invalid JSON request body.");
  }
}
