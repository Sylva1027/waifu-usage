import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createHistoryArchiveCandidate } from "../src/history-archive.js";
import { buildUsageReport, summarizeUsage } from "../src/usage-core.js";
import { STORE_SCHEMA_VERSION, UsageStore } from "../src/usage-store.js";

const ALL_TIME = { preset: "all", calendarZone: "utc" };

function claudeMessage(id, tokens, timestamp = "2026-05-31T23:30:00.000Z") {
  return JSON.stringify({
    type: "assistant",
    sessionId: "audit",
    timestamp,
    message: {
      id,
      model: "claude-sonnet-4-6",
      usage: { input_tokens: tokens, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  });
}

async function claudeFixture(t) {
  const parent = await realpath(tmpdir());
  const homeDir = await mkdtemp(path.join(parent, "usage-audit-upgrade-"));
  const homePath = path.join(homeDir, ".claude");
  const project = path.join(homePath, "projects", "audit");
  const file = path.join(project, "audit.jsonl");
  const storeOptions = { homeDir, env: {}, databaseFile: path.join(homeDir, "usage.sqlite") };
  const stores = [];
  t.after(async () => {
    for (const store of stores) store.close();
    assert.equal(path.dirname(await realpath(homeDir)), parent);
    await rm(homeDir, { recursive: true, force: true });
  });
  await mkdir(project, { recursive: true });
  return {
    homePath,
    file,
    storeOptions,
    open(env = {}) {
      const store = new UsageStore({ ...storeOptions, env });
      stores.push(store);
      return store;
    },
  };
}

function reopenAsV26(store) {
  store.database.exec(`
    UPDATE events SET source_event_id='';
    ALTER TABLE events DROP COLUMN cache_write_1h_tokens;
    DROP TABLE usage_claude_replays;
    DROP TABLE usage_source_parser_upgrades;
    PRAGMA user_version=26;
  `);
  store.close();
}

test("Claude 的较大快照移除后恢复另一个转录中的同一消息", async (t) => {
  const fixture = await claudeFixture(t);
  const peer = path.join(path.dirname(fixture.file), "peer.jsonl");
  await writeFile(fixture.file, `${claudeMessage("shared", 120)}\n`);
  await writeFile(peer, `${claudeMessage("shared", 160)}\n`);
  const original = fixture.open();
  await original.sync();
  assert.equal(original.summarize(ALL_TIME).totals.total, 160);
  original.close();

  await appendFile(fixture.file, `${claudeMessage("appended", 30)}\n`);
  const reopened = fixture.open();
  await reopened.sync();
  assert.equal(reopened.summarize(ALL_TIME).totals.total, 190);

  await writeFile(peer, `${claudeMessage("new", 30)}\n`);
  await reopened.sync();
  const direct = summarizeUsage(await buildUsageReport(fixture.storeOptions), ALL_TIME);
  const indexed = reopened.summarize(ALL_TIME);
  assert.equal(indexed.eventCount, 3);
  assert.equal(indexed.totals.total, 180);
  assert.deepEqual(indexed.totals, direct.totals);
});

test("Claude 改名追加后仍能读取同一文件已归档的记录", async (t) => {
  const fixture = await claudeFixture(t);
  const cutoff = Date.parse("2026-06-01T00:00:00Z");
  const tail = (id, tokens) => claudeMessage(id, tokens, "2026-06-01T02:00:00Z");
  await writeFile(fixture.file, `${claudeMessage("archived", 120)}\n${tail("hot", 80)}\n`);
  const original = fixture.open();
  await original.sync();

  const archiveFile = path.join(fixture.storeOptions.homeDir, "archive.sqlite");
  await createHistoryArchiveCandidate(original.database, archiveFile, {
    startMs: Date.parse("2026-05-31T00:00:00Z"),
    endMs: cutoff,
  });
  const { segmentId } = await original.registerHistoryArchiveCandidate(archiveFile);
  original.database
    .prepare("INSERT INTO store_meta VALUES (?,?)")
    .run("history_archive_event_authority", JSON.stringify({ formatVersion: 1, segmentIds: [segmentId] }));
  original.database.prepare("DELETE FROM events WHERE timestamp_ms<?").run(cutoff);
  original.commitStoreRevision("audit-archive-fixture");
  original.close();

  const renamed = path.join(path.dirname(fixture.file), "rotated.jsonl");
  await rename(fixture.file, renamed);
  await appendFile(renamed, `${tail("new", 60)}\n`);
  const reopened = fixture.open();
  await reopened.sync();
  assert.equal((await reopened.dashboardHistory(ALL_TIME)).summary.totals.total, 260);
  await appendFile(renamed, `${tail("next", 30)}\n`);
  await reopened.sync();
  const summary = (await reopened.dashboardHistory(ALL_TIME)).summary;
  assert.equal(summary.totals.total, 290);
  assert.equal(summary.eventCount, 4);
});

test("v26 冷归档重读可为同一时刻的 Claude 消息补齐缓存时长和消息 ID", async (t) => {
  const fixture = await claudeFixture(t);
  const start = Date.parse("2026-05-31T00:00:00Z");
  const cutoff = Date.parse("2026-06-01T00:00:00Z");
  const rows = ["one", "two"].map((id) => {
    const row = JSON.parse(claudeMessage(id, 100));
    Object.assign(row.message.usage, {
      cache_creation_input_tokens: 100_000,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100_000 },
    });
    return JSON.stringify(row);
  });
  await writeFile(fixture.file, `${rows.join("\n")}\n`);
  const original = fixture.open();
  await original.sync();
  reopenAsV26(original);

  const legacy = new DatabaseSync(fixture.storeOptions.databaseFile);
  try {
    const archive = path.join(fixture.storeOptions.homeDir, "archive-v26.sqlite");
    const manifest = await createHistoryArchiveCandidate(legacy, archive, { startMs: start, endMs: cutoff });
    const segmentId = manifest.database.sha256;
    legacy
      .prepare("INSERT INTO archive_segments VALUES (?,?,?,?,?,?,?)")
      .run(segmentId, archive, segmentId, start, cutoff, 2, 1);
    legacy
      .prepare("INSERT INTO store_meta VALUES (?,?)")
      .run("history_archive_event_authority", JSON.stringify({ formatVersion: 1, segmentIds: [segmentId] }));
    legacy.prepare("DELETE FROM events WHERE timestamp_ms<?").run(cutoff);
  } finally {
    legacy.close();
  }

  const reopened = fixture.open();
  await reopened.sync();
  const summary = (await reopened.dashboardHistory(ALL_TIME)).summary;
  assert.equal(summary.eventCount, 2);
  assert.equal(summary.totals.total, 200_200);
  assert.equal(summary.costEstimate.unpricedTokens, 200_000);
  assert.ok(Math.abs(summary.costEstimate.totalUsd - 0.0006) < 1e-12);
});

test("Claude 中段等长覆盖保留 mtime，重启首次同步仍重建用量", async (t) => {
  const fixture = await claudeFixture(t);
  const padding = JSON.stringify({ type: "system", message: "x".repeat(70 * 1024) });
  const contents = (tokens) => `${padding}\n${claudeMessage("middle", tokens)}\n${padding}\n`;
  const fixedTime = new Date("2026-05-31T23:31:00.000Z");
  await writeFile(fixture.file, contents(100));
  await utimes(fixture.file, fixedTime, fixedTime);
  const before = await stat(fixture.file);
  const original = fixture.open();
  await original.sync();
  assert.equal(original.summarize(ALL_TIME).totals.total, 100);
  original.close();

  await writeFile(fixture.file, contents(900));
  await utimes(fixture.file, fixedTime, fixedTime);
  const after = await stat(fixture.file);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);

  const reopened = fixture.open();
  assert.equal((await reopened.sync()).updatedFileCount, 1);
  assert.equal(reopened.summarize(ALL_TIME).totals.total, 900);
  assert.equal((await reopened.sync()).updatedFileCount, 0);
  assert.equal(reopened.summarize(ALL_TIME).totals.total, 900);
});

test("重启服务切换 UTC → Stockholm 后，本地日周月统计和最高日纪录都使用新时区", async (t) => {
  const priorZone = process.env.TZ;
  t.after(() => {
    if (priorZone === undefined) delete process.env.TZ;
    else process.env.TZ = priorZone;
  });
  process.env.TZ = "Etc/UTC";
  const fixture = await claudeFixture(t);
  await writeFile(
    fixture.file,
    `${claudeMessage("earlier", 100, "2026-05-30T10:00:00.000Z")}\n${claudeMessage("record", 900)}\n`,
  );
  const original = fixture.open();
  const filters = { calendarZone: "local", now: new Date("2026-05-31T23:45:00.000Z") };
  await original.sync();
  const may = original.summarize({ ...filters, preset: "today" });
  assert.equal(may.totals.total, 900);
  assert.equal(may.records.totalTokens.period, "2026-05-31");
  original.close();

  process.env.TZ = "Europe/Stockholm";
  const reopened = fixture.open();
  assert.equal((await reopened.sync()).updatedFileCount, 0);
  for (const preset of ["today", "week", "month"]) {
    const summary = reopened.summarize({ ...filters, preset });
    assert.equal(summary.totals.total, 900, preset);
    assert.equal(summary.records.totalTokens.period, "2026-06-01", preset);
    assert.equal(summary.records.totalTokens.unit, "day", preset);
    assert.equal(summary.records.totalTokens.value, 900, preset);
  }
  const utc = reopened.summarize({ ...filters, preset: "today", calendarZone: "utc" });
  assert.equal(utc.records.totalTokens.period, "2026-05-31");
});

test("Windows v26 旧索引合并指向同一物理 Claude 转录的大小写别名", {
  skip: process.platform !== "win32",
}, async (t) => {
  const fixture = await claudeFixture(t);
  await writeFile(fixture.file, `${claudeMessage("one", 120)}\n`);
  const original = fixture.open();
  await original.sync();

  const homeAlias = path.join(fixture.storeOptions.homeDir, ".CLAUDE");
  const fileAlias = path.join(homeAlias, path.relative(fixture.homePath, fixture.file));
  assert.equal(await realpath(fileAlias), await realpath(fixture.file));
  original.database
    .prepare(`INSERT INTO source_files (path, kind, home_id, home_label, home_path, size, mtime_ms, indexed_at)
      SELECT ?, kind, home_id, ?, ?, size, mtime_ms, indexed_at FROM source_files WHERE path=?`)
    .run(fileAlias, "Claude Code .CLAUDE", homeAlias, fixture.file);
  const columns = original.database
    .prepare("PRAGMA table_info(events)")
    .all()
    .map((column) => column.name)
    .filter(
      (column) => !["id", "source_path", "home_label", "source_event_id", "cache_write_1h_tokens"].includes(column),
    );
  original.database
    .prepare(`INSERT INTO events (source_path, home_label, ${columns.join(", ")})
      SELECT ?, ?, ${columns.join(", ")} FROM events WHERE source_path=?`)
    .run(fileAlias, "Claude Code .CLAUDE", fixture.file);
  assert.equal(original.database.prepare("SELECT SUM(total) AS total FROM events").get().total, 240);
  reopenAsV26(original);

  const env = { CLAUDE_CONFIG_DIR: homeAlias };
  const raw = await buildUsageReport({ ...fixture.storeOptions, env, importDirs: [homeAlias] });
  assert.equal(raw.homes.filter((home) => home.kind === "claude").length, 1);
  assert.equal(summarizeUsage(raw, ALL_TIME).totals.total, 120);
  const reopened = fixture.open(env);
  await reopened.sync();
  await reopened.sync();
  assert.equal(reopened.database.prepare("PRAGMA user_version").get().user_version, STORE_SCHEMA_VERSION);
  assert.deepEqual(
    reopened.database
      .prepare("SELECT path FROM source_files WHERE kind='claude'")
      .all()
      .map(({ path: value }) => value),
    [fixture.file],
  );
  const summary = reopened.summarize(ALL_TIME);
  assert.equal(summary.eventCount, 1);
  assert.equal(summary.totals.total, 120);
  assert.equal(summary.costEstimate.totalUsd, 0.00036);
});

test("v26 升级按完整日志前缀识别改名和追加，保留原日志已清理的独有用量", async (t) => {
  const fixture = await claudeFixture(t);
  const directory = path.dirname(fixture.file);
  const other = path.join(directory, "old-history.jsonl");
  const rotated = path.join(directory, "rotated.jsonl");
  const count = 320;
  const originalBytes = Buffer.from(
    `${Array.from({ length: count }, (_, i) => claudeMessage(`message-${i}`, 100)).join("\n")}\n`,
  );
  const missingBytes = Buffer.from(`${claudeMessage("historical-only", 40)}\n`);
  assert.ok(originalBytes.length > 64 * 1024 && originalBytes.length <= 128 * 1024);
  await writeFile(fixture.file, originalBytes);
  await writeFile(other, missingBytes);
  const original = fixture.open();
  await original.sync();
  const fingerprints = {};
  for (const [file, bytes] of [
    [fixture.file, originalBytes],
    [other, missingBytes],
  ]) {
    const before = await stat(file);
    const hash = createHash("sha256").update(bytes.subarray(0, 64 * 1024));
    if (bytes.length > 64 * 1024) hash.update(bytes.subarray(-64 * 1024));
    fingerprints[file] = `${bytes.length}:${before.mtimeMs}:${hash.digest("hex")}`;
  }
  original.writeMeta("usage_file_fingerprints", JSON.stringify(fingerprints));
  original.database.exec("DELETE FROM usage_source_catalog WHERE role='file';");
  reopenAsV26(original);
  await rename(fixture.file, rotated);
  await appendFile(rotated, `${claudeMessage("new", 200)}\n`);
  await rm(other);

  const reopened = fixture.open();
  await reopened.sync();
  await reopened.sync();
  const summary = reopened.summarize(ALL_TIME);
  assert.equal(summary.eventCount, count + 2);
  assert.equal(summary.totals.total, count * 100 + 240);
  assert.equal(reopened.database.prepare("SELECT total FROM events WHERE source_path=?").get(other).total, 40);
});
