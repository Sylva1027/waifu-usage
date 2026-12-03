// Reduced wire rows reconstructed from OpenAI Codex rust-v0.175.0-alpha.23
// (c335430de1a4281d3ea9bb73faaad7a16a45856e). The parent 7-token review and
// custom model follow core/tests/suite/auto_review.rs:489,630. Reviewer rows
// follow the same-response write path in core/src/session/mod.rs:6178 and
// the real trunk rollout in core/tests/suite/guardian_review.rs:1383.
// IDs, times, ordinary 100 + 40 and visibility variants are synthetic.
// Prompt/response bodies and unrelated fields are omitted.
const parentId = "11111111-1111-4111-8111-111111111111";
const reviewerId = "22222222-2222-4222-8222-222222222222";
const rootId = "33333333-3333-4333-8333-333333333333";
const rootTurn = "root-turn";
const nestedTurn = "nested-parent-turn";
const parentModel = "remote-auto-review-parent";
const reviewModel = "remote-auto-review-reviewer";
const parentTime = "2026-12-03T23:59:59.900Z";
const childTime = "2026-12-04T00:00:00.100Z";

function usage(input, output = 0) {
  return {
    input_tokens: input,
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    output_tokens: output,
    reasoning_output_tokens: 0,
    total_tokens: input + output,
  };
}

function row(timestamp, type, payload) {
  return { timestamp, type, payload };
}

function event(timestamp, type, fields) {
  return row(timestamp, "event_msg", { type, ...fields });
}

function usageRecord(timestamp, threadId, turnId, sessionId, model, responseId, last, turn, thread) {
  return row(timestamp, "token_usage_record", {
    thread_id: threadId, turn_id: turnId, session_id: sessionId, root_turn_id: rootTurn,
    response_id: responseId, model, usage: usage(last),
    turn_token_usage: usage(turn), thread_token_usage: usage(thread),
  });
}

function count(timestamp, last, total) {
  return event(timestamp, "token_count", {
    info: { total_token_usage: usage(total), last_token_usage: usage(last), model_context_window: null },
    rate_limits: null,
  });
}

function guardian(timestamp, turnId, responseId, model, tokenUsage, incompleteError = false) {
  return event(timestamp, "raw_response_completed", {
    response_id: responseId,
    guardian: { parent_turn_id: turnId, model, incomplete_error: incompleteError },
    token_usage: tokenUsage,
    usage_metadata: null,
  });
}

function file(id, sessionId, start, meta, items) {
  const rows = [
    row(start, "session_meta", {
      session_id: sessionId, id, timestamp: start, cwd: "C:/fixture/guardian",
      originator: "codex_cli_rs", cli_version: "0.175.0-alpha.23",
      model_provider: "openai", history_mode: "paginated", ...meta,
    }),
    ...items,
  ].map((item, ordinal) => ({ ...item, ordinal }));
  const fileTime = start.slice(0, 19).replaceAll(":", "-");
  return { home: "primary", name: ["rollout", fileTime, id].join("-") + ".jsonl", rows };
}

function reviewerTurn(turnId, parentTurnId, responseId, start, completed, cumulative, sessionId = parentId) {
  return [
    event(start, "task_started", {
      turn_id: turnId, root_turn_id: rootTurn, model_context_window: null,
      collaboration_mode_kind: "default",
      turn_attribution: {
        turn_id: turnId, parent_turn_id: parentTurnId, root_turn_id: rootTurn,
        turn_trigger: "guardian_review", initiating_agent_path: null,
      },
    }),
    row(start, "turn_context", { turn_id: turnId, root_turn_id: rootTurn, model: reviewModel }),
    usageRecord(completed, reviewerId, turnId, sessionId, reviewModel, responseId, 7, 7, cumulative),
    count(completed, 7, cumulative),
  ];
}

function parentFile(guardianRows, nested = false) {
  const start = "2026-12-03T23:59:56.000Z";
  const first = "2026-12-03T23:59:57.000Z";
  const second = "2026-12-03T23:59:58.000Z";
  const sessionId = nested ? rootId : parentId;
  const turnId = nested ? nestedTurn : rootTurn;
  const meta = nested
    ? { source: { subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1 } } },
        parent_thread_id: rootId, thread_source: "subagent" }
    : { source: "cli", thread_source: "user" };
  return file(parentId, sessionId, start, meta, [
    row(start, "turn_context", { turn_id: turnId, root_turn_id: rootTurn, model: parentModel }),
    usageRecord(first, parentId, turnId, sessionId, parentModel, "resp-parent-1", 100, 100, 100),
    count(first, 100, 100),
    usageRecord(second, parentId, turnId, sessionId, parentModel, "resp-parent-2", 40, 140, 140),
    count(second, 40, 140),
    ...guardianRows,
  ]);
}

function reviewerFile(turns, sessionId = parentId) {
  return file(reviewerId, sessionId, turns[0].timestamp, {
    parent_thread_id: parentId,
    source: { subagent: { other: "guardian" } },
    thread_source: "guardian_review",
  }, turns);
}

function expected(total, ...reviews) {
  return { total, eventCount: 2 + reviews.length, reviews };
}

// Each scenario contains two ordinary parent facts. Expected review facts are literal
// oracles: [home, original thread ID, retained row timestamp, model, total tokens].
export function createCodexGuardianFixture() {
  const review = guardian(parentTime, rootTurn, "resp-guardian", reviewModel, usage(7));
  const primary = parentFile([review]);
  const reviewed = reviewerTurn("review-turn", rootTurn, "resp-guardian", parentTime, childTime, 7);
  const reviewer = reviewerFile(reviewed);
  const parentFact = ["primary", parentId, parentTime, reviewModel, 7];
  const reviewerFact = ["primary", reviewerId, childTime, reviewModel, 7];
  const nestedParent = parentFile([
    guardian(parentTime, nestedTurn, "resp-guardian", reviewModel, usage(7)),
  ], true);
  const nestedReviewer = reviewerFile(
    reviewerTurn("review-turn", nestedTurn, "resp-guardian", parentTime, childTime, 7, rootId), rootId,
  );
  const otherTurn = reviewerFile(
    reviewerTurn("review-turn", "other-nested-turn", "resp-guardian", parentTime, childTime, 7, rootId), rootId,
  );
  const next = "2026-12-04T00:00:01.100Z";
  const secondReview = guardian(next, rootTurn, "resp-guardian-2", reviewModel, usage(7));
  return {
    parentOnly: { files: [primary], expected: expected(147, parentFact) },
    reviewerOnly: { files: [parentFile([]), reviewer], expected: expected(147, reviewerFact) },
    mirrored: { files: [primary, reviewer], expected: expected(147, reviewerFact) },
    reviewerRecordWithoutCount: {
      files: [primary, { ...reviewer, rows: reviewer.rows.slice(0, -1) }],
      expected: expected(147, parentFact),
    },
    exactParentReplay: {
      files: [{ ...primary, rows: [...primary.rows, primary.rows.at(-1)] }],
      expected: expected(147, parentFact),
    },
    twoReviews: {
      files: [parentFile([review, secondReview]), reviewerFile([
        ...reviewed, ...reviewerTurn("review-turn-2", rootTurn, "resp-guardian-2", next, next, 14),
      ])],
      expected: expected(154, reviewerFact, ["primary", reviewerId, next, reviewModel, 7]),
    },
    nestedMirrored: { files: [nestedParent, nestedReviewer], expected: expected(147, reviewerFact) },
    sameIdDifferentParentTurn: {
      files: [nestedParent, otherTurn],
      expected: expected(154, parentFact, reviewerFact),
    },
    sameIdDifferentHome: {
      files: [primary, { ...reviewer, home: "secondary" }],
      expected: expected(154, parentFact, ["secondary", reviewerId, childTime, reviewModel, 7]),
    },
    // The upstream background-compaction test records usage despite an unusable summary.
    incompleteBackgroundCompact: {
      files: [parentFile([guardian(parentTime, rootTurn, "compact", "background-reviewer", usage(30, 12), true)])],
      expected: expected(182, ["primary", parentId, parentTime, "background-reviewer", 42]),
    },
    // ext/guardian-v2/src/async_scorer/pending_score_tests.rs:130 exercises a late write.
    classifierParentOnly: {
      files: [parentFile([guardian(parentTime, rootTurn, "interrupted", "gpt-5.6-luna", usage(42), true)])],
      expected: expected(182, ["primary", parentId, parentTime, "gpt-5.6-luna", 42]),
    },
    // Negative variant. The pinned Guardian writer normally skips a no-usage response.
    missingUsage: {
      files: [parentFile([guardian(parentTime, rootTurn, "resp-no-usage", reviewModel, null)])],
      expected: expected(140),
    },
  };
}
