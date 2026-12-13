import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { distribution, resourceMetrics } from "../scripts/lite/metrics.mjs";

test("Lite benchmark keeps raw order and computes nearest-rank percentiles", () => {
  const values = Array.from({ length: 20 }, (_, i) => 20 - i);
  const stats = distribution(values);
  assert.deepEqual(stats, { n: 20, p50: 10, p95: 19, max: 20, values });
  assert.equal(values[0], 20);
  assert.throws(() => distribution([]));
  assert.throws(() => distribution([Number.NaN]));
});

test("Lite resource peak excludes retired executors and reports CPU for the observed idle window", () => {
  const idleStart = { time: 500, cpuUs: 10_000, rss: 70 };
  const idleEnd = { time: 1500, cpuUs: 12_000, rss: 60 };
  const cli = {
    role: "cli",
    points: [{ time: 0, cpuUs: 0, rss: 80 }, idleStart, idleEnd],
    idle: { idleStart, idleEnd },
    maxRssKiB: 1,
  };
  const worker = (start, rss) => ({
    role: "executor",
    points: [
      { time: start, rss, cpuUs: 0 },
      { time: start + 50, rss, cpuUs: 50 },
    ],
    maxRssKiB: 1,
  });
  const result = resourceMetrics([worker(100, 90), cli, worker(200, 100)]);
  assert.equal(result.sampledPeakRssBytes, 180);
  assert.equal(result.idleCliOneCorePercent, 0.2);
  assert.equal(result.workersDuringIdle, 0);
  assert.equal(resourceMetrics([cli, worker(510, 90)]).workersDuringIdle, 1);
  assert.throws(() => resourceMetrics([cli]), /Missing/);
});

test("small Lite benchmark verifies fresh, reopened, concurrent, appended and archived reads", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["scripts/lite/benchmark.mjs", "--size=small", "--samples=1", "--starts=1", "--idle-ms=150"],
    { cwd: new URL("../", import.meta.url), timeout: 120_000, windowsHide: true },
  );
  const report = JSON.parse(stdout);
  assert.equal(report.format, 1);
  assert.match(report.host.runtimeSha256, /^[a-f0-9]{64}$/);
  assert.equal(report.data.events, 4);
  assert.equal(report.data.appendedEvents, 1);
  assert.equal(report.data.archive.coldEvents, 2);
  assert.equal(report.data.archive.storage, "legacy");
  assert.equal(report.data.rollover.replayedEvents, 0);
  assert.ok(report.data.rollover.expiredEvents > 0 && report.data.rollover.retainedEvents > 0);
  assert.equal(report.data.rollover.expiredEvents + report.data.rollover.retainedEvents, 5);
  for (const key of [
    "coldToData",
    "reopenToData",
    "hotRead",
    "fourRefreshCycles",
    "appendCycle",
    "historyRead",
    "rolloverRead",
    "sqliteWindow",
  ]) {
    const metric = report.durationsMs[key];
    assert.deepEqual(metric.values, [metric.p50]);
    assert.ok(metric.p50 > 0);
  }
  assert.ok(report.resources.sampledPeakRssBytes > 0);
  assert.ok(report.resources.processes.some((p) => p.role === "executor"));
  assert.equal(report.browser, null);
});
