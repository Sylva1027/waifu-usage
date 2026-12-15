import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createUsageServer } from "../src/server.js";
import { createUsageServer as createLiteUsageServer } from "../src/server-lite.js";
import { discoverUsageSources } from "../src/usage-core.js";
import { createWaifuServerFeatures } from "../src/waifu/server-features.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";

const line = (row) => JSON.stringify(row) + "\n";
function tokenRow(total, time = Date.now() - 1) {
  return {
    timestamp: new Date(time).toISOString(),
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          total_tokens: total,
          input_tokens: total,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_output_tokens: 0,
        },
      },
    },
  };
}
async function fixture(t, { lite = false, historyTotal = 999, ...extra } = {}) {
  const homeDir = await mkdtemp(path.join(tmpdir(), "achievement-api-"));
  const sessionFile = path.join(homeDir, ".codex", "sessions", "2026", "11", "17", "rollout.jsonl");
  const importStoreFile = path.join(homeDir, "imports.json");
  await mkdir(path.dirname(sessionFile), { recursive: true });
  await writeFile(
    sessionFile,
    line({
      timestamp: new Date(Date.now() - 100000).toISOString(),
      type: "session_meta",
      payload: { id: "achievement-api-session", source: "cli", originator: "codex-tui", cwd: homeDir },
    }) + line(tokenRow(historyTotal, Date.now() - 100000)),
  );
  await writeFile(
    importStoreFile,
    JSON.stringify({ version: 2, imports: await discoverUsageSources({ homeDir, env: {} }) }),
  );
  const databaseFile = path.join(homeDir, "usage-index.sqlite");
  const options = {
    homeDir,
    importStoreFile,
    databaseFile,
    env: {},
    automaticDiscoveryEnabled: false,
    pricingRefreshSchedulerEnabled: false,
    ...extra,
  };
  let server, base;
  const start = async () => {
    server = (lite ? createLiteUsageServer : createUsageServer)(options);
    await listenOnFetchPort(server);
    base = `http://127.0.0.1:${server.address().port}`;
  };
  await start();
  t.after(async () => {
    await server.close();
    assert.equal(path.dirname(homeDir), path.resolve(tmpdir()));
    assert.ok(path.basename(homeDir).startsWith("achievement-api-"));
    await rm(homeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  });
  const request = async (url = "/api/achievements", body, headers = {}) => {
    const response = await fetch(
      base + url,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: base, ...headers },
            body: JSON.stringify(body),
          },
    );
    const text = await response.text();
    return {
      status: response.status,
      body: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : text,
    };
  };
  const wait = async (predicate, pollMs = 10) => {
    let latest;
    for (let i = 0; i < 200; i++) {
      latest = await request();
      if (latest.status !== 200) throw new Error(JSON.stringify(latest));
      if (predicate(latest.body)) return latest.body;
      await delay(pollMs);
    }
    assert.fail(`Achievement state did not settle: ${JSON.stringify(latest)}`);
  };
  return {
    options,
    homeDir,
    sessionFile,
    request,
    wait,
    restart: async () => {
      await server.close();
      await start();
    },
  };
}
const row = (snapshot, id) => snapshot.rows.find((item) => item.id === id);

test("after an indexed preview the confirmed dashboard receives its share receipt before one achievement catch-up", async (t) => {
  const f = await fixture(t);
  await f.wait((snapshot) => snapshot.state === "ready" && row(snapshot, "A01").observedValue === "999");

  const requests = [];
  const fork = childProcess.fork;
  t.mock.method(childProcess, "fork", (...args) => {
    const child = fork(...args);
    const send = child.send;
    t.mock.method(child, "send", function (message, ...rest) {
      if (message.type === "achievementShareReceipt" || message.type === "achievementUpdate")
        requests.push(message.type);
      return send.call(this, message, ...rest);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await f.restart();
  await appendFile(f.sessionFile, line(tokenRow(1_234)));
  const dashboard = "/api/usage?view=dashboard&preset=all";
  const preview = await f.request(`${dashboard}&allowIndexed=1`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.provisional, true);
  assert.equal(preview.body.summary.totals.total, 999);
  assert.equal(preview.body.achievementShareReceipt, undefined);
  const confirmed = await f.request(dashboard);
  assert.equal(confirmed.status, 200);
  assert.ok(confirmed.body.usageVersion);
  assert.equal(confirmed.body.summary.totals.total, 1_234);
  assert.equal(typeof confirmed.body.achievementShareReceipt, "string");
  await f.wait((snapshot) => snapshot.state === "ready" && row(snapshot, "A01").observedValue === "1234");
  assert.deepEqual(requests, ["achievementShareReceipt", "achievementUpdate"]);
  const share = await f.request("/api/achievements/operations", {
    kind: "share",
    receipt: confirmed.body.achievementShareReceipt,
  });
  assert.equal(share.status, 200);
  assert.equal(share.body.recorded, true);
});

async function priorityFixture(t, onUpdate) {
  const homeDir = await mkdtemp(path.join(tmpdir(), "achievement-dashboard-priority-"));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  const calls = [];
  const features = createWaifuServerFeatures(
    { homeDir, env: {}, pricingRefreshSchedulerEnabled: false },
    {
      usageOptions: async () => ({ confirmedSources: [] }),
      sendJson: (_response, status, body) => assert.deepEqual([status, body.profileId], [200, "loaded"]),
      usageStore: {
        retainWorker: () => () => {},
        achievementStart: async () => ({ needsHistoryBackfill: true }),
        achievementSnapshot: () => ({ profileId: "loaded" }),
        achievementShareReceipt: async () => {
          calls.push("receipt");
          return "share-receipt";
        },
        achievementUpdate: async () => {
          calls.push("catch-up");
          await onUpdate?.();
        },
      },
    },
  );
  t.after(() => features.stopTimers());
  features.onListening();
  return { features, calls };
}

test("a slow preview acquisition and a source retry retain priority until the confirmed dashboard finishes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  const acquisition = Promise.withResolvers();
  const preview = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 });
  features.onDashboardRequest(preview).waitForAcquisition(acquisition.promise);
  preview.emit("finish");
  await features.startup;
  t.mock.timers.tick(60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  features.onUsageAcquired();
  acquisition.resolve();
  await acquisition.promise;
  const pending = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 409 });
  features.onDashboardRequest(pending).waitForSourceRetry();
  pending.emit("finish");
  t.mock.timers.tick(5_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  const abandoned = new EventEmitter();
  const dashboard = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 });
  features.onDashboardRequest(abandoned);
  const request = features.onDashboardRequest(dashboard);
  abandoned.emit("close");
  t.mock.timers.tick(60_000);
  await new Promise((resolve) => setImmediate(resolve));
  features.onUsageAcquired();
  await features.handleRequest({ method: "GET" }, {}, new URL("http://localhost/api/achievements"));
  assert.deepEqual(await features.shareFields({}, {}), { achievementShareReceipt: "share-receipt" });
  assert.deepEqual(calls, ["receipt"]);
  request.markComplete();
  dashboard.emit("finish");
  await features.drainAchievements();
  assert.deepEqual(calls, ["receipt", "catch-up"]);
});

test("an abandoned preview releases background work after its acquisition fails and the follow-up window expires", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  const acquisition = Promise.withResolvers();
  const preview = new EventEmitter();
  features.onDashboardRequest(preview).waitForAcquisition(acquisition.promise);
  preview.emit("close");
  await features.startup;
  features.onUsageAcquired();
  acquisition.reject(new Error("source read interrupted"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  t.mock.timers.tick(60_000);
  await features.drainAchievements();
  assert.deepEqual(calls, ["catch-up"]);
});

test("repeated source retries renew dashboard priority and an idle dashboard releases catch-up", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  const preview = new EventEmitter();
  const pending = Object.assign(new Error("source changed"), { code: "SOURCE_UPDATE_PENDING" });
  features.onDashboardRequest(preview).waitForAcquisition(Promise.reject(pending));
  preview.emit("finish");
  await features.startup;
  features.onUsageAcquired();
  t.mock.timers.tick(5_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  for (let elapsed = 5_000; elapsed < 60_000; elapsed += 5_000) {
    const retry = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 409 });
    features.onDashboardRequest(retry).waitForSourceRetry();
    retry.emit("finish");
    t.mock.timers.tick(5_000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1_000);
  await features.drainAchievements();
  assert.deepEqual(calls, ["catch-up"]);
});

test("a confirmed dashboard with pending sources hands off to one further confirmation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  await features.startup;
  features.onUsageAcquired();
  const opening = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 });
  features.onDashboardRequest(opening).markComplete(true);
  opening.emit("finish");
  t.mock.timers.tick(5_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);

  const followup = Object.assign(new EventEmitter(), { writableFinished: true, statusCode: 200 });
  const request = features.onDashboardRequest(followup);
  t.mock.timers.tick(60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  request.markComplete(true);
  followup.emit("finish");
  await features.drainAchievements();
  assert.deepEqual(calls, ["catch-up"]);
});

test("an acquisition burst schedules one later refresh and an idle service does not poll", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  await features.startup;
  features.onUsageAcquired();
  t.mock.timers.tick(6000);
  await features.drainAchievements();
  assert.deepEqual(calls, ["catch-up"]);
  for (let i = 0; i < 50; i++) features.onUsageAcquired();
  t.mock.timers.tick(1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  t.mock.timers.tick(15000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  t.mock.timers.tick(60000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
});

test("a new committed file advances a pending idle refresh and a burst produces one update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { features, calls } = await priorityFixture(t);
  await features.startup;
  const first = { fingerprint: "first", updatedFileCount: 1 };
  features.onUsageAcquired(first);
  t.mock.timers.tick(6000);
  await features.drainAchievements();
  assert.deepEqual(calls, ["catch-up"]);
  features.onUsageAcquired(first);
  features.onUsageAcquired({ fingerprint: "checked", updatedFileCount: 0 });
  t.mock.timers.tick(2000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  for (let i = 0; i < 50; i++) features.onUsageAcquired({ fingerprint: String(i), updatedFileCount: 1 });
  t.mock.timers.tick(2000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  t.mock.timers.tick(60000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
});

for (const firstResult of ["succeeds", "fails"]) {
  test(`new acquisitions trigger one further update when the running catch-up ${firstResult}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    let first = true;
    const { features, calls } = await priorityFixture(t, async () => {
      if (!first) return;
      first = false;
      started.resolve();
      await release.promise;
      if (firstResult === "fails") throw new Error("interrupted update");
    });
    await features.startup;
    features.onUsageAcquired();
    try {
      t.mock.timers.tick(60_000);
      await started.promise;
      features.onUsageAcquired();
      features.onUsageAcquired();
      assert.deepEqual(calls, ["catch-up"]);
    } finally {
      release.resolve();
      await features.drainAchievements();
    }
    assert.deepEqual(calls, ["catch-up", "catch-up"]);
  });
}

test("first Waifu startup indexes historical logs and grants a single award batch before opening a window", async (t) => {
  const f = await fixture(t, { historyTotal: 210_000_000_000 });
  const initial = await f.wait((snapshot) => snapshot.state === "ready" && !snapshot.refreshing);
  assert.equal(initial.rows.length, 42);
  assert.equal(row(initial, "A01").observedValue, "210000000000");
  assert.equal(row(initial, "A01").highestEarned, "silver");
  assert.equal(row(initial, "A01").earnedAt.bronze, row(initial, "A01").earnedAt.silver);
  assert.equal(row(initial, "A31").highestEarned, "stone");
  assert.equal(initial.awardRevision, 1);
  assert.equal(initial.seenAwardRevision, 0);
  assert.ok(initial.awards.every((award) => award.awardRevision === initial.awardRevision));
  assert.ok(existsSync(path.join(f.homeDir, "achievements.sqlite")));
  await appendFile(f.sessionFile, line(tokenRow(5_100_000_000_000)));
  const response = await f.request("/api/summary?preset=all");
  assert.equal(response.status, 200);
  const updated = await f.wait(
    (snapshot) => snapshot.state === "ready" && row(snapshot, "A01").highestEarned === "gold",
    100, // Allow the scheduled background refresh after the initial award batch.
  );
  if (process.env.S08D_CAPTURE_API === "1")
    await writeFile(
      new URL("../docs/validation/2026-11-16-achievement-production/S08-D/api-examples.json", import.meta.url),
      JSON.stringify(
        {
          isolated: true,
          initial: { request: "GET /api/achievements", status: 200, body: initial },
          afterRealUsage: { request: "GET /api/achievements", status: 200, body: updated },
          summaryCapture: {
            request: "GET /api/summary?preset=all",
            status: response.status,
            body: { summary: response.body.summary, achievementShareReceipt: response.body.achievementShareReceipt },
          },
        },
        null,
        2,
      ) + "\n",
    );
  assert.equal(row(updated, "A01").observedValue, "5100000000000");
  assert.equal(row(updated, "A01").earnedAt.silver, row(initial, "A01").earnedAt.silver);
  assert.equal(updated.awardRevision, initial.awardRevision + 1);
  const received = await f.request("/api/achievements?preset=today&exclude=all");
  assert.equal(row(received.body, "A01").observedValue, "5100000000000");
  for (let i = 0; i < 5; i++) assert.equal((await f.request()).body.progressRevision, updated.progressRevision);
  assert.equal(
    (
      await f.request("/api/achievements/seen", {
        profileId: updated.profileId,
        seenThroughRevision: updated.awardRevision,
      })
    ).status,
    200,
  );
  await f.restart();
  const restarted = await f.wait((snapshot) => snapshot.state === "ready" && !snapshot.refreshing);
  assert.equal(restarted.profileId, initial.profileId);
  assert.equal(restarted.enabledAt, initial.enabledAt);
  assert.deepEqual(restarted.awards, updated.awards);
  assert.equal(restarted.seenAwardRevision, updated.awardRevision);
});

test("real summary receipts and applied skins record once, survive restart, and preserve unseen updates", async (t) => {
  const f = await fixture(t);
  await f.wait((snapshot) => snapshot.state === "ready");
  const summary = await f.request("/api/summary?preset=all&freeze=1");
  assert.equal(summary.status, 200);
  const receipt = summary.body.achievementShareReceipt;
  assert.equal(typeof receipt, "string");
  const first = await f.request("/api/achievements/operations", { kind: "share", receipt });
  assert.equal(first.status, 200);
  assert.equal(first.body.recorded, true);
  assert.equal(row(first.body.snapshot, "A43").observedValue, "1");
  const repeat = await f.request("/api/achievements/operations", { kind: "share", receipt });
  assert.equal(repeat.body.recorded, false);
  const viewed = first.body.snapshot;
  await appendFile(f.sessionFile, line(tokenRow(10_000_000_999)));
  assert.equal((await f.request("/api/summary?preset=all")).status, 200);
  await f.wait((snapshot) => snapshot.state === "ready" && snapshot.awardRevision > viewed.awardRevision, 100);
  const skin = await f.request("/api/achievements/operations", { kind: "skin", characterId: "chatgpt" });
  assert.equal(skin.status, 200);
  assert.equal(row(skin.body.snapshot, "A44").observedValue, "1");
  assert.equal(
    (await f.request("/api/achievements/operations", { kind: "skin", characterId: "chatgpt" })).body.recorded,
    false,
  );
  assert.equal((await f.request("/api/achievements/operations", { kind: "skin", characterId: "classic" })).status, 400);
  for (const characterId of ["muse", "mimo"]) {
    assert.equal((await f.request("/api/achievements/operations", { kind: "skin", characterId })).status, 400);
  }
  await f.request("/api/achievements/seen", { profileId: viewed.profileId, seenThroughRevision: viewed.awardRevision });
  const seen = (await f.request()).body;
  assert.equal(seen.seenAwardRevision, viewed.awardRevision);
  assert.ok(seen.awardRevision > seen.seenAwardRevision);
  await f.restart();
  await f.wait((snapshot) => snapshot.state === "ready");
  const old = await f.request("/api/achievements/operations", { kind: "share", receipt });
  assert.equal(old.status, 200);
  assert.equal(old.body.recorded, false);
  assert.equal(row(old.body.snapshot, "A43").observedValue, "1");
});

test("achievement mutation API rejects cross-origin, non-JSON, forged awards and future seen revisions", async (t) => {
  const f = await fixture(t);
  const current = await f.wait((snapshot) => snapshot.state === "ready");
  const url = "/api/achievements/operations";
  const invalid = [
    [{ kind: "skin", characterId: "chatgpt" }, { Origin: "https://other.example" }, 403],
    [{ kind: "skin", characterId: "chatgpt" }, { "Content-Type": "text/plain" }, 415],
    [{ kind: "restore", receipt: "fake" }, {}, 400],
    [{ kind: "share", receipt: "fake" }, {}, 400],
    [{ kind: "skin", characterId: "chatgpt", id: "A01", tier: "gold" }, {}, 400],
    [[], {}, 400],
  ];
  for (const [body, headers, expected] of invalid) assert.equal((await f.request(url, body, headers)).status, expected);
  assert.equal(
    (
      await f.request("/api/achievements/seen", {
        profileId: current.profileId,
        seenThroughRevision: current.awardRevision + 1,
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.request("/api/achievements/seen", { profileId: "different", seenThroughRevision: 0 })).status,
    409,
  );
  const after = (await f.request()).body;
  assert.equal(after.awardRevision, current.awardRevision);
  assert.equal(row(after, "A43").observedValue, "0");
});

test("Lite edition has no achievement routes or profile and does not initialize the extension", async (t) => {
  const f = await fixture(t, { lite: true });
  const usage = await f.request("/api/usage?view=dashboard&preset=all");
  assert.equal(usage.status, 200);
  assert.equal(usage.body.summary.totals.total, 999);
  assert.equal(Object.hasOwn(usage.body.summary, "costEstimate"), false);
  assert.equal((await f.request()).status, 404);
  assert.equal((await f.request("/api/achievements/operations", { kind: "skin", characterId: "chatgpt" })).status, 404);
  assert.equal(existsSync(path.join(f.homeDir, "achievements.sqlite")), false);
});
