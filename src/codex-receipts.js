import { openReceiptIndex, cannotResume, MAX_RESPONSES, MAX_MARKERS } from "./codex-receipt-index.js";
// Local Codex reconciliation. Keep the legacy counter state unchanged, including on
// late catch-up. Add only a receipt that survives the entire file-level comparison.
import { createHash } from "node:crypto";
import { requestInputFacts } from "./usage-event-inputs.js";

const MAX_ID_CHARS = 8 * 1024 * 1024;
const MAX_PENDING = 1024;
const limits = new Set(["markerBound", "rowsBound", "textBound", "missingBound", "searchBound"]);
const names = ["total", "input", "cached_input", "output", "reasoning_output", "cache_write_input"];
const zero = () => [0, 0, 0, 0, 0, 0];
const amount = (n) => Number.isSafeInteger(n) && n >= 0;
const equal = (a, b, n = 6) => a && b && a.slice(0, n).every((x, i) => x === b[i]);
const validId = (v) => typeof v === "string" && v.length > 0 && v.length <= 1024 && v === v.trim();
const vector = (u) => names.map((n) => u?.[n + "_tokens"]);
const plus = (a, b) => a.map((x, i) => x + b[i]);
function valid(v) {
  return v.every(amount) && v[0] > 0 && v[1] + v[3] === v[0] && v[2] + v[5] <= v[1] && v[4] <= v[3];
}
function counter(v, expected) {
  return equal(v, expected, 5) && (v[5] === undefined || v[5] === null || v[5] === expected[5]);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A split rollout appends a second UUID to the owner. Require the full pair
// plus the wire session ID. A suffix match alone would accept the segment ID.
function receiptScope(fileId, row) {
  const b = row.payload;
  const id = b?.id;
  if (!validId(id) || b.thread_source === "guardian_review") return null;
  const split =
    fileId.length > 73 &&
    fileId.at(-37) === "_" &&
    uuid.test(fileId.slice(-36)) &&
    uuid.test(fileId.slice(-73, -37)) &&
    fileId.at(-74) === "-";
  if (split) {
    if (id !== fileId.slice(-73, -37) || b.session_id !== id || id === fileId.slice(-36)) return null;
  } else if (fileId !== id && !fileId.endsWith("-" + id)) return null;
  const base = b.history_base;
  if (base == null) return { id, inherited: false };
  const end = base.end_ordinal_exclusive;
  if (
    !uuid.test(id) ||
    b.session_id !== id ||
    !amount(end) ||
    !end ||
    row.ordinal !== end ||
    !amount(base.end_byte_offset) ||
    !base.end_byte_offset ||
    typeof base.thread_id !== "string" ||
    !uuid.test(base.thread_id)
  )
    return null;
  if (split) {
    if (base.thread_id !== id || b.forked_from_id) return null;
  } else if (base.thread_id === id || b.forked_from_id !== base.thread_id || b.forked_from_ordinal_exclusive !== end) {
    return null;
  }
  return { id, inherited: true };
}

// The response and ordinary counters can inherit different high-water marks.
// Each is a fixed six-dimensional translation. An inherited difference must
// itself describe a possible usage vector. No inherited tokens are credited.
function offsetOf(water, local) {
  const base = water.map((v, i) => (i === 5 && v == null ? 0 : v - local[i]));
  if (!water.slice(0, 5).every(amount) || (water[5] != null && !amount(water[5]))) return null;
  return valid(base) || equal(base, zero()) ? base : null;
}

function atOffset(water, local, offset) {
  if (!offset) return counter(water, local);
  const sum = plus(local, offset);
  return sum.every(amount) && counter(water, sum);
}

function receiptClock() {
  let validDay;
  return function instant(t) {
    if (typeof t !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(t)) return NaN;
    if (t[11] === "2" && t[12] === "4") return NaN;
    // ISO parsing may normalize an invalid calendar date. Validate each
    // different day once per stream, but always parse the time and offset.
    if (!validDay || !t.startsWith(validDay)) {
      const day = t.slice(0, 10);
      const at = Date.parse(day + "T00:00:00Z");
      if (!Number.isFinite(at) || !new Date(at).toISOString().startsWith(day)) return NaN;
      validDay = day;
    }
    return Date.parse(t);
  };
}

// Once a missing receipt has been established, no later positive posting may
// be explained equally well by a subset of earlier, still-unmatched receipts.
// Each proven positive posting consumes exactly one response. Induction on
// posting order is sufficient. Reject merges, resets and unresolved alternatives.
// A checkpoint represents a verified prefix, not a completed file. In particular,
// a token_usage_record may still be waiting for its compacted or token_count row.
export function codexReceiptLedger(fileId, saved = null, cache = null) {
  const instant = receiptClock();
  const resumed = !!saved && saved.blocked !== true;
  const previous = resumed ? saved.accepted : 0;
  const recent = resumed ? saved.recent : [];
  const previousTurns = new Set(recent.map(([id]) => id));
  const nResponses = resumed ? saved.responses : 0;
  const nMarkers = resumed ? saved.markers : 0;
  let owner = resumed ? saved.owner : "";
  let prospective = resumed && saved.waiting ? { ...saved.waiting } : null;
  let baseline = resumed && saved.baseline;
  let origin = resumed && saved.origin ? { ...saved.origin } : null;
  let problem = saved?.blocked ? saved.limit || "prefix" : "";
  let sawMarker = !!(nMarkers || saved?.sawMarker);
  let thread = resumed ? saved.thread : zero(),
    paid = resumed ? saved.paid : zero();
  let time = resumed ? (saved.time ?? -Infinity) : -Infinity;
  let budget = resumed ? saved.budget : 2000000,
    chars = resumed ? saved.chars : 0;
  const seen = new Set(),
    marks = new Set(),
    turns = new Map(recent);
  // Only a few open turns need exact watermarks in the cursor. If an older
  // turn returns, its membership check forces complete validation.
  const active = [...previousTurns];
  const missing = resumed ? saved.missing.map((v) => ({ v })) : [];
  let minTotal = Infinity;
  for (const r of missing) minTotal = Math.min(minTotal, r.v[0]);
  const history = openReceiptIndex(resumed ? saved : null, cache);
  const reject = (reason) => {
    problem ||= reason;
  };
  function observe(row) {
    const b = row.payload;
    if (row.type === "compacted" && validId(b?.compaction_response_id)) {
      sawMarker = true;
      chars += b.compaction_response_id.length;
      if (!problem) history.absent("m", b.compaction_response_id);
      if (marks.has(b.compaction_response_id)) return reject("marker");
      if (chars > MAX_ID_CHARS || nMarkers + marks.size >= MAX_MARKERS) return reject("markerBound");
      marks.add(b.compaction_response_id);
    }
    if (problem) return;
    if (row.type === "session_meta") {
      const scope = receiptScope(fileId, row);
      if (owner || !scope) return reject("scope");
      owner = scope.id;
      if (scope.inherited) origin = { thread: null, paid: null };
    } else if (row.type === "token_usage_record") {
      const at = instant(row.timestamp);
      if (nResponses + seen.size >= MAX_RESPONSES) return reject("rowsBound");
      if (
        !owner ||
        b?.thread_id !== owner ||
        !validId(b.turn_id) ||
        !validId(b.response_id) ||
        !Number.isFinite(at) ||
        at < time ||
        seen.has(b.response_id) ||
        marks.has(b.response_id)
      )
        return reject("identity");
      history.absent("r", b.response_id);
      if (nMarkers) history.absent("m", b.response_id);
      if (!turns.has(b.turn_id)) history.absent("t", b.turn_id);
      chars += b.response_id.length + b.turn_id.length;
      if (chars > MAX_ID_CHARS) return reject("textBound");
      if (prospective) {
        // Do not charge an unpaired review or background response. It still
        // competes with every later receipt when checking for double booking.
        if (prospective.marked || !baseline) return reject("unpaired");
        if (missing.length >= MAX_PENDING) return reject("missingBound");
        minTotal = Math.min(minTotal, prospective.v[0]);
        missing.push(prospective);
        prospective = null;
      }
      time = at;
      const v = vector(b.usage);
      // A zero response has an identity, but creates no charge or claim.
      // Still authenticate both counters and remember its ID across resumes.
      const empty = v[0] === 0 && equal(v, zero());
      if (!empty && !valid(v)) return reject("usage");
      const turn = plus(turns.get(b.turn_id) || zero(), v);
      thread = plus(thread, v);
      const water = vector(b.thread_token_usage);
      if (origin && !origin.thread) {
        origin.thread = offsetOf(water, thread);
        if (!origin.thread || !origin.thread[0]) return reject("origin");
      }
      if (
        !thread.every(amount) ||
        !turn.every(amount) ||
        !atOffset(water, thread, origin?.thread) ||
        !counter(vector(b.turn_token_usage), turn)
      )
        return reject("watermark");
      seen.add(b.response_id);
      if (active[0] !== b.turn_id) {
        const index = active.indexOf(b.turn_id);
        if (index >= 0) active.splice(index, 1);
        active.unshift(b.turn_id);
        if (active.length > 8) active.pop();
      }
      turns.set(b.turn_id, turn);
      if (empty) return;
      prospective = { id: b.response_id, at, v, model: validId(b.model) ? b.model : "unknown", marked: false };
    } else if (row.type === "compacted") {
      if (prospective && prospective.id === b?.compaction_response_id) {
        const at = instant(row.timestamp);
        if (!Number.isFinite(at) || at < prospective.at) return reject("clock");
        prospective.marked = true;
        prospective.markAt = at;
      } else if (prospective) reject("unbound");
    } else if (row.type === "event_msg" && b?.type === "thread_rolled_back") reject("rollback");
  }
  function post(row, facts) {
    if (problem) return;
    const info = row.payload.info;
    const u = facts.increment,
      write = facts.cacheWrite;
    const v = [u.total, u.input, u.cached, u.output, u.reasoning, write.known ? write.tokens : null];
    if (!info && !v[0]) return;
    const water = vector(info?.total_token_usage);
    if (!v[0]) {
      if (!v.slice(0, 5).every((n) => n === 0)) return reject("zero");
      if (!info?.total_token_usage && !info?.last_token_usage) return;
      if ((origin && !origin.paid) || !atOffset(water, paid, origin?.paid)) return reject("flat");
      if (prospective?.marked) {
        const last = vector(info?.last_token_usage),
          at = instant(row.timestamp);
        if (
          !baseline ||
          !Number.isFinite(at) ||
          at < prospective.markAt ||
          !amount(last[0]) ||
          !last[0] ||
          !last.slice(1, 5).every((x) => x === 0) ||
          (last[5] ?? 0) !== 0
        )
          return reject("context");
        if (missing.length >= MAX_PENDING) return reject("missingBound");
        minTotal = Math.min(minTotal, prospective.v[0]);
        missing.push(prospective);
        prospective = null;
      }
      return;
    }
    const at = instant(row.timestamp);
    if (
      !prospective ||
      !Number.isFinite(at) ||
      at < prospective.at ||
      !valid(v) ||
      facts.detailMask !== 15 ||
      !equal(v, prospective.v)
    )
      return reject("posted");
    paid = plus(paid, v);
    if (origin && !origin.paid) {
      if (!equal(vector(info?.last_token_usage), v)) return reject("origin");
      origin.paid = offsetOf(water, paid);
      if (!origin.paid || !offsetOf(origin.thread, origin.paid)) return reject("origin");
    }
    if (!atOffset(water, paid, origin?.paid)) return reject("counter");
    // An admissible subset cannot exceed the target on ANY component.
    // Search on residuals to prune impossible sets before branching.
    function alternate(from, residual) {
      if (residual[0] < minTotal) return false;
      for (let j = from; j < missing.length; j++) {
        if (--budget < 0) return true;
        const x = missing[j].v;
        if (x.some((n, k) => n > residual[k])) continue;
        if (equal(x, residual)) return true;
        if (
          x[0] < residual[0] &&
          alternate(
            j + 1,
            residual.map((n, k) => n - x[k]),
          )
        )
          return true;
      }
      return false;
    }
    if (alternate(0, v)) return reject(budget < 0 ? "searchBound" : "ambiguous");
    prospective = null;
    baseline = true;
  }
  function finish(onDecision, onCapacity = undefined) {
    // An unsettled tail cannot be emitted. Keep it open for the next append.
    const pending = !problem && prospective && missing.length > 0;
    const settled = missing.reduce((sum, r) => plus(sum, r.v), paid);
    const reconstructed = prospective ? plus(settled, prospective.v) : settled;
    if (!equal(reconstructed, thread)) reject("unbalanced");
    // An append cannot retract prior events, for example after a late catch-up.
    // Discard the staged transaction and go through the original replacement path.
    // Exhausting local resources is not evidence against prior receipts.
    if (limits.has(problem) && (sawMarker || previous)) onCapacity?.(problem, previous);
    if (problem && previous) cannotResume();
    const admitted = problem ? [] : missing.filter((r) => r.marked);
    const accepted = previous + admitted.length;
    const deferred = missing.length - accepted;
    const reason = problem || (pending ? "pending" : prospective ? "tail" : deferred ? "isolated" : "aligned");
    if (sawMarker) onDecision?.({ reason, accepted, deferred: problem ? 0 : deferred });
    return admitted;
  }
  function snapshot() {
    // These failures depend on an already processed complete row. A longer
    // suffix cannot make that prefix valid. Changes of the prefix force replay.
    if (problem) return limits.has(problem) ? { blocked: true, limit: problem, sawMarker } : { blocked: true };
    const additions = missing.filter((r) => r.marked);
    return {
      ...history.seal(seen, marks, turns, previousTurns),
      responses: nResponses + seen.size,
      markers: nMarkers + marks.size,
      turnCount: (resumed ? saved.turnCount : 0) + turns.size - previousTurns.size,
      owner,
      ...(origin ? { origin } : {}),
      baseline,
      thread,
      paid,
      time: Number.isFinite(time) ? time : null,
      budget,
      chars,
      recent: active.map((id) => [id, turns.get(id)]),
      waiting: prospective,
      missing: missing.map((r) => r.v),
      accepted: previous + additions.length,
      lastCredit: additions.at(-1)?.at ?? (resumed ? saved.lastCredit : null) ?? null,
    };
  }
  // Legacy counters without response evidence keep the stricter LF-only
  // cursor contract. An attested prefix can carry one pending separator.
  const verifiedThread = () => Boolean(owner && baseline && !problem);
  return { observe, post, reject, finish, snapshot, verifiedThread, hasMarker: () => marks.size + nMarkers > 0 };
}

export function compactReceiptEvent(r, home, meta, channel, repository) {
  const [total, input, cached, output, reasoning, writes] = r.v;
  const homeId = home.homeId || home.id;
  const identity = JSON.stringify([homeId, meta.id, r.id]);
  return {
    timestampMs: r.at,
    sessionId: meta.id,
    homeId,
    homeLabel: home.homeLabel || home.label,
    channel,
    sourceKind: home.kind,
    project: meta.cwd,
    repositoryKey: repository.key,
    repositoryPath: repository.path,
    repositoryKind: repository.kind,
    model: r.model,
    usage: { total, input, cached, output, reasoning },
    quotaSource: "unknown",
    quotaSourceUntil: 0,
    detailMask: 15,
    reconciliationGap: 0,
    cacheWriteTokens: writes,
    cacheWriteKnown: true,
    ...requestInputFacts(true, input),
    serviceTier: "unknown",
    priceVersion: "",
    compactionReceipt: true,
    sourceEventId: "codex:compaction:" + createHash("sha256").update(identity).digest("hex"),
  };
}
