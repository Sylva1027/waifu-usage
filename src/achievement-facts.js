import { hash as hashBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// Each SHA-256 prefix gets a contiguous range of growing rowids. This leaves
// the payload pages append-only within a bucket. Only the compact unique keys
// need random inserts. A bucket sort keeps the executor's first yield short.
const BUCKET_STRIDE = 2 ** 44;

// Rebuilds read a pinned usage database, then resolve repository aliases asynchronously.
// A private SQLite temporary file keeps that intermediate set out of the executor heap.
export class AchievementFactSpool {
  constructor() {
    this.db = new DatabaseSync("");
    this.size = 0;
    this.db.exec(`PRAGMA journal_mode=OFF;
      PRAGMA cache_size=-24576;
      PRAGMA temp_store=FILE;
      CREATE TABLE facts (key BLOB PRIMARY KEY NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE identities (key BLOB PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
      BEGIN`);
    this.countIdentity = this.db.prepare(`INSERT INTO identities VALUES (?, 1)
      ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n-1 AS ordinal`);
    this.insertFact = this.db.prepare("INSERT INTO facts(rowid,key,payload) VALUES (?,?,?)");
  }

  ordinal(key, payload = false) {
    // Payload hashes and native identities occupy disjoint 33- and 32-byte key spaces.
    return Number(this.countIdentity.get(Buffer.from(payload ? `00${key}` : key, "hex")).ordinal);
  }

  add(fact) {
    if (this.size >= BUCKET_STRIDE) throw new RangeError("Achievement spool capacity exceeded");
    const key = Buffer.from(fact.factKey, "hex");
    this.insertFact.run(key[0] * BUCKET_STRIDE + this.size++, key, JSON.stringify(fact));
  }

  *sortedFacts() {
    const small = this.size <= 1024;
    const statement = this.db.prepare(
      small
        ? "SELECT payload FROM facts ORDER BY key"
        : "SELECT payload FROM facts NOT INDEXED WHERE rowid>=? AND rowid<? ORDER BY key",
    );
    statement.setReturnArrays(true);
    for (let bucket = 0; bucket < (small ? 1 : 256); bucket++) {
      const range = small ? [] : [bucket * BUCKET_STRIDE, (bucket + 1) * BUCKET_STRIDE];
      for (const row of statement.iterate(...range)) yield JSON.parse(String(row[0]));
    }
  }

  close() {
    this.db.close();
  }
}

const OMIT = new Set([
  "id",
  "rowid",
  "history_ordinal",
  "hour_key",
  "day_key",
  "week_key",
  "month_key",
  "price_version",
  "cache_write_1h_tokens",
  "home_label",
  "repository_path",
]);
const REQUIRED = {
  events: ["source_path", "timestamp_ms", "session_id", "home_id", "channel", "model", "total", "source_event_id"],
  source_files: ["path", "kind", "home_id"],
};
const get = (collection, key) => (collection instanceof Map ? collection.get(key) : collection?.[key]);
const stable = (value) => {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  return value;
};
const orderedHash = (value) => hashBytes("sha256", JSON.stringify(value), "hex");
const hash = (value) => orderedHash(stable(value));

function time(value, name) {
  if (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime()))
    throw new Error(`Invalid achievement ${name}`);
  return value;
}

function tokens(value) {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) return BigInt(value);
  throw new Error("Invalid achievement token total");
}

function coverageOf(evidence) {
  const { start, end } = evidence.coverage || {};
  time(end, "coverage end");
  if (start !== null) time(start, "coverage start");
  if (start !== null && start > end) throw new Error("Invalid achievement coverage order");
  return { start, end };
}

/**
 * Synchronously reads a complete, already reconciled events JOIN source_files snapshot owned by main.
 * Never prepares cold history, writes, starts a transaction, or closes the borrowed database.
 * Evidence/checkpoints are Maps or objects keyed by sourceEventId (Hermes IDs already hash the source).
 * Evidence: {sourceEventId, homeId, sourcePath, totalTokens, timestampMs, coverage:{start,end},
 * precision:'interval'|'day'|'instant', cumulative?, observedAt}. Coverage end is inclusive.
 * Checkpoints retain total/credited as decimal strings, coverage, creditedCoverage, segments and capture times.
 * enabledAt binds checkpoints to the profile; usageStart is the earliest eligible usage time.
 * Each segment is a complete current fact; replay never returns only the newest increment.
 */
export function readAchievementFacts(database, options) {
  const batches = achievementFactBatches(database, options);
  let batch = batches.next();
  while (!batch.done) batch = batches.next();
  return batch.value;
}

export function* achievementFactBatches(database, options, sliced = false) {
  const {
    enabledAt,
    usageStart = enabledAt,
    cutoff,
    stamp,
    identity,
    classifyFree,
    evidenceBySourceEvent,
    checkpoints,
    rollup,
  } = options;
  time(enabledAt, "enabledAt");
  time(usageStart, "usageStart");
  time(cutoff, "cutoff");
  if (
    usageStart > enabledAt ||
    cutoff < enabledAt ||
    !stamp ||
    typeof stamp !== "object" ||
    typeof identity !== "function" ||
    typeof classifyFree !== "function"
  )
    throw new Error("Invalid achievement facts options");
  let hasRoute = false;
  for (const [table, required] of Object.entries(REQUIRED)) {
    const columns = new Set(
      database
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((row) => row.name),
    );
    const missing = required.filter((name) => !columns.has(name));
    if (missing.length) throw new Error(`Achievement facts requires ${table}.${missing.join(",")}`);
    if (table === "events") hasRoute = columns.has("route");
  }
  const excluded = {
    beforeEnabledAt: 0,
    atOrAfterCutoff: 0,
    zeroTokens: 0,
    missingEvidence: 0,
    invalidEvidence: 0,
    unprovenCoverage: 0,
    baseline: 0,
    resetOrRevision: 0,
  };
  const facts = [];
  const sourceCheckpoints = [];
  const ordinals = new Map();
  const sourceIds = new Set();
  const priorIdentity =
    options.since === undefined
      ? null
      : database.prepare(`SELECT 1 FROM events
    WHERE source_path=? AND source_event_id=? AND source_event_id<>'' AND timestamp_ms<? LIMIT 1`);
  const priorClaudeIdentity =
    options.since === undefined
      ? null
      : database.prepare(`SELECT 1 FROM events e JOIN source_files sf ON sf.path=e.source_path
    WHERE sf.kind='claude' AND e.home_id=? AND e.source_event_id=? AND e.source_event_id<>'' AND e.timestamp_ms<? LIMIT 1`);
  /** @type {Array<[string, number]>} */
  const content = [];
  let processedRows = 0;
  // The aggregate consumer needs no payload digest for anonymous events:
  // every physical occurrence contributes once, including identical rows.
  // Native source IDs still go through the same duplicate and prior-tail checks.
  const selection = rollup
    ? `e.source_path,e.timestamp_ms,e.session_id,e.home_id,e.channel,e.model,e.total,e.source_event_id,
       e.repository_key,e.repository_path,e.repository_kind${hasRoute ? ",e.route" : ""}`
    : "e.*";
  const statement = database.prepare(`SELECT ${selection}, sf.kind AS achievement_source_kind,
    sf.home_id AS achievement_source_home FROM events e
    LEFT JOIN source_files sf ON sf.path=e.source_path
    ${options.since === undefined ? "" : "WHERE e.timestamp_ms >= ?"}`);
  statement.setReadBigInts(true);
  // Derive the payload order once from this snapshot's actual schema. The
  // canonical digest must also cover unknown future columns and exact integers.
  const columns = statement.columns().map(({ name }) => name);
  const index = Object.fromEntries(columns.map((name, i) => [name, i]));
  const fields = columns.filter((name) => !OMIT.has(name) && !name.startsWith("achievement_"));
  if (options.projectFromCwd && !fields.includes("project")) fields.push("project");
  fields.sort();
  statement.setReturnArrays(true);
  // Rollups combine capture and reduction into one pass. Preserve the
  // scheduler's opportunity to serve interactive reads from both phases.
  const batchSize = rollup ? 128 : 256;
  for (const raw of statement.iterate(...(options.since === undefined ? [] : [time(options.since, "since")]))) {
    if (sliced && processedRows && processedRows % batchSize === 0) yield;
    processedRows++;
    if (!raw[index.achievement_source_kind] || raw[index.achievement_source_home] !== raw[index.home_id])
      throw new Error("Achievement event has missing or mismatched source identity");
    const sourceKind = String(raw[index.achievement_source_kind]);
    const timestampMs = time(Number(raw[index.timestamp_ms]), "timestamp_ms");
    const total = tokens(raw[index.total]);
    const sourceEventId = String(raw[index.source_event_id]);
    const sourcePath = String(raw[index.source_path]);
    const homeId = String(raw[index.home_id]);
    if (raw[index.repository_kind] === "git")
      options.onRepository?.(raw[index.repository_key], raw[index.repository_path]);
    const scope = [sourceKind, homeId, sourcePath];
    // Native IDs determine the runtime fact key directly. Diagnostic snapshots also hash the raw payload.
    const spool = options.spool;
    let payloadKey = "";
    if (!spool || (!sourceEventId && !rollup)) {
      const payload = Object.create(null);
      for (const key of fields) {
        const value =
          options.projectFromCwd && key === "project"
            ? raw[index.cwd] === ""
              ? "Unknown cwd"
              : raw[index.cwd]
            : raw[index[key]];
        payload[key] = stable(value);
      }
      payloadKey = orderedHash([scope, payload]);
    }
    let ordinal = 0;
    if (!spool) {
      ordinal = ordinals.get(payloadKey) || 0;
      ordinals.set(payloadKey, ordinal + 1);
    } else if (!sourceEventId && !rollup) {
      ordinal = spool.ordinal(payloadKey, true);
    }
    const identityScope = sourceKind === "claude" ? [sourceKind, homeId] : scope;
    const factKey =
      rollup && !sourceEventId
        ? ""
        : orderedHash(sourceEventId ? [identityScope, sourceEventId] : [scope, payloadKey, ordinal]);
    const earlier =
      sourceEventId &&
      (sourceKind === "claude"
        ? priorClaudeIdentity?.get(homeId, sourceEventId, options.since)
        : priorIdentity?.get(sourcePath, sourceEventId, options.since));
    if (earlier) throw new Error("Duplicate achievement source event identity");
    if (sourceEventId) {
      if (spool ? spool.ordinal(factKey) !== 0 : sourceIds.has(factKey))
        throw new Error("Duplicate achievement source event identity");
      if (!spool) sourceIds.add(factKey);
    }
    if (timestampMs >= cutoff) {
      excluded.atOrAfterCutoff++;
      continue;
    }
    // Keep canonical content, including excluded cumulative rows, so evidence repairs invalidate the input.
    if (!spool) content.push([payloadKey, ordinal]);
    if (timestampMs < usageStart && sourceKind !== "hermes") {
      excluded.beforeEnabledAt++;
      continue;
    }
    // The built-in adapters need only identity and policy fields. External
    // diagnostic adapters retain the complete, normalized source record.
    const event = options.builtinAdapters
      ? {
          sourceKind,
          homeId,
          sessionId: String(raw[index.session_id]),
          rawModel: String(raw[index.model]),
          channel: raw[index.channel],
          route: raw[index.route],
          repositoryKey: raw[index.repository_key] || "unknown:cwd",
          repositoryKind: raw[index.repository_kind] || "unknown",
        }
      : {
          ...Object.fromEntries(
            columns.map((key, i) => {
              const value = raw[i];
              return [
                key,
                typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value,
              ];
            }),
          ),
          timestampMs,
          timestamp: new Date(timestampMs).toISOString(),
          sourceKind,
          sourcePath,
          sourceEventId,
          homeId,
          homeLabel: raw[index.home_label] || "",
          sessionId: String(raw[index.session_id]),
          model: String(raw[index.model]),
          rawModel: String(raw[index.model]),
          repositoryKey: raw[index.repository_key] || "unknown:cwd",
          repositoryPath: raw[index.repository_path] || "",
          repositoryKind: raw[index.repository_kind] || "unknown",
          detailMask: Number(raw[index.detail_mask] || 0),
          serviceTier: raw[index.service_tier] || "unknown",
          totalTokens: total.toString(),
        };
    const previous = get(checkpoints, sourceEventId);
    let evidence = get(evidenceBySourceEvent, sourceEventId);
    // Archived sources may be unavailable; an exact checkpoint match still proves the saved snapshot.
    if (
      !evidence &&
      sourceKind === "hermes" &&
      previous &&
      previous.sourceEventId === sourceEventId &&
      previous.homeId === homeId &&
      previous.sourcePath === sourcePath &&
      previous.total === total.toString() &&
      previous.timestampMs === timestampMs
    ) {
      evidence = { ...previous, totalTokens: previous.total, precision: "interval", cumulative: true };
    }
    if (evidence) {
      if (
        evidence.sourceEventId !== sourceEventId ||
        evidence.homeId !== homeId ||
        evidence.sourcePath !== sourcePath ||
        tokens(evidence.totalTokens) !== total ||
        evidence.timestampMs !== timestampMs
      ) {
        excluded.invalidEvidence++;
        continue;
      }
    }
    let precision = "instant";
    let coverage = { start: timestampMs, end: timestampMs };
    let credited = total;
    let segments = null;
    if (
      sourceKind === "hermes" &&
      (!sourceEventId || !evidence || evidence.cumulative !== true || evidence.precision !== "interval")
    ) {
      excluded.missingEvidence++;
      continue;
    }
    if (evidence) {
      precision = evidence.precision;
      if (!["instant", "day", "interval"].includes(precision)) throw new Error("Invalid achievement precision");
      coverage = coverageOf(evidence);
      if (coverage.end !== timestampMs || (precision === "instant" && coverage.start !== timestampMs)) {
        excluded.invalidEvidence++;
        continue;
      }
    }
    if (evidence?.cumulative) {
      time(evidence.observedAt, "observedAt");
      if (evidence.observedAt < coverage.end) throw new Error("Achievement observation precedes coverage");
      if (
        previous &&
        (previous.key !== sourceEventId ||
          previous.sourceEventId !== sourceEventId ||
          previous.homeId !== homeId ||
          previous.sourcePath !== sourcePath ||
          previous.enabledAt !== enabledAt)
      )
        throw new Error("Achievement checkpoint source/profile mismatch");
      credited = 0n;
      segments = [];
      const creditHistoricalRemainder = (snapshotTotal, bounds) => {
        if (usageStart === enabledAt || snapshotTotal <= credited || bounds.start === null || bounds.start < usageStart)
          return false;
        segments.push({
          key: hash([scope, sourceEventId, "history", snapshotTotal, bounds]),
          totalTokens: (snapshotTotal - credited).toString(),
          coverage: bounds,
        });
        credited = snapshotTotal;
        return true;
      };
      if (previous) {
        const previousTotal = tokens(previous.total);
        const previousCoverage = coverageOf(previous);
        credited = tokens(previous.credited);
        time(previous.timestampMs, "checkpoint timestamp");
        time(previous.observedAt, "checkpoint observation");
        if (previous.observedAt < previous.timestampMs || credited > previousTotal)
          throw new Error("Invalid achievement checkpoint watermark");
        if (!Array.isArray(previous.segments)) throw new Error("Achievement checkpoint requires segments");
        segments = previous.segments.map((segment) => {
          const segmentCoverage = coverageOf(segment);
          if (
            typeof segment.key !== "string" ||
            !segment.key ||
            segmentCoverage.start === null ||
            segmentCoverage.start < usageStart ||
            segmentCoverage.end > previous.timestampMs
          )
            throw new Error("Invalid achievement checkpoint segment");
          return { key: segment.key, totalTokens: tokens(segment.totalTokens).toString(), coverage: segmentCoverage };
        });
        if (segments.reduce((sum, segment) => sum + tokens(segment.totalTokens), 0n) !== credited)
          throw new Error("Achievement checkpoint credited/segments mismatch");
        if (new Set(segments.map((segment) => segment.key)).size !== segments.length)
          throw new Error("Duplicate achievement checkpoint segment");
        if (
          total < previousTotal ||
          timestampMs < previous.timestampMs ||
          (total !== previousTotal && timestampMs === previous.timestampMs) ||
          evidence.observedAt < previous.observedAt ||
          previousCoverage.end !== previous.timestampMs ||
          coverage.start !== previousCoverage.start
        ) {
          excluded.resetOrRevision++;
          credited = 0n;
          segments = [];
          if (coverage.start !== null && coverage.start >= usageStart && total > 0n) {
            // A corrected ledger with eligible full coverage replaces its old value.
            credited = total;
            segments.push({
              key: hash([scope, sourceEventId, "revised", total, coverage]),
              totalTokens: total.toString(),
              coverage,
            });
          }
        } else {
          // Keep the narrower historical snapshot and any already proven deltas for calendar achievements.
          creditHistoricalRemainder(previousTotal, previousCoverage);
          if (total > previousTotal) {
            if (
              previous.observedAt >= usageStart &&
              timestampMs >= previous.observedAt &&
              evidence.observedAt > previous.observedAt
            ) {
              credited += total - previousTotal;
              segments.push({
                key: hash([scope, sourceEventId, previousTotal, total, previous.observedAt, coverage.end]),
                totalTokens: (total - previousTotal).toString(),
                coverage: { start: previous.observedAt, end: coverage.end },
              });
            } else if (!creditHistoricalRemainder(total, coverage)) excluded.unprovenCoverage++;
          }
        }
      } else if (coverage.start !== null && coverage.start >= usageStart) {
        credited = total;
        if (total > 0n)
          segments.push({
            key: hash([scope, sourceEventId, 0n, total, coverage]),
            totalTokens: total.toString(),
            coverage,
          });
      } else excluded.baseline++;
      const creditedCoverage = segments.length
        ? segments.reduce(
            (bounds, segment) => ({
              start: Math.min(bounds.start, segment.coverage.start),
              end: Math.max(bounds.end, segment.coverage.end),
            }),
            segments[0].coverage,
          )
        : null;
      const checkpoint = {
        key: sourceEventId,
        sourceEventId,
        homeId,
        sourcePath,
        enabledAt,
        total: total.toString(),
        timestampMs,
        observedAt: evidence.observedAt,
        cutoff,
        coverage,
        credited: credited.toString(),
        creditedCoverage,
        segments,
      };
      sourceCheckpoints.push(checkpoint);
      coverage = creditedCoverage;
      if (credited === 0n) continue;
    }
    if (!coverage || coverage.start === null || coverage.start < usageStart || coverage.end >= cutoff) {
      excluded.unprovenCoverage++;
      continue;
    }
    if (credited === 0n) {
      excluded.zeroTokens++;
      continue;
    }
    const normalized = identity(event);
    if (
      !normalized ||
      ["modelId", "providerId", "harnessId", "sessionKey", "repositoryKey"].some(
        (key) => !Object.hasOwn(normalized, key) || (normalized[key] !== null && typeof normalized[key] !== "string"),
      )
    )
      throw new Error("Invalid achievement identity result");
    for (const segment of segments || [{ key: factKey, totalTokens: credited.toString(), coverage }]) {
      const segmentCoverage = segment.coverage;
      const free = classifyFree({
        ...event,
        ...normalized,
        totalTokens: segment.totalTokens,
        occurredAt: segmentCoverage.end,
        precision,
        coverage: segmentCoverage,
      });
      if (
        !free ||
        !["free", "paid", "review", "unknown"].includes(free.freeClass) ||
        (free.freeEvidenceKey !== null && typeof free.freeEvidenceKey !== "string") ||
        (free.freeClass === "free" && !free.freeEvidenceKey)
      )
        throw new Error("Invalid achievement free evidence result");
      if (rollup) {
        rollup.appendFact({
          ...normalized,
          coverage: segmentCoverage,
          totalTokens: segment.totalTokens,
          freeClass: free.freeClass,
        });
        continue;
      }
      const fact = {
        factKey: segments ? hash([factKey, segment.key]) : factKey,
        occurredAt: segmentCoverage.end,
        precision,
        coverage: segmentCoverage,
        totalTokens: segment.totalTokens,
        ...Object.fromEntries(
          ["modelId", "providerId", "harnessId", "sessionKey", "repositoryKey"].map((key) => [key, normalized[key]]),
        ),
        freeClass: free.freeClass,
        freeEvidenceKey: free.freeEvidenceKey,
        rawModel: event.rawModel,
        sourceKind,
        sourceEventId,
        sourcePath,
        homeId,
      };
      if (spool) spool.add(fact);
      else facts.push({ ...fact, revision: hash(segments ? fact : [payloadKey, fact]) });
    }
  }
  sourceCheckpoints.sort((a, b) => a.key.localeCompare(b.key));
  if (options.spool) return { stamp, facts, sourceCheckpoints, excluded, processedRows };
  facts.sort((a, b) => a.factKey.localeCompare(b.factKey));
  content.sort(([a, x], [b, y]) => a.localeCompare(b) || x - y);
  const versions = Object.fromEntries(
    ["identityVersion", "freePolicyVersion", "freeEvidenceVersion", "sourceEvidenceVersion"]
      .filter((key) => Object.hasOwn(stamp, key))
      .map((key) => [key, stamp[key]]),
  );
  const inputKey = hash([
    "achievement-facts-v1",
    enabledAt,
    usageStart,
    versions,
    content,
    facts,
    sourceCheckpoints.map(({ cutoff: _cutoff, observedAt: _observedAt, ...checkpoint }) => checkpoint),
  ]);
  return { inputKey, stamp, facts, sourceCheckpoints, excluded, processedRows };
}
