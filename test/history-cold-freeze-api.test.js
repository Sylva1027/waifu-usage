import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { codexTokenLine as tokenLine } from "../test-support/codex-log-fixture.mjs";
import { createUsageIntegrationFixture } from "../test-support/usage-fixture.mjs";

import { createHistoryArchiveCandidate } from "../src/history-archive.js";
import { getPricingCatalog, setPricingCatalog } from "../src/pricing.js";
import { createUsageServer } from "../src/server.js";
import { UsageStore } from "../src/usage-store.js";

const COLD_TIME = "2026-07-12T02:00:00.000Z";
const HOT_TIME = "2026-07-12T02:01:00.000Z";
const COLD_MS = Date.parse(COLD_TIME);
const HOT_MS = Date.parse(HOT_TIME);
const SESSION_ID = "cold-freeze-api-session";

function installExecutorPreload(root, fileName, source) {
  const preloadFile = path.join(root, fileName);
  writeFileSync(preloadFile, source);
  const previousNodeOptions = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${previousNodeOptions ?? ""} --import=${pathToFileURL(preloadFile).href}`.trim();
  return () => {
    if (previousNodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previousNodeOptions;
  };
}

function sessionPrefix(codexHome) {
  return [
    JSON.stringify({
      type: "session_meta",
      payload: { id: SESSION_ID, source: "cli", cwd: codexHome },
    }),
    JSON.stringify({ type: "turn_context", payload: { model: "gpt-6-sol" } }),
  ].join("\n");
}

function sourceOptions(root, codexHome) {
  return {
    homeDir: root,
    env: {},
    extraHomes: codexHome,
    importDirs: [],
    automaticDiscoveryEnabled: false,
  };
}

async function listen(server) {
  await listenOnFetchPort(server);
  return `http://127.0.0.1:${server.address().port}`;
}

test("a failed freeze leaves the oldest snapshot readable at capacity", async (t) => {
  const fixture = createUsageIntegrationFixture();
  const server = createUsageServer({ ...fixture.serverOptions, achievementsEnabled: false });
  t.after(async () => {
    try {
      await server.close();
    } finally {
      fixture.close();
    }
  });
  const base = await listen(server);
  const usage = `${base}/api/usage?view=dashboard&bucket=hour`;
  async function freeze() {
    const response = await fetch(`${usage}&preset=all&freeze=1`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(result.snapshotId);
    return result.snapshotId;
  }
  const oldest = await freeze();
  for (let index = 1; index < 8; index++) await freeze();
  const failed = await fetch(`${usage}&preset=quota_5h&freeze=1`);
  assert.equal(failed.status, 409);
  assert.equal((await failed.json()).code, "QUOTA_WINDOW_UNAVAILABLE");
  const url = `${usage}&preset=all&snapshot=${oldest}`;
  const retained = await fetch(url);
  assert.equal(retained.status, 200);
  assert.equal((await retained.json()).snapshotId, oldest);
  await freeze();
  const expired = await fetch(url);
  assert.equal(expired.status, 410);
  assert.equal((await expired.json()).code, "SNAPSHOT_EXPIRED");
});

function keyFields(body) {
  return {
    summary: {
      total: body.summary.totals.total,
      eventCount: body.summary.eventCount,
      sessionCount: body.summary.sessionCount,
      homeCount: body.summary.homeCount,
    },
    metadata: {
      eventCount: body.metadata.eventCount,
      sessionCount: body.metadata.sessionCount,
      homeCount: body.metadata.homeCount,
      modelLastSeen: body.metadata.modelLastSeen,
    },
    period: {
      all: body.periodComparison.totals.all.total,
    },
  };
}

function costFields(summary) {
  return {
    totalUsd: summary.costEstimate.totalUsd,
    pricedTokens: summary.costEstimate.pricedTokens,
    priceCheckedAt: summary.costEstimate.priceCheckedAt,
  };
}

async function createArchivedFixture(review = false) {
  const root = mkdtempSync(path.join(os.tmpdir(), "cold-freeze-api-"));
  const codexHome = path.join(root, "codex-home");
  const usageFile = path.join(codexHome, "sessions", "2026", "07", "12", "rollout-cold-freeze.jsonl");
  const source = sourceOptions(root, codexHome);
  const segmentFile = path.join(root, "cold-segment.sqlite");
  try {
    mkdirSync(path.dirname(usageFile), { recursive: true });
    writeFileSync(
      usageFile,
      `${sessionPrefix(codexHome)}\n${review ? `${JSON.stringify({ type: "turn_context", timestamp: COLD_TIME, payload: { model: "codex-auto-review" } })}\n` : ""}${tokenLine(COLD_TIME, 100, 100)}\n${tokenLine(HOT_TIME, 130, 30)}\n${review ? `${JSON.stringify({ type: "event_msg", timestamp: HOT_TIME, payload: { type: "token_count", rate_limits: { limit_id: "codex", primary: { window_minutes: 300, resets_at: (HOT_MS + 3600000) / 1000, used_percent: 42 } } } })}\n` : ""}`,
    );

    const oracle = new UsageStore({ ...source, databaseFile: path.join(root, "oracle.sqlite") });
    let oracleKeys;
    try {
      await oracle.sync({ options: source });
      const now = new Date();
      oracleKeys = keyFields({
        summary: oracle.summarize({ preset: "all", bucket: "day", calendarZone: "utc", now }),
        metadata: oracle.metadata(now),
        periodComparison: oracle.periodComparison({ now, calendarZone: "utc" }),
      });
    } finally {
      oracle.close();
    }

    const databaseFile = path.join(root, "usage-index.sqlite");
    const store = new UsageStore({ ...source, databaseFile });
    try {
      await store.sync({ options: source });
      await createHistoryArchiveCandidate(store.database, segmentFile, {
        startMs: COLD_MS,
        endMs: HOT_MS,
      });
      const registered = await store.registerHistoryArchiveCandidate(segmentFile);
      store.database
        .prepare("INSERT INTO store_meta (key, value) VALUES (?, ?)")
        .run(
          "history_archive_event_authority",
          JSON.stringify({ formatVersion: 1, segmentIds: [registered.segmentId] }),
        );
      store.database.exec("BEGIN IMMEDIATE");
      try {
        store.database.prepare("DELETE FROM events WHERE source_path = ?").run(usageFile);
        store.database.exec("COMMIT");
      } catch (error) {
        store.database.exec("ROLLBACK");
        throw error;
      }
      store.database.prepare("UPDATE source_files SET size = -1, mtime_ms = -1 WHERE path = ?").run(usageFile);
      await store.sync({ options: source });
    } finally {
      store.close();
    }

    return {
      root,
      segmentFile,
      oracleKeys,
      serverOptions: {
        ...source,
        databaseFile,
        importStoreFile: path.join(root, "imports.json"),
        heapSizeLimitBytes: 4 * 1024 * 1024 * 1024,
        pricingRefreshSchedulerEnabled: false,
      },
      close() {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      },
    };
  } catch (error) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    throw error;
  }
}

test("freeze and snapshot reads retain authorized cold history after the segment moves", async () => {
  const fixture = await createArchivedFixture();
  let server;
  try {
    server = createUsageServer(fixture.serverOptions);
    const baseUrl = await listen(server);
    const query = "preset=all&calendarZone=utc";
    const freezeResponse = await fetch(`${baseUrl}/api/summary?${query}&freeze=1`);
    const freezeText = await freezeResponse.text();
    assert.equal(freezeResponse.status, 200, freezeText);
    const frozen = JSON.parse(freezeText);
    assert.deepEqual(keyFields(frozen), fixture.oracleKeys, "freeze response");
    assert.equal(typeof frozen.snapshotId, "string");

    const snapshotUrl = `${baseUrl}/api/summary?${query}&snapshot=${frozen.snapshotId}`;
    const snapshotResponse = await fetch(snapshotUrl);
    const snapshotText = await snapshotResponse.text();
    assert.equal(snapshotResponse.status, 200, snapshotText);
    assert.deepEqual(keyFields(JSON.parse(snapshotText)), fixture.oracleKeys, "snapshot response");

    renameSync(fixture.segmentFile, `${fixture.segmentFile}.moved`);
    const movedResponse = await fetch(snapshotUrl);
    const movedText = await movedResponse.text();
    assert.equal(movedResponse.status, 200, movedText);
    assert.deepEqual(keyFields(JSON.parse(movedText)), fixture.oracleKeys, "snapshot after segment moved");

    const missingFreezeResponse = await fetch(`${baseUrl}/api/summary?${query}&freeze=1&skipCheck=1`);
    const missingFreezeText = await missingFreezeResponse.text();
    assert.equal(missingFreezeResponse.status, 500, missingFreezeText);
    const missingFreeze = JSON.parse(missingFreezeText);
    assert.equal(missingFreeze.code, "HISTORY_ARCHIVE_SEGMENT_NOT_FOUND");
    assert.equal(missingFreeze.summary, undefined, "a missing cold segment must not publish a hot-only summary");
    assert.notEqual(missingFreeze.summary?.totals?.total, 30);
    assert.notEqual(missingFreeze.summary?.totals?.total, 0);
  } finally {
    if (server) await server.close();
    fixture.close();
  }
});

test("cold history freezes and replays when the temporary directory has a long path", async () => {
  const fixture = await createArchivedFixture();
  const temporary = mkdtempSync(path.join(os.tmpdir(), "cold-freeze-long-"));
  const longDirectory = path.join(temporary, "long-directory-".repeat(16));
  mkdirSync(longDirectory);
  const previous = Object.fromEntries(["TEMP", "TMP", "TMPDIR"].map((key) => [key, process.env[key]]));
  let server;
  try {
    for (const key of Object.keys(previous)) process.env[key] = longDirectory;
    server = createUsageServer(fixture.serverOptions);
    const baseUrl = await listen(server);
    const frozenResponse = await fetch(`${baseUrl}/api/summary?preset=all&calendarZone=utc&freeze=1`);
    assert.equal(frozenResponse.status, 200, await frozenResponse.clone().text());
    const frozen = await frozenResponse.json();
    const replay = await fetch(`${baseUrl}/api/summary?preset=all&calendarZone=utc&snapshot=${frozen.snapshotId}`);
    assert.equal(replay.status, 200, await replay.clone().text());
    assert.deepEqual(keyFields(await replay.json()), fixture.oracleKeys);
  } finally {
    if (server) await server.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fixture.close();
    rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("cold HTTP freeze keeps catalog A costs after live pricing changes to B", async () => {
  const fixture = await createArchivedFixture();
  const originalCatalog = getPricingCatalog();
  const markerFile = path.join(fixture.root, "force-frozen-cold-summary-failure");
  const usageStoreUrl = new URL("../src/usage-store.js", import.meta.url).href;
  const liveDatabaseFile = path.resolve(fixture.serverOptions.databaseFile);
  let restoreExecutorPreload;
  let server;
  try {
    restoreExecutorPreload = installExecutorPreload(
      fixture.root,
      "cold-summary-failure.mjs",
      `import { existsSync } from "node:fs";
import path from "node:path";
import { UsageStore } from ${JSON.stringify(usageStoreUrl)};
import { WaifuUsageQueries } from ${JSON.stringify(new URL("../src/waifu/usage-reader.js", import.meta.url).href)};

if (process.env.CODEX_USAGE_EXECUTOR_CHILD === "1" && typeof process.send === "function") {
  const markerFile = ${JSON.stringify(markerFile)};
  const liveDatabaseFile = ${JSON.stringify(liveDatabaseFile)};
  const shouldFail = (store) =>
    existsSync(markerFile) &&
    typeof store.databaseFile === "string" &&
    path.resolve(store.databaseFile) !== liveDatabaseFile;
  for (const [target, method] of [[WaifuUsageQueries.prototype, "summarizeInReadTransaction"], [UsageStore.prototype, "summarizeHistoryReport"]]) {
    const original = target[method];
    target[method] = function (...args) {
      if (shouldFail(this)) throw new Error("INJECTED_COLD_SUMMARY_FAILURE");
      return Reflect.apply(original, this, args);
    };
  }
}
`,
    );
    server = createUsageServer(fixture.serverOptions);
    const baseUrl = await listen(server);
    assert.equal((await fetch(`${baseUrl}/api/pricing`)).status, 200);

    const catalogAInput = structuredClone(originalCatalog);
    catalogAInput.checkedAt = "2026-10-22";
    const ratesA = catalogAInput.models["gpt-6-sol"];
    for (const rates of [ratesA.short, ratesA.long, ratesA.fast.short, ratesA.fast.long]) {
      rates.input += 1000;
      rates.cachedInput += 1000;
      rates.cacheWrite += 1000;
      rates.output += 1000;
    }
    const catalogA = setPricingCatalog(catalogAInput);

    const frozenResponse = await fetch(`${baseUrl}/api/summary?preset=all&calendarZone=utc&freeze=1&skipCheck=1`);
    const frozenText = await frozenResponse.text();
    assert.equal(frozenResponse.status, 200, frozenText);
    const frozen = JSON.parse(frozenText);
    const frozenCost = costFields(frozen.summary);
    assert.equal(frozen.summary.totals.total, 130);
    assert.ok(frozenCost.totalUsd > 0);
    assert.equal(frozenCost.priceCheckedAt, "2026-10-22");

    const catalogBInput = structuredClone(catalogA);
    catalogBInput.checkedAt = "2026-10-23";
    const ratesB = catalogBInput.models["gpt-6-sol"];
    for (const rates of [ratesB.short, ratesB.long, ratesB.fast.short, ratesB.fast.long]) {
      rates.input += 1000;
      rates.cachedInput += 1000;
      rates.cacheWrite += 1000;
      rates.output += 1000;
    }
    const catalogB = setPricingCatalog(catalogBInput);

    const liveResponse = await fetch(`${baseUrl}/api/summary?preset=all&calendarZone=utc&skipCheck=1`);
    assert.equal(liveResponse.status, 200);
    const liveCost = costFields((await liveResponse.json()).summary);
    assert.equal(liveCost.priceCheckedAt, "2026-10-23");
    assert.notEqual(liveCost.totalUsd, frozenCost.totalUsd);

    const snapshotUrl = `${baseUrl}/api/summary?preset=all&calendarZone=utc&snapshot=${frozen.snapshotId}`;
    const snapshotResponse = await fetch(snapshotUrl);
    assert.equal(snapshotResponse.status, 200);
    assert.deepEqual(costFields((await snapshotResponse.json()).summary), frozenCost);
    const snapshotPricing = await fetch(`${baseUrl}/api/pricing?snapshot=${frozen.snapshotId}`).then((response) =>
      response.json(),
    );
    assert.equal(snapshotPricing.version, catalogA.version);

    let failedStatus;
    let failedError;
    let catalogAfterFailure;
    try {
      writeFileSync(markerFile, "fail frozen cold summaries");
      const failedResponse = await fetch(snapshotUrl);
      failedStatus = failedResponse.status;
      failedError = (await failedResponse.json()).error;
      catalogAfterFailure = getPricingCatalog();
    } finally {
      rmSync(markerFile, { force: true });
    }
    assert.equal(failedStatus, 500);
    assert.equal(failedError, "INJECTED_COLD_SUMMARY_FAILURE");
    assert.deepEqual(catalogAfterFailure, catalogB);

    const recoveredSnapshot = await fetch(snapshotUrl).then((response) => response.json());
    assert.deepEqual(costFields(recoveredSnapshot.summary), frozenCost);
    const liveAfterRecovery = await fetch(`${baseUrl}/api/summary?preset=all&calendarZone=utc&skipCheck=1`).then(
      (response) => response.json(),
    );
    assert.deepEqual(costFields(liveAfterRecovery.summary), liveCost);
  } finally {
    try {
      if (server) await server.close();
    } finally {
      restoreExecutorPreload?.();
      setPricingCatalog(originalCatalog);
      fixture.close();
    }
  }
});

test("free review usage survives mixed cold/hot quota queries and HTTP frozen replay", async (t) => {
  const fixture = await createArchivedFixture(true);
  const store = new UsageStore(fixture.serverOptions);
  let server;
  try {
    await store.open();
    const payload = await store.dashboardHistory({
      preset: "quota_5h",
      now: new Date(HOT_MS + 60000),
      calendarZone: "utc",
    });
    assert.equal(payload.summary.totals.total, 130);
    assert.equal(payload.summary.details.total, 130);
    assert.equal(payload.summary.rangeMetrics.activeDays, 1);
    assert.equal(payload.summary.rangeMetrics.maxSessionTokens, 130);
    assert.ok(Number.isFinite(payload.summary.details.uncachedInput));
    assert.equal(payload.summary.models[0].name, "codex-auto-review");
    assert.equal(payload.summary.costEstimate.totalUsd, 0);
    assert.equal(payload.summary.quota.windows.quota_5h.usedPercent, 42);
    store.close();
    // The HTTP "this year" filter must use the same clock as the archived quota fixture.
    t.mock.timers.enable({ apis: ["Date"], now: HOT_MS + 60000 });
    server = createUsageServer(fixture.serverOptions);
    const base = await listen(server);
    const response = await fetch(
      `${base}/api/summary?preset=recent&recentValue=${encodeURIComponent("今年")}&freeze=1`,
    );
    assert.equal(response.status, 200, await response.clone().text());
    const frozen = await response.json();
    const replay = await fetch(
      `${base}/api/summary?preset=recent&recentValue=${encodeURIComponent("今年")}&snapshot=${frozen.snapshotId}`,
    ).then((r) => r.json());
    for (const body of [frozen, replay]) {
      assert.equal(body.summary.totals.total, 130);
      assert.equal(body.summary.range.recentValue, "今年");
      assert.equal(body.summary.details.total, 130);
      assert.equal(body.summary.rangeMetrics.maxSessionTokens, 130);
      assert.equal(body.summary.rangeMetrics.harnesses[0].total, 130);
      assert.equal(body.summary.costEstimate.totalUsd, 0);
      assert.equal(body.summary.models[0].name, "codex-auto-review");
    }
  } finally {
    store.close();
    await server?.close();
    fixture.close();
  }
});
