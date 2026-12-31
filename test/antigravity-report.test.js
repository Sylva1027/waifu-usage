import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as base from "../src/usage-sources.js";
import * as waifu from "../src/usage-core.js";
import * as baseSummary from "../src/usage-summary.js";
import {
  conversationFixture,
  createAntigravityHome,
  fixtureId,
  fixtureTime,
  privateMarker,
  usageA,
  writeAntigravityConversation,
  writeThirdPeerFixture,
} from "../test-support/antigravity-usage-fixture.mjs";
import { codexTokenLine } from "../test-support/codex-log-fixture.mjs";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "antigravity-report-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, home: createAntigravityHome(path.join(root, "agy")) };
}

test("explicit Antigravity home preserves generation and session facts across stream, report and compact index", async (t) => {
  const { root, home } = await fixture(t);
  const { parent, child } = writeThirdPeerFixture(home);
  const { usageLogPath, ...typedHome } = home;
  const events = [];
  await base.streamUsageFileEvents(usageLogPath, typedHome, (event) => events.push(event));
  assert.equal(events.length, 105);

  const options = { homes: [typedHome], homeDir: root, env: {} };
  for (const api of [base, waifu]) {
    const report = await api.buildUsageReport(options);
    const index = await api.buildUsageIndex(options);
    for (const result of [report, index]) {
      assert.deepEqual(result.warnings, []);
      assert.deepEqual(result.rateLimitObservations, []);
      assert.equal(result.events.length, events.length);
      assert.ok(!JSON.stringify(result).includes(privateMarker));
    }
    assert.equal(index.sessionCount, 2);
    assert.equal(report.sessions.length, 2);
    for (const [id, count, tokens, channel, model] of [
      [parent, 28, 1485728, "Antigravity", "gemini-4-neon"],
      [child, 77, 5284665, "Antigravity Subagent", "gemini-4-hydrogen-tiered-high"],
    ]) {
      const sessionEvents = events.filter((event) => event.sessionId === id);
      assert.partialDeepStrictEqual(
        report.sessions.find((row) => row.id === id),
        {
          eventCount: count,
          total: { total: tokens },
          homeId: home.id,
          source: "antigravity",
          channel,
          model,
          firstAt: sessionEvents[0].timestamp,
          lastAt: sessionEvents.at(-1).timestamp,
        },
      );
    }
    for (const [i, event] of events.entries()) {
      const { sourceEventId, sessionId, model, channel, detailMask, cacheWriteKnown, requestInputTokens } = event;
      assert.partialDeepStrictEqual(report.events[i], {
        id: sourceEventId,
        sourceEventId,
        sourceKind: "antigravity",
        sessionId,
        model,
        channel,
        timestamp: event.timestamp,
        total: event.usage,
        detailMask,
        cacheWriteKnown,
        requestInputTokens,
        contextLevel: "known",
        serviceTier: "unknown",
      });
      const row = index.events[i];
      assert.partialDeepStrictEqual(row, {
        t: event.timestampMs,
        ...event.usage,
        detailMask,
        cacheWriteKnown,
        requestInputTokens,
      });
      assert.deepEqual(
        [row.h, row.s, row.c, row.m, row.contextLevel, row.serviceTier].map((k) => index.strings[k]),
        [home.id, sessionId, channel, model, "known", "unknown"],
      );
      assert.equal(index.homes.find((h) => h.id === index.strings[row.h]).kind, "antigravity");
      for (const projected of [event, report.events[i], row])
        assert.equal(Object.hasOwn(projected, "quotaSource"), false);
    }
  }
});

function tierLog(directory, id, tier, seconds) {
  const db = new DatabaseSync(path.join(directory, "logs_2.sqlite"));
  try {
    db.exec(
      "CREATE TABLE logs (id INTEGER PRIMARY KEY, ts INTEGER, ts_nanos INTEGER, thread_id TEXT, target TEXT, feedback_log_body TEXT)",
    );
    db.prepare("INSERT INTO logs VALUES (1, ?, 0, ?, 'codex_core::session::handlers', ?)").run(
      seconds,
      id,
      `Submission sub=Submission { id: "x", op: TurnInput { service_tier: Some(Some("${tier}")), collaboration_mode: None } }`,
    );
  } finally {
    db.close();
  }
}

test("same-session, same-time Codex tier and quota evidence stays with its home in both source and priced reports", async (t) => {
  const { root, home } = await fixture(t);
  const id = fixtureId(7);
  const model = "gpt-6-sol";
  const timestamp = new Date(fixtureTime).toISOString();
  const seconds = fixtureTime / 1000;
  writeAntigravityConversation(
    home,
    conversationFixture(id, [
      { model, usage: usageA },
      // Native generation with one input token, response tier "standard", linked to step 1.
      { usage: { input: 1 }, rawData: Buffer.from("\x0a\x0e\x22\x0c\x10\x01\x6a\x08standard\x10\x01", "latin1") },
    ]),
  );

  const codex = { id: "main", label: "Codex", kind: "main", path: path.join(root, ".codex") };
  const sessions = path.join(codex.path, "sessions");
  await mkdir(sessions, { recursive: true });
  const token = JSON.parse(codexTokenLine(timestamp, 70, 70));
  token.payload.rate_limits = {
    limit_id: "codex",
    primary: { window_minutes: 300, resets_at: seconds + 3600, used_percent: 42 },
  };
  const rows = [
    { type: "session_meta", timestamp, payload: { id, source: "cli", cwd: root } },
    { type: "turn_context", timestamp, payload: { model } },
    token,
  ];
  await writeFile(path.join(sessions, "rollout-shared.jsonl"), `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
  tierLog(codex.path, id, "priority", seconds - 1);
  tierLog(home.path, id, "default", seconds);

  const options = { homes: [codex, home], homeDir: root, env: {} };
  const filters = { preset: "quota_5h", now: new Date(fixtureTime + 60_000), calendarZone: "utc" };
  for (const [api, summary, codexTier] of [
    [base, baseSummary, "unknown"],
    [waifu, waifu, "priority"],
  ]) {
    const report = await api.buildUsageReport(options);
    const index = await api.buildUsageIndex(options);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(index.warnings, []);
    assert.equal(report.sessions.length, 2);
    assert.equal(index.sessionCount, 2);
    for (const facts of [
      report.events.map((e) => [e.homeId, e.sessionId, Date.parse(e.timestamp), e.serviceTier, e.quotaSource]),
      index.events.map((e) => [
        index.strings[e.h],
        index.strings[e.s],
        e.t,
        index.strings[e.serviceTier],
        e.quotaSource,
      ]),
    ]) {
      assert.deepEqual(
        facts.filter(([h]) => h === home.id),
        [
          [home.id, id, fixtureTime, "unknown", undefined],
          [home.id, id, fixtureTime + 1000, "standard", undefined],
        ],
      );
      assert.deepEqual(
        facts.filter(([h]) => h === codex.id),
        [[codex.id, id, fixtureTime, codexTier, "plan"]],
      );
    }
    for (const result of [summary.summarizeUsage(report, filters), summary.summarizeUsageIndex(index, filters)]) {
      assert.equal(result.eventCount, 1);
      assert.equal(result.totals.total, 70);
    }
  }
});
