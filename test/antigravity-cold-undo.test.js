import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createHistoryArchiveCandidate,
  loadHistoryArchiveImport,
  prepareHistoryArchiveCommit,
  publishHistoryArchiveBundle,
  publishHistoryArchiveImport,
} from "../src/history-archive.js";
import { createUsageExecutor } from "../src/usage-executor.js";
import { UsageStore } from "../src/usage-store.js";
import {
  conversationFixture,
  createAntigravityHome,
  fixtureId,
  fixtureTime,
  usageA,
  usageB,
  writeAntigravityCompactionFixture,
  writeAntigravityConversation,
} from "../test-support/antigravity-usage-fixture.mjs";

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), "agy-cold-undo-"));
  const home = createAntigravityHome(path.join(root, "agy"));
  const options = { homeDir: root, env: {}, importDirs: [home.path], databaseFile: path.join(root, "index.sqlite") };
  const state = { root, home, options, store: new UsageStore(options) };
  t.after(async () => {
    await state.frozenExecutor?.close();
    state.store.close();
    await rm(root, { recursive: true, force: true });
  });
  return state;
}

async function seal(state) {
  const archive = path.join(state.root, "cold.sqlite");
  await createHistoryArchiveCandidate(state.store.database, archive, {
    startMs: fixtureTime - 1,
    endMs: fixtureTime + 60_000,
  });
  await state.store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(state.store.database, archive));
  return archive;
}

async function facts(store, expected) {
  const rows = (await store.publishedHistoryUsageEvents()).sort(
    (left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp) || left.total.total - right.total.total,
  );
  assert.deepEqual(
    rows.map((row) => row.total.total),
    expected,
  );
  assert.equal(
    (await store.summarizeHistory({ preset: "all" })).totals.total,
    expected.reduce((a, b) => a + b, 0),
  );
  assert.equal(store.database.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
  return rows;
}

function reopen(state) {
  state.store.close();
  state.store = new UsageStore(state.options);
}

test("Antigravity undo after sealing revises the effective view and survives failure, restart and recovery", async (t) => {
  const state = await setup(t);
  const fixture = writeAntigravityCompactionFixture(state.home);
  fixture.compact();
  fixture.append();
  await state.store.sync();
  const archive = await seal(state);
  const sealed = await readFile(archive);
  const before = await facts(state.store, [120, 234, 48, 77]);
  const liveExecutor = createUsageExecutor(state.options);
  const frozenFile = path.join(state.root, "frozen.sqlite");
  const frozenExecutor = createUsageExecutor({ databaseFile: frozenFile });
  state.frozenExecutor = frozenExecutor;
  try {
    await liveExecutor.open();
    const frozen = await liveExecutor.snapshot({ databaseFile: frozenFile });
    await frozenExecutor.open({ frozen });
  } finally {
    await liveExecutor.close();
  }
  fixture.undo();
  state.store.database.exec(`
    CREATE TRIGGER fail_agy_cold_revision
    BEFORE INSERT ON store_meta WHEN NEW.key = 'history_archive_event_revisions'
    BEGIN SELECT RAISE(ABORT, 'INJECTED_AGY_COLD_REVISION_FAILURE'); END
  `);
  try {
    const error = await state.store.sync().then(
      () => null,
      (error) => error,
    );
    assert.match([error?.message, ...state.store.warnings].join("\n"), /INJECTED_AGY_COLD_REVISION_FAILURE/);
    assert.deepEqual(await facts(state.store, [120, 234, 48, 77]), before);
  } finally {
    state.store.database.exec("DROP TRIGGER fail_agy_cold_revision");
  }
  reopen(state);
  await state.store.sync();
  assert.deepEqual(await facts(state.store, [120, 234, 48]), before.slice(0, 3));
  assert.deepEqual(await readFile(archive), sealed);
  assert.equal((await frozenExecutor.dashboard({ preset: "all" })).summary.totals.total, 479);

  const bundle = path.join(state.root, "bundle");
  const recovery = path.join(state.root, "recovery");
  await publishHistoryArchiveBundle(state.store.database, bundle);
  await publishHistoryArchiveImport(bundle, recovery);
  const loaded = await loadHistoryArchiveImport(recovery);
  assert.equal(loaded.ok, true);
  const restored = new UsageStore({ ...state.options, importDirs: [], databaseFile: loaded.runtimeFile });
  try {
    await restored.open();
    assert.deepEqual(await facts(restored, [120, 234, 48]), before.slice(0, 3));
  } finally {
    restored.close();
  }
});

test("Antigravity cold generations survive a missing holder and disappear after the last readable holder shortens", async (t) => {
  const state = await setup(t);
  const { home } = state;
  const original = conversationFixture(fixtureId(241), [
    { usage: usageA, at: fixtureTime },
    { usage: usageB, at: fixtureTime },
  ]);
  const fork = structuredClone(original);
  fork.id = fixtureId(242);
  fork.trajectory = fixtureId(243);
  fork.references = [{ id: original.id, trajectory: original.trajectory, step: original.steps.length - 1 }];
  const holder = writeAntigravityConversation(home, fork);
  await state.store.sync();
  const archive = await seal(state);
  const sealed = await readFile(archive);
  const before = await facts(state.store, [120, 234]);
  writeAntigravityConversation(home, original);
  await state.store.sync();
  assert.deepEqual(await facts(state.store, [120, 234]), before);

  writeAntigravityConversation(home, conversationFixture(original.id, [14], original.trajectory));
  await rename(holder, `${holder}.offline`);
  reopen(state);
  await state.store.sync();
  assert.deepEqual(await facts(state.store, [120, 234]), before);

  writeAntigravityConversation(home, conversationFixture(fork.id, [14], fork.trajectory));
  await state.store.sync();
  await facts(state.store, []);
  assert.deepEqual(await readFile(archive), sealed);
});

test("Antigravity Home imported after a cold segment keeps facts cold and withdraws confirmed deletions", async (t) => {
  const state = await setup(t);
  writeAntigravityConversation(state.home, conversationFixture(fixtureId(251), [{ usage: usageA }]));
  await state.store.sync();
  const archive = await seal(state);
  const sealed = await readFile(archive);
  const late = createAntigravityHome(path.join(state.root, "agy-late"));
  const lateId = fixtureId(252);
  writeAntigravityConversation(late, conversationFixture(lateId, [{ usage: usageB }]));
  state.options.importDirs.push(late.path);
  reopen(state);
  await state.store.sync();
  await facts(state.store, [120, 234]);

  writeAntigravityConversation(late, conversationFixture(lateId, [14]));
  await state.store.sync();
  await facts(state.store, [120]);
  assert.deepEqual(await readFile(archive), sealed);
});
