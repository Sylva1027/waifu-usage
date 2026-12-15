import { createHash } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { getPricingCatalog } from "../pricing.js";
import { currentLocalRollupZoneIdentity, eventRangeScope, scopeFilterSql } from "../usage-sql.js";
import { USAGE_FIELDS } from "../../public/usage-fields.js";

// A day, week, month and completed quota windows often alternate on the
// same publication. Retain detached aggregates only, never a result clock,
// event list, projection lease or a prepared statement.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 1024;

// UPDATE can move an INTEGER PRIMARY KEY beyond the old cursor (also via
// rowid or an alias). Count those moves on the writer connection. A TEMP
// counter rolls back with the update and leaves ordinary INSERTs untouched.
export function installRangeCacheGuard(db) {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS waifu_range_guard (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), rekeys INTEGER NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO waifu_range_guard VALUES (1,0);
    CREATE TEMP TRIGGER IF NOT EXISTS waifu_range_rekey AFTER UPDATE ON main.events
    WHEN OLD.id <> NEW.id BEGIN
      UPDATE waifu_range_guard SET rekeys = rekeys + 1;
    END;`);
}

export function rangeCacheFor(reader, zone, excludeHomes, pricingModels) {
  // An enclosing caller may roll back even after releasing our SAVEPOINT.
  // Only an owned snapshot can certify aggregates for reuse across reads.
  if (
    !reader.summaryProjectionTransferableRead ||
    reader.writeTransactionDepth ||
    reader.verifiedHistorySqlRead ||
    !reader.database.isTransaction
  )
    return null;
  const changeKey = reader.usageProjectionChangeKey();
  if (!changeKey.startsWith("usage:")) return null;
  const context = createHash("sha256")
    .update(
      JSON.stringify([
        reader.readDataVersion(),
        reader.homes,
        currentLocalRollupZoneIdentity(),
        reader.serviceTierEvidenceInput,
        getPricingCatalog(),
        Object.keys(pricingModels),
        reader.database.prepare("PRAGMA reverse_unordered_selects").get().reverse_unordered_selects,
      ]),
    )
    .digest("hex");
  const key = `${context}:${reader.storeRevision}:${changeKey}`;
  let cache = reader.rangeCache;
  if (
    cache?.key !== key ||
    cache.database !== reader.database ||
    cache.tier !== reader.serviceTierEvidence ||
    cache.quota !== reader.quotaSourceEvidence
  ) {
    cache = reader.rangeCache = createRangeCache(reader, key);
  }
  // The automatic Codex-only quota scope must not evict the calendar
  // entries. All scopes share one byte and entry budget.
  const scope = JSON.stringify([zone, scopeFilterSql(excludeHomes).params]);
  let completed;
  return {
    get: (id) => cache.get(scope + id),
    save: (id, value) => cache.save(scope + id, value),
    completedBefore(cutoff) {
      if (!completed) completed = completedCache(reader, context, changeKey, cutoff) ?? cache;
      return { get: (id) => completed.get(scope + id), save: (id, value) => completed.save(scope + id, value) };
    },
    calendar: (id, kinds, range, previous) =>
      calendarPrefix(reader, context, scope + id, kinds, changeKey, range, previous, excludeHomes),
  };
}

// A revision advances once for every events INSERT, UPDATE or DELETE. If
// the same number of rows now exist strictly beyond the old high-water id,
// with no id moves, all old rows must be unchanged. Exclude unique indexes
// because REPLACE could otherwise remove an unreported victim. This proof
// only spans reads on one tracked connection with no external commit.
function eventFrontier(db, changeKey) {
  const revision = Number(changeKey.split(":").at(-1));
  const cursor = Number(db.prepare("SELECT max(id) AS id FROM events").get().id);
  if (!db.prepare("SELECT 1 FROM temp.sqlite_schema WHERE type='trigger' AND name='waifu_range_rekey'").get())
    return null;
  const rekeys = db.prepare("SELECT rekeys FROM temp.waifu_range_guard WHERE singleton=1").get()?.rekeys;
  if (
    !Number.isSafeInteger(rekeys) ||
    !Number.isSafeInteger(revision) ||
    !Number.isSafeInteger(cursor) ||
    cursor <= 0 ||
    db.prepare("PRAGMA reverse_unordered_selects").get().reverse_unordered_selects ||
    db
      .prepare("PRAGMA index_list(events)")
      .all()
      .some((row) => row.unique) ||
    db
      .prepare(`SELECT count(*) n FROM main.sqlite_schema WHERE type='trigger' AND tbl_name='events'
      AND name IN ('usage_business_events_INSERT','usage_business_events_UPDATE','usage_business_events_DELETE')`)
      .get().n !== 3
  )
    return null;
  return { revision, cursor, rekeys };
}

function appendCount(db, saved, frontier, cutoff = null) {
  if (!saved || saved.cursor > frontier.cursor || saved.rekeys !== frontier.rekeys) return null;
  const delta = frontier.revision - saved.revision;
  if (delta < 0 || delta >= 65536) return null;
  const row = db
    .prepare(`SELECT count(*) n ${cutoff === null ? "" : ",min(timestamp_ms) earliest"}
    FROM events NOT INDEXED WHERE id > ?`)
    .get(saved.cursor);
  if (row.n !== delta || (cutoff !== null && row.n && row.earliest < cutoff)) return null;
  return delta;
}

// Recorded thread/account state is a predecessor lookup. A later row
// cannot affect an earlier event. Include rowid because it breaks time ties.
function quotaSourcesBefore(db, cutoff) {
  const rows = db.prepare(`SELECT rowid,home_id,session_id,timestamp_ms,quota_source,until_ms
    FROM quota_usage_sources WHERE timestamp_ms < ? ORDER BY rowid LIMIT 65537`);
  rows.setReturnArrays(true);
  const hash = createHash("sha256");
  let count = 0;
  for (const row of rows.iterate(cutoff)) {
    if (++count > 65536) return null;
    hash.update(JSON.stringify(row)).update("\n");
  }
  return hash.digest("hex");
}

function completedCache(reader, context, changeKey, cutoff) {
  const db = reader.database;
  // One active five-hour and one weekly boundary. The log-based resolver
  // can look ahead, so even a newly appended log must match in its entirety.
  reader.completedQuotaCaches ??= new Map();
  const slots = reader.completedQuotaCaches;
  const old = slots.get(cutoff);
  const previous =
    old?.cache.key === context &&
    old.cache.database === db &&
    old.cache.tier === reader.serviceTierEvidence &&
    old.cache.quota === reader.quotaSourceEvidence
      ? old
      : null;
  if (previous?.changeKey === changeKey) return previous.cache;
  const frontier = eventFrontier(db, changeKey);
  if (!frontier) return null;
  const sources = quotaSourcesBefore(db, cutoff);
  if (!sources) return null;
  const cache =
    previous?.sources === sources && appendCount(db, previous, frontier, cutoff) !== null
      ? previous.cache
      : createRangeCache(reader, context, 512 * 1024);
  slots.delete(cutoff);
  if (slots.size >= 2) slots.delete(slots.keys().next().value);
  slots.set(cutoff, { ...frontier, sources, changeKey, cache });
  return cache;
}

function calendarPrefix(reader, context, id, kinds, changeKey, range, previous, excluded) {
  const db = reader.database;
  const frontier = eventFrontier(db, changeKey);
  if (!frontier) return null;
  let prefixes = reader.calendarPrefixes;
  if (prefixes?.key !== context || prefixes.database !== db || prefixes.tier !== reader.serviceTierEvidence) {
    prefixes = reader.calendarPrefixes = createRangeCache(reader, context);
  }
  const saved = prefixes.get(id);
  let state = null;
  const delta = appendCount(db, saved, frontier);
  if (delta !== null) {
    state = saved;
    for (const [path, kind] of saved.kinds) {
      if (kinds.get(path) !== kind) {
        state = null;
        break;
      }
    }
  }
  const prior = previous && JSON.stringify([previous.start, previous.end]);
  const aggregate = state && delta <= 1024 ? appendAggregate(db, state, range, excluded) : null;
  const previousAggregate =
    state &&
    prior &&
    prior === saved.prior &&
    !db
      .prepare("SELECT 1 FROM events NOT INDEXED WHERE id > ? AND timestamp_ms BETWEEN ? AND ? LIMIT 1")
      .get(saved.cursor, previous.start.getTime(), previous.end.getTime())
      ? saved.previousAggregate
      : null;
  return {
    state,
    aggregate,
    previousAggregate,
    save(timeline, cost, statistics, groups, aggregate, previousAggregate) {
      if (!timeline || !groups || kinds.observed.size > 4096 || statistics == null) return;
      if (
        groups.nextMember !== aggregate.session_count ||
        groups.members.size !== aggregate.home_count ||
        timeline.rows.reduce((n, row) => n + row.count, 0) !== aggregate.event_count
      )
        return;
      prefixes.save(id, {
        ...frontier,
        timeline,
        cost,
        statistics,
        groups,
        kinds: kinds.observed,
        aggregate,
        previousAggregate,
        prior,
      });
    },
  };
}

function appendAggregate(db, state, range, excluded) {
  const where = eventRangeScope(range, scopeFilterSql(excluded), { indexed: true });
  const additions = new Map();
  const aggregate = { ...state.aggregate };
  const rows = db.prepare(`SELECT home_id,session_id,total,input,cached,output,reasoning
    FROM events NOT INDEXED WHERE id > ? AND ${where.sql} ORDER BY id`);
  for (const row of rows.iterate(state.cursor, ...where.params)) {
    const home = String(row.home_id),
      session = String(row.session_id);
    const prior = state.groups.members.get(home);
    if (!prior?.has(session)) {
      let added = additions.get(home);
      if (!added) {
        if (!prior) aggregate.home_count++;
        added = new Set();
        additions.set(home, added);
      }
      if (!added.has(session)) aggregate.session_count++;
      added.add(session);
    }
    aggregate.event_count++;
    for (const name of USAGE_FIELDS) {
      aggregate[name] += Number(row[name]);
      if (!Number.isSafeInteger(aggregate[name])) return null;
    }
  }
  return Object.values(aggregate).every(Number.isSafeInteger) ? aggregate : null;
}

function createRangeCache(reader, key, limit = MAX_BYTES) {
  const entries = new Map();
  let bytes = 0;
  return {
    key,
    database: reader.database,
    tier: reader.serviceTierEvidence,
    quota: reader.quotaSourceEvidence,
    get(id) {
      const entry = entries.get(id);
      if (!entry) return null;
      entries.delete(id);
      entries.set(id, entry);
      return deserialize(entry.data);
    },
    save(id, value) {
      const data = serialize(value);
      const size = data.byteLength + 2 * id.length + 160;
      if (size > limit / 2) return;
      const prior = entries.get(id);
      if (prior) {
        bytes -= prior.size;
        entries.delete(id);
      }
      while (entries.size >= MAX_ENTRIES || bytes + size > limit) {
        const oldest = entries.keys().next().value;
        bytes -= entries.get(oldest).size;
        entries.delete(oldest);
      }
      entries.set(id, { size, data });
      bytes += size;
    },
  };
}

export function summaryRangeKey(range, dataRange, previousRange, bounds, bucket, includeDetails) {
  // Once the inclusive cutoff passes the final scoped fact, advancing the
  // clock cannot change the aggregate. Earlier cutoffs must stay distinct.
  return JSON.stringify([
    range.preset,
    range.recentValue,
    range.start,
    range.windowEndExclusive ?? range.end,
    bucket,
    includeDetails,
    range.quotaPreset,
    range.limitId,
    previousRange?.start,
    previousRange?.end,
    dataRange.end && dataRange.end.getTime() < bounds.maximum ? dataRange.end : null,
  ]);
}
