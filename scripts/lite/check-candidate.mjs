import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sha256, validateManifest } from "../package-release.mjs";

const platforms = { lite: "win32", "ubuntu-24.04": "linux", "macos-15": "darwin" };

// Each acceptance run has its own fixture paths, so the common contract digest
// can differ. Bind all three receipts to the exact ZIP and common counts.
export function checkLiteReceipts(variant, receipts) {
  let totals;
  for (const [folder, platform] of Object.entries(platforms)) {
    const report = receipts[folder];
    assert.equal(report?.platform, platform, `Missing or misplaced ${platform} receipt`);
    assert.equal(report.status, "passed", platform);
    assert.equal(report.browser, "passed", platform);
    assert.deepEqual(Object.keys(report.editions), ["lite"]);
    const result = report.editions.lite;
    assert.equal(result.zipSha256, variant.sha256, `Different ZIP tested on ${platform}`);
    assert.equal(result.version, variant.version);
    assert.equal(result.releaseVersion, variant.releaseVersion);
    assert.equal(result.files, Object.keys(variant.files).length);
    assert.equal(result.moduleBoundary.forbidden, 0);
    assert.equal(result.cli.historyBackupVerifyRestore, "passed");
    assert.equal(result.cli.backupProgramVersion, variant.version);
    assert.equal(result.native.sha256, variant.native.sha256);
    assert.equal(result.native.receipt, "passed");
    if (platform === "win32") assert.equal(result.native.pairedLocks, "passed");
    assert.deepEqual(result.browser.map((page) => page.locale).sort(), ["en-US", "zh-CN"]);
    for (const page of result.browser) {
      assert.deepEqual(page.errors, []);
      assert.deepEqual(page.forbiddenRequests, []);
    }
    assert.ok(result.totals.total > 0);
    totals ??= result.totals;
    assert.deepEqual(result.totals, totals, `Fixture totals differ on ${platform}`);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  assert.equal(process.argv.length, 3, "Usage: node scripts/lite/check-candidate.mjs <directory>");
  const load = async (dir, file) => readFile(path.join(process.argv[2], dir, file));
  const manifest = JSON.parse(await load("lite", "release-manifest.json"));
  validateManifest(manifest, "lite");
  const variant = manifest.variants.lite;
  assert.equal(sha256(await load("lite", variant.filename)), variant.sha256);
  const receipts = {};
  for (const folder of Object.keys(platforms))
    receipts[folder] = JSON.parse(await load(folder, "acceptance-browser.json"));
  checkLiteReceipts(variant, receipts);
  console.log(variant.filename, variant.sha256, "verified on", Object.values(platforms).join(", "));
}
