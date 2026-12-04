import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  observeAntigravityHome,
  prepareAntigravityHomeSnapshot,
  streamAntigravityHomeEvents,
} from "../src/antigravity-usage.js";
import { UsageSourceRows } from "../src/usage-source-rows.js";
import {
  conversationFixture,
  createAntigravityHome,
  fixtureId,
  fixtureTime,
  privateMarker,
  usageA,
  usageB,
  usageC,
  writeAntigravityCompactionFixture,
  writeAntigravityConversation,
  writeR2Fixture,
  writeThirdPeerFixture,
} from "../test-support/antigravity-usage-fixture.mjs";

async function home(t, id) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "antigravity-home-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return createAntigravityHome(dir, id);
}

const repositoryResolver = async (cwd) =>
  cwd
    ? { key: `directory:${cwd}`, kind: "directory", path: cwd }
    : { key: "unknown:cwd", kind: "unknown", path: "Unknown cwd" };

async function read(source, options = {}) {
  const events = [];
  await streamAntigravityHomeEvents(source.usageLogPath, source, (e) => events.push(e), {
    repositoryResolver,
    ...options,
  });
  return events;
}

async function prepare(t, source, options = {}) {
  const snapshot = await prepareAntigravityHomeSnapshot(source.usageLogPath, source, {
    repositoryResolver,
    ...options,
  });
  t.after(() => snapshot.release());
  return snapshot;
}

const liveChange = { code: "LIVE_SOURCE_CHANGED", retryable: true };

async function rejectsWithoutEvents(source, options = {}) {
  const seen = [];
  await assert.rejects(
    streamAntigravityHomeEvents(source.usageLogPath, source, (e) => seen.push(e), {
      repositoryResolver,
      ...options,
    }),
  );
  assert.deepEqual(seen, [], "a failed home read must emit no partial usage");
}

const sum = (events) => events.reduce((n, e) => n + e.usage.total, 0);

test("R2 counts eleven original generations across seven retry scenarios", async (t) => {
  const source = await home(t);
  const sessions = writeR2Fixture(source);
  const events = await read(source);
  // Independently normalized native input + read, output, and request context from §1.6.
  const a = [113, 13, 7, 120, 113];
  const b = [223, 23, 11, 234, 223];
  const expected = {
    recover: [a],
    exhaust: [],
    midstream: [a, b],
    usageOnly: [a, b],
    mixed: [a, b],
    midstreamExhaust: [a, a, a],
    latestSnapshot: [[45, 5, 3, 48, 45]],
  };
  for (const [name, rows] of Object.entries(expected)) {
    const actual = events.filter((e) => e.sessionId === sessions[name]).sort((x, y) => x.timestampMs - y.timestampMs);
    assert.deepEqual(
      actual.map(({ usage: u, requestInputTokens }) => [u.input, u.cached, u.output, u.total, requestInputTokens]),
      rows,
      name,
    );
  }
  assert.equal(events.length, 11);
  assert.equal(new Set(events.map((e) => e.sourceEventId)).size, 11);
  assert.equal(sum(events), 1590);
  const unknown = events.find((e) => e.sessionId === sessions.usageOnly && e.usage.total === 120);
  assert.equal(unknown.model, "Unknown model");
  assert.equal(unknown.timestamp, "2026-11-14T21:20:49.660Z");
  for (const e of events) {
    assert.match(e.sourceEventId, /^antigravity:gen:v1:.+/);
    assert.equal(e.eventId, e.sourceEventId);
    assert.equal(e.timestamp, new Date(e.timestampMs).toISOString());
    assert.equal(e.sourceKind, "antigravity");
    assert.equal(e.source, "antigravity");
    assert.equal(e.sourcePath, source.usageLogPath);
    assert.equal(e.homeId, source.id);
    assert.equal(e.homePath, source.path);
    assert.equal(e.homeLabel, source.label);
    assert.equal(e.channel, "Antigravity");
    assert.equal(e.model, e === unknown ? "Unknown model" : "p0-synthetic-model");
    assert.equal(e.serviceTier, "unknown");
    assert.equal(e.contextLevel, "known");
    assert.equal(e.detailMask, 7);
    assert.equal(e.usage.reasoning, 0);
    assert.equal(e.cacheWriteKnown, false);
    assert.equal(e.cacheWriteTokens, 0);
  }
  assert.deepEqual(await read(source, { maxBytes: 0 }), events);
  assert.ok(!JSON.stringify(events).includes(privateMarker));
});

test("third Desktop return keeps the natural EOF in its child and charges the successful attempt once", async (t) => {
  const source = await home(t);
  const { parent, child } = writeThirdPeerFixture(source);
  const events = await read(source);
  const parents = events.filter((e) => e.sessionId === parent);
  const children = events.filter((e) => e.sessionId === child);
  assert.deepEqual([parents.length, sum(parents)], [28, 1485728]);
  assert.deepEqual([children.length, sum(children)], [77, 5284665]);
  assert.equal(new Set(events.map((e) => e.sourceEventId)).size, 105);
  assert.equal(sum(events), 6770393);
  assert.ok(parents.every((e) => e.channel === "Antigravity" && e.model === "gemini-4-neon"));
  assert.ok(children.every((e) => e.channel === "Antigravity Subagent" && e.model === "gemini-4-hydrogen-tiered-high"));
  const retry = children.filter((e) => e.timestampMs === 1796098353099);
  assert.equal(retry.length, 1, "C3 generation 74, usage step 161");
  assert.deepEqual(retry[0].usage, { input: 125927, cached: 119373, output: 1093, reasoning: 272, total: 127020 });
  assert.equal(retry[0].requestInputTokens, 125927);
  assert.equal(retry[0].detailMask, 15);
  assert.equal(retry[0].cacheWriteKnown, false);
  assert.ok(!JSON.stringify(events).includes(privateMarker));
});

test("model selection, cache and reasoning preserve missing fields and encoded zeros", async (t) => {
  const source = await home(t);
  const carbon = "gemini-4-carbon";
  const conv = conversationFixture(fixtureId(1), [
    {
      model: carbon,
      modelEnum: 1438,
      display: "Gemini 4 Carbon (Low)",
      usage: { input: 40, output: 10, response: 10, provider: 24 },
    },
    {
      model: carbon,
      modelEnum: 1427,
      display: "Gemini 4 Carbon (High)",
      usage: { input: 13996, output: 370, thinking: 296, response: 74, provider: 24 },
    },
    {
      model: null,
      fullModel: "model-full-id",
      usage: { input: 40, read: 0, output: 10, response: 10, thinking: 0, write: 0 },
    },
    {
      usage: { input: 13621, output: 301, thinking: 161, response: 140, provider: 24 },
      error: "cancelled",
      attempts: [
        {
          usage: { input: 13621, output: 301, thinking: 161, response: 140, provider: 24 },
          reason: 3,
          error: "cancelled",
        },
      ],
    },
    {
      usage: {},
      model: null,
      display: "Gemini 4 Carbon (High)",
      linkedTypes: [],
      error: "404",
      attempts: [{ usage: {}, error: "404", reason: 3 }],
    },
    { model: null, modelEnum: 707070, display: "Gemini 4 Carbon (High)", usage: { output: 3 } },
  ]);
  conv.steps[0].requestedModel = 1530;
  writeAntigravityConversation(source, conv);
  const events = (await read(source)).sort((a, b) => a.timestampMs - b.timestampMs);
  assert.deepEqual(
    events.map((e) => [e.model, e.detailMask, e.cacheWriteKnown, e.cacheWriteTokens]),
    [
      [carbon, 7, false, 0],
      [carbon, 15, false, 0],
      ["model-full-id", 47, true, 0],
      ["p0-synthetic-model", 15, false, 0],
      ["Unknown model", 4, false, 0],
    ],
  );
  assert.deepEqual(
    events.map((e) => [e.usage.reasoning, e.usage.output, e.usage.total]),
    [
      [0, 10, 50],
      [296, 370, 14366],
      [0, 10, 50],
      [161, 301, 13922],
      [0, 3, 3],
    ],
  );
  assert.equal(events[4].contextLevel, "unknown");
  assert.equal(events[4].requestInputTokens, 0);
  assert.ok(events.every((e) => e.serviceTier === "unknown"));
});

test("same display name preserves the two actual Hydrogen IDs; a stale summary can precede a model switch", async (t) => {
  const source = await home(t);
  const display = "Gemini 4 Hydrogen (High)";
  const hydrogen = {
    display,
    model: "gemini-4-hydrogen",
    usage: { input: 15630, output: 186, thinking: 83, response: 103, provider: 24 },
  };
  const id = fixtureId(22);
  const conv = conversationFixture(id, [14, hydrogen]);
  writeAntigravityConversation(source, conv);
  const [original] = await read(source);
  const revised = conversationFixture(id, [
    14,
    hydrogen,
    {
      model: "claude-opus-4-6-thinking",
      usage: { input: 72372, read: 7409, output: 2367, response: 2367 },
    },
    { ...hydrogen, model: "gemini-4-hydrogen-tiered-high" },
  ]);
  revised.summary = { stepCount: 2 };
  writeAntigravityConversation(source, revised);
  const after = (await read(source)).sort((a, b) => a.timestampMs - b.timestampMs);
  assert.deepEqual(after[0], original);
  assert.deepEqual(
    after.map((e) => e.model),
    ["gemini-4-hydrogen", "claude-opus-4-6-thinking", "gemini-4-hydrogen-tiered-high"],
  );
  assert.deepEqual(
    after.map((e) => e.usage.total),
    [15816, 82148, 15816],
  );
  assert.equal(after[1].detailMask, 7);
});

function forkOf(conv, id) {
  const fork = structuredClone(conv);
  fork.id = id;
  fork.trajectory = fixtureId(999);
  fork.references = [{ id: conv.id, trajectory: conv.trajectory, step: conv.steps.length - 1 }];
  return fork;
}

function identities(events) {
  return Object.fromEntries(events.map((e) => [e.usage.total, e.sourceEventId]));
}

test("prepared compaction and undo preserve each original fact at the same active path", async (t) => {
  const source = await home(t);
  const fixture = writeAntigravityCompactionFixture(source);
  const before = await prepare(t, source, { maxBytes: 0 });
  const facts = [...before.events()];
  const originalId = (index) => {
    const identity = [source.id, fixture.id, `22222222${fixture.id.slice(8)}`, index];
    return `antigravity:gen:v1:${createHash("sha256").update(JSON.stringify(identity)).digest("hex")}`;
  };
  assert.deepEqual(
    facts.map((e) => [e.sourceEventId, e.timestampMs, e.model, e.usage, e.detailMask]),
    [
      [
        originalId(0),
        fixtureTime + 1000,
        "fixture-model-a",
        { input: 113, cached: 13, output: 7, reasoning: 0, total: 120 },
        7,
      ],
      [
        originalId(1),
        fixtureTime + 3000,
        "fixture-model-b",
        { input: 223, cached: 23, output: 11, reasoning: 3, total: 234 },
        15,
      ],
      [
        originalId(2),
        fixtureTime + 5000,
        "fixture-model-c",
        { input: 45, cached: 5, output: 3, reasoning: 0, total: 48 },
        39,
      ],
    ],
  );
  assert.deepEqual([before.eventCount, sum(facts)], [3, 402]);
  assert.deepEqual(
    facts.map((e) => e.cacheWriteKnown),
    [false, false, true],
  );
  const oldStat = await stat(fixture.filePath);
  fixture.compact();
  const newStat = await stat(fixture.filePath);
  assert.ok(newStat.size < oldStat.size);
  assert.equal(newStat.mtimeMs, oldStat.mtimeMs);
  await writeFile(path.join(path.dirname(fixture.backupPath), `${fixtureId(204)}.db`), "ignored backup");
  await writeFile(`${fixture.filePath}.bak`, "ignored side copy");
  const nested = path.join(path.dirname(fixture.filePath), "nested");
  await mkdir(nested);
  await writeFile(path.join(nested, `${fixtureId(205)}.db`), "ignored nested copy");
  await assert.rejects(before.validate(), liveChange);
  const compacted = await prepare(t, source);
  assert.notEqual(compacted.observation, before.observation);
  assert.equal(compacted.observation, (await observeAntigravityHome(source.usageLogPath)).observation);
  assert.equal(compacted.digest, before.digest);
  assert.equal(compacted.conversationCount, 1);
  assert.deepEqual(
    [...compacted.holdings()],
    facts.map(({ sourceEventId }) => ({ id: fixture.id, sourceEventId })),
  );
  assert.deepEqual([...compacted.events()], facts);

  fixture.append();
  await assert.rejects(compacted.validate(), liveChange);
  const appended = await prepare(t, source);
  const later = [...appended.events()];
  assert.deepEqual([later.length, sum(later), later.at(-1).sourceEventId], [4, 479, originalId(3)]);
  assert.deepEqual(later.slice(0, -1), facts);
  assert.notEqual(appended.digest, before.digest);

  fixture.undo();
  await assert.rejects(appended.validate(), liveChange);
  const restored = await prepare(t, source);
  assert.deepEqual([...restored.events()], facts);
  assert.equal(restored.digest, before.digest);
  await rm(path.dirname(fixture.backupPath), { recursive: true });
  await restored.validate();
});

test("prepared holders distinguish fork copies, readable empties, pending ledgers and missing files", async (t) => {
  const source = await home(t);
  const original = conversationFixture(fixtureId(211), [{ usage: usageA }]);
  const copy = forkOf(original, fixtureId(212));
  const empty = conversationFixture(fixtureId(213), []);
  empty.references = [{ id: empty.id, trajectory: fixtureId(215), step: -1 }];
  const pending = conversationFixture(fixtureId(214), [14, 15]);
  pending.steps[1].status = 1;
  for (const conv of [copy, pending, empty]) writeAntigravityConversation(source, conv);
  const originalPath = writeAntigravityConversation(source, original);
  const initial = await prepare(t, source, { maxBytes: 0 });
  const [event] = initial.events();
  const sourceEventId = event.sourceEventId;
  assert.equal(event.sessionId, original.id);
  assert.deepEqual(
    [...initial.holdings()],
    [original, copy].map(({ id }) => ({ id, sourceEventId })),
  );
  assert.deepEqual(
    [...initial.conversations()].map(({ id, pendingTail }) => [id, pendingTail]),
    [
      [original.id, false],
      [copy.id, false],
      [empty.id, false],
      [pending.id, true],
    ],
  );
  event.usage.total = 0;
  assert.equal([...initial.events()][0].usage.total, 120);

  await rm(originalPath);
  await assert.rejects(initial.validate(), liveChange);
  const missing = await prepare(t, source);
  assert.notEqual(missing.digest, initial.digest);
  assert.deepEqual([...missing.holdings()], [{ id: copy.id, sourceEventId }]);
  assert.deepEqual(
    [...missing.conversations()].map(({ id }) => id),
    [copy.id, empty.id, pending.id],
  );
  assert.equal([...missing.events()][0].sourceEventId, sourceEventId);
  initial.release();
  initial.release();
  assert.throws(() => [...initial.events()], /snapshot was released/);
  await assert.rejects(initial.validate(), /snapshot was released/);
});

test("same-size same-mtime replacement and nonempty ledger and summary WALs change the observation", async (t) => {
  const source = await home(t);
  const alternative = await home(t);
  const id = fixtureId(221);
  const active = writeAntigravityConversation(source, conversationFixture(id, [{ usage: usageA, model: "model-a" }]));
  const replacement = writeAntigravityConversation(
    alternative,
    conversationFixture(id, [{ usage: usageA, model: "model-b" }]),
  );
  const mtime = new Date(fixtureTime);
  await utimes(active, mtime, mtime);
  await utimes(replacement, mtime, mtime);
  const original = await prepare(t, source);
  const originalStat = await stat(active);
  await rename(replacement, active);
  const replacementStat = await stat(active);
  assert.deepEqual([replacementStat.size, replacementStat.mtimeMs], [originalStat.size, originalStat.mtimeMs]);
  await assert.rejects(original.validate(), liveChange);
  const revised = await prepare(t, source);
  assert.equal([...revised.events()][0].model, "model-b");
  assert.equal([...revised.events()][0].sourceEventId, [...original.events()][0].sourceEventId);

  const setup = new DatabaseSync(active);
  try {
    setup.exec("PRAGMA journal_mode=WAL");
  } finally {
    setup.close();
  }
  await assert.rejects(stat(`${active}-wal`), { code: "ENOENT" });
  const unwarmed = await observeAntigravityHome(source.usageLogPath);
  const warmed = await prepare(t, source);
  assert.equal((await stat(`${active}-wal`)).size, 0);
  assert.equal(warmed.observation, unwarmed.observation);
  await warmed.validate();

  for (const [dbPath, sql] of [
    [source.usageLogPath, `UPDATE conversation_summaries SET workspace_uris='["file:///C:/fixture/revised"]'`],
    [active, "DELETE FROM gen_metadata; DELETE FROM steps;"],
  ]) {
    const writer = new DatabaseSync(dbPath);
    try {
      writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA wal_checkpoint(TRUNCATE)");
      const before = await prepare(t, source);
      const main = await stat(dbPath);
      assert.equal((await stat(`${dbPath}-wal`)).size, 0);
      await before.validate();
      writer.exec(`BEGIN; ${sql}; COMMIT;`);
      assert.ok((await stat(`${dbPath}-wal`)).size > 0);
      const mainAfter = await stat(dbPath);
      assert.deepEqual([mainAfter.size, mainAfter.mtimeMs], [main.size, main.mtimeMs]);
      await assert.rejects(before.validate(), liveChange);
      const after = await prepare(t, source);
      assert.notEqual(after.digest, before.digest);
      if (dbPath === source.usageLogPath) {
        assert.match([...after.events()][0].repositoryPath, /fixture[\\/]revised$/);
      } else {
        assert.equal(after.eventCount, 0);
        assert.deepEqual(
          [...after.conversations()].map(({ pendingTail }) => pendingTail),
          [false],
        );
      }
      writer.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      await assert.rejects(after.validate(), liveChange);
      const checkpointed = await prepare(t, source);
      assert.equal(checkpointed.digest, after.digest);
      await checkpointed.validate();
    } finally {
      writer.close();
    }
  }
});

test("failed staging and failed consumers release decoded and spilled rows", async (t) => {
  const source = await home(t);
  const conversation = conversationFixture(fixtureId(231), [{ usage: usageA }]);
  writeAntigravityConversation(source, conversation);
  const stored = t.mock.method(UsageSourceRows.prototype, "set");
  async function assertReleased(work, error) {
    stored.mock.resetCalls();
    await assert.rejects(work, error);
    const used = stored.mock.calls.map(({ this: rows }) => rows);
    assert.ok(used.some((rows) => rows.spilled));
    assert.ok(used.every((rows) => rows.closed && rows.database === null));
  }

  await assertReleased(
    () =>
      streamAntigravityHomeEvents(
        source.usageLogPath,
        source,
        () => {
          throw new Error("fixture consumer failed");
        },
        { maxBytes: 0, repositoryResolver },
      ),
    /fixture consumer failed/,
  );

  await assertReleased(
    () =>
      prepareAntigravityHomeSnapshot(source.usageLogPath, source, {
        maxBytes: 0,
        repositoryResolver(cwd) {
          writeAntigravityConversation(source, conversationFixture(fixtureId(232), [{ usage: usageB }]));
          return repositoryResolver(cwd);
        },
      }),
    liveChange,
  );
  const recovered = await prepare(t, source);
  assert.equal(sum([...recovered.events()]), 354);

  conversation.generations[0].stepIndices.push(42);
  writeAntigravityConversation(source, conversation);
  await assertReleased(
    () => prepareAntigravityHomeSnapshot(source.usageLogPath, source, { maxBytes: 0 }),
    /missing associated step/,
  );
  await assert.rejects(recovered.validate(), liveChange);
  assert.equal(sum([...recovered.events()]), 354);
});

test("fork-only facts keep the original keys through late arrival, edit, index reuse and reset", async (t) => {
  const source = await home(t);
  const mainId = fixtureId(31);
  const main = conversationFixture(mainId, [14, { usage: usageA }, 14, { usage: usageB }, 14, { usage: usageC }]);
  const repo = path.join(source.path, "repo with spaces");
  main.summary = { workspaceUris: [pathToFileURL(repo).href] };
  const fork = forkOf(main, fixtureId(32));
  fork.summary = { workspaceUris: [pathToFileURL(path.join(source.path, "fork workspace")).href] };
  writeAntigravityConversation(source, fork);

  const copies = await read(source);
  const old = identities(copies);
  assert.deepEqual([copies.length, sum(copies)], [3, 402]);
  assert.ok(copies.every((e) => e.sessionId === mainId && e.repositoryKind === "unknown"));
  writeAntigravityConversation(source, main);
  const original = await read(source);
  assert.deepEqual(identities(original), old);
  assert.ok(original.every((e) => e.repositoryPath === repo && e.sourcePath === source.usageLogPath));

  // A remains on T0. D/E reuse B/C's metadata indices on T1, even at the same timestamps.
  const retained = main.steps.slice(0, 3);
  const t1 = fixtureId(301);
  const edited = conversationFixture(
    mainId,
    [
      14,
      { usage: usageA },
      14,
      { usage: { input: 300, read: 37, output: 17 } },
      14,
      { usage: { input: 400, read: 49, output: 19 } },
    ],
    t1,
  );
  edited.steps.splice(0, 3, ...retained);
  edited.references = [{ id: mainId, trajectory: main.trajectory, step: 2 }];
  const states = [
    [3, 1, 3, 402],
    [4, 2, 4, 756],
    [6, 3, 5, 1224],
  ];
  let complete;
  for (const [steps, generations, count, total] of states) {
    writeAntigravityConversation(source, {
      ...edited,
      steps: edited.steps.slice(0, steps),
      generations: edited.generations.slice(0, generations),
    });
    complete = await read(source);
    assert.deepEqual(
      [complete.length, new Set(complete.map((e) => e.sourceEventId)).size, sum(complete)],
      [count, count, total],
    );
    const keys = identities(complete);
    for (const n of [120, 234, 48]) assert.equal(keys[n], old[n]);
  }
  const keys = identities(complete);
  assert.notEqual(keys[234], keys[354]);
  assert.notEqual(keys[48], keys[468]);
  assert.deepEqual(await read(source, { maxBytes: 0 }), complete);
  for (const entries of [[14], []]) {
    const empty = conversationFixture(mainId, entries, fixtureId(302));
    empty.references = [{ id: mainId, trajectory: t1, step: entries.length - 1 }];
    writeAntigravityConversation(source, empty);
    assert.deepEqual(identities(await read(source)), old);
  }
});

test("a revision of one original identity replaces its model, time and consumption; another home has independent keys", async (t) => {
  const source = await home(t);
  const other = await home(t, "antigravity:other");
  const id = fixtureId(41);
  const original = conversationFixture(id, [{ usage: usageA }]);
  writeAntigravityConversation(source, original);
  writeAntigravityConversation(other, original);
  const [before] = await read(source);
  const [independent] = await read(other);
  assert.notEqual(independent.sourceEventId, before.sourceEventId);
  const fork = forkOf(original, fixtureId(42));
  writeAntigravityConversation(source, fork);
  const edited = conversationFixture(id, [
    { usage: usageC, at: fixtureTime + 57, model: "revised-model", unpacked: true },
  ]);
  writeAntigravityConversation(source, edited);
  const events = await read(source);
  assert.deepEqual(
    events.map((e) => [e.sourceEventId, e.sessionId, e.timestampMs, e.model, e.usage.total]),
    [[before.sourceEventId, id, fixtureTime + 57, "revised-model", 48]],
  );
});

test("copies may agree without the original; a conflict needs the matching original generation", async (t) => {
  const source = await home(t);
  const orig = conversationFixture(fixtureId(53), [{ usage: usageA }]);
  const one = forkOf(orig, fixtureId(51));
  const two = forkOf(orig, fixtureId(52));
  two.trajectory = fixtureId(998);
  writeAntigravityConversation(source, one);
  writeAntigravityConversation(source, two);
  const copies = await read(source);
  assert.deepEqual(
    copies.map((e) => e.usage.total),
    [120],
  );
  two.generations[0].usage = two.steps[0].usage = usageB;
  writeAntigravityConversation(source, two);
  await rejectsWithoutEvents(source);
  writeAntigravityConversation(source, orig);
  assert.deepEqual(identities(await read(source)), identities(copies));

  // A rollback keeps the conversation ID, but only a copy of the original trajectory.
  writeAntigravityConversation(source, forkOf(orig, orig.id));
  await rejectsWithoutEvents(source);
});

test("only usage steps supply response time before the generation start fallback", async (t) => {
  const source = await home(t);
  const conv = conversationFixture(fixtureId(61), [
    { usage: usageA, start: fixtureTime - 60_000, linkedTypes: [17, 15, 15], unpacked: true },
    { usage: usageB, at: null, start: fixtureTime + 4800 },
  ]);
  conv.steps[2].at = fixtureTime + 650;
  conv.summary = null;
  writeAntigravityConversation(source, conv);
  const events = await read(source);
  assert.deepEqual(
    events.map((e) => [e.timestampMs, e.usage.total]),
    [
      [fixtureTime + 650, 120],
      [fixtureTime + 4800, 234],
    ],
  );
  assert.ok(events.every((e) => e.repositoryKind === "unknown"));
});

test("only a recognized provider can supply a missing cache read as known zero", async (t) => {
  const source = await home(t);
  const input = { input: 40, output: 7 };
  writeAntigravityConversation(
    source,
    conversationFixture(fixtureId(91), [
      { usage: input },
      { usage: { ...input, provider: 999999 } },
      { usage: { ...input, provider: 24 } },
    ]),
  );
  const events = (await read(source)).sort((a, b) => a.timestampMs - b.timestampMs);
  assert.deepEqual(
    events.map((e) => [e.detailMask, e.requestInputTokens, e.contextLevel]),
    [
      [4, 0, "unknown"],
      [4, 0, "unknown"],
      [7, 40, "known"],
    ],
  );
  assert.deepEqual(
    events.map((e) => e.usage.total),
    [47, 47, 47],
  );
  assert.deepEqual(events[2].usage, { total: 47, input: 40, cached: 0, output: 7, reasoning: 0 });
  assert.ok(events.every((e) => e.cacheWriteKnown === false));
});

test("a direct home read emits the committed sibling while another conversation has only pending steps", async (t) => {
  const source = await home(t);
  const committedId = fixtureId(92);
  writeAntigravityConversation(source, conversationFixture(committedId, [14, { usage: usageA }]));
  const [committed] = await read(source);
  assert.deepEqual([committed.sessionId, committed.usage.total], [committedId, 120]);
  const pending = conversationFixture(fixtureId(93), [14, 15]);
  pending.steps[1].status = 1;
  writeAntigravityConversation(source, pending);
  assert.deepEqual(await read(source), [committed]);
});

test("invalid input rejects the whole home before emitting an otherwise readable sibling", async (t) => {
  const source = await home(t);
  writeAntigravityConversation(source, conversationFixture(fixtureId(71), [{ usage: usageB }]));
  const id = fixtureId(72);
  const cases = {
    "known field has wrong wire type": (c) => {
      c.generations[0].rawData = Buffer.from([0x08, 0x01]);
    },
    "truncated step metadata": (c) => {
      c.steps[0].rawMetadata = Buffer.from([0x0a, 0x02, 0x08]);
    },
    "uint64 greater than safe integer": (c) => {
      c.steps[0].usage = c.generations[0].usage = { input: (1n << 64n) - 1n };
    },
    "sum exceeds safe integer": (c) => {
      c.steps[0].usage = c.generations[0].usage = { input: Number.MAX_SAFE_INTEGER, read: 1, output: 1 };
    },
    "unknown nonzero write layout": (c) => {
      c.steps[0].usage = c.generations[0].usage = { ...usageA, write: 2 };
    },
    "paid earlier attempt in same generation": (c) => {
      c.generations[0].attempts = [{ usage: usageB, error: "EOF", reason: 1 }, { usage: usageA }];
    },
    "last attempt disagrees with generation": (c) => {
      c.generations[0].attempts = [{ usage: usageB }];
    },
    "linked usage disagrees with generation": (c) => {
      c.steps[0].usage = usageB;
    },
    "usage step without origin": (c) => {
      c.steps[0].origin = null;
    },
    "inherited step without matching reference": (c) => {
      c.steps[0].origin.trajectory = fixtureId(700);
    },
    "referenced step does not exist": (c) => {
      c.generations[0].stepIndices.push(9);
    },
    "orphan paid step": (c) => {
      c.generations[0].stepIndices = [];
    },
    "two claims on the same step": (c) => {
      c.generations.push({ ...c.generations[0] });
    },
    "no step or start time": (c) => {
      c.steps[0].at = null;
      c.generations[0].attempts = [{ usage: usageA, wait: { seconds: 4 } }];
    },
    "overflowing reference step": (c) => {
      c.references = [{ id, trajectory: c.trajectory, step: 0xffffffff }];
    },
    "conflicting ancestry": (c) => {
      c.parent = fixtureId(81);
      c.depth = 1;
      c.summary = { parent: fixtureId(82), depth: 1 };
    },
  };
  for (const [label, corrupt] of Object.entries(cases)) {
    await t.test(label, async () => {
      const conv = conversationFixture(id, [{ usage: { ...usageA } }]);
      corrupt(conv);
      writeAntigravityConversation(source, conv);
      await rejectsWithoutEvents(source);
    });
  }
  const file = writeAntigravityConversation(source, conversationFixture(id, [{ usage: usageA }]));
  await rejectsWithoutEvents(source, { maxRowBytes: 8 });
  assert.deepEqual(
    (await read(source)).map((e) => e.usage.total).sort((a, b) => a - b),
    [120, 234],
  );
  await writeFile(file, "broken SQLite fixture");
  await rejectsWithoutEvents(source);
});
