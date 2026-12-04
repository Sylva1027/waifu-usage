import { createHash } from "node:crypto";

import { USAGE_DETAIL_MASK, USAGE_FIELDS, validateUsageDetails } from "../public/usage-fields.js";
import { requestInputFacts } from "./usage-event-inputs.js";

const WIRE_USAGE_FIELDS = [
  "total_tokens",
  "input_tokens",
  "cached_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
];
const WIRE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** @typedef {import("./usage-types.js").UsageTotals} Usage */
/** @typedef {{homeId: string, parentThreadId: string, parentTurnId: string, responseId: string}} GuardianIdentity */
/** @typedef {GuardianIdentity & {model: string, usage: Usage, cacheWriteTokens: number | null, timestampMs: number}} GuardianEvidence */
/** @typedef {GuardianEvidence & {incompleteError: boolean}} GuardianParent */
/** @typedef {GuardianEvidence & {childThreadId: string, childTurnId: string, factId: string}} GuardianBookedChild */
/** @typedef {{threadId: string, parentThreadId: string}} GuardianReviewer */
/** @typedef {{turnId: string, parentTurnId: string}} GuardianReviewTurn */

function wireString(value) {
  return typeof value === "string" && value.length <= 1024 && value.trim().length > 0;
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** @param {Usage | null} usage */
function validUsage(usage) {
  return (
    usage &&
    USAGE_FIELDS.every((field) => tokenCount(usage[field])) &&
    usage.total > 0 &&
    validateUsageDetails(usage, USAGE_DETAIL_MASK.complete).reconciliationGap === 0
  );
}

/** @param {any} row @param {string} homeId @param {string} parentThreadId @returns {GuardianParent | null} */
export function parseCodexGuardianParent(row, homeId, parentThreadId) {
  const payload = row?.payload;
  if (row?.type !== "event_msg" || payload?.type !== "raw_response_completed") return null;
  const { guardian, response_id: responseId, token_usage: raw } = payload;
  const parentTurnId = guardian?.parent_turn_id;
  const model = guardian?.model;
  if (
    ![homeId, parentThreadId, parentTurnId, responseId, model].every(wireString) ||
    typeof guardian.incomplete_error !== "boolean" ||
    typeof row.timestamp !== "string" ||
    !WIRE_TIMESTAMP.test(row.timestamp)
  )
    return null;

  const timestampMs = Date.parse(row.timestamp);
  const usage = /** @type {Usage} */ (
    Object.fromEntries(USAGE_FIELDS.map((field, index) => [field, raw?.[WIRE_USAGE_FIELDS[index]]]))
  );
  const cacheWriteTokens = raw?.cache_write_input_tokens ?? null;
  if (
    !Number.isFinite(timestampMs) ||
    !validUsage(usage) ||
    (cacheWriteTokens !== null && !tokenCount(cacheWriteTokens))
  ) {
    return null;
  }

  return {
    homeId,
    parentThreadId,
    parentTurnId,
    responseId,
    model,
    timestampMs,
    usage,
    cacheWriteTokens,
    incompleteError: guardian.incomplete_error,
  };
}

/** @param {any} row @returns {GuardianReviewer | null} */
export function parseCodexGuardianReviewer(row) {
  if (row?.type !== "session_meta") return null;
  const meta = row.payload;
  if (meta?.thread_source !== "guardian_review" || meta.source?.subagent?.other !== "guardian") return null;
  const { id: threadId, parent_thread_id: parentThreadId } = meta;
  if (!wireString(threadId) || !wireString(parentThreadId) || threadId === parentThreadId) return null;
  return { threadId, parentThreadId };
}

/** @param {any} row @returns {GuardianReviewTurn | null} */
export function parseCodexGuardianReviewTurn(row) {
  const payload = row?.payload;
  if (row?.type !== "event_msg" || payload?.type !== "task_started") return null;
  const { turn_id: turnId, turn_attribution: attribution } = payload;
  const parentTurnId = attribution?.parent_turn_id;
  if (
    attribution?.turn_trigger !== "guardian_review" ||
    !wireString(turnId) ||
    attribution.turn_id !== turnId ||
    !wireString(parentTurnId)
  )
    return null;
  return { turnId, parentTurnId };
}

/**
 * The caller supplies the C1 response proof and a stable reference to its accepted ordinary fact.
 * @param {GuardianReviewer | null} reviewer
 * @param {GuardianReviewTurn | null} turn
 * @param {{id: string, model: string, threadId: string, turnId: string} | null} response
 * @param {{homeId: string, sessionId: string, timestampMs: number, model: string, usage: Usage,
 *   detailMask: number, cacheWriteKnown: boolean, cacheWriteTokens: number} | null} event
 * @param {string} factId
 * @returns {GuardianBookedChild | null}
 */
export function codexGuardianBookedChild(reviewer, turn, response, event, factId) {
  if (!reviewer || !turn || !response || !event || !wireString(factId)) return null;
  if (
    response.threadId !== reviewer.threadId ||
    event.sessionId !== reviewer.threadId ||
    response.turnId !== turn.turnId ||
    response.model !== event.model ||
    ![event.homeId, response.id, response.model].every(wireString) ||
    !Number.isSafeInteger(event.timestampMs) ||
    event.detailMask !== USAGE_DETAIL_MASK.complete ||
    !validUsage(event.usage)
  )
    return null;

  const cacheWriteTokens = event.cacheWriteKnown === true ? event.cacheWriteTokens : null;
  if (cacheWriteTokens !== null && !tokenCount(cacheWriteTokens)) return null;

  return {
    homeId: event.homeId,
    parentThreadId: reviewer.parentThreadId,
    parentTurnId: turn.parentTurnId,
    responseId: response.id,
    childThreadId: reviewer.threadId,
    childTurnId: turn.turnId,
    model: event.model,
    timestampMs: event.timestampMs,
    usage: { ...event.usage },
    cacheWriteTokens,
    factId,
  };
}

/** @param {GuardianIdentity} evidence */
export function codexGuardianKey({ homeId, parentThreadId, parentTurnId, responseId }) {
  return JSON.stringify([homeId, parentThreadId, parentTurnId, responseId]);
}

/** @param {string} homeId @param {{threadId: string, turnId: string, id: string}} response */
export function codexGuardianChildSourceEventId(homeId, response) {
  const key = JSON.stringify([homeId, response.threadId, response.turnId, response.id]);
  return `codex:guardian-child:${createHash("sha256").update(key).digest("hex")}`;
}

/** @param {GuardianIdentity} parent */
export function codexGuardianSourceEventId(parent) {
  return `codex:guardian:${createHash("sha256").update(codexGuardianKey(parent)).digest("hex")}`;
}

/**
 * @param {GuardianParent} parent
 * @param {{homeLabel: string, channel: string, sourceKind: string, project: string,
 *   repositoryKey: string, repositoryPath: string, repositoryKind: string}} source
 */
export function codexGuardianParentEvent(parent, source) {
  return {
    ...source,
    timestampMs: parent.timestampMs,
    sessionId: parent.parentThreadId,
    homeId: parent.homeId,
    model: parent.model,
    usage: { ...parent.usage },
    sourceEventId: codexGuardianSourceEventId(parent),
    guardianAuxiliary: true,
    quotaSource: "unknown",
    quotaSourceUntil: 0,
    detailMask: USAGE_DETAIL_MASK.complete,
    reconciliationGap: 0,
    cacheWriteTokens: parent.cacheWriteTokens ?? 0,
    cacheWriteKnown: parent.cacheWriteTokens !== null,
    ...requestInputFacts(true, parent.usage.input),
    serviceTier: "unknown",
    priceVersion: "",
  };
}
/** @param {GuardianEvidence} evidence */
function usageIdentity(evidence) {
  return [evidence.model, ...USAGE_FIELDS.map((field) => evidence.usage[field]), evidence.cacheWriteTokens];
}

/**
 * Collapse exact parent replays and select a child only for unambiguous, complete evidence.
 * @param {Iterable<GuardianParent>} parents
 * @param {Iterable<GuardianBookedChild>} bookedChildren
 */
export function reconcileCodexGuardianEvidence(parents, bookedChildren) {
  /** @type {Map<string, {parent: GuardianParent, signature: string, conflictingParents: boolean,
   *   children: Map<string, GuardianBookedChild>}>} */
  const groups = new Map();
  for (const parent of parents) {
    const key = codexGuardianKey(parent);
    const signature = JSON.stringify([parent.timestampMs, parent.incompleteError, ...usageIdentity(parent)]);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { parent, signature, conflictingParents: false, children: new Map() });
    } else if (signature !== group.signature) {
      group.conflictingParents = true;
      if (
        parent.timestampMs < group.parent.timestampMs ||
        (parent.timestampMs === group.parent.timestampMs && signature < group.signature)
      ) {
        group.parent = parent;
        group.signature = signature;
      }
    }
  }

  for (const child of bookedChildren) {
    const group = groups.get(codexGuardianKey(child));
    if (!group) continue;
    const signature = JSON.stringify([
      child.factId,
      child.childThreadId,
      child.childTurnId,
      child.timestampMs,
      ...usageIdentity(child),
    ]);
    group.children.set(signature, child);
  }

  return Array.from(groups, ([key, { parent, conflictingParents, children }]) => {
    const candidate = children.size === 1 ? children.values().next().value : null;
    const consistent = candidate && JSON.stringify(usageIdentity(parent)) === JSON.stringify(usageIdentity(candidate));
    const conflict = conflictingParents || children.size > 1 || (!!candidate && !consistent);
    const child = !conflict && consistent && parent.cacheWriteTokens !== null ? candidate : null;
    return { key, parent, child, conflict };
  });
}
