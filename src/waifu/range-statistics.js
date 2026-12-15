import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { addPeriodEvent, emptyPeriodMetrics } from "../../public/period-comparison.js";
import { rangeMetricsFromGroups, usageHarness } from "../../public/range-metrics.js";
import { rangeHourStart, timelineDateKey } from "../../public/timeline-utils.js";
import { sessionIdentity } from "../../public/usage-fields.js";
import { createDetailGroups } from "./detail-groups.js";

// Checkpoints retain the running sums, never the events. High-cardinality
// inputs continue to use SQLite's exact, disk-backed GROUP BY path.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CHECKPOINT = 192 * 1024;
const sumRows = (values) => Array.from(values, ([key, total]) => ({ key, total }));

function restore(encoded, aggregate) {
  try {
    if (typeof encoded !== "string" || encoded.length > MAX_CHECKPOINT) throw new TypeError();
    const bytes = zstdDecompressSync(Buffer.from(encoded, "base64"), { maxOutputLength: MAX_BYTES });
    const state = JSON.parse(bytes.toString());
    const fields = (record, expected) =>
      record &&
      Object.keys(record).length === expected.length &&
      expected.every((name) => Number.isSafeInteger(record[name]));
    if (
      !Number.isSafeInteger(state.bytes) ||
      state.bytes < 0 ||
      state.bytes > MAX_BYTES ||
      !Number.isSafeInteger(state.magnitude) ||
      state.magnitude < 0 ||
      !fields(state.details, Object.keys(emptyPeriodMetrics())) ||
      !fields(state.composition, ["uncached", "cached", "output", "total"]) ||
      !Array.isArray(state.repositories) ||
      state.repositories.some((key) => typeof key !== "string") ||
      !(
        (state.first === null && state.last === null) ||
        (Number.isSafeInteger(state.first) && Number.isSafeInteger(state.last) && state.first <= state.last)
      )
    )
      throw new TypeError();
    for (const rows of [state.days, state.hours, state.sessions, state.harnesses]) {
      if (!Array.isArray(rows)) throw new TypeError();
      const keys = new Set();
      for (const row of rows) {
        if (
          !Array.isArray(row) ||
          row.length !== 2 ||
          !Number.isSafeInteger(row[1]) ||
          row[1] < 0 ||
          keys.has(row[0]) ||
          (rows === state.hours ? !Number.isSafeInteger(row[0]) : typeof row[0] !== "string")
        )
          throw new TypeError();
        keys.add(row[0]);
        if (rows === state.sessions) {
          const identity = JSON.parse(row[0]);
          if (!Array.isArray(identity) || identity.length !== 2 || row[0] !== sessionIdentity(identity[0], identity[1]))
            throw new TypeError();
        }
      }
    }
    const sum = (entries) => entries.reduce((value, entry) => value + entry[1], 0);
    const total = sum(state.days);
    if (
      total > state.magnitude ||
      total !== sum(state.hours) ||
      total !== sum(state.sessions) ||
      sum(state.harnesses) > total ||
      (state.first === null) !== (state.days.length === 0) ||
      (aggregate && (state.details.total !== aggregate.total || state.sessions.length !== aggregate.session_count))
    )
      throw new TypeError();
    return state;
  } catch (cause) {
    throw new TypeError("Invalid range statistics checkpoint", { cause });
  }
}

/** Collect the Waifu share metrics in the same pass as the timeline and prices. */
export function createRangeStatistics(zone, encoded = undefined, collectGroups = false, aggregate = null) {
  if (encoded === null) return null;
  const saved = encoded === undefined ? null : restore(encoded, aggregate);
  const days = new Map(saved?.days);
  const hours = new Map(saved?.hours);
  const sessions = new Map();
  for (const [key, total] of saved?.sessions || []) sessions.set(key, { id: sessions.size, total });
  const groups = collectGroups
    ? createDetailGroups(saved ? (saved.groups ?? null) : undefined, sessions.size, aggregate)
    : null;
  const harnesses = new Map(saved?.harnesses);
  const repositories = new Set(saved?.repositories);
  const details = saved?.details ?? emptyPeriodMetrics();
  const composition = saved?.composition ?? { uncached: 0, cached: 0, output: 0, total: 0 };
  let first = saved?.first ?? null;
  let last = saved?.last ?? null;
  let bytes = saved?.bytes ?? 0;
  let magnitude = saved?.magnitude ?? 0;
  const add = (map, key, total) => {
    const previous = map.get(key);
    if (previous === undefined) bytes += 112 + (typeof key === "string" ? key.length * 2 : 0);
    map.set(key, (previous ?? 0) + total);
  };
  return {
    add(event) {
      if (bytes > MAX_BYTES) return;
      const { total, input, cached, output, reasoning } = event.total;
      // Later corrections can cancel an inexact intermediate sum. Bound
      // every subset, including per-session and positive-only group totals.
      magnitude += Math.max(
        Math.abs(total),
        Math.abs(input),
        Math.abs(cached),
        Math.abs(input - cached),
        Math.abs(output),
        Math.abs(reasoning),
        Math.abs(event.reconciliationGap ?? 0),
      );
      if (!Number.isSafeInteger(magnitude)) {
        bytes = Infinity;
        return;
      }
      addPeriodEvent(details, event);
      const identity = sessionIdentity(event.homeId, event.sessionId);
      let session = sessions.get(identity);
      if (!session) {
        bytes += 144 + identity.length * 2;
        session = { id: sessions.size, total: 0 };
        sessions.set(identity, session);
      }
      groups?.add(event, session.id);
      if (total <= 0) return;
      session.total += total;
      const time = event.timestamp;
      first = first === null ? time : Math.min(first, time);
      last = last === null ? time : Math.max(last, time);
      add(days, timelineDateKey(new Date(time), zone), total);
      add(hours, rangeHourStart(time, zone), total);
      const harness = usageHarness(event.channel, event.sourceKind);
      if (harness && harness !== "Unknown") add(harnesses, harness, total);
      const key = event.repositoryKey;
      if (key && event.repositoryKind !== "unknown" && !/^unknown:/i.test(key) && !repositories.has(key)) {
        bytes += 112 + key.length * 2;
        repositories.add(key);
      }
      if ((event.detailMask & 7) === 7) {
        composition.uncached += Math.max(0, input - cached);
        composition.cached += cached;
        composition.output += output;
        composition.total += total;
      }
    },
    snapshot() {
      if (
        bytes > MAX_BYTES ||
        !Object.values(details).every(Number.isSafeInteger) ||
        !Object.values(composition).every(Number.isSafeInteger)
      )
        return null;
      const data = {
        bytes,
        magnitude,
        first,
        last,
        details,
        composition,
        days: [...days],
        hours: [...hours],
        sessions: Array.from(sessions, ([key, row]) => [key, row.total]),
        harnesses: [...harnesses],
        repositories: [...repositories],
      };
      const encode = (groups) => {
        const raw = JSON.stringify({ ...data, groups });
        if (Buffer.byteLength(raw) > MAX_BYTES) return null;
        const encoded = zstdCompressSync(raw, {
          params: { [constants.ZSTD_c_compressionLevel]: 1, [constants.ZSTD_c_checksumFlag]: 1 },
        }).toString("base64");
        return encoded.length <= MAX_CHECKPOINT ? encoded : null;
      };
      const state = groups?.snapshot();
      return state ? (encode(state) ?? encode(null)) : encode(null);
    },
    result(aliases, includeDetails = false) {
      if (bytes > MAX_BYTES || !Object.values(details).every(Number.isSafeInteger)) return null;
      // Worktrees can change without rewriting old events. Resolve the raw
      // keys against the reader's own published worktree snapshot.
      const keys = new Set();
      for (const key of repositories) keys.add(aliases.resolve(key)?.key ?? key);
      return {
        ...(includeDetails ? groups?.result(aliases, sessions) : {}),
        details,
        rangeMetrics: rangeMetricsFromGroups({
          first,
          last,
          composition,
          days: sumRows(days),
          hours: sumRows(hours),
          sessions: Array.from(sessions.values()),
          repositoryCount: keys.size,
          harnesses: Array.from(harnesses, ([name, total]) => ({ name, total })),
        }),
      };
    },
  };
}
