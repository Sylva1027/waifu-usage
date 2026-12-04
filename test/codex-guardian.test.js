import assert from "node:assert/strict";
import test from "node:test";

import {
  codexGuardianBookedChild,
  codexGuardianChildSourceEventId,
  codexGuardianKey,
  codexGuardianParentEvent,
  parseCodexGuardianParent,
  parseCodexGuardianReviewer,
  parseCodexGuardianReviewTurn,
  reconcileCodexGuardianEvidence,
} from "../src/codex-guardian.js";
import { createCodexGuardianFixture } from "../test-support/codex-guardian-fixture.mjs";

const { nestedMirrored, classifierParentOnly } = createCodexGuardianFixture();
const [parentFile, childFile] = nestedMirrored.files;
const parentThreadId = parentFile.rows[0].payload.id;
const parentRow = parentFile.rows.at(-1);
const reviewer = parseCodexGuardianReviewer(childFile.rows[0]);
const reviewTurn = parseCodexGuardianReviewTurn(childFile.rows[1]);
const record = childFile.rows.find((row) => row.type === "token_usage_record").payload;
const response = { id: record.response_id, model: record.model, threadId: record.thread_id, turnId: record.turn_id };
const event = {
  homeId: childFile.home,
  sessionId: childFile.rows[0].payload.id,
  timestampMs: Date.parse(childFile.rows.at(-1).timestamp),
  model: record.model,
  usage: { total: 7, input: 7, output: 0, cached: 0, reasoning: 0 },
  detailMask: 15,
  cacheWriteTokens: 0,
  cacheWriteKnown: true,
};

test("Guardian accepts late parent usage with a direct turn and preserves its own event fields", () => {
  const [file] = classifierParentOnly.files;
  const row = file.rows.at(-1);
  const parent = parseCodexGuardianParent(row, file.home, file.rows[0].payload.id);
  assert.equal(parent.incompleteError, true);
  assert.equal(parent.model, "gpt-5.6-luna");
  assert.equal(parent.timestampMs, Date.parse(row.timestamp));
  assert.equal(parent.usage.total, 42);

  const source = {
    homeLabel: "Codex",
    channel: "CLI",
    sourceKind: "main",
    project: "/work",
    repositoryKey: "directory:/work",
    repositoryPath: "/work",
    repositoryKind: "directory",
  };
  const auxiliary = codexGuardianParentEvent(parent, source);
  assert.equal(auxiliary.sessionId, file.rows[0].payload.id);
  assert.equal(auxiliary.timestampMs, parent.timestampMs);
  assert.deepEqual(auxiliary.usage, parent.usage);
  assert.equal(auxiliary.quotaSource, "unknown");
  assert.equal(auxiliary.guardianAuxiliary, true);
  assert.match(auxiliary.sourceEventId, /^codex:guardian:[a-f0-9]{64}$/);
  assert.equal(codexGuardianParentEvent({ ...parent, timestampMs: 0 }, source).sourceEventId, auxiliary.sourceEventId);
  assert.notEqual(
    codexGuardianParentEvent({ ...parent, homeId: "secondary" }, source).sourceEventId,
    auxiliary.sourceEventId,
  );
});

test("Guardian requires current wire attribution and coherent response usage", () => {
  for (const override of [
    { guardian: null },
    { guardian: { ...parentRow.payload.guardian, model: " " } },
    { guardian: { ...parentRow.payload.guardian, parent_turn_id: "" } },
    { guardian: { ...parentRow.payload.guardian, incomplete_error: "false" } },
    { response_id: "" },
    { token_usage: null },
    { token_usage: { ...parentRow.payload.token_usage, input_tokens: "7" } },
    { token_usage: { ...parentRow.payload.token_usage, cached_input_tokens: 8 } },
    { token_usage: { ...parentRow.payload.token_usage, cache_write_input_tokens: -1 } },
    { token_usage: { ...parentRow.payload.token_usage, total_tokens: 0 } },
  ]) {
    assert.equal(
      parseCodexGuardianParent(
        { ...parentRow, payload: { ...parentRow.payload, ...override } },
        parentFile.home,
        parentThreadId,
      ),
      null,
    );
  }
  assert.equal(parseCodexGuardianParent({ ...parentRow, timestamp: "7" }, parentFile.home, parentThreadId), null);
  assert.equal(parseCodexGuardianParent(parentRow, parentFile.home, ""), null);

  const [meta, turn] = childFile.rows;
  assert.equal(parseCodexGuardianReviewer({ ...meta, payload: { ...meta.payload, thread_source: "subagent" } }), null);
  assert.equal(parseCodexGuardianReviewer({ ...meta, payload: { ...meta.payload, parent_thread_id: null } }), null);
  assert.equal(parseCodexGuardianReviewTurn({ ...turn, payload: { ...turn.payload, turn_id: "other-turn" } }), null);
  assert.equal(parseCodexGuardianReviewTurn({ ...turn, payload: { ...turn.payload, turn_attribution: null } }), null);
});

test("only a booked ordinary event with exact C1 response evidence can suppress the directly matching parent", () => {
  const parent = parseCodexGuardianParent(parentRow, parentFile.home, parentThreadId);
  const bookedChild = codexGuardianBookedChild(reviewer, reviewTurn, response, event, "ordinary-fact");
  assert.equal(bookedChild.parentThreadId, parentThreadId);
  assert.equal(bookedChild.parentTurnId, parentRow.payload.guardian.parent_turn_id);
  assert.notEqual(bookedChild.parentTurnId, record.root_turn_id);
  assert.equal(codexGuardianKey(bookedChild), codexGuardianKey(parent));
  assert.match(codexGuardianChildSourceEventId(event.homeId, response), /^codex:guardian-child:[a-f0-9]{64}$/);
  assert.notEqual(
    codexGuardianChildSourceEventId("other-home", response),
    codexGuardianChildSourceEventId(event.homeId, response),
  );
  assert.equal(codexGuardianBookedChild(reviewer, reviewTurn, response, null, "ordinary-fact"), null);
  assert.equal(
    codexGuardianBookedChild(reviewer, reviewTurn, response, { ...event, detailMask: 7 }, "ordinary-fact"),
    null,
  );
  assert.equal(
    codexGuardianBookedChild(reviewer, reviewTurn, { ...response, model: "other" }, event, "ordinary-fact"),
    null,
  );
  assert.equal(
    codexGuardianBookedChild(reviewer, reviewTurn, { ...response, turnId: "other" }, event, "ordinary-fact"),
    null,
  );
  assert.equal(
    codexGuardianBookedChild(reviewer, reviewTurn, response, { ...event, sessionId: parentThreadId }, "ordinary-fact"),
    null,
  );

  for (const override of [
    { homeId: "other-home" },
    { parentThreadId: "other-thread" },
    { parentTurnId: record.root_turn_id },
    { responseId: "other-response" },
    { model: "other-model" },
    { usage: { ...event.usage, cached: 1 } },
    { cacheWriteTokens: 1 },
    { cacheWriteTokens: null },
  ]) {
    assert.equal(reconcileCodexGuardianEvidence([parent], [{ ...bookedChild, ...override }])[0].child, null);
  }
  assert.equal(reconcileCodexGuardianEvidence([parent], [])[0].child, null);
  assert.equal(reconcileCodexGuardianEvidence([parent], [bookedChild])[0].child, bookedChild);
  assert.equal(
    reconcileCodexGuardianEvidence(
      [{ ...parent, cacheWriteTokens: null }],
      [{ ...bookedChild, cacheWriteTokens: null }],
    )[0].child,
    null,
  );
});

test("identical replays collapse and contradictory parents or booked facts block suppression", () => {
  const parent = parseCodexGuardianParent(parentRow, parentFile.home, parentThreadId);
  const child = codexGuardianBookedChild(reviewer, reviewTurn, response, event, "ordinary-fact");
  const [replay] = reconcileCodexGuardianEvidence([parent, structuredClone(parent)], [child, structuredClone(child)]);
  assert.equal(replay.conflict, false);
  assert.deepEqual(replay.parent, parent);
  assert.deepEqual(replay.child, child);

  const otherParent = { ...parent, model: "contradictory-model", timestampMs: parent.timestampMs + 1 };
  const [conflict] = reconcileCodexGuardianEvidence([otherParent, parent], [child]);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.parent, parent);
  assert.equal(conflict.child, null);
  assert.deepEqual(reconcileCodexGuardianEvidence([parent, otherParent], [child]), [conflict]);

  const [ambiguousChild] = reconcileCodexGuardianEvidence([parent], [child, { ...child, factId: "different-fact" }]);
  assert.equal(ambiguousChild.conflict, true);
  assert.equal(ambiguousChild.child, null);
});
