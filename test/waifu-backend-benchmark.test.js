import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";

test("offline Waifu benchmark compares independent imports, mutations, historical reads and reopen", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["scripts/waifu/benchmark.mjs", "--size=small", "--samples=2", "--baseline=."],
    { cwd: new URL("../", import.meta.url), timeout: 120_000, windowsHide: true },
  );
  const report = JSON.parse(stdout);
  assert.equal(report.format, 1);
  assert.equal(report.matched, true);
  assert.equal(report.inventory.events, 257);
  assert.equal(report.inventory.files, 9);
  assert.equal(report.baseline.digest, report.current.digest);
  assert.match(report.current.digest, /^[a-f0-9]{64}$/);
  for (const metrics of [report.baseline, report.current]) {
    assert.ok(metrics.peakRssBytes > 0 && metrics.importedBytes > 0 && metrics.closedBytes > 0);
    assert.equal(metrics.timing.append.n, 2);
    assert.equal(metrics.timing.allReopened.n, 1);
    assert.equal(metrics.timing.historical.n, 1);
    assert.equal(metrics.timing.achievements.n, 1);
    for (const stage of Object.values(metrics.timing)) {
      assert.ok(stage.p50 >= 0 && stage.p50 <= stage.p95 && stage.p95 <= stage.max && stage.cpuP50 >= 0);
    }
  }
});
