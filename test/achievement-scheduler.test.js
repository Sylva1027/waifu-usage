import assert from "node:assert/strict";
import path from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import test from "node:test";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../src/history-archive.js";
import { hasHistoryVerificationScope } from "../src/history-backup.js";
import { createAchievementScheduler } from "../src/waifu/achievement-scheduler.js";
import { createWaifuExecutorRuntime } from "../src/waifu/usage-executor-runtime.js";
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

for (const barrier of ["backupHistory", "achievementOperation"]) {
  test("each checkpoint awaits one queue-head seen, and " + barrier + " blocks later work", {
    timeout: 5000,
  }, async () => {
    const scheduler = createAchievementScheduler(() => true);
    const steps = Array.from({ length: 5 }, () => ({
      enter: Promise.withResolvers(),
      leave: Promise.withResolvers(),
    }));
    const seenRunning = Promise.withResolvers();
    const finishSeen = Promise.withResolvers();
    const finishRebuild = Promise.withResolvers();
    const log = [];
    const submit = (type, label, run = async () => {}) => {
      const done = Promise.withResolvers();
      scheduler.dispatch({ type }, async () => {
        await run();
        log.push(label);
        done.resolve();
      });
      return done.promise;
    };
    const rebuild = submit("achievementUpdate", "rebuild done", async () => {
      for (const step of steps) {
        await step.enter.promise;
        await scheduler.checkpoint();
        log.push("checkpoint");
        step.leave.resolve();
      }
      await finishRebuild.promise;
    });
    const jobs = [
      submit("dashboard", "first dashboard"),
      submit("achievementSeen", "first seen", () => {
        seenRunning.resolve();
        return finishSeen.promise;
      }),
      submit("achievementSeen", "second seen"),
      submit("dashboard", "second dashboard"),
      submit(barrier, "barrier"),
      submit("achievementSeen", "third seen"),
      submit("dashboard", "third dashboard"),
    ];

    try {
      steps[0].enter.resolve();
      await steps[0].leave.promise;
      assert.deepEqual(log, ["first dashboard", "checkpoint"]);
      steps[1].enter.resolve();
      await seenRunning.promise;
      await turn();
      assert.deepEqual(log, ["first dashboard", "checkpoint"]);
      finishSeen.resolve();
      await steps[1].leave.promise;
      assert.deepEqual(log.slice(2), ["first seen", "checkpoint"]);

      steps[2].enter.resolve();
      await steps[2].leave.promise;
      steps[3].enter.resolve();
      await steps[3].leave.promise;
      steps[4].enter.resolve();
      await steps[4].leave.promise;
      assert.deepEqual(log.slice(4), ["second seen", "checkpoint", "second dashboard", "checkpoint", "checkpoint"]);
    } finally {
      finishSeen.resolve();
      for (const step of steps) step.enter.resolve();
      finishRebuild.resolve();
      await Promise.all([rebuild, ...jobs]);
    }
    assert.deepEqual(log.slice(9), ["rebuild done", "barrier", "third seen", "third dashboard"]);
  });
}

for (const invalid of ["future", "wrong profile"]) {
  test(`rebuild only admits already-published seen before a dashboard (${invalid} fence)`, {
    timeout: 10000,
  }, async (t) => {
    const f = await runtimeFixture(t);
    seedRuntimePerformance(f, 600, T0 - 2000, 100);
    f.insert({ timestamp_ms: T0 - 1, total: 10_000_000_000 });
    const states = [];
    const runtime = createWaifuExecutorRuntime(f.store, async ({ state }) => states.push(state.achievements));
    f.cleanup.push(() => runtime.close());
    await runtime.handle({
      type: "achievementStart",
      args: { edition: "waifu", timeZone: "UTC", now: T0, databaseFile: f.options.databaseFile },
    });
    await runtime.handle({ type: "achievementUpdate" });
    const before = states.at(-1);
    assert.ok(before.awardRevision > before.seenAwardRevision);
    f.insert({ timestamp_ms: T0 - 500, total: 100_000_000_000 });

    const log = [];
    const submit = (type, label, args) => {
      const done = Promise.withResolvers();
      runtime.dispatch({ type, args }, async (message) => {
        try {
          const result = type === "dashboard" ? states.at(-1) : await runtime.handle(message);
          log.push(label);
          done.resolve(result);
        } catch (error) {
          log.push(label);
          done.reject(error);
        }
      });
      return done.promise;
    };
    const rebuild = submit("achievementUpdate", "rebuild");
    const seen = submit("achievementSeen", "seen", {
      profileId: before.profileId,
      seenThroughRevision: before.awardRevision,
    });
    const dashboard = submit("dashboard", "dashboard");
    const fenced = submit("achievementSeen", "fenced", {
      profileId: invalid === "future" ? before.profileId : "wrong-profile",
      seenThroughRevision: before.awardRevision + (invalid === "future" ? 1 : 0),
    });
    const fenceResult =
      invalid === "future" ? fenced : assert.rejects(fenced, { code: "ACHIEVEMENT_PROFILE_MISMATCH" });
    const trailingDashboard = submit("dashboard", "trailing dashboard");

    const [published, ack, during, trailing, lateAck] = await Promise.all([
      rebuild,
      seen,
      dashboard,
      trailingDashboard,
      fenceResult,
    ]);
    assert.deepEqual(log.slice(0, 3), ["seen", "dashboard", "rebuild"]);
    assert.ok(log.indexOf("trailing dashboard") > log.indexOf("rebuild"));
    assert.equal((await runtime.handle({ type: "achievementDiagnostics" })).mode, "rebuild");
    assert.deepEqual(ack, { seenThroughRevision: before.awardRevision });
    assert.equal(during.refreshing, true);
    assert.equal(during.progressRevision, before.progressRevision);
    assert.deepEqual(during.rows, before.rows);
    assert.deepEqual(during.awards, before.awards);
    assert.equal(during.seenAwardRevision, before.awardRevision);
    assert.equal(published.awardRevision, before.awardRevision + 1);
    assert.equal(published.seenAwardRevision, before.awardRevision);
    assert.equal(trailing.awardRevision, published.awardRevision);
    if (invalid === "future") assert.deepEqual(lateAck, { seenThroughRevision: published.awardRevision });
  });
}

test("marking an old award revision seen during a rebuild leaves a catch-up award unread", async (t) => {
  const f = await runtimeFixture(t);
  await f.runtime.start();
  seedRuntimePerformance(f, 600, T0, 100);
  const eventId = f.insert({ timestamp_ms: T0 + 700, total: 11_000_000_000, input: 11_000_000_000 });
  f.setNow(T0 + 2000);
  const before = await f.runtime.update();
  const scheduler = createAchievementScheduler((args) => args?.seenThroughRevision === before.awardRevision);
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
            scheduler.dispatch(
              { type: "achievementSeen", args: { seenThroughRevision: before.awardRevision } },
              async () => {
                f.runtime.archive.markSeen(before.awardRevision);
                marked = f.runtime.readSnapshot();
              },
            );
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
