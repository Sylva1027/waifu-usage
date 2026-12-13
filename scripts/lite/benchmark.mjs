import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../../src/history-archive.js";
import { liteStorageOptions } from "../../src/lite-storage.js";
import { createUsageServer } from "../../src/server-lite.js";
import { UsageStore } from "../../src/usage-store-lite.js";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";
import { measureLiteBrowser } from "../../test-support/lite-browser.mjs";
import { liteRequest, publishedDashboard, refreshLite, withLiteCli } from "../../test-support/lite-cli.mjs";
import { liteRuntimeFiles } from "../../test-support/lite-dependencies.mjs";
import { createLiteEditionFixture } from "../../test-support/lite-edition-fixture.mjs";
import { distribution, measureResources } from "./metrics.mjs";

const { values } = parseArgs({
  options: {
    size: { type: "string", default: "medium" },
    samples: { type: "string", default: "10" },
    starts: { type: "string", default: "3" },
    "idle-ms": { type: "string", default: "30000" },
    browser: { type: "boolean", default: false },
  },
});
function positive(name, max) {
  const n = Number(values[name]);
  assert.ok(Number.isInteger(n) && n > 0 && n <= max, `--${name} must be an integer from 1 to ${max}`);
  return n;
}
assert.ok(["small", "medium", "large"].includes(values.size), "Use --size small, medium or large");
const samples = positive("samples", 1000);
const starts = positive("starts", 100);
const idleMs = positive("idle-ms", 3_600_000);
const rows = { small: 0, medium: 5000, large: 25000 }[values.size];
// The largest and medium cases cover the same 83 1/3 days before the four
// seed events. Keep all initial rows recent, plus room for up to 1,000 appends.
const anchor = Date.now();
const spacingMs = 86_400_000;
const firstMs = anchor - 3 * spacingMs - 60_000;
const step = rows === 25000 ? 72_000 : 360_000;
const epoch = firstMs - rows * 4 * step;
const project = fileURLToPath(new URL("../../", import.meta.url));
const time = () => performance.now();
const nowUtc = new Date(anchor).toISOString();
const timings = {};
function record(name, ms) {
  timings[name] ??= [];
  timings[name].push(ms);
}
async function measure(name, run, count = samples, gap = 0) {
  for (let i = 0; i < count; i++) {
    if (gap) await wait(gap);
    const start = time();
    await run(i);
    record(name, time() - start);
  }
}

function event(ms) {
  const info = { last_token_usage: { total_tokens: 37, input_tokens: 37 } };
  return `${JSON.stringify({
    type: "event_msg",
    timestamp: new Date(ms).toISOString(),
    payload: { type: "token_count", info },
  })}\n`;
}
async function withData(run) {
  const f = createLiteEditionFixture({ firstMs, spacingMs });
  try {
    for (const [file, name] of f.rolloutFiles.entries()) {
      let text = "";
      for (let i = 0; i < rows; i++) {
        text += event(epoch + (i * 4 + file) * step);
        if ((i + 1) % 1000 === 0) {
          appendFileSync(name, text);
          text = "";
        }
      }
      if (text) appendFileSync(name, text);
    }
    return await run(f);
  } finally {
    f.close();
  }
}

async function read(base, appended = 0, active = true) {
  const { summary, periodComparison, metadata } = await liteRequest(base);
  assert.equal(metadata.retention?.days, active ? 92 : undefined);
  const added = rows * 4 + appended;
  const total = 310 + 37 * added;
  assert.deepEqual(summary.totals, { total, input: 230 + 37 * added, cached: 50, output: 50, reasoning: 7 });
  assert.equal(summary.eventCount, 4 + added);
  assert.equal(summary.sessionCount, 4);
  assert.equal(summary.cacheHitRate, 1 / 3);
  assert.equal(periodComparison.totals.all.total, total);
  return summary;
}

async function firstLaunch(f) {
  await withLiteCli(f, async ({ base, started, ready }) => {
    record("spawnToUrl", ready - started);
    await measure(
      "emptyRead",
      async () => {
        assert.equal((await liteRequest(base, publishedDashboard, 409)).code, "USAGE_INDEX_UNAVAILABLE");
      },
      1,
    );
    await measure("initialRefresh", () => refreshLite(base), 1);
    await measure("initialRead", () => read(base), 1);
    record("coldToData", time() - started);
  });
}

async function archive(f) {
  // Reindex the exact same fixture into a separate legacy database. The
  // active CLI profile must never acquire cold segments or archive authority.
  const store = new UsageStore(f.options);
  const segment = path.join(f.root, "segment.sqlite");
  const half = rows ? rows * 2 : 2;
  const startMs = rows ? epoch : Date.parse(f.events[0].timestamp);
  try {
    await store.sync();
    assert.equal(store.rollingRetention, false);
    await createHistoryArchiveCandidate(store.database, segment, {
      startMs,
      endMs: startMs + half * (rows ? step : spacingMs),
      pricingCatalog: null,
      serviceTierSnapshot: null,
    });
    const plan = await prepareHistoryArchiveCommit(store.database, segment);
    const { deletedEventCount } = await store.commitHistoryArchiveEvents(plan);
    assert.equal(deletedEventCount, half);
    return { storage: "legacy", coldEvents: half, segmentBytes: statSync(segment).size };
  } finally {
    store.close();
  }
}

async function rollover(f) {
  // Advance only the isolated benchmark's service clock until its first day
  // ages out. Check the surviving slice against raw SQL before collecting time.
  const firstDay = new Date(epoch);
  const localDay = (offset) => new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate() + offset);
  const next = localDay(92);
  const store = new UsageStore({ homeDir: f.root, retentionNow: nowUtc });
  try {
    await store.open();
    const db = store.database;
    const expected = db
      .prepare(`SELECT COUNT(*) AS n, SUM(total) AS total FROM events WHERE timestamp_ms>=?`)
      .get(+localDay(1));
    const expiredEvents = 4 + rows * 4 + samples - expected.n;
    assert.ok(expiredEvents > 0 && expected.n > 0);
    const all = (now) => store.dashboardHistory({ preset: "all", bucket: "day", now }, { includeDetails: false });
    assert.equal((await all(nowUtc)).summary.eventCount, 4 + rows * 4 + samples);
    store.options.retentionNow = next.toISOString();
    let after;
    await measure(
      "rolloverRead",
      async () => {
        after = await all(next);
      },
      1,
    );
    assert.equal(after.summary.eventCount, expected.n);
    assert.equal(after.summary.totals.total, expected.total);
    assert.equal(after.periodComparison.totals.all.total, expected.total);
    const replayedEvents = store.lastAllSummaryWork.readEvents;
    assert.equal(replayedEvents, 0);
    return { expiredEvents, retainedEvents: expected.n, replayedEvents };
  } finally {
    store.close();
  }
}

async function exercise(f) {
  const { databaseFile: db } = liteStorageOptions({ homeDir: f.root });
  const info = {
    events: rows * 4 + 4,
    sourceBytes: f.rolloutFiles.reduce((sum, p) => sum + statSync(p).size, 0),
  };
  await firstLaunch(f);
  for (let i = 0; i < starts; i++) {
    await withLiteCli(f, async ({ base, started, ready }) => {
      record("reopenToUrl", ready - started);
      await read(base);
      record("reopenToData", time() - started);
    });
  }
  let before;
  await withLiteCli(f, async ({ base }) => {
    await read(base);
    const cycle = async () => {
      await refreshLite(base);
      await read(base);
    };
    await measure("hotRead", () => read(base));
    await measure("refreshPost", () => refreshLite(base));
    await measure("refreshCycle", cycle);
    await measure("fourRefreshCycles", () => Promise.all(Array.from({ length: 4 }, cycle)));
    await measure("readAfter450", () => read(base), samples, 450);
    await measure("refreshAfter450", cycle, samples, 450);
    await measure("appendCycle", async (i) => {
      appendFileSync(f.rolloutFiles[0], event(anchor - samples + i));
      await refreshLite(base);
      before = await read(base, i + 1);
    });
    // The compatibility API's cache does not serve normal published dashboard reads.
    const cached = async () => {
      const response = await fetch(base + publishedDashboard.replace("&published=1", ""), {
        signal: AbortSignal.timeout(120_000),
      });
      const data = await response.json();
      assert.equal(response.status, 200, data.error);
      assert.deepEqual(data.summary.totals, before.totals);
      return response.headers.get("x-summary-cache");
    };
    info.cacheFirst = await cached();
    info.cacheReads = [];
    await measure("compatibilityRead", async () => {
      info.cacheReads.push(await cached());
    });
  });
  info.appendedEvents = samples;
  info.indexBytes = statSync(db).size;
  const sqlite = new DatabaseSync(db, { readOnly: true });
  try {
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get().n, info.events + samples);
    const query =
      "SELECT COUNT(DISTINCT json_array(home_id,session_id)) AS n, SUM(total) AS total FROM events WHERE timestamp_ms>=? AND timestamp_ms<?";
    const bounds = [epoch, anchor - samples];
    info.factPlan = sqlite
      .prepare(`EXPLAIN QUERY PLAN ${query}`)
      .all(...bounds)
      .map((row) => row.detail);
    const stmt = sqlite.prepare(query);
    await measure("sqliteWindow", () => {
      const result = stmt.get(...bounds);
      assert.equal(result.n, 4);
      assert.equal(result.total, 310 + rows * 4 * 37);
    });
  } finally {
    sqlite.close();
  }
  info.archive = await archive(f);
  const historyServer = createUsageServer(f.options);
  try {
    await listenOnFetchPort(historyServer);
    const base = `http://127.0.0.1:${historyServer.address().port}`;
    await refreshLite(base);
    const history = () => read(base, samples, false);
    let after;
    await measure(
      "firstHistoryRead",
      async () => {
        after = await history();
      },
      1,
    );
    for (const field of ["details", "timeline", "models", "channels"]) assert.deepEqual(after[field], before[field]);
    await measure("historyRead", history);
    await measure("fourHistoryReads", () => Promise.all(Array.from({ length: 4 }, history)));
  } finally {
    await historyServer.close();
  }
  info.rollover = await rollover(f);
  return info;
}

function environment() {
  const digest = createHash("sha256");
  for (const file of [...liteRuntimeFiles].sort())
    digest
      .update(file)
      .update("\0")
      .update(readFileSync(path.join(project, file)));
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: project, encoding: "utf8", windowsHide: true });
  const helper = ["bin", "target/release"]
    .map((p) => path.join(project, "native/windows-source-proof", p, "windows-source-proof.exe"))
    .find(existsSync);
  return {
    head: git.stdout?.trim() || null,
    runtimeSha256: digest.digest("hex"),
    nativeHelperSha256: helper ? createHash("sha256").update(readFileSync(helper)).digest("hex") : null,
    node: process.version,
    sqlite: process.versions.sqlite,
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    cpu: os.cpus()[0]?.model,
    ramBytes: os.totalmem(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

const host = environment();
for (let i = 1; i < starts; i++) await withData(firstLaunch);
const data = await withData(exercise);
const resources = await withData((fixture) => measureResources(fixture, idleMs, read));
let browser = null;
if (values.browser) {
  browser = await withData((f) =>
    withLiteCli(f, async ({ base }) => {
      await refreshLite(base);
      const result = await measureLiteBrowser(base, { samples });
      for (const round of result.rounds) assert.equal(round.allTotal, 310 + rows * 4 * 37);
      for (const name of ["fcpMs", "interactiveMs", "dataReadyMs", "allReadyMs"]) {
        timings[name] = result.rounds.map((round) => round[name]);
      }
      return result;
    }),
  );
}
const after = environment();
assert.equal(after.runtimeSha256, host.runtimeSha256, "Lite inputs changed while benchmarking");
assert.equal(after.nativeHelperSha256, host.nativeHelperSha256, "Native helper changed while benchmarking");
const durationsMs = Object.fromEntries(Object.entries(timings).map(([name, ms]) => [name, distribution(ms)]));
console.log(
  JSON.stringify(
    {
      format: 1,
      nowUtc,
      host,
      config: { size: values.size, samples, starts, idleMs },
      data,
      durationsMs,
      resources,
      browser,
    },
    null,
    2,
  ),
);
