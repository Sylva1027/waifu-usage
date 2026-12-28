import { currentLocalRollupZoneIdentity, HISTORY_ARCHIVE_EVENT_AUTHORITY_META, localDateKey } from "./usage-sql.js";
import { prepareRollupExpiry } from "./usage-rollups.js";
import { quotaSourceEvidenceFromSnapshot, retainedQuotaSourceEvidence } from "./quota-source-evidence.js";

// Three consecutive months can span 92 days. Keep both previous calendar months
// available to the last-month comparison, even on the 31st.
export const LITE_HISTORY_DAYS = 92;

export function retentionWindow(now = new Date()) {
  const today = new Date(now);
  const midnight = (offset) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const first = midnight(1 - LITE_HISTORY_DAYS);
  return {
    days: LITE_HISTORY_DAYS,
    startDate: localDateKey(first),
    endDate: localDateKey(today),
    startMs: first.getTime(),
    nextChangeAt: midnight(1).toISOString(),
    asOf: today.toISOString(),
  };
}

// Checking a dormant profile must not destroy the entire published window
// on a single anomalous clock sample. Wait for a later acquisition. Only the
// owner can supply a fixed clock for a staged migration or a test.
export function retentionClockReady(store, window, acquiring) {
  const previous = store.rollingCutoff;
  if (!previous || store.options.retentionNow != null) return true;
  const now = Date.parse(window.asOf);
  if (previous > window.startMs) {
    // A zone change can put local midnight just before the last purge.
    // Never claim that lost interval, or discard data during a clock rollback.
    if (previous > now || store.database.prepare("SELECT 1 FROM events WHERE timestamp_ms>? LIMIT 1").get(now))
      return false;
    window.startMs = previous;
    window.startDate = localDateKey(new Date(previous));
    window.partialStart = true;
    return true;
  }
  const last = JSON.parse(store.readMetaRaw("lite_clock") || "null");
  const elapsed = store.clockSample && performance.now() - store.clockSample.tick;
  const jumped = store.clockSample && Math.abs(now - store.clockSample.wall - elapsed) > 86_400_000;
  if (
    !jumped &&
    window.startMs < (last?.next ?? previous + LITE_HISTORY_DAYS * 86_400_000) &&
    (!last || last.zone === currentLocalRollupZoneIdentity())
  )
    return true;
  const trial = Number(store.readMetaRaw("lite_clock_trial"));
  if (!Number.isFinite(trial) || trial > now || trial < window.startMs) {
    store.writeMeta("lite_clock_trial", now);
    return false;
  }
  // Do not treat the open and sync phases of the same initial read as two checks.
  return acquiring && now - trial >= 1000;
}

export function installRetention(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS lite_prefixes (
      source_path TEXT NOT NULL REFERENCES source_files(path) ON DELETE CASCADE,
      home_id TEXT NOT NULL, session_id TEXT NOT NULL, last_ms INTEGER NOT NULL,
      total INTEGER NOT NULL, input INTEGER NOT NULL, cached INTEGER NOT NULL,
      output INTEGER NOT NULL, reasoning INTEGER NOT NULL, detail_mask INTEGER NOT NULL,
      cache_write_tokens INTEGER NOT NULL, cache_write_known INTEGER NOT NULL,
      PRIMARY KEY(source_path, home_id, session_id)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS lite_prefix_session ON lite_prefixes(home_id,session_id,last_ms);
    CREATE TABLE IF NOT EXISTS lite_deferred_sources (
      source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE,
      retry_ms INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS lite_observation_time ON rate_limit_observations(observed_at_ms);
    CREATE INDEX IF NOT EXISTS lite_quota_time ON quota_usage_sources(timestamp_ms);
    CREATE INDEX IF NOT EXISTS lite_deferred_time ON lite_deferred_sources(retry_ms);
    CREATE INDEX IF NOT EXISTS lite_omp_time ON omp_calls(timestamp_ms);
  `);
}

// Replaying a file excludes that file's own prefix, just as the ordinary reader
// excludes its live rows. A full replacement discards the old prefix atomically.
export function previousUsageRows(rolling) {
  return rolling
    ? `(SELECT source_path,home_id,session_id,timestamp_ms,source_event_id,total,input,cached,output,reasoning,
        detail_mask,cache_write_tokens,cache_write_known FROM events
        UNION ALL SELECT source_path,home_id,session_id,last_ms,'',total,input,cached,output,reasoning,
        detail_mask,cache_write_tokens,cache_write_known FROM lite_prefixes)`
    : "events";
}

// During an initial scan or a rewrite, fold consecutive expired Codex
// increments before constructing indexed rows. One accumulator per parser,
// not one record (or database trigger chain) per historical token event.
export function prefixWriter(db, sourcePath) {
  let pending;
  let insert;
  function flush() {
    if (!pending) return;
    insert ??= db.prepare(`INSERT INTO lite_prefixes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(source_path,home_id,session_id) DO UPDATE SET
      last_ms=MAX(last_ms,excluded.last_ms), total=total+excluded.total, input=input+excluded.input,
      cached=cached+excluded.cached, output=output+excluded.output, reasoning=reasoning+excluded.reasoning,
      detail_mask=detail_mask & excluded.detail_mask, cache_write_tokens=cache_write_tokens+excluded.cache_write_tokens,
      cache_write_known=cache_write_known & excluded.cache_write_known`);
    const p = pending;
    insert.run(
      sourcePath,
      p.home,
      p.session,
      p.last,
      p.total,
      p.input,
      p.cached,
      p.output,
      p.reasoning,
      p.mask,
      p.writes,
      p.known,
    );
    pending = null;
  }
  function add(event) {
    if (event.compactionReceipt) return;
    if (pending && (event.homeId !== pending.home || event.sessionId !== pending.session)) flush();
    pending ??= {
      home: event.homeId,
      session: event.sessionId,
      last: event.timestampMs,
      total: 0,
      input: 0,
      cached: 0,
      output: 0,
      reasoning: 0,
      mask: 15,
      writes: 0,
      known: 1,
    };
    pending.last = Math.max(pending.last, event.timestampMs);
    const usage = event.usage;
    pending.total += usage.total;
    pending.input += usage.input;
    pending.cached += usage.cached;
    pending.output += usage.output;
    pending.reasoning += usage.reasoning;
    pending.mask &= event.detailMask || 0;
    pending.writes += event.cacheWriteTokens || 0;
    pending.known &= event.cacheWriteKnown ? 1 : 0;
  }
  return { add, flush };
}

function capturePrefixes(db, cutoff) {
  db.prepare(`INSERT INTO lite_prefixes
    SELECT e.source_path,e.home_id,e.session_id,MAX(e.timestamp_ms),
      SUM(e.total),SUM(e.input),SUM(e.cached),SUM(e.output),SUM(e.reasoning),
      MIN(e.detail_mask & 1) | MIN(e.detail_mask & 2) | MIN(e.detail_mask & 4) | MIN(e.detail_mask & 8),
      SUM(e.cache_write_tokens), MIN(e.cache_write_known)
    FROM events e INDEXED BY events_timestamp_idx JOIN source_files s ON s.path=e.source_path
    WHERE e.timestamp_ms<? AND s.kind IN ('codex','main','extra','jetbrains')
      AND e.source_event_id NOT GLOB 'codex:guardian:*' AND e.source_event_id NOT GLOB 'codex:compaction:*'
    GROUP BY e.source_path,e.home_id,e.session_id
    ON CONFLICT(source_path,home_id,session_id) DO UPDATE SET
      last_ms=MAX(last_ms,excluded.last_ms), total=total+excluded.total, input=input+excluded.input,
      cached=cached+excluded.cached, output=output+excluded.output, reasoning=reasoning+excluded.reasoning,
      detail_mask=detail_mask & excluded.detail_mask, cache_write_tokens=cache_write_tokens+excluded.cache_write_tokens,
      cache_write_known=cache_write_known & excluded.cache_write_known`).run(cutoff);
}

// Markers for an empty day can outlive the facts that created them. Both
// calendars need a boundary: local midnight may bisect a UTC day.
export function trimExpiredDays(db, cutoff) {
  const utc = new Date(cutoff).toISOString().slice(0, 10);
  const local = localDateKey(new Date(cutoff));
  for (const table of ["daily", "models", "repositories", "sessions", "days", "progress_days"]) {
    const remove = db.prepare(`DELETE FROM usage_rollup_${table} WHERE calendar_zone=? AND day_key<?`);
    remove.run("utc", utc);
    remove.run("local", local);
  }
  db.prepare("DELETE FROM usage_rollup_dirty_days WHERE day_key<?").run(utc);
}

function trimEvidence(db, cutoff, now) {
  // Claude replay selection is global to the identity. Retain an older winner
  // as evidence only while it can still suppress an in-window copy.
  db.prepare(`INSERT OR IGNORE INTO usage_claude_replays
    SELECT e.source_path,e.home_id,e.source_event_id,json_object('source_path',e.source_path,
      'source_event_id',e.source_event_id,'home_id',e.home_id,'total',e.total,'timestamp_ms',e.timestamp_ms,'expired',1)
    FROM events e INDEXED BY events_timestamp_idx WHERE e.timestamp_ms<? AND e.channel='Claude Code'
    AND EXISTS(SELECT 1 FROM usage_claude_replays r WHERE r.home_id=e.home_id AND r.source_event_id=e.source_event_id
      AND json_extract(r.payload,'$.timestamp_ms')>=?)`).run(cutoff, cutoff);
  db.prepare(`DELETE FROM usage_claude_replays AS r WHERE json_extract(payload,'$.timestamp_ms')<?
    AND NOT EXISTS (SELECT 1 FROM usage_claude_replays x WHERE x.home_id=r.home_id AND x.source_event_id=r.source_event_id
      AND json_extract(x.payload,'$.timestamp_ms')>=?)
    AND NOT EXISTS (SELECT 1 FROM events e WHERE e.home_id=r.home_id AND e.source_event_id=r.source_event_id AND e.timestamp_ms>=?)`).run(
    cutoff,
    cutoff,
    cutoff,
  );
  db.prepare(`DELETE FROM usage_antigravity_holdings AS h WHERE NOT EXISTS
    (SELECT 1 FROM events e WHERE e.source_path=h.source_path AND e.source_event_id=h.source_event_id
      AND e.source_event_id<>'' AND e.timestamp_ms>=?)`).run(cutoff);
  db.prepare(`DELETE FROM omp_occurrences WHERE alias IN
    (SELECT a.alias FROM omp_aliases a JOIN omp_calls c ON c.call_key=a.call_key
     WHERE c.timestamp_ms<? OR c.timestamp_ms>?)`).run(cutoff, now);
  db.prepare(
    "DELETE FROM omp_aliases WHERE call_key IN (SELECT call_key FROM omp_calls WHERE timestamp_ms<? OR timestamp_ms>?)",
  ).run(cutoff, now);
  db.prepare("DELETE FROM omp_calls WHERE timestamp_ms<? OR timestamp_ms>?").run(cutoff, now);
  // Keep whole guardian groups if either side still matters. Removing an
  // entirely expired group requires no new auxiliary event.
  if (!db.prepare("SELECT 1 FROM usage_codex_guardian_dirty LIMIT 1").get()) {
    db.prepare(`DELETE FROM usage_codex_guardian_evidence AS g
      WHERE json_extract(payload,'$.evidence.timestampMs')<? AND NOT EXISTS (
        SELECT 1 FROM usage_codex_guardian_evidence a WHERE a.home_id=g.home_id AND a.identity=g.identity
          AND json_extract(a.payload,'$.evidence.timestampMs')>=?)`).run(cutoff, cutoff);
    db.exec("DELETE FROM usage_codex_guardian_dirty");
  }
}

function trimQuota(db, cutoff, now) {
  const count = db
    .prepare("DELETE FROM rate_limit_observations WHERE observed_at_ms<? OR observed_at_ms>?")
    .run(cutoff, now).changes;
  if (count) db.exec("DELETE FROM usage_quota_window_cache");
  // The last account transition and the last transition for each retained
  // session can still decide the quota source of the first live event.
  db.prepare(`DELETE FROM quota_usage_sources AS q WHERE timestamp_ms>? OR (timestamp_ms<?
    AND NOT (q.quota_source IN ('credits','plan') AND q.timestamp_ms=(
      SELECT MAX(x.timestamp_ms) FROM quota_usage_sources x WHERE x.home_id=q.home_id
      AND x.timestamp_ms<? AND x.quota_source IN ('credits','plan')))
    AND NOT (EXISTS(SELECT 1 FROM events e WHERE e.home_id=q.home_id AND e.session_id=q.session_id)
      AND q.timestamp_ms=(SELECT MAX(x.timestamp_ms) FROM quota_usage_sources x
        WHERE x.home_id=q.home_id AND x.session_id=q.session_id AND x.timestamp_ms<?)))`).run(
    now,
    cutoff,
    cutoff,
    cutoff,
  );
}

// A source still on disk needs its fingerprint to avoid reimporting a retired
// file. Reclaim cursors for long-absent paths only after every dependency is gone.
function retireMissingSources(store, cutoff) {
  const raw = store.readMetaRaw("perf_missing_sources");
  if (!raw || raw === "[]") return false;
  const missing = JSON.parse(raw);
  const remove = store.database.prepare(`DELETE FROM source_files AS s WHERE s.path=? AND s.home_id=? AND s.kind=?
    AND NOT EXISTS (SELECT 1 FROM events WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM rate_limit_observations WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM quota_usage_sources WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM lite_prefixes p WHERE p.source_path=s.path AND EXISTS (
      SELECT 1 FROM events e WHERE e.home_id=p.home_id AND e.session_id=p.session_id))
    AND NOT EXISTS (SELECT 1 FROM lite_deferred_sources WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM usage_source_reparse WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM usage_claude_replays WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM usage_antigravity_holdings WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM usage_codex_guardian_evidence WHERE source_path=s.path)
    AND NOT EXISTS (SELECT 1 FROM omp_files WHERE path=s.path)`);
  const kept = missing.filter(
    (entry) =>
      !(
        entry.missingSinceMs > 0 &&
        entry.missingSinceMs < cutoff &&
        remove.run(entry.path, entry.homeId, entry.kind).changes
      ),
  );
  if (kept.length === missing.length) return false;
  store.writeMeta("perf_missing_sources", JSON.stringify(kept));
  return true;
}

export function expireUsage(store, window) {
  const db = store.database;
  const cutoff = window.startMs;
  const now = Date.parse(window.asOf);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (store.readMetaRaw(HISTORY_ARCHIVE_EVENT_AUTHORITY_META))
      throw new Error("Cannot expire an attached history archive");
    const previous = Number(store.readMetaRaw("lite_cutoff_ms") || 0);
    if (previous > cutoff) throw new Error("Local clock precedes the retained history boundary");
    // The marker exists only inside this writer transaction. Source cursor
    // triggers must still invalidate on any normal correction or replacement.
    store.writeMeta("lite_expiring", "1");
    const revision = () => db.prepare("SELECT revision FROM usage_business_revision WHERE singleton=1").get().revision;
    const before = revision();
    const hasOld = db.prepare("SELECT 1 FROM events WHERE timestamp_ms<? LIMIT 1").get(cutoff);
    trimEvidence(db, cutoff, now);
    if (hasOld) {
      const finishRollups = prepareRollupExpiry(db, cutoff, currentLocalRollupZoneIdentity());
      capturePrefixes(db, cutoff);
      const finish = store.expireAllSummary?.(cutoff);
      db.prepare("DELETE FROM events WHERE timestamp_ms<?").run(cutoff);
      finish?.();
      trimExpiredDays(db, cutoff);
      finishRollups?.();
    }
    for (const [table, time] of [
      ["events", "timestamp_ms"],
      ["rate_limit_observations", "observed_at_ms"],
      ["quota_usage_sources", "timestamp_ms"],
    ]) {
      db.prepare(`INSERT INTO lite_deferred_sources
        SELECT source_path,MIN(${time}) FROM ${table} WHERE ${time}>? GROUP BY source_path
        ON CONFLICT(source_path) DO UPDATE SET retry_ms=MIN(retry_ms,excluded.retry_ms)`).run(now);
    }
    db.prepare("DELETE FROM events WHERE timestamp_ms>?").run(now);
    trimQuota(db, cutoff, now);
    const evidence = store.readMetaRaw("quota_source_log_evidence");
    let newResolver;
    if (evidence && previous !== cutoff) {
      const snapshot = JSON.parse(evidence);
      const kept = retainedQuotaSourceEvidence(snapshot, window);
      if (kept.entries.length !== snapshot.entries.length) {
        newResolver = quotaSourceEvidenceFromSnapshot(kept);
        store.writeMeta("quota_source_log_evidence", JSON.stringify(kept));
      }
    }
    const official = store.readMetaRaw("official_quota_observations");
    if (official) {
      const kept = JSON.parse(official).filter((row) => {
        const ms = Number(row.observedAtMs ?? row.observed_at_ms);
        return ms >= cutoff && ms <= now;
      });
      if (JSON.stringify(kept) !== official) store.writeMeta("official_quota_observations", JSON.stringify(kept));
    }
    db.exec("DELETE FROM history_replaced_facts");
    // Another file from the session may appear on a *later* refresh. Preserve
    // the last cumulative contribution of an indexed rollout, even if it has
    // no live rows yet. Older sessions only matter while they have dependents.
    if (previous !== cutoff || hasOld)
      db.exec(`DELETE FROM lite_prefixes AS p
      WHERE EXISTS (SELECT 1 FROM lite_prefixes x WHERE x.source_path=p.source_path
        AND (x.last_ms,x.home_id,x.session_id)>(p.last_ms,p.home_id,p.session_id))
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.home_id=p.home_id AND e.session_id=p.session_id)
      AND NOT EXISTS (SELECT 1 FROM lite_deferred_sources f WHERE f.source_path=p.source_path)`);
    const retired = previous !== cutoff && retireMissingSources(store, cutoff);
    if (previous !== cutoff && !hasOld) trimExpiredDays(db, cutoff);
    // Preserve only a catalog that was already certified for the exact
    // pre-expiry revision. Other changes continue to invalidate normally.
    const after = revision();
    if (after !== before)
      db.prepare(`UPDATE usage_source_catalog SET payload=json_set(payload,'$.revision',?)
      WHERE path='' AND ready=1 AND json_valid(payload) AND json_extract(payload,'$.revision')=?`).run(after, before);
    db.exec("DELETE FROM store_meta WHERE key='lite_expiring'");
    if (previous !== cutoff) {
      store.writeMeta("lite_cutoff_ms", cutoff);
      store.writeMeta(
        "lite_clock",
        JSON.stringify({ next: Date.parse(window.nextChangeAt), zone: currentLocalRollupZoneIdentity() }),
      );
      db.exec("DELETE FROM store_meta WHERE key='lite_clock_trial'");
      // Most days, reuse freed pages for the next append. After a burst,
      // release at most 64 pages per day, in the existing writer transaction.
      if (previous) {
        const free = db.prepare("PRAGMA freelist_count").get().freelist_count;
        if (free > 64 && free * 10 > db.prepare("PRAGMA page_count").get().page_count)
          db.exec("PRAGMA incremental_vacuum(64)");
      }
    }
    db.exec("COMMIT");
    if (newResolver) {
      store.quotaSourceEvidence = newResolver;
      store.quotaSourceRevision = -1;
    }
    return after !== before || Boolean(newResolver) || retired;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
