import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server-lite.js";
import { createUsageServer as createWaifuServer } from "../src/server.js";
import { scanImportSources } from "../src/source-imports.js";
import { UsageStore } from "../src/usage-store-lite.js";
import { UsageStore as WaifuUsageStore } from "../src/usage-store.js";
import * as lite from "../src/usage-sources.js";
import * as waifu from "../src/usage-core.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import {
  conversationFixture,
  createAntigravityHome,
  fixtureId,
  privateMarker,
  writeAntigravityCompactionFixture,
  writeAntigravityConversation,
} from "../test-support/antigravity-usage-fixture.mjs";

const dashboard = "/api/usage?view=dashboard";
const full = "/api/usage?detail=full";

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "antigravity-refresh-")));
  const home = createAntigravityHome(path.join(root, ".gemini", "antigravity-ide"));
  const options = {
    homeDir: root,
    env: {},
    databaseFile: path.join(root, "index.sqlite"),
    importStoreFile: path.join(root, "imports.json"),
  };
  let server;
  async function stop() {
    await server?.close();
    server = null;
  }
  t.after(async () => {
    await stop();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return {
    home,
    options,
    root,
    async start(createServer = createUsageServer) {
      await stop();
      server = createServer({
        ...options,
        pricingRefreshSchedulerEnabled: false,
        pricingFetcher: async () => new Response(null, { status: 503 }),
      });
      await listenOnFetchPort(server);
      return `http://127.0.0.1:${server.address().port}`;
    },
    stop,
    async request(route, body) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}${route}`,
        body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      return data;
    },
  };
}

function facts(databaseFile) {
  const db = new DatabaseSync(databaseFile, { readOnly: true });
  try {
    return db
      .prepare(`SELECT source_path,source_event_id,session_id,timestamp_ms,model,detail_mask,
      total,input,cached,output,reasoning,cache_write_known,request_input_tokens
      FROM events ORDER BY timestamp_ms,source_event_id`)
      .all();
  } finally {
    db.close();
  }
}

async function waitForPublication(request) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { importTask } = await request("/api/imports");
    if (importTask.status !== "running") {
      assert.equal(importTask.status, "published", JSON.stringify(importTask));
      return importTask;
    }
    await delay(50);
  }
  assert.fail("Antigravity import did not settle");
}

async function usage(request, count, tokens, route = dashboard) {
  const result = await request(route);
  assert.deepEqual(
    [result.summary.eventCount, result.summary.totals.total],
    [count, tokens],
    JSON.stringify(result.metadata.warnings),
  );
  assert.ok(!JSON.stringify(result).includes(privateMarker));
  return result;
}

test("Antigravity CLI's default home is discovered once with the manual import identity", async (t) => {
  const { options, root } = await fixture(t);
  const home = createAntigravityHome(path.join(root, ".gemini", "antigravity-cli"));
  const findCli = async (overrides = {}) =>
    (await scanImportSources({ ...options, ...overrides })).candidates.filter(({ path }) => path === home.path);

  await rm(home.usageLogPath);
  assert.deepEqual(await findCli(), []);
  const invalid = path.join(home.path, "conversations", `${fixtureId(1)}.db`);
  await writeFile(invalid, "Not an Antigravity conversation");
  assert.deepEqual(await findCli(), []);
  await rm(invalid);

  createAntigravityHome(home.path);
  const ledger = writeAntigravityConversation(home, conversationFixture(fixtureId(1)));
  await rm(home.usageLogPath);
  const classified = await lite.classifyImportDirectory(home.path, options);
  assert.equal(classified.type, "antigravity-home");
  const candidate = [classified.id, "antigravity", false];
  for (const overrides of [{}, { extraAntigravityHomes: home.path }]) {
    assert.deepEqual(
      (await findCli(overrides)).map(({ id, kind, confirmed }) => [id, kind, confirmed]),
      [candidate],
    );
  }
  assert.deepEqual(await findCli({ env: { CODEX_USAGE_ANTIGRAVITY: "0" } }), []);

  await rm(ledger);
  createAntigravityHome(home.path);
  assert.deepEqual(
    (await findCli()).map(({ id }) => id),
    [classified.id],
  );
});

test("formal Antigravity discovery and confirmation publish compaction, append and undo across restart", async (t) => {
  const { home, root, options, start, request } = await fixture(t);
  const source = writeAntigravityCompactionFixture(home);
  await mkdir(path.join(home.path, "sessions")); // The native schema takes precedence over Codex's loose probe.
  createAntigravityHome(path.join(root, ".gemini", "antigravity-backup"));
  const classified = await lite.classifyImportDirectory(home.path);
  assert.equal(classified.type, "antigravity-home");
  assert.equal(classified.usageLogPath, home.usageLogPath);

  await start();
  const { candidates } = await request("/api/imports/discover");
  assert.deepEqual(
    candidates.map(({ path, kind, confirmed }) => [path, kind, confirmed]),
    [[home.path, "antigravity", false]],
  );
  await usage(request, 0, 0);
  const accepted = await request("/api/imports", { paths: [home.path, home.path] });
  assert.equal(accepted.import.type, "antigravity-home");
  assert.equal(accepted.import.id, classified.id);
  assert.deepEqual(accepted.importTask.sourceIds, [classified.id]);
  await waitForPublication(request);
  const manifest = JSON.parse(await readFile(options.importStoreFile, "utf8"));
  assert.equal(manifest.version, 2);
  assert.deepEqual(
    manifest.imports.map(({ id, kind, path }) => [id, kind, path]),
    [[classified.id, "antigravity", home.path]],
  );

  await usage(request, 3, 402);
  const original = facts(options.databaseFile);
  assert.ok(original.every((row) => row.source_path === home.usageLogPath && row.session_id === source.id));
  assert.equal(new Set(original.map((row) => row.source_event_id)).size, 3);
  const stamp = await stat(source.filePath);
  source.compact();
  const compacted = await stat(source.filePath);
  assert.equal(compacted.mtimeMs, stamp.mtimeMs);
  assert.ok(compacted.size < stamp.size);
  await usage(request, 3, 402);
  assert.deepEqual(facts(options.databaseFile), original);

  source.append();
  await usage(request, 4, 479);
  const appended = facts(options.databaseFile);
  assert.deepEqual(appended.slice(0, 3), original);
  await start();
  assert.equal((await request("/api/imports")).imports[0].type, "antigravity-home");
  const reopened = await usage(request, 4, 479, full);
  assert.deepEqual(
    reopened.report.events.map((row) => row.sourceEventId),
    appended.map((row) => row.source_event_id),
  );

  source.undo();
  await usage(request, 3, 402);
  assert.deepEqual(facts(options.databaseFile), original);
  source.compact();
  await usage(request, 3, 402);
  await rm(path.dirname(source.backupPath), { recursive: true });
  await usage(request, 3, 402);
  assert.deepEqual(facts(options.databaseFile), original);

  // Only the nonempty summary WAL changes this time.
  const repo = path.join(root, "workspace from WAL");
  const writer = new DatabaseSync(home.usageLogPath);
  try {
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA wal_checkpoint(TRUNCATE)");
    const main = await stat(home.usageLogPath);
    writer
      .prepare("UPDATE conversation_summaries SET workspace_uris=? WHERE conversation_id=?")
      .run(JSON.stringify([pathToFileURL(repo).href]), source.id);
    assert.equal((await stat(home.usageLogPath)).mtimeMs, main.mtimeMs);
    assert.ok((await stat(`${home.usageLogPath}-wal`)).size > 0);
    const updated = await usage(request, 3, 402, full);
    assert.ok(updated.report.events.every((row) => row.repositoryPath === repo));
  } finally {
    writer.close();
  }
});

test("corrupt Antigravity ledgers retain the home, and missing and pending holders survive restart", async (t) => {
  const { home, root, options, start, stop, request } = await fixture(t);
  const source = writeAntigravityCompactionFixture(home);
  const otherId = fixtureId(902);
  const writeOther = (input) =>
    writeAntigravityConversation(home, conversationFixture(otherId, [{ usage: { input, output: 2 } }]));
  writeOther(10);
  await start();
  await request("/api/imports", { path: home.path });
  await waitForPublication(request);
  await usage(request, 4, 414);
  const original = facts(options.databaseFile);
  const held = path.join(root, "missing-ledger.db");
  await rename(source.filePath, held);
  await writeFile(source.filePath, "invalid SQLite ledger");
  writeOther(20);
  const failed = await usage(request, 4, 414);
  assert.ok(failed.metadata.warnings.some((warning) => warning.includes(home.usageLogPath)));
  assert.deepEqual(facts(options.databaseFile), original);

  await rm(source.filePath);
  await start();
  await usage(request, 4, 424);
  const missing = facts(options.databaseFile);
  assert.deepEqual(
    missing.filter((row) => row.session_id === source.id),
    original.filter((row) => row.session_id === source.id),
  );

  // A readable but unfinished planner step cannot certify a reset of the missing events.
  writeAntigravityConversation(home, conversationFixture(source.id, [15]));
  await usage(request, 4, 424);
  assert.deepEqual(facts(options.databaseFile), missing);
  writeAntigravityConversation(home, conversationFixture(source.id));
  await usage(request, 1, 22);

  await rename(held, source.filePath);
  await usage(request, 4, 424);
  const recovered = facts(options.databaseFile);
  await rename(home.path, path.join(root, "offline-home"));
  await start();
  assert.equal((await request("/api/imports")).imports[0].type, "antigravity-home");
  await usage(request, 4, 424);
  await rename(path.join(root, "offline-home"), home.path);
  await usage(request, 4, 424);
  await stop();

  const rebuilt = new UsageStore({ ...options, databaseFile: path.join(root, "rebuilt.sqlite") });
  try {
    await rebuilt.sync();
    assert.deepEqual(facts(rebuilt.databaseFile), recovered);
  } finally {
    rebuilt.close();
  }
});

test("Antigravity replacement retries a changed snapshot and rolls back holdings with its facts", async (t) => {
  const { home, options, root } = await fixture(t);
  const source = writeAntigravityCompactionFixture(home);
  const store = new UsageStore(options);
  try {
    await store.sync();
    const original = facts(options.databaseFile);
    assert.equal(original.length, 3);
    source.compact();
    source.append();

    const reparse = store.historyArchiveReparsePrefixes.bind(store);
    let changes = 0;
    store.historyArchiveReparsePrefixes = async (...args) => {
      const prefixes = await reparse(...args);
      assert.equal(store.database.isTransaction, true);
      if (changes < 3) {
        const incoming = path.join(root, "replacement.db");
        const mtime = (await stat(source.filePath)).mtime;
        await copyFile(source.filePath, incoming);
        await utimes(incoming, mtime, mtime);
        await rename(incoming, source.filePath);
        changes++;
      }
      return prefixes;
    };
    await assert.rejects(store.sync(), { code: "SOURCE_UPDATE_PENDING" });
    assert.equal(changes, 3);
    assert.deepEqual(facts(options.databaseFile), original);
    assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_antigravity_holdings").get().n, 3);

    await store.sync();
    const recovered = facts(options.databaseFile);
    assert.deepEqual(recovered.slice(0, 3), original);
    assert.equal(recovered.length, 4);
    assert.equal(
      recovered.reduce((sum, row) => sum + row.total, 0),
      479,
    );
  } finally {
    store.close();
  }
});

test("Lite and Waifu attribute fork copies exactly once across report, compact index and persistent store", async (t) => {
  const { home, options, root } = await fixture(t);
  const original = conversationFixture(fixtureId(301), [
    { model: "fixture-model-a", usage: { input: 100, read: 13, output: 7 } },
  ]);
  const fork = {
    ...structuredClone(original),
    id: fixtureId(302),
    trajectory: fixtureId(303),
    references: [{ id: original.id, trajectory: original.trajectory, step: 0 }],
  };
  writeAntigravityConversation(home, original);
  const forkPath = writeAntigravityConversation(home, fork);
  await rm(home.usageLogPath);
  const manualOptions = { ...options, env: { CODEX_USAGE_ANTIGRAVITY: "0" } };
  assert.deepEqual(await lite.discoverAntigravityHomes(manualOptions), []);
  const { type, ...source } = await lite.classifyImportDirectory(home.path, manualOptions);
  assert.equal(type, "antigravity-home");
  assert.equal(source.usageLogPath, home.usageLogPath);
  assert.equal(
    (
      await lite.discoverAntigravityHomes({
        ...manualOptions,
        extraAntigravityHomes: home.path,
      })
    )[0].id,
    source.id,
  );
  const sourceOptions = { ...manualOptions, confirmedSources: [source] };
  for (const [ordinal, api, Store] of [
    [0, lite, UsageStore],
    [1, waifu, WaifuUsageStore],
  ]) {
    const report = await api.buildUsageReport(sourceOptions);
    const index = await api.buildUsageIndex(sourceOptions);
    assert.deepEqual(
      [report.events.length, index.events.length, report.sessions.length, index.sessionCount],
      [1, 1, 1, 1],
    );
    const [event] = report.events;
    const [row] = index.events;
    assert.equal(event.sessionId, original.id);
    assert.equal(event.total.total, 120);
    assert.deepEqual(
      [row.h, row.s, row.m].map((key) => index.strings[key]),
      [source.id, original.id, event.model],
    );
    assert.deepEqual(
      [row.t, row.total, row.input, row.cached, row.output, row.detailMask],
      [
        Date.parse(event.timestamp),
        event.total.total,
        event.total.input,
        event.total.cached,
        event.total.output,
        event.detailMask,
      ],
    );

    const databaseFile = path.join(root, `fork-${ordinal}.sqlite`);
    const store = new Store({ ...sourceOptions, databaseFile });
    try {
      await store.sync();
      assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_antigravity_holdings").get().n, 2);
      assert.equal(facts(databaseFile).length, 1);
      assert.partialDeepStrictEqual(facts(databaseFile)[0], {
        source_path: source.usageLogPath,
        source_event_id: event.sourceEventId,
        model: event.model,
        total: 120,
        detail_mask: event.detailMask,
      });
      assert.equal((await store.summarize({ preset: "all" })).totals.total, 120);
      if (ordinal === 0) {
        createAntigravityHome(home.path, home.id);
        // The original is readable and empty. The missing fork still holds its copy.
        const held = path.join(root, "held-fork.db");
        await rename(forkPath, held);
        writeAntigravityConversation(home, conversationFixture(original.id));
        await store.sync();
        assert.equal(store.database.prepare("SELECT COUNT(*) n FROM usage_antigravity_holdings").get().n, 1);
        assert.equal(facts(databaseFile)[0].source_event_id, event.sourceEventId);

        writeAntigravityConversation(home, conversationFixture(fork.id));
        await store.sync();
        assert.deepEqual(facts(databaseFile), []);
        writeAntigravityConversation(home, original);
        writeAntigravityConversation(home, fork);
        await rm(home.usageLogPath);
      }
    } finally {
      store.close();
    }
  }
});

for (const [edition, createServer] of [
  ["Lite", createUsageServer],
  ["Waifu", createWaifuServer],
]) {
  test(`${edition} keeps discovered Antigravity homes non-removable through registration and reload`, async (t) => {
    const runtime = await resolveBrowserRuntime();
    if (!runtime) return t.skip("No local browser runtime");
    const { home, start } = await fixture(t);
    writeAntigravityCompactionFixture(home);
    const url = await start(createServer);
    const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(() => localStorage.setItem("codexUsageAutoRefresh", "off"));
    await page.goto(url);
    await page.locator("#addImportButton").click();
    const candidate = page.locator("#importCandidates .source-option");
    assert.equal(await candidate.locator("strong").textContent(), "Antigravity");
    assert.equal(await candidate.locator("input").inputValue(), home.path);
    await page.locator("#submitImportButton").click();
    const registered = page.locator("#sourcePicker .source-option");
    assert.equal(await registered.locator("strong").textContent(), "Antigravity");
    assert.equal(
      await registered.locator("input").getAttribute("data-source-id"),
      (await lite.classifyImportDirectory(home.path)).id,
    );
    const row = page.locator("#homeList .home-row");
    assert.equal(await row.locator("strong").textContent(), "Antigravity");
    if (edition === "Lite") assert.equal(await row.locator(".home-path").textContent(), home.path);
    else {
      assert.equal(await row.locator(".home-path").count(), 0);
      assert.ok(!(await row.innerText()).includes(home.path));
      assert.equal(await registered.locator(".source-option-path").textContent(), home.path);
      assert.equal(await page.locator("#sourcePicker .home-remove").count(), 0);
    }
    assert.equal(await row.locator("[data-import-action=remove]").count(), 0);
    for (const window of ["quota_5h", "quota_week"]) {
      assert.equal(await page.locator(`button[data-quota-mode="${window}"]`).isDisabled(), true);
    }
    await page.reload();
    await row.waitFor();
    if (edition === "Waifu") await page.locator("#addImportButton").click();
    if (edition === "Lite") assert.equal(await row.locator(".home-path").textContent(), home.path);
    else {
      assert.equal(await row.locator(".home-path").count(), 0);
      assert.ok(!(await row.innerText()).includes(home.path));
      assert.equal(await registered.locator(".source-option-path").textContent(), home.path);
      assert.equal(await page.locator("#sourcePicker .home-remove").count(), 0);
    }
    assert.equal(await row.locator("[data-import-action=remove]").count(), 0);
  });
}

test("Windows acquisition falls back to a full Antigravity inventory before issuing a receipt", async (t) => {
  const { home, options } = await fixture(t);
  writeAntigravityCompactionFixture(home);
  const store = new UsageStore(options);
  try {
    await store.open();
    const native = {
      journal: async () => ({ volume: "v", journalId: "1", nextUsn: "2" }),
      changes: () => assert.fail("Antigravity dependency changes require full inventory"),
      object: () => assert.fail("Antigravity files cannot be certified by an anchor object"),
      resolve: () => assert.fail("Antigravity dependency changes require full inventory"),
    };
    store.sourceProof.provider = async () => native;
    const result = await store.sync();
    assert.equal(result.acquisition, undefined);
    assert.equal(result.fileCount, 1);
    assert.equal(facts(options.databaseFile).length, 3);

    const acquisition = store.sourceAcquisition;
    acquisition.state = () => ({ homes: [home], warnings: [] });
    assert.equal(await acquisition.checkUnchanged(options), null);
    assert.match(acquisition.work.reason, /Antigravity.*full inventory/);
  } finally {
    store.close();
  }
});
