import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createUsageServer } from "../src/server.js";
import { createUsageServer as createLiteServer } from "../src/server-lite.js";
import { createIndexedDashboardReader } from "../src/indexed-dashboard.js";
import { sourceId } from "../src/usage-sources.js";
import { UsageSummaryCache } from "../src/usage-summary-cache.js";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";

const dashboard = "/api/usage?view=dashboard&preset=all";
async function running(start, fixture) {
  const server = start({ ...createPaletteServerOptions(fixture), achievementsEnabled: false });
  await listenOnFetchPort(server);
  return {
    get: async (route) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`);
      return { status: response.status, data: response.status === 204 ? null : await response.json() };
    },
    close: () => server.close(),
  };
}

async function projectSource(fixture) {
  const { imports } = JSON.parse(await readFile(fixture.importStoreFile, "utf8"));
  const source = imports.find((item) => item.kind === "project-log");
  const file = source.usageLogPath || path.join(source.path, ".codex-usage", "usage.jsonl");
  const event = JSON.parse((await readFile(file, "utf8")).split("\n")[0]);
  return {
    path: source.path,
    append: (id, tokens) =>
      appendFile(
        file,
        `${JSON.stringify({ ...event, request_id: id, session_id: id, usage: { input: tokens, output: 0, total: tokens } })}\n`,
      ),
  };
}
async function prepared(t, start = createUsageServer) {
  const fixture = await createPaletteFixture();
  let serving;
  t.after(async () => {
    try {
      await serving?.close();
    } finally {
      await fixture.close();
    }
  });
  const cold = await running(start, fixture);
  try {
    const { status, data } = await cold.get(`${dashboard}&allowIndexed=1`);
    assert.equal(status, 200);
    assert.equal(data.provisional, undefined, "an empty database cannot publish a provisional zero");
    assert.equal(data.summary.totals.total, 242800);
  } finally {
    await cold.close();
  }
  return {
    ...fixture,
    async reopen() {
      serving = await running(start, fixture);
      return serving;
    },
  };
}

for (const [edition, start] of [
  ["Waifu", createUsageServer],
  ["Lite", createLiteServer],
]) {
  test(`${edition} first live dashboard can show only the indexed facts, then adds the new source event`, async (t) => {
    const fixture = await prepared(t, start);
    const source = await projectSource(fixture);
    await source.append("new-after-index", 42);
    const api = await fixture.reopen();
    const { status, data } = await api.get(`${dashboard}&allowIndexed=1`);
    assert.equal(status, 200);
    assert.equal(data.provisional, true);
    assert.equal(data.summary.totals.total, 242800);
    assert.equal(data.summary.quota, null);
    assert.equal(data.metadata.eventCount, 12);
    assert.equal(data.updatePending, true);
    assert.equal(data.fingerprint, "");
    assert.equal(data.usageVersion, null);
    assert.equal(data.checkedAt, null);
    assert.equal(data.snapshotId, null);
    assert.equal(data.summary.costEstimate, undefined);
    assert.equal(data.achievementShareReceipt, undefined);
    assert.ok(data.indexedAt && data.summary.timeline.length && data.periodComparison.models.length);
    const confirmed = await api.get(dashboard);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.provisional, undefined);
    assert.equal(confirmed.data.metadata.eventCount, 13);
    assert.equal(confirmed.data.summary.totals.total, 242842);
  });
}

test("a strict 409 still permits an updated indexed dashboard after new events commit to an already open store", async (t) => {
  const fixture = await prepared(t);
  const api = await fixture.reopen();
  const source = await projectSource(fixture);
  const refresh = `${dashboard}&allowIndexed=1&refreshIndexed=1`;
  assert.equal((await api.get(`${dashboard}&allowIndexed=1`)).data.provisional, true);
  assert.equal((await api.get(dashboard)).data.summary.totals.total, 242800);
  assert.equal((await api.get(refresh)).status, 204, "a settled store needs no indexed retry");

  // Exercise the portable acquisition path. Append actual input and change an auxiliary file in the
  // interval between source observation and the worker's sync, so the server cannot certify them together.
  let observations = 0;
  const resume = Promise.withResolvers();
  const readState = UsageSummaryCache.prototype.readSourceState;
  t.mock.method(UsageSummaryCache.prototype, "readCertifiedSourceState", async () => null);
  t.mock.method(UsageSummaryCache.prototype, "readSourceState", async function (...args) {
    if (++observations > 2) await resume.promise;
    const state = await readState.apply(this, args);
    if (observations === 1) {
      await source.append("during-acquisition", 37);
      await writeFile(path.join(source.path, "config.json"), "{}\n");
    }
    return state;
  });
  try {
    await source.append("before-acquisition", 5);
    const pending = await api.get(dashboard);
    assert.equal(pending.status, 409, JSON.stringify(pending.data));
    assert.equal(pending.data.code, "SOURCE_UPDATE_PENDING");
    const preview = await api.get(refresh);
    assert.equal(preview.status, 200);
    assert.equal(preview.data.summary.totals.total, 242842);
    assert.equal(preview.data.metadata.eventCount, 14);
    assert.equal(preview.data.provisional, true);
    assert.equal(preview.data.updatePending, true);
    assert.equal(preview.data.usageVersion, null);
    assert.equal(preview.data.checkedAt, null);
    assert.equal(preview.data.snapshotId, null);
    assert.equal(preview.data.achievementShareReceipt, undefined);
  } finally {
    t.mock.restoreAll();
    resume.resolve();
  }
  // The normal retry clears the pending flag; a subsequent explicit retry cannot start another scan.
  let confirmed;
  for (let attempt = 0; attempt < 30; attempt++) {
    confirmed = await api.get(dashboard);
    if (confirmed.status === 200) break;
    assert.equal(confirmed.data.code, "SOURCE_UPDATE_PENDING");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.provisional, undefined);
  assert.equal(confirmed.data.summary.totals.total, 242842);
  assert.equal((await api.get(refresh)).status, 204);
});

test("indexed replies respect the requested window and exclusions, and reject unsupported source or archive state", async (t) => {
  const fixture = await prepared(t);
  const sources = JSON.parse(await readFile(fixture.importStoreFile, "utf8")).imports;
  const source = sources.find((item) => item.kind === "project-log");
  const reader = createIndexedDashboardReader();
  t.after(() => reader.close());
  const filters = { preset: "all", bucket: "day", calendarZone: "local", excludeHomes: [] };
  const read = (scope = sources, range = filters) =>
    reader.read({
      databaseFile: fixture.databaseFile,
      sources: scope,
      filters: range,
      now: "2026-11-29T12:00:00.000Z",
    });
  const today = await read(sources, { ...filters, preset: "today", bucket: "hour" });
  assert.equal(today.summary.totals.total, 0);
  assert.equal(today.summary.range.preset, "today");
  const [first, superseded, latest] = await Promise.all([
    read(),
    read(sources, { ...filters, preset: "month" }),
    read(sources, { ...filters, preset: "today", bucket: "hour" }),
  ]);
  assert.equal(first.summary.totals.total, 242800);
  assert.equal(superseded, null);
  assert.equal(latest.summary.range.preset, "today");
  assert.equal(latest.summary.totals.total, 0);
  const withheld = await read(sources, { ...filters, excludeHomes: [source.id] });
  assert.equal(withheld.summary.totals.total, 0);
  assert.deepEqual(withheld.periodComparison.models, []);
  assert.equal(await read(sources.filter((s) => s.id !== source.id)), null);
  assert.equal(await read(sources.map((s) => (s.id === source.id ? { ...s, path: fixture.pickedPath } : s))), null);
  assert.equal(
    await read(
      sources.map((s) => (s.id === source.id ? { ...s, usageLogPath: path.join(fixture.pickedPath, "elsewhere") } : s)),
    ),
    null,
  );
  assert.equal(await read(sources, { ...filters, excludeHomes: ["not-authorized"] }), null);
  const granted = [...sources, { id: "new-grant", kind: "extra", label: "New source", path: fixture.pickedPath }];
  assert.equal((await read(granted)).summary.totals.total, 242800, "newly granted source has no indexed facts yet");
  const db = new DatabaseSync(fixture.databaseFile);
  try {
    db.prepare("INSERT INTO store_meta(key,value) VALUES('history_archive_event_authority','test')").run();
    assert.equal(await read(), null);
    db.prepare("DELETE FROM store_meta WHERE key='history_archive_event_authority'").run();
    db.exec("INSERT INTO usage_source_reparse SELECT path FROM source_files LIMIT 1");
    assert.equal(await read(), null);
  } finally {
    db.close();
  }
});

test("an unregistered indexed source is excluded from the preview without hiding registered usage", async (t) => {
  const fixture = await createPaletteFixture();
  t.after(() => fixture.close());
  const imports = JSON.parse(await readFile(fixture.importStoreFile, "utf8"));
  const kept = imports.imports.find((source) => source.kind === "project-log");
  const keptLog = kept.usageLogPath || path.join(kept.path, ".codex-usage", "usage.jsonl");
  const event = JSON.parse((await readFile(keptLog, "utf8")).split("\n")[0]);
  const revokedLog = path.join(fixture.pickedPath, ".codex-usage", "usage.jsonl");
  const revoked = {
    ...kept,
    id: sourceId(kept.kind, fixture.pickedPath),
    path: fixture.pickedPath,
    usageLogPath: revokedLog,
    label: "Revoked source",
  };
  await mkdir(path.dirname(revokedLog));
  await writeFile(
    revokedLog,
    `${JSON.stringify({ ...event, model: "revoked-source-model", project_root: revoked.path, cwd: revoked.path })}\n`,
  );
  await writeFile(fixture.importStoreFile, JSON.stringify({ ...imports, imports: [...imports.imports, revoked] }));
  const api = await running(createUsageServer, fixture);
  try {
    const indexed = await api.get(dashboard);
    assert.equal(indexed.status, 200);
    assert.equal(indexed.data.metadata.eventCount, 13);
  } finally {
    await api.close();
  }

  const reader = createIndexedDashboardReader();
  t.after(() => reader.close());
  const read = (excludeHomes = [], sources = imports.imports) =>
    reader.read({
      databaseFile: fixture.databaseFile,
      sources,
      filters: { preset: "all", bucket: "day", excludeHomes },
      now: "2026-11-29T12:00:00.000Z",
    });
  const complete = await read([], [...imports.imports, revoked]);
  const preview = await read();
  assert.equal(preview.summary.totals.total, 242800);
  assert.equal(preview.summary.eventCount, 12);
  assert.equal(
    preview.summary.timeline.reduce((total, point) => total + point.total.total, 0),
    242800,
  );
  assert.equal(preview.metadata.eventCount, 12);
  assert.equal(preview.metadata.sessionCount, complete.metadata.sessionCount - 1);
  assert.deepEqual(
    preview.metadata.homes.map((home) => home.id),
    [kept.id],
  );
  assert.ok(complete.periodComparison.models.some((model) => model.name === "revoked-source-model"));
  assert.ok(preview.periodComparison.models.every((model) => model.name !== "revoked-source-model"));
  const filtered = await read([kept.id]);
  assert.equal(filtered.summary.totals.total, 0);
  assert.equal(filtered.metadata.eventCount, 12);
  assert.deepEqual(filtered.periodComparison.models, []);
});

test("freezing, frozen snapshots, full detail and explicit non-dashboard reads keep their strict contract", async (t) => {
  const fixture = await prepared(t);
  const api = await fixture.reopen();
  const unknown = await api.get(`${dashboard}&allowIndexed=1&snapshot=expired`);
  assert.equal(unknown.status, 410);
  const conflict = await api.get(`${dashboard}&allowIndexed=1&freeze=1&detail=full`);
  assert.equal(conflict.status, 400);
  const frozen = await api.get(`${dashboard}&allowIndexed=1&freeze=1`);
  assert.equal(frozen.status, 200);
  assert.ok(frozen.data.snapshotId);
  assert.equal(frozen.data.provisional, undefined);
  const same = await api.get(`${dashboard}&allowIndexed=1&snapshot=${encodeURIComponent(frozen.data.snapshotId)}`);
  assert.deepEqual(same.data.summary.totals, frozen.data.summary.totals);
  assert.equal(same.data.snapshotId, frozen.data.snapshotId);
  assert.equal(same.data.provisional, undefined);
  const full = await api.get("/api/usage?preset=all&view=timeline&allowIndexed=1");
  assert.equal(full.status, 200);
  assert.ok(full.data.summary.homes);
  assert.equal(full.data.provisional, undefined);
});
