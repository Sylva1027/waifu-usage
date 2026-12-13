import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import { createLiteBoundaryProbe } from "../test-support/lite-boundary-probe.mjs";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createUsageServer } from "../src/server-lite.js";
import { UsageSummaryCache } from "../src/usage-summary-cache-lite.js";

test("Lite's published dashboard reads the index across restarts and only the explicit refresh ingests new records", async (t) => {
  const fixture = createLiteEditionFixture();
  let server;
  let base;
  const stream = new AbortController();
  t.after(async () => {
    stream.abort();
    await server?.close();
    fixture.close();
  });
  async function start() {
    server = createUsageServer(fixture.options);
    await listenOnFetchPort(server);
    base = `http://127.0.0.1:${server.address().port}`;
  }
  async function read(query = "preset=all", status = 200) {
    const response = await fetch(`${base}/api/usage?view=dashboard&published=1&${query}`);
    const data = await response.json();
    assert.equal(response.status, status, data.error);
    return data;
  }
  async function refresh(signal) {
    const response = await fetch(`${base}/api/usage/refresh`, { method: "POST", signal });
    const data = await response.json();
    assert.equal(response.status, 200, data.error);
    assert.ok(data.checkedAt);
    return data;
  }
  const portable = t.mock.method(UsageSummaryCache.prototype, "readSourceState");
  const certified = t.mock.method(UsageSummaryCache.prototype, "readCertifiedSourceState");
  await start();
  assert.equal((await read("preset=all", 409)).code, "USAGE_INDEX_UNAVAILABLE");
  assert.deepEqual(await (await fetch(`${base}/api/imports`)).json(), { imports: [], importTask: null });
  await assert.rejects(stat(fixture.options.databaseFile), { code: "ENOENT" });
  await assert.rejects(stat(fixture.options.importStoreFile), { code: "ENOENT" });
  await refresh();
  assert.equal((await read()).summary.totals.total, 310);
  await server.close();
  await start();

  portable.mock.resetCalls();
  certified.mock.resetCalls();
  const idleMs = Number(process.env.LITE_IDLE_TEST_MS ?? 400);
  assert.ok(Number.isSafeInteger(idleMs) && idleMs >= 0);
  const response = await fetch(`${base}/api/usage-events?watch=1`, {
    signal: AbortSignal.any([stream.signal, AbortSignal.timeout(idleMs + 30_000)]),
  });
  const events = response.body.getReader();
  let received = "";
  async function readUntil(marker) {
    while (!received.includes(marker)) {
      const chunk = await events.read();
      assert.equal(chunk.done, false);
      received += Buffer.from(chunk.value).toString();
    }
  }
  await readUntil("event: ready");
  assert.match(received, /event: activity-state/);
  received = "";
  await appendFile(
    fixture.rolloutFiles[0],
    `${JSON.stringify({
      type: "event_msg",
      timestamp: "2026-11-16T12:59:00Z",
      payload: { type: "token_count", info: { last_token_usage: { total_tokens: 37, input_tokens: 37 } } },
    })}\n`,
  );
  await delay(idleMs);
  if (idleMs >= 30_000) await readUntil(": heartbeat");
  const same = await read("preset=custom&startDate=2020-01-01&endDate=2026-12-04&bucket=month");
  assert.equal(same.summary.totals.total, 310);
  assert.ok(same.summary.comparison.previousRange);
  assert.equal(portable.mock.callCount() + certified.mock.callCount(), 0);
  t.diagnostic(`Idle ${idleMs} ms with SSE connected, zero source reads and 310 published tokens`);

  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  const before = UsageSummaryCache.prototype.retainedState;
  const restore = t.mock.method(UsageSummaryCache.prototype, "retainedState", async function () {
    held.resolve();
    await release.promise;
    return before.call(this);
  });
  const controller = new AbortController();
  const disconnected = refresh(controller.signal);
  await Promise.race([disconnected, held.promise]);
  const first = refresh();
  const second = refresh();
  try {
    await delay(100);
    controller.abort();
    await assert.rejects(disconnected, { name: "AbortError" });
  } finally {
    release.resolve();
  }
  assert.deepEqual(await first, await second);
  await readUntil("event: activity-state");
  assert.equal(restore.mock.callCount(), 1);
  const updated = await read();
  assert.equal(updated.summary.totals.total, 347);
  assert.equal(updated.snapshotId, undefined);
  assert.equal(updated.summary.comparison?.previousRange, null);

  const metadata = new DatabaseSync(fixture.options.databaseFile);
  try {
    metadata.exec("INSERT INTO store_meta VALUES ('usage_source_sync_pending', '1')");
  } finally {
    metadata.close();
  }
  assert.equal((await read("preset=all", 409)).code, "USAGE_INDEX_UNAVAILABLE");
  await refresh();
  assert.equal((await read()).summary.totals.total, 347);
});

test("active Lite HTTP uses one retained window for published, full and frozen reports across refresh", async (t) => {
  // The fixture's four original records (310 tokens) all fall on the expired 93rd day.
  const fixture = createLiteEditionFixture({ firstMs: new Date(2025, 8, 30, 12).getTime() });
  const server = createUsageServer({
    ...fixture.options,
    databaseFile: undefined,
    importStoreFile: undefined,
    retentionNow: new Date(2025, 11, 31, 13).toISOString(),
  });
  t.after(async () => {
    await server.close();
    fixture.close();
  });
  function event(day, minute = 0) {
    return `${JSON.stringify({
      type: "event_msg",
      timestamp: new Date(2025, 9, day, 12, minute).toISOString(),
      payload: { type: "token_count", info: { last_token_usage: { total_tokens: 10, input_tokens: 10 } } },
    })}\n`;
  }
  await appendFile(fixture.rolloutFiles[0], Array.from({ length: 92 }, (_, i) => event(i + 1)).join(""));
  await listenOnFetchPort(server);
  async function usage(query, method = "GET", status = 200) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/usage${query}`, { method });
    const data = await response.json();
    assert.equal(response.status, status, data.error);
    return data;
  }
  const published = "?view=dashboard&published=1&preset=";
  await usage("/refresh", "POST");
  const current = await usage(`${published}all`);
  const full = await usage("?detail=full&preset=all");
  const frozen = await usage("?view=dashboard&freeze=1&preset=all");
  assert.ok(frozen.snapshotId);
  for (const data of [current, full, frozen]) {
    assert.equal(data.metadata.retention.startDate, "2025-10-01");
    assert.equal(data.metadata.retention.endDate, "2025-12-31");
    assert.equal(data.metadata.eventCount, 92);
    assert.equal(data.summary.range.coverage, "full");
    assert.equal(data.summary.range.asOf, data.metadata.retention.asOf);
    assert.equal(data.summary.totals.total, 920);
    assert.equal(data.periodComparison.totals.all.total, 920);
  }
  assert.equal(full.report.events.length, 92);
  assert.equal(full.report.events[0].timestamp, new Date(2025, 9, 1, 12).toISOString());

  const custom = `${published}custom&startDate=2025-09-26&endDate=`;
  const partial = await usage(`${custom}2025-10-02`);
  assert.equal(partial.summary.range.coverage, "partial");
  assert.equal(partial.summary.range.start, current.summary.range.start);
  assert.equal(partial.summary.totals.total, 20);
  assert.equal(partial.summary.comparison.previousRange, null);
  const outside = await usage(`${custom}2025-09-30`);
  assert.equal(outside.summary.range.coverage, "outside");
  assert.equal(outside.summary.eventCount, 0);

  await appendFile(fixture.rolloutFiles[0], event(92, 30));
  assert.equal((await usage(`${published}all`)).summary.totals.total, 920);
  await usage("/refresh", "POST");
  assert.equal((await usage(`${published}all`)).summary.totals.total, 930);
  // Let the frozen reader retire (200 ms idle timeout) before reopening its private copy.
  await delay(400);
  const snapshot = await usage(`?view=dashboard&preset=all&snapshot=${frozen.snapshotId}`);
  assert.deepEqual(snapshot.metadata.retention, frozen.metadata.retention);
  assert.deepEqual(snapshot.summary.range, frozen.summary.range);
  assert.equal(snapshot.summary.totals.total, 920);
  for (const conflict of ["freeze=1", "detail=full"]) {
    const error = await usage(`${published}all&${conflict}`, "GET", 400);
    assert.equal(error.code, "PUBLISHED_QUERY_CONFLICT");
  }
  assert.equal((await usage(`${published}all&snapshot=missing`, "GET", 410)).code, "SNAPSHOT_EXPIRED");
  const frozenPartial = await usage(`${custom}2025-10-02&snapshot=${frozen.snapshotId}`);
  assert.equal(frozenPartial.periodComparison.totals.all.total, 920);
  assert.deepEqual(frozenPartial.summary.range, partial.summary.range);
});

test("a client disconnected during compatibility route loading cannot pin the executor", async (t) => {
  const { createUsageRoutes } = await import("../src/server-usage.js");
  const retainWorker = t.mock.fn();
  const routes = createUsageRoutes({ definition: {}, routes: {}, usageStore: { retainWorker }, snapshots: new Map() });
  try {
    for (const response of [{ destroyed: true }, { writableEnded: true }]) {
      await routes.handleRequest({ method: "GET" }, response, new URL("http://localhost/api/usage"));
    }
    assert.equal(retainWorker.mock.callCount(), 0);
  } finally {
    await routes.closeIndex();
    await routes.closeSnapshots();
  }
});

test("a locked Lite summary cache serves fresh usage and resumes caching after unlock", async () => {
  const fixture = createLiteEditionFixture();
  const writer = new DatabaseSync(`${fixture.options.databaseFile}.lite.summaries.sqlite`);
  const server = createUsageServer(fixture.options);
  try {
    writer.exec("BEGIN EXCLUSIVE");
    await listenOnFetchPort(server);
    const url = `http://127.0.0.1:${server.address().port}/api/usage?preset=all&view=dashboard`;
    async function readDashboard() {
      const response = await fetch(url);
      const body = await response.json();
      assert.equal(response.status, 200, body.error);
      assert.deepEqual(body.summary.totals, fixture.expected.totals);
      return response.headers.get("x-summary-cache");
    }
    assert.equal(await readDashboard(), "miss");
    writer.exec("ROLLBACK");
    assert.equal(await readDashboard(), "miss");
    assert.equal(await readDashboard(), "hit");
  } finally {
    writer.close();
    await server.close();
    fixture.close();
  }
});

test("Lite publishes an import without a dashboard reader and retains indexed history when that source is removed", async () => {
  const fixture = createLiteEditionFixture();
  const server = createUsageServer({ ...fixture.options, extraHomes: "" });
  try {
    await listenOnFetchPort(server);
    const base = `http://127.0.0.1:${server.address().port}`;
    async function request(route, options) {
      const response = await fetch(`${base}${route}`, options);
      const data = await response.json();
      assert.equal(response.status, 200, data.error);
      return data;
    }
    let { importTask } = await request("/api/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: fixture.codexHome }),
    });
    for (let attempt = 0; importTask.status === "running" && attempt < 100; attempt++) {
      await delay(50);
      ({ importTask } = await request("/api/imports"));
    }
    assert.equal(importTask.status, "published", JSON.stringify(importTask));
    const view = "/api/usage?view=dashboard&published=1&preset=all";
    const added = await request(view);
    assert.equal(added.sourceVersion, importTask.sourceVersion);
    assert.equal(added.summary.totals.total, 310);
    assert.equal(added.metadata.homes.length, 1);

    await request(`/api/imports?path=${encodeURIComponent(fixture.codexHome)}`, { method: "DELETE" });
    const removed = await request(view);
    assert.equal(removed.summary.totals.total, 310);
    assert.deepEqual(removed.metadata.homes, []);
    assert.deepEqual(removed.metadata.imports, []);
  } finally {
    await server.close();
    fixture.close();
  }
});

test("two Lite dashboard requests recover all new usage after another writer releases the index", async () => {
  const fixture = createLiteEditionFixture();
  const server = createUsageServer(fixture.options);
  let writer;
  try {
    await listenOnFetchPort(server);
    const url = `http://127.0.0.1:${server.address().port}/api/usage?view=dashboard`;
    const first = await fetch(url);
    const initial = await first.json();
    assert.equal(first.status, 200, initial.error);
    assert.equal(initial.summary.totals.total, 310);
    await appendFile(
      fixture.rolloutFiles[0],
      `${JSON.stringify({
        type: "event_msg",
        timestamp: "2026-11-16T12:59:00Z",
        payload: { type: "token_count", info: { last_token_usage: { total_tokens: 37, input_tokens: 37 } } },
      })}\n`,
    );
    writer = new DatabaseSync(fixture.options.databaseFile);
    writer.exec("BEGIN IMMEDIATE");
    const tabs = await Promise.all([fetch(url), fetch(url)]);
    for (const response of tabs) {
      const data = await response.json();
      assert.equal(response.status, 409, data.error);
      assert.equal(data.code, "SOURCE_UPDATE_PENDING");
    }
    writer.exec("ROLLBACK");
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url);
      const data = await response.json();
      if (response.ok) {
        assert.equal(data.summary.totals.total, 347);
        assert.deepEqual(data.metadata.warnings, []);
        break;
      }
      assert.equal(data.code, "SOURCE_UPDATE_PENDING");
      assert.ok(attempt < 50, "index publication did not recover");
      await delay(100);
    }
  } finally {
    writer?.close();
    await server.close();
    fixture.close();
  }
});

test("Lite HTTP, refresh, full report and freeze run without Waifu modules in either process", async (t) => {
  const fixture = createLiteEditionFixture();
  t.after(fixture.close);
  const forbiddenModules = [
    "src/server.js",
    "src/waifu/server-features.js",
    "src/waifu/usage-watch.js",
    "src/usage-source-watch.js",
    "src/full-detail-response.js",
    "src/usage-store.js",
    "src/usage-core.js",
    "src/pricing.js",
    "src/pricing-store.js",
    "src/pricing-auto.js",
    "src/usage-record-store.js",
    "src/service-tier-evidence.js",
    "src/history-quote-inputs.js",
    "src/achievement-store.js",
    "src/achievement-runtime.js",
    "src/achievement-operations.js",
    "public/pricing-models.js",
    "public/range-metrics.js",
    "public/waifu-timeline.js",
  ];
  const probe = createLiteBoundaryProbe(fixture.root, { forbiddenModules });
  const serverModule = new URL("../src/server-lite.js", import.meta.url).href;
  const ports = new URL("../test-support/fetch-port.mjs", import.meta.url).href;
  const scenario = `
    import assert from "node:assert/strict";
    import {appendFile} from "node:fs/promises";
    const {createUsageServer}=await import(${JSON.stringify(serverModule)});
    const {listenOnFetchPort}=await import(${JSON.stringify(ports)});
    const server=createUsageServer(${JSON.stringify(fixture.options)});
    try {
      await listenOnFetchPort(server); const root='http://127.0.0.1:'+server.address().port;
      const get=async route=>{const response=await fetch(root+route);const text=await response.text();assert.equal(response.status,200,text);return JSON.parse(text)};
      const current=await get('/api/usage?view=dashboard');
      assert.deepEqual(current.summary.totals,${JSON.stringify(fixture.expected.totals)});
      assert.equal(current.summary.cacheHitRate,1/3); assert.ok(current.usageVersion);
      for(const key of ['pricingCatalog','achievementShareReceipt']) assert.equal(key in current,false);
      for(const key of ['costEstimate','records','rangeMetrics']) assert.equal(key in current.summary,false);
      for(const key of ['activeHarnessModels','modelLastSeen','harnessModels']) assert.equal(key in current.metadata,false);
      const status=await get('/api/status?since='+current.fingerprint);assert.equal(status.changed,false);assert.ok(status.usageVersion);
      const full=await get('/api/usage?detail=full');assert.equal(full.summary.totals.total,310);assert.equal('pricingCatalog' in full.report,false);
      const frozen=await get('/api/usage?view=dashboard&freeze=1');assert.ok(frozen.snapshotId);
      await get('/api/history/archives?snapshot='+frozen.snapshotId);
      await appendFile(${JSON.stringify(fixture.rolloutFiles[0])},JSON.stringify({type:'event_msg',timestamp:'2026-11-16T12:59:00Z',payload:{type:'token_count',info:{last_token_usage:{total_tokens:1,input_tokens:1}}}})+String.fromCharCode(10));
      const next=await get('/api/usage?view=dashboard');assert.equal(next.summary.totals.total,311);assert.notEqual(next.usageVersion,current.usageVersion);
      const captured=await get('/api/usage?view=dashboard&snapshot='+frozen.snapshotId);assert.equal(captured.summary.totals.total,310);
      for(const route of ['/api/pricing','/api/achievements','/share-card.js','/pricing-models.js','/skin-palette-studio.html']) assert.equal((await fetch(root+route)).status,404,route);
      console.log(JSON.stringify({total:next.summary.totals.total,version:next.usageVersion,freeze:captured.summary.totals.total}));
    } finally {await server.close();}
  `;
  const file = path.join(fixture.root, "lite-http-scenario.mjs");
  await writeFile(file, scenario);
  const { stdout } = await promisify(execFile)(process.execPath, [file], {
    env: probe.env,
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const result = JSON.parse(stdout);
  assert.equal(result.total, 311);
  assert.equal(result.freeze, 310);
  const evidence = probe.read();
  assert.equal(evidence.filter((row) => row.forbidden).length, 0);
  for (const module of ["server-usage", "server-history", "indexed-dashboard"]) {
    assert.ok(
      evidence.some((row) => row.kind === "load" && row.role === "parent" && row.url.endsWith(`/src/${module}.js`)),
      `${module} must still load on demand`,
    );
  }
  assert.ok(
    evidence.some((row) => row.role === "child"),
    "the probe must observe the actual executor process",
  );
});
