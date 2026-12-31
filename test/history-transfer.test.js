import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { UsageStore } from "../src/usage-store.js";
import { verifyHistoryBackup } from "../src/history-backup.js";

// Frozen, synthetic, one-event database from the published 2.0.0 ZIP.
// Compiled helpers and the producing checkout are unnecessary for this test.
test("the CLI verifies and restores the independent unpriced-v3 fixture without the original source", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "history-transfer-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const name = "unpriced-v3";
  const read = (ext) => readFile(new URL("./fixtures/history/" + name + ext, import.meta.url));
  const file = path.join(home, name + ".sqlite");
  const data = gunzipSync(await read(".sqlite.gz"));
  await writeFile(file, data);
  await writeFile(path.join(home, name + ".manifest.json"), await read(".manifest.json"));
  const { manifest } = await verifyHistoryBackup(file);
  assert.equal(manifest.formatVersion, 3);
  assert.equal(manifest.programVersion, "2.0.0");
  assert.equal(manifest.database.sha256, "805354edba0ea12003a5970354ad47b3946753f67803f73a338404f59b9665b1");
  const cli = (...args) =>
    promisify(execFile)(process.execPath, ["src/cli.js", "history", ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      windowsHide: true,
    });
  await cli("verify", file);
  const restored = path.join(home, "restored.sqlite");
  await cli("restore", file, restored, "--home-dir", home);
  await assert.rejects(cli("restore", file, restored, "--home-dir", home));
  const db = new DatabaseSync(restored, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT SUM(total) n FROM events").get().n, 137);
  } finally {
    db.close();
  }
  const store = new UsageStore({ homeDir: home, env: {}, databaseFile: restored, automaticDiscoveryEnabled: false });
  try {
    await store.open();
    assert.equal(store.summarize({ preset: "all", bucket: "day" }).totals.total, 137);
  } finally {
    store.close();
  }
  // A user may explicitly choose a clean default destination. Its restored
  // SQLite application ID is not the same as that of a newly created index.
  const profile = path.join(home, ".waifu-usage");
  await mkdir(profile, { recursive: true });
  await cli("restore", file, path.join(profile, "usage-index.sqlite"), "--home-dir", home);
  const selected = new UsageStore({ homeDir: home, env: {}, automaticDiscoveryEnabled: false });
  try {
    await selected.open();
    assert.equal(selected.summarize({ preset: "all", bucket: "day" }).totals.total, 137);
  } finally {
    selected.close();
  }
  assert.deepEqual(await readFile(file), data);
});
