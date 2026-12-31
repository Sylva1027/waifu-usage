import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { sha256, validateManifest } from "./package-release.mjs";

const hosts = new Map([
  ["windows", "win32"],
  ["ubuntu-24.04", "linux"],
  ["macos-15", "darwin"],
]);

export function matchReceipts(manifest, archive, reports) {
  const variant = validateManifest(manifest);
  assert.equal(sha256(archive), variant.sha256, "ZIP digest differs from release manifest");
  let totals;
  for (const [host, platform] of hosts) {
    const report = reports[host];
    assert.equal(report?.platform, platform, host);
    assert.equal(report.status, "passed", host);
    assert.equal(report.browser, "passed", host);
    assert.deepEqual(Object.keys(report.editions), ["waifu"]);
    const result = report.editions.waifu;
    assert.equal(result.name, "waifu-usage");
    assert.equal(result.version, variant.version);
    assert.equal(result.releaseVersion, variant.releaseVersion);
    assert.equal(result.zipSha256, variant.sha256, "Different archive on " + host);
    assert.equal(result.files, Object.keys(variant.files).length);
    assert.equal(result.native.receipt, "passed");
    assert.equal(result.native.sha256, variant.native.sha256);
    if (platform === "win32") {
      for (const key of ["pairedLocks", "denyWriteDeleteRenameReplace", "released"])
        assert.equal(result.native[key], "passed", key);
    }
    assert.deepEqual(result.browser.map((page) => page.locale).sort(), ["en-US", "zh-CN"]);
    for (const page of result.browser) {
      assert.equal(page.errors, 0);
      assert.equal(page.pricing, "passed");
      assert.ok(page.skinRequests > 0);
    }
    for (const key of ["help", "json", "summary", "historyBackupVerifyRestore", "gatewayEditionEntryExecutorStop"])
      assert.equal(result.cli[key], "passed", key);
    assert.equal(result.cli.backupProgramVersion, variant.version);
    assert.equal(result.cli.coldDashboard.autoRefresh, true);
    assert.equal(result.achievements.state, "ready");
    assert.ok(result.achievements.rows > 0);
    assert.ok(result.totals.total > 0);
    totals ??= result.totals;
    assert.deepEqual(result.totals, totals, "Fixture totals differ on " + host);
  }
  return { filename: variant.filename, sha256: variant.sha256, platforms: [...hosts.values()], totals };
}

export async function checkCandidate(directory) {
  const read = async (host, file) => JSON.parse(await readFile(path.join(directory, host, file), "utf8"));
  const manifest = await read("windows", "release-manifest.json");
  const variant = validateManifest(manifest);
  const windows = path.join(directory, "windows");
  assert.deepEqual(
    (await readdir(windows)).filter((file) => /\.zip$/i.test(file)),
    [variant.filename],
  );
  const reports = {};
  for (const host of hosts.keys()) reports[host] = await read(host, "acceptance-browser.json");
  return matchReceipts(manifest, await readFile(path.join(windows, variant.filename)), reports);
}

if (import.meta.main) {
  console.log(JSON.stringify(await checkCandidate(process.argv[2] ?? "output/release-candidate"), null, 2));
}
