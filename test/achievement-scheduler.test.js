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
