import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { migrateProfile, PROFILE } from "../src/profile.js";
import { UsageStore } from "../src/usage-store.js";
import { createHash } from "node:crypto";
import { AchievementStore } from "../src/achievement-store.js";
import { readPricingSourceCatalogs, savePricingSourceCatalogs } from "../src/pricing-catalog-store.js";

function setup(t) {
  const homeDir = mkdtempSync(path.join(tmpdir(), "upgrade-"));
  const legacy = path.join(homeDir, ".codex-usage");
  const target = path.join(homeDir, PROFILE);
  const file = "usage-index.sqlite";
  const original = path.join(legacy, file);
  const active = path.join(target, file);
  const registry = path.join(homeDir, ".codex-usage", "services.json");
  mkdirSync(legacy, { recursive: true });
  const options = {
    homeDir,
    env: {},
    importDirs: [],
    extraHomes: path.join(homeDir, "logs"),
    automaticDiscoveryEnabled: false,
    pricingRefreshSchedulerEnabled: false,
  };
  const old = new UsageStore({
    ...options,
    databaseFile: original,
    importStoreFile: path.join(legacy, "imports.json"),
    codexQuotaFile: path.join(legacy, "codex-quota.json"),
  });
  t.after(() => {
    old.close();
    rmSync(homeDir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { homeDir, legacy, target, original, active, registry, options, old };
}

test("upgrade preserves committed WAL facts and settings after the original logs disappear, exactly once", async (t) => {
  const { legacy, target, original, active, options, old } = setup(t);
  const logs = path.join(options.extraHomes, "sessions");
  mkdirSync(logs, { recursive: true });
  const rows = [
    { type: "session_meta", payload: { id: "upgrade-session", source: "cli", cwd: options.homeDir } },
    { type: "turn_context", payload: { model: "gpt-6-sol" } },
    {
      type: "event_msg",
      timestamp: new Date(Date.now() - 86400000).toISOString(),
      payload: { type: "token_count", info: { last_token_usage: { total_tokens: 137 } } },
    },
  ];
  writeFileSync(path.join(logs, "upgrade.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  await old.sync();
  renameSync(options.extraHomes, options.extraHomes + "-gone");
  const settings = {
    "imports.json": { version: 2, imports: old.publishedUsageHomes() },
    "codex-quota.json": { formatVersion: 1, snapshots: [], lastAttemptAtMs: 0, recoveryEnabled: true },
    "pricing.json": { version: 1 },
    "pricing-auto.json": { version: 1 },
  };
  for (const [key, value] of Object.entries(settings)) writeFileSync(path.join(legacy, key), JSON.stringify(value));
  for (const key of ["usage.jsonl", "services.json.lock", "scratch.tmp"])
    writeFileSync(path.join(legacy, key), "ignore");
  old.writeMeta("pending_wal", "committed");
  const bytes = readFileSync(original);
  const wal = readFileSync(original + "-wal");
  assert.ok(wal.length > 32);
  migrateProfile(options);
  assert.deepEqual(readFileSync(original), bytes);
  assert.deepEqual(readFileSync(original + "-wal"), wal);
  for (const [key, value] of Object.entries(settings))
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, key), "utf8")), value);
  assert.equal(
    readdirSync(target).some((f) => /scratch|services|usage\.jsonl|\.lock$/.test(f)),
    false,
  );
  old.close();
  const current = new UsageStore(options);
  try {
    await current.open();
    assert.equal(current.databaseFile, active);
    assert.equal(current.readMetaRaw("pending_wal"), "committed");
    assert.equal(current.database.prepare("SELECT SUM(total) n FROM events").get().n, 137);
    current.writeMeta("pending_wal", "newer");
  } finally {
    current.close();
  }
  writeFileSync(path.join(legacy, "imports.json"), "{");
  migrateProfile(options);
  const db = new DatabaseSync(active, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT value FROM store_meta WHERE key='pending_wal'").get().value, "newer");
  } finally {
    db.close();
  }
});

test("stop the old service first, preserve custom paths, retry damaged settings without a partial profile", async (t) => {
  const { homeDir, legacy, target, original, active, registry, options, old } = setup(t);
  await old.open();
  old.close();
  writeFileSync(registry, JSON.stringify({ services: [{ pid: process.pid, homeDir, edition: "waifu" }] }));
  migrateProfile({ ...options, databaseFile: path.join(homeDir, "custom.sqlite") });
  migrateProfile({ ...options, importContext: {} });
  assert.throws(() => migrateProfile(options), /stop the previous/);
  writeFileSync(registry, JSON.stringify({ services: [{ pid: process.pid, homeDir, edition: "different" }] }));
  const invalid = path.join(legacy, "imports.json");
  writeFileSync(invalid, "{");
  assert.throws(() => migrateProfile(options), SyntaxError);
  assert.ok(!existsSync(target));
  assert.ok(!readdirSync(homeDir).some((f) => f.includes(".import-")));
  writeFileSync(invalid, '{"version":2,"imports":[]}');
  mkdirSync(target);
  const conflict = path.join(target, "imports.json");
  writeFileSync(conflict, "new");
  assert.throws(() => migrateProfile(options), /incomplete/);
  assert.equal(readFileSync(conflict, "utf8"), "new");
  renameSync(conflict, path.join(homeDir, "saved"));
  migrateProfile(options);
  assert.ok(existsSync(active) && existsSync(original));
  renameSync(active, path.join(homeDir, "missing"));
  assert.throws(() => migrateProfile(options), /missing migrated index/);
});

test("unrecognized, truncated and orphan databases cannot be silently replaced with a fresh profile", async (t) => {
  const { target, original, options, old } = setup(t);
  await old.open();
  old.close();
  const db = new DatabaseSync(original);
  db.exec("PRAGMA application_id=123456");
  db.close();
  assert.throws(() => migrateProfile(options), /unrecognized/);
  writeFileSync(original, "partial data");
  assert.throws(() => migrateProfile(options));
  renameSync(original, original + "-wal");
  assert.throws(() => migrateProfile(options), /orphan WAL/);
  assert.ok(!existsSync(target));
});

test("check external history before enabling the complete profile, preserving achievements and catalogs", async (t) => {
  const { homeDir, legacy, target, options, old } = setup(t);
  await old.open();
  const archive = path.join(homeDir, "external.sqlite");
  const content = "external segment test bytes";
  const hash = createHash("sha256").update(content).digest("hex");
  old.database.prepare("INSERT INTO archive_segments VALUES(?,?,?,1,2,1,3)").run(hash, archive, hash);
  old.close();
  writeFileSync(path.join(homeDir, "external.manifest.json"), JSON.stringify({ database: { sha256: hash } }));
  assert.throws(() => migrateProfile(options), { code: "ENOENT" });
  writeFileSync(archive, "changed");
  assert.throws(() => migrateProfile(options), /external history/);
  assert.ok(!existsSync(target));
  writeFileSync(archive, content);
  const catalog = [{ id: "A01", tiers: ["bronze", "silver", "gold"] }];
  const achievement = (dir) => new AchievementStore({ databaseFile: path.join(dir, "achievements.sqlite"), catalog });
  const source = achievement(legacy);
  const initial = source.open({
    enabledAt: Date.now(),
    timeZone: "Asia/Shanghai",
    rulesVersion: "R7-production-1",
    catalogHash: "hash",
    profileId: "isolated-profile",
  });
  source.close();
  const catalogs = { sample: { fetchedAt: new Date().toISOString(), payload: { model: "local" } } };
  await savePricingSourceCatalogs(path.join(legacy, "pricing-sources.sqlite"), catalogs);
  mkdirSync(path.join(legacy, "agent"));
  writeFileSync(path.join(legacy, "agent", "active.sqlite"), "unrelated");
  migrateProfile(options);
  assert.ok(!existsSync(path.join(target, "agent")));
  const migrated = achievement(target);
  try {
    assert.deepEqual(migrated.open(), initial);
  } finally {
    migrated.close();
  }
  assert.deepEqual(readPricingSourceCatalogs(path.join(target, "pricing-sources.sqlite")), catalogs);
});

test("a failed copy leaves both the source and interrupted attempts intact and can be retried", async (t) => {
  const { homeDir, legacy, target, original, active, options, old } = setup(t);
  await old.open();
  old.close();
  const before = readFileSync(original);
  writeFileSync(path.join(legacy, "imports.json"), '{"version":2,"imports":[]}');
  const interrupted = path.join(homeDir, PROFILE + ".import-stale");
  mkdirSync(interrupted);
  writeFileSync(path.join(interrupted, "incomplete"), "partial");
  const copy = fs.copyFileSync;
  const mock = t.mock.method(fs, "copyFileSync", (source, ...rest) => {
    if (source === original) throw Object.assign(new Error("storage full"), { code: "ENOSPC" });
    return copy(source, ...rest);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => migrateProfile(options), { code: "ENOSPC" });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(!existsSync(target));
  assert.deepEqual(readFileSync(original), before);
  assert.equal(readFileSync(path.join(interrupted, "incomplete"), "utf8"), "partial");
  migrateProfile(options);
  assert.ok(existsSync(active));
});

test("a different SQLite database at the default destination is never initialized as a usage index", async (t) => {
  const { target, original, active, options, old } = setup(t);
  await old.open();
  old.close();
  const oldBytes = readFileSync(original);
  mkdirSync(target);
  const foreign = new DatabaseSync(active);
  foreign.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO notes(value) VALUES('keep me')");
  foreign.close();
  const before = readFileSync(active);
  const store = new UsageStore(options);
  await assert.rejects(store.open(), /unrecognized usage database/);
  store.close();
  assert.deepEqual(readFileSync(active), before);
  assert.deepEqual(readFileSync(original), oldBytes);
  assert.deepEqual(readdirSync(target), ["usage-index.sqlite"]);
  renameSync(target, target + ".kept");
  migrateProfile(options);
  assert.ok(existsSync(active));
});

test("dashboard discovery can reuse a worker before first schema initialization completes", (t) => {
  const { target, active, options } = setup(t);
  mkdirSync(target);
  const starting = new DatabaseSync(active);
  try {
    // A just-started worker owns this file, first while empty, then before the
    // version is set. A concurrent CLI looking up its URL must not open it.
    migrateProfile(options);
    starting.exec("CREATE TABLE store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT");
    const before = readFileSync(active);
    migrateProfile(options);
    assert.deepEqual(readFileSync(active), before);
    assert.equal(starting.prepare("PRAGMA user_version").get().user_version, 0);
  } finally {
    starting.close();
  }
});
