import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";
import { UsageStore } from "../src/usage-store.js";
import { normalizeDirectoryPath } from "../src/repository-identity.js";
import { UsageSourceProof } from "../src/usage-source-proof.js";
import { createUsageExecutor } from "../src/usage-executor.js";
import { createUsageServer } from "../src/server.js";
import { buildUsageIndex, buildUsageReport } from "../src/usage-core.js";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../src/history-archive.js";

const name = "rollout-2026-11-03T04-00-00-01a129b1-990c-7be1-8cc3-d4540a76594a.jsonl";
const usage = (total) => ({
  total_tokens: total,
  input_tokens: total,
  cached_input_tokens: 0,
  output_tokens: 0,
  reasoning_output_tokens: 0,
});
function text(totals, cwd = "/work") {
  return `${[
    { type: "session_meta", payload: { id: "archive-relocation", cwd, source: "cli" } },
    { type: "turn_context", payload: { model: "gpt-5.1-codex" } },
    ...totals.map((total, i) => ({
      type: "event_msg",
      timestamp: `2026-11-03T04:0${i + 1}:00.000Z`,
      payload: {
        type: "token_count",
        info: { total_token_usage: usage(total), last_token_usage: usage(total - (totals[i - 1] || 0)) },
        rate_limits: {
          limit_id: "codex",
          primary: { used_percent: i + 1, window_minutes: 300, resets_at: 1793678400 },
        },
      },
    })),
  ]
    .map((row) => JSON.stringify(row))
    .join("\n")}\n`;
}

async function fixture(t, { worktree = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-archive-relocation-"));
  const home = path.join(root, ".codex");
  const oldPath = path.join(home, "sessions", "2026", "11", "03", name);
  const archive = path.join(home, "archived_sessions");
  await mkdir(path.dirname(oldPath), { recursive: true });
  await mkdir(archive, { recursive: true });
  const cwd = worktree ? path.join(root, "feature") : "/work";
  await writeFile(oldPath, text([100, 200], cwd));
  const store = new UsageStore({
    homeDir: root,
    env: {},
    importDirs: [],
    databaseFile: path.join(root, "facts.sqlite"),
  });
  const proof = new UsageSourceProof();
  proof.provider = async () => null;
  store.sourceProof = proof;
  store.repositoryResolver = (cwd) => ({
    key: `directory:${normalizeDirectoryPath(cwd)}`,
    path: cwd,
    kind: "directory",
  });
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  await store.sync({ forceFull: true });
  store.database.exec("DELETE FROM usage_source_progress; DELETE FROM usage_source_baselines");
  const source = store.database.prepare("SELECT * FROM source_files WHERE path=?").get(oldPath);
  return {
    store,
    cwd,
    oldPath,
    archive,
    file: async (filePath) => ({
      filePath,
      info: await stat(filePath),
      source: {
        id: source.home_id,
        kind: source.kind,
        label: source.home_label,
        path: source.home_path,
      },
    }),
  };
}

for (const compressed of [false, true]) {
  test(`legacy Codex archive move${compressed ? " with compression" : ""} preserves history and adds only new usage`, async (t) => {
    const { store, oldPath, archive } = await fixture(t);
    store.database.prepare("UPDATE events SET price_version='old-local-catalog' WHERE source_path=?").run(oldPath);
    const next = path.join(archive, name + (compressed ? ".zst" : ""));
    await writeFile(next, compressed ? zstdCompressSync(Buffer.from(text([100, 200, 250]))) : text([100, 200, 250]));
    await rm(oldPath);
    await store.sync({ forceFull: true });
    assert.equal(store.summarize({ preset: "all" }).totals.total, 250);
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 3);
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM rate_limit_observations").get().n, 3);
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_source_reparse").get().n, 0);
    assert.equal(
      store.database
        .prepare("SELECT COUNT(*) n FROM history_replaced_facts WHERE source_path=? AND fact_table='events'")
        .get(oldPath).n,
      2,
    );
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(oldPath).n, 0);
    assert.deepEqual(store.database.prepare("PRAGMA foreign_key_check").all(), []);
    store.close();
    await store.sync({ forceFull: true });
    assert.equal(store.summarize({ preset: "all" }).totals.total, 250);
  });
}

for (const ambiguous of ["missing", "discovered"]) {
  test(`a move with two ${ambiguous} rollout names preserves all independent sessions`, async (t) => {
    const { store, oldPath, archive } = await fixture(t);
    const extra = path.join(ambiguous === "missing" ? path.dirname(oldPath) : archive, "other", name);
    const distinct = (total, id) => text([total]).replace('"id":"archive-relocation"', `"id":"${id}"`);
    await mkdir(path.dirname(extra), { recursive: true });
    await writeFile(extra, distinct(70, "second"));
    if (ambiguous === "missing") {
      await store.sync({ forceFull: true });
      await rm(extra);
    }
    await rm(oldPath);
    await writeFile(path.join(archive, name), distinct(50, "third"));
    await store.sync({ forceFull: true });
    assert.equal(store.summarize({ preset: "all" }).totals.total, 320);
    assert.equal(store.database.prepare("SELECT COUNT(DISTINCT source_path) n FROM events").get().n, 3);
    assert.deepEqual(store.database.prepare("PRAGMA foreign_key_check").all(), []);
  });
}

test("an archive move preserves worktree usage when Codex supplies its main checkout", async (t) => {
  const { store, oldPath, archive, cwd } = await fixture(t, { worktree: true });
  const home = path.dirname(archive),
    main = path.join(path.dirname(home), "main");
  const state = new DatabaseSync(path.join(home, "state_5.sqlite"));
  try {
    state.exec("CREATE TABLE thread_attachments(attachment_type TEXT, payload TEXT)");
    state
      .prepare("INSERT INTO thread_attachments VALUES('archived_worktree',?)")
      .run(JSON.stringify({ worktree: { hostId: "local", root: cwd, sourceGitRoot: main } }));
  } finally {
    state.close();
  }
  const next = path.join(archive, name);
  await writeFile(next, text([100, 200, 250], cwd));
  await rm(oldPath);
  await store.sync({ forceFull: true });
  const summary = store.summarize({ preset: "all" });
  assert.deepEqual(
    summary.repositories.map((row) => [row.name, row.total.total]),
    [[main, 250]],
  );
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events WHERE source_path=?").get(next).n, 3);
  assert.equal(
    store.database.prepare("SELECT COUNT(*) n FROM rate_limit_observations WHERE source_path=?").get(next).n,
    3,
  );
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(oldPath).n, 0);
});

test("archive relocation repairs duplicates committed by an earlier failed sync", async (t) => {
  const { store, oldPath, archive, file } = await fixture(t);
  const next = path.join(archive, name);
  await writeFile(next, text([100, 200, 250]));
  await rm(oldPath);
  await store.replaceFile(await file(next));
  assert.ok(store.database.prepare("SELECT 1 FROM usage_source_reparse WHERE source_path=?").get(oldPath));
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 250);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 3);
});

for (const mismatch of ["usage", "quota"]) {
  test(`archive ${mismatch} mismatch rolls back instead of deleting retained facts`, async (t) => {
    const { store, oldPath, archive, file } = await fixture(t);
    const before = store.database.prepare("SELECT * FROM events ORDER BY id").all();
    const quota = store.database.prepare("SELECT * FROM rate_limit_observations").all();
    const next = path.join(archive, name);
    const contents =
      mismatch === "usage"
        ? text([100])
        : (await readFile(oldPath, "utf8")).replace('"used_percent":1', '"used_percent":9');
    await writeFile(next, contents);
    await rm(oldPath);
    await assert.rejects(store.replaceFile({ ...(await file(next)), relocatedFrom: oldPath }), {
      code: "SOURCE_RELOCATION_MISMATCH",
    });
    assert.deepEqual(store.database.prepare("SELECT * FROM events ORDER BY id").all(), before);
    assert.deepEqual(store.database.prepare("SELECT * FROM rate_limit_observations").all(), quota);
    assert.equal(store.database.isTransaction, false);
  });
}

test("a relocated child can be reparsed again after a later-discovered parent changes", async (t) => {
  const { store, oldPath, archive } = await fixture(t);
  const childName = name.replace("d4540a76594a", "d4540a76594b");
  const child = path.join(path.dirname(oldPath), childName);
  const childText = text([300]).replace("04:01:00.000Z", "04:03:00.000Z");
  await writeFile(child, childText);
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 300);
  const next = path.join(archive, childName);
  await writeFile(next, childText);
  await rm(child);
  await writeFile(oldPath, text([100, 200, 250]).replace("04:03:00.000Z", "04:02:30.000Z"));
  const original = store.usageFiles.bind(store);
  store.usageFiles = async (homes) => {
    const result = await original(homes);
    result.files.sort((a, b) => Number(b.filePath === next) - Number(a.filePath === next));
    return result;
  };
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 300);
  assert.equal(store.database.prepare("SELECT total FROM events WHERE source_path=?").get(next).total, 50);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_source_reparse").get().n, 0);
});

test("a restarted executor opens for repair without publishing incomplete metadata", async (t) => {
  const { store, oldPath } = await fixture(t);
  const options = { ...store.options, databaseFile: store.databaseFile };
  const contents = await readFile(oldPath);
  store.database.prepare("INSERT INTO usage_source_reparse VALUES (?)").run(oldPath);
  store.close();
  await rm(oldPath);
  const executor = createUsageExecutor(options, { idleTimeoutMs: 60_000 });
  t.after(() => executor.close());
  await executor.open();
  await assert.rejects(executor.sync({ options }), { code: "SOURCE_DEPENDENCY_PENDING" });
  await writeFile(oldPath, contents);
  await executor.sync({ options });
  await executor.close();
  await store.open();
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_source_reparse").get().n, 0);
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200);
});

test("the original HTTP path repairs an interrupted archive move after restart", async (t) => {
  const { store, oldPath, archive, file } = await fixture(t);
  const next = path.join(archive, name);
  await writeFile(next, text([100, 200, 250]));
  await rm(oldPath);
  await store.replaceFile(await file(next));
  const options = { ...store.options, databaseFile: store.databaseFile, watchSources: false };
  store.close();
  const server = createUsageServer(options);
  try {
    await listenOnFetchPort(server);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/usage?preset=all&view=dashboard`);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.summary.totals.total, 250);
  } finally {
    await server.close();
  }
});

const ordinaryCopyRoot = async (t, { extraHome = false } = {}) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-rollout-copy-"));
  const home = path.join(root, ".codex");
  const livePath = path.join(home, "sessions", "2026", "11", "03", name);
  const archivePath = path.join(home, "archived_sessions", name);
  await mkdir(path.dirname(livePath), { recursive: true });
  await mkdir(path.dirname(archivePath), { recursive: true });
  const opened = [];
  t.after(async () => {
    for (const store of opened) store.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  });
  const options = {
    homeDir: root,
    env: {},
    importDirs: [],
    databaseFile: path.join(root, "facts.sqlite"),
    ...(extraHome ? { extraHomes: path.join(root, "secondary") } : {}),
  };
  const open = () => {
    const store = new UsageStore(options);
    const proof = new UsageSourceProof();
    proof.provider = async () => null;
    store.sourceProof = proof;
    store.repositoryResolver = (cwd) => ({
      key: `directory:${normalizeDirectoryPath(cwd)}`,
      path: cwd,
      kind: "directory",
    });
    opened.push(store);
    return store;
  };
  return { root, home, livePath, archivePath, options, open };
};

const ordinaryTotals = (report) => report.events.reduce((sum, event) => sum + event.total.total, 0);

test("a same-named independent session does not block deduplication of an active and archived pair", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  const independent = path.join(fixture.home, "sessions", "2026", "11", "04", path.basename(fixture.livePath));
  await mkdir(path.dirname(independent), { recursive: true });
  const rollout = text([100, 200]);
  await writeFile(fixture.livePath, rollout);
  await writeFile(fixture.archivePath, rollout);
  await writeFile(independent, text([50]).replace('"id":"archive-relocation"', '"id":"independent-session"'));

  const report = await buildUsageReport(fixture.options);
  const index = await buildUsageIndex({ ...fixture.options, homes: report.homes });
  assert.equal(ordinaryTotals(report), 250);
  assert.equal(
    index.events.reduce((sum, event) => sum + event.total, 0),
    250,
  );

  const store = fixture.open();
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 250);
  assert.deepEqual(
    store.database
      .prepare("SELECT path FROM source_files ORDER BY path")
      .all()
      .map((row) => row.path),
    [fixture.livePath, independent].sort(),
  );
});

for (const [label, { archiveTotals, expectedTotals, winner }] of Object.entries({
  "an identical copy": { archiveTotals: [100, 200], expectedTotals: [100, 100], winner: "live" },
  "a copy with a later append": { archiveTotals: [100, 200, 250], expectedTotals: [100, 100, 50], winner: "archive" },
})) {
  test(`one Codex rollout present in both roots counts once (${label})`, async (t) => {
    const fixture = await ordinaryCopyRoot(t);
    await writeFile(fixture.livePath, text([100, 200]));
    await writeFile(fixture.archivePath, text(archiveTotals));
    const expected = expectedTotals.reduce((sum, total) => sum + total, 0);
    const report = await buildUsageReport(fixture.options);
    assert.equal(ordinaryTotals(report), expected);
    const index = await buildUsageIndex({ ...fixture.options, homes: report.homes });
    assert.equal(
      index.events.reduce((sum, event) => sum + event.total, 0),
      expected,
      "the memory index inherits the same single-copy selection",
    );
    const store = fixture.open();
    await store.sync({ forceFull: true });
    assert.equal(store.summarize({ preset: "all" }).totals.total, expected);
    assert.equal(
      store.database.prepare("SELECT COUNT(*) n FROM events").get().n,
      expectedTotals.length,
      "the store keeps exactly the retained copy's events",
    );
    assert.deepEqual(
      store.database
        .prepare("SELECT total FROM events ORDER BY timestamp_ms")
        .all()
        .map((row) => row.total),
      expectedTotals,
    );
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 1);
    assert.equal(
      store.database.prepare("SELECT path FROM source_files").get().path,
      winner === "live" ? fixture.livePath : fixture.archivePath,
      "the retained copy is the one that still holds every record",
    );
    // A second refresh and a restart must keep the same answer without deleting the database.
    await store.sync({ forceFull: true });
    assert.equal(store.summarize({ preset: "all" }).totals.total, expected);
    store.close();
    const reopened = fixture.open();
    await reopened.sync({ forceFull: true });
    assert.equal(reopened.summarize({ preset: "all" }).totals.total, expected);
    assert.equal(reopened.database.prepare("SELECT COUNT(*) n FROM events").get().n, expectedTotals.length);
  });
}

test("a partial archived copy is a legal prefix and yields to the copy that holds every record", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  await writeFile(fixture.livePath, text([100, 200]));
  // Same records as the live file but truncated after the first token count: a legal prefix.
  const lines = text([100, 200]).split("\n");
  await writeFile(fixture.archivePath, `${lines.slice(0, 3).join("\n")}\n`);
  const report = await buildUsageReport(fixture.options);
  assert.equal(ordinaryTotals(report), 200);
  const store = fixture.open();
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 2);
  assert.equal(store.database.prepare("SELECT path FROM source_files").get().path, fixture.livePath);
});

test("same-named rollouts with a different session identity remain separate sources", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  await writeFile(fixture.livePath, text([100]));
  await writeFile(fixture.archivePath, text([50]).replace('"id":"archive-relocation"', '"id":"other-rollout"'));
  const report = await buildUsageReport(fixture.options);
  assert.equal(ordinaryTotals(report), 150, "a same filename alone is not proof of the same rollout");
  assert.deepEqual(report.events.map((event) => [event.sessionId, event.total.total]).sort(), [
    ["archive-relocation", 100],
    ["other-rollout", 50],
  ]);
  const index = await buildUsageIndex({ ...fixture.options, homes: report.homes });
  assert.equal(
    index.events.reduce((sum, event) => sum + event.total, 0),
    150,
  );
  const store = fixture.open();
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 150);
  assert.deepEqual(
    store.database
      .prepare("SELECT session_id,total FROM events ORDER BY session_id")
      .all()
      .map((row) => [row.session_id, row.total]),
    [
      ["archive-relocation", 100],
      ["other-rollout", 50],
    ],
  );
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 2);
});

test("copies identified as one rollout already stay collapsed when history archives exist", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  await writeFile(fixture.livePath, text([100, 200]));
  await writeFile(fixture.archivePath, text([100, 200]));
  const store = fixture.open();
  await store.sync({ forceFull: true });
  // A sealed segment for unrelated usage makes `archive_segments` non-empty; the pair stays hot.
  const otherName = name.replace("d4540a76594a", "d4540a76594b").replace("2026-11-03T04", "2026-11-01T04");
  const otherPath = path.join(fixture.home, "sessions", "2026", "11", "01", otherName);
  await mkdir(path.dirname(otherPath), { recursive: true });
  const otherRows = [
    { type: "session_meta", payload: { id: "sealed-session", cwd: "/work", source: "cli" } },
    { type: "turn_context", payload: { model: "gpt-5.1-codex" } },
    {
      type: "event_msg",
      timestamp: "2026-11-01T04:01:00.000Z",
      payload: { type: "token_count", info: { total_token_usage: usage(50), last_token_usage: usage(50) } },
    },
  ];
  await writeFile(otherPath, `${otherRows.map((row) => JSON.stringify(row)).join("\n")}\n`);
  await store.sync();
  const archive = path.join(fixture.root, "cold.sqlite");
  await createHistoryArchiveCandidate(store.database, archive, {
    startMs: Date.parse("2026-11-01T00:00:00.000Z"),
    endMs: Date.parse("2026-11-02T00:00:00.000Z"),
  });
  await store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(store.database, archive));
  await store.sync({ forceFull: true });
  assert.equal(
    (await store.summarizeHistory({ preset: "all", calendarZone: "utc", now: "2026-12-05T00:00:00Z" })).totals.total,
    250,
  );
  const report = await buildUsageReport(fixture.options);
  assert.equal(ordinaryTotals(report), 250);
  const index = await buildUsageIndex({ ...fixture.options, homes: report.homes });
  assert.equal(
    index.events.reduce((sum, event) => sum + event.total, 0),
    250,
  );
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 2);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 2);
});

test("a plain rollout and its compressed archived copy count once in every path", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  await writeFile(fixture.livePath, text([100, 200]));
  await writeFile(`${fixture.archivePath}.zst`, zstdCompressSync(Buffer.from(text([100, 200]))));
  const report = await buildUsageReport(fixture.options);
  assert.equal(ordinaryTotals(report), 200);
  const index = await buildUsageIndex({ ...fixture.options, homes: report.homes });
  assert.equal(
    index.events.reduce((sum, event) => sum + event.total, 0),
    200,
  );
  const store = fixture.open();
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 2);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 1);
  assert.equal(
    store.database.prepare("SELECT path FROM source_files").get().path,
    fixture.livePath,
    "the plain active representation is retained",
  );
});

test("the same rollout name in a different Codex home stays a separate source", async (t) => {
  const fixture = await ordinaryCopyRoot(t, { extraHome: true });
  const secondary = path.join(fixture.root, "secondary", "sessions", "2026", "11", "03", name);
  await mkdir(path.dirname(secondary), { recursive: true });
  await writeFile(fixture.livePath, text([100]));
  await writeFile(secondary, text([100]));
  const report = await buildUsageReport(fixture.options);
  assert.equal(ordinaryTotals(report), 200, "cross-home copies are independently owned sources");
  assert.equal(new Set(report.events.map((event) => event.homeId)).size, 2, "both homes keep their own attribution");
  const store = fixture.open();
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 2);
});

test("a copy committed by an earlier sync converges on refresh without clearing the database", async (t) => {
  const fixture = await ordinaryCopyRoot(t);
  await writeFile(fixture.livePath, text([100, 200]));
  await writeFile(fixture.archivePath, text([100, 200]));
  const store = fixture.open();
  await store.sync({ forceFull: true });
  // Reproduce the older duplicate state through the supported per-file publication path.
  const home = store.homes[0];
  await store.replaceFile({
    filePath: fixture.archivePath,
    source: { id: home.id, kind: home.kind, label: home.label, path: home.path },
    info: await stat(fixture.archivePath),
  });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 400, "the legacy duplicate is present");
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 4);
  await store.sync();
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200, "a supported refresh converges");
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 2);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM source_files").get().n, 1);
  assert.equal(
    store.database.prepare("SELECT path FROM source_files").get().path,
    fixture.livePath,
    "the active copy is retained for two equal copies",
  );
  const [kept] = store.database.prepare("SELECT session_id,model,repository_key FROM events").all();
  assert.equal(kept.model, "gpt-5.1-codex", "model attribution survives the duplicate removal");
  assert.equal(kept.repository_key, "directory:/work", "repository attribution survives the duplicate removal");
  const replaced = store.database
    .prepare("SELECT occurrence_count FROM history_replaced_facts WHERE fact_table='events' ORDER BY payload_digest")
    .all();
  assert.deepEqual(
    replaced.map((row) => row.occurrence_count),
    [1, 1],
    "the removed duplicate facts stay recoverable",
  );
  const archived = store.database
    .prepare("SELECT source_path FROM history_replaced_facts WHERE fact_table='events'")
    .all()
    .map((row) => row.source_path);
  assert.ok(archived.includes(fixture.archivePath), "the superseded archive copy is the archived fact source");
  await store.sync({ forceFull: true });
  assert.equal(store.summarize({ preset: "all" }).totals.total, 200);
  assert.equal(store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 2);
});
