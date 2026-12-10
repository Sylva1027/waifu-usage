import assert from "node:assert/strict";
import path from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import test from "node:test";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../src/history-archive.js";
import { hasHistoryVerificationScope } from "../src/history-backup.js";
import { createAchievementScheduler } from "../src/waifu/achievement-scheduler.js";
import { runtimeFixture, seedRuntimePerformance, T0, observed } from "./fixtures/achievement-runtime-fixture.js";

test("a rebuild waits for active work and yields exclusively to a source sync; close stays behind it", async () => {
  const scheduler = createAchievementScheduler();
  const log = [];
  const first = Promise.withResolvers(),
    sync = Promise.withResolvers(),
    done = Promise.withResolvers();
  function submit(type, action) {
    scheduler.dispatch({ type }, async () => {
      log.push(type + ":start");
      await action();
      log.push(type + ":done");
    });
  }
  submit("dashboard", () => first.promise);
  submit("achievementUpdate", () => scheduler.checkpoint());
  submit("sync", () => sync.promise);
  submit("close", async () => done.resolve());
  assert.deepEqual(log, ["dashboard:start"]);
  first.resolve();
  await turn();
  await turn();
  assert.deepEqual(log, ["dashboard:start", "dashboard:done", "achievementUpdate:start", "sync:start"]);
  sync.resolve();
  await done.promise;
  assert.deepEqual(log.slice(4, 7), ["sync:done", "achievementUpdate:done", "close:start"]);
});

test("a checkpoint starts both dashboards in queue order around Seen and waits for Seen to finish", async () => {
  const scheduler = createAchievementScheduler();
  const seen = Promise.withResolvers();
  const checkpointDone = Promise.withResolvers();
  const log = [];
  scheduler.dispatch({ type: "achievementUpdate" }, async () => {
    await scheduler.checkpoint();
    log.push("checkpoint:done");
    checkpointDone.resolve();
  });
  scheduler.dispatch({ type: "dashboard" }, async () => {
    log.push("D1");
  });
  scheduler.dispatch({ type: "achievementSeen" }, async () => {
    log.push("Seen:start");
    await seen.promise;
    log.push("Seen:done");
  });
  scheduler.dispatch({ type: "dashboard" }, async () => {
    log.push("D2");
  });

  try {
    assert.deepEqual(log, []);
    await turn();
    assert.deepEqual([...log], ["D1", "Seen:start", "D2"]);
  } finally {
    seen.resolve();
    await checkpointDone.promise;
  }
  assert.deepEqual(log, ["D1", "Seen:start", "D2", "Seen:done", "checkpoint:done"]);
});

test("marking an old award revision seen during a rebuild leaves a catch-up award unread", async (t) => {
  const f = await runtimeFixture(t);
  const scheduler = createAchievementScheduler();
  await f.runtime.start();
  seedRuntimePerformance(f, 600, T0, 100);
  const eventId = f.insert({ timestamp_ms: T0 + 700, total: 11_000_000_000, input: 11_000_000_000 });
  f.setNow(T0 + 2000);
  const before = await f.runtime.update();
  assert.ok(before.awardRevision > before.seenAwardRevision);
  assert.equal(
    before.awards.some(({ id }) => id === "A01"),
    false,
  );

  f.store.database.prepare("UPDATE events SET total = total + 1, input = input + 1 WHERE id = ?").run(eventId);
  f.setNow(T0 + 4000);
  let queued = false;
  let marked;
  const rebuilt = Promise.withResolvers();
  scheduler.dispatch({ type: "achievementUpdate" }, () =>
    f.runtime
      .update({
        checkpoint: async () => {
          if (!queued) {
            queued = true;
            scheduler.dispatch({ type: "achievementSeen" }, async () => {
              f.runtime.archive.markSeen(before.awardRevision);
              marked = f.runtime.readSnapshot();
            });
            scheduler.dispatch({ type: "sync" }, async () => {
              f.insert({ timestamp_ms: T0 + 2500, total: 40_000_000_000, input: 40_000_000_000 });
            });
          }
          await scheduler.checkpoint();
        },
      })
      .then(rebuilt.resolve, rebuilt.reject),
  );

  const first = await rebuilt.promise;
  assert.ok(marked, "Seen must run before the rebuild publishes");
  assert.deepEqual(marked, { ...before, seenAwardRevision: before.awardRevision });
  assert.equal(f.runtime.diagnostics.readMode, "pinned-hot");
  assert.equal(f.runtime.diagnostics.pendingCatchUp, true);
  assert.equal(observed(first, "A01"), "11000060001");
  assert.equal(first.awardRevision, before.awardRevision);
  assert.equal(first.seenAwardRevision, before.awardRevision);

  const caughtUp = await f.runtime.update({ checkpoint: scheduler.checkpoint });
  assert.equal(f.runtime.diagnostics.pendingCatchUp, false);
  assert.equal(observed(caughtUp, "A01"), "51000060001");
  assert.equal(caughtUp.seenAwardRevision, before.awardRevision);
  const award = caughtUp.awards.find(({ id, tier }) => id === "A01" && tier === "bronze");
  assert.ok(award);
  assert.equal(award.awardRevision, caughtUp.awardRevision);
  assert.ok(award.awardRevision > caughtUp.seenAwardRevision);

  f.reopen();
  await f.runtime.start();
  assert.deepEqual(await f.runtime.update(), caughtUp);
});

test("pinned batches publish only complete progress, catch up after a source write and retain the canonical facts", async (t) => {
  const f = await runtimeFixture(t);
  seedRuntimePerformance(f, 600, T0, 100);
  await f.runtime.start();
  f.setNow(T0 + 2000);
  let pauses = 0;
  const old = await f.runtime.update({
    checkpoint: async () => {
      if (++pauses !== 1) return;
      assert.equal(f.runtime.readSnapshot().rows, null);
      f.insert({ timestamp_ms: T0 + 900, total: 123 });
    },
  });
  assert.ok(pauses >= 4);
  assert.equal(observed(old, "A01"), "60000");
  assert.equal(f.runtime.diagnostics.pendingCatchUp, true);
  const updated = await f.runtime.update({ checkpoint: async () => {} });
  assert.equal(observed(updated, "A01"), "60123");
  assert.equal(f.runtime.diagnostics.pendingCatchUp, false);
  const summarize = (s) => s.rows.map(({ id, observedValue, nextTarget }) => ({ id, observedValue, nextTarget }));
  f.reopen();
  await f.runtime.start();
  const canonical = await f.runtime.update();
  assert.deepEqual(summarize(updated), summarize(canonical));
  const compareFacts = async (checkpoint) => {
    const keys = [];
    const result = await f.runtime.foundation.prepare({
      cutoff: T0 + 2000,
      checkpoint,
      consumeFact: (fact) => keys.push([fact.factKey, fact.revision]),
    });
    return { keys, inputKey: result.inputKey };
  };
  assert.deepEqual(await compareFacts(async () => {}), await compareFacts(undefined));
});

test("a cold scan releases the projection lock while retaining a coherent snapshot", { timeout: 30_000 }, async (t) => {
  const f = await runtimeFixture(t);
  const firstTimestamp = T0 - 1000;
  seedRuntimePerformance(f, 600, firstTimestamp, 100);
  const archive = path.join(f.root, "archive.sqlite");
  await createHistoryArchiveCandidate(f.store.database, archive, { startMs: firstTimestamp, endMs: T0 });
  await f.store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(f.store.database, archive));
  await f.runtime.start();
  f.setNow(T0 + 1000);

  let checkpoints = 0;
  const original = await f.runtime.update({
    checkpoint: async () => {
      if (++checkpoints !== 1) return;
      assert.equal(hasHistoryVerificationScope(), false);
      assert.equal(f.runtime.readSnapshot().rows, null);
      f.insert({ timestamp_ms: T0 + 100, total: 123 });
      const count = await f.store.withSqlHistoryReader(
        ({ database }) => database.prepare("SELECT COUNT(*) AS n FROM events").get().n,
      );
      assert.equal(count, 601);
    },
  });
  assert.equal(f.runtime.diagnostics.readMode, "pinned-cold");
  assert.equal(f.runtime.diagnostics.pendingCatchUp, true);
  assert.ok(checkpoints >= 4);
  assert.equal(observed(original, "A01"), "60000");
  const caughtUp = await f.runtime.update({ checkpoint: async () => {} });
  assert.equal(f.runtime.diagnostics.pendingCatchUp, false);
  assert.equal(observed(caughtUp, "A01"), "60123");
  f.reopen();
  await f.runtime.start();
  const canonical = await f.runtime.update();
  assert.deepEqual(caughtUp.rows, canonical.rows);
  assert.deepEqual(caughtUp.awards, canonical.awards);
});
