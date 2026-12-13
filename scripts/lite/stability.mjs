// Run a verified release in a disposable profile. No live database or configured source is inherited.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createLiteEditionFixture } from "../../test-support/lite-edition-fixture.mjs";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";

const { values } = parseArgs({
  options: {
    candidate: { type: "string" },
    output: { type: "string" },
    lane: { type: "string" },
    smoke: { type: "boolean" },
  },
});
assert.ok(["standalone", "mixed"].includes(values.lane));
assert.ok(values.candidate && values.output);
const out = path.resolve(values.output);
mkdirSync(out);
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const smoke = Boolean(values.smoke);
const solo = values.lane === "standalone";
const phases = solo ? ["lite"] : ["waifu", "lite", "switch"];
const durationMs = (solo ? 7200 : 2400) * 1000;
const log = (row) =>
  appendFileSync(path.join(out, "trace.jsonl"), `${JSON.stringify({ utc: new Date().toISOString(), ...row })}\n`);
const receipt = {
  lane: values.lane,
  smoke,
  node: process.version,
  sqlite: process.versions.sqlite,
  platform: process.platform,
  driver: hash(new URL(import.meta.url)),
  hashes: {},
  phases: [],
  passed: false,
};
// The mixed lane intentionally reuses the explicit cross-edition fixture file.
// Standalone must exercise the default rolling profile, with in-window inputs.
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
yesterday.setHours(12, 0, 0, 0);
const fixture = createLiteEditionFixture(solo ? { firstMs: yesterday.getTime() } : {});
const customDate = solo ? yesterday.toLocaleDateString("sv-SE") : "2026-11-16";
const db = solo ? path.join(fixture.root, ".codex-usage/agent/active.sqlite") : fixture.options.databaseFile;
const scratch = path.join(fixture.root, "scratch");
let active;
let stats;
let count = 0,
  cached = 50;
const expected = () => ({ total: 310 + count, input: 230 + count, cached, output: 50, reasoning: 7 });
const targets = {};
const issueTime = Date.now();
const initialFile = readFileSync(fixture.rolloutFiles[0], "utf8");
const facts = fixture.events.map((e) => [Date.parse(e.timestamp), e.total.total]);
const dashboard = "/api/usage?view=dashboard&preset=all";
const bytes = (file) => (existsSync(file) ? statSync(file).size : 0);
const files = () => readdirSync(scratch).filter((s) => s.startsWith("codex-usage-snapshot-"));
function setup() {
  mkdirSync(scratch);
  for (const name of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_DATA_HOME"])
    process.env[name] = fixture.root;
  for (const name of ["TMP", "TEMP", "TMPDIR"]) process.env[name] = scratch;
  for (const key of Object.keys(process.env)) {
    if (/^(?:CODEX_|WAIFU_|CLAUDE_CONFIG_DIR|HERMES_HOME|AGENT_USAGE_)/.test(key)) delete process.env[key];
  }
  for (const edition of solo ? ["lite"] : ["lite", "waifu"]) {
    const src = path.resolve(values.candidate, edition);
    const manifest = read(path.join(src, "release-manifest.json")).variants[edition];
    const acceptance = read(path.join(src, "acceptance-browser.json"));
    const zip = path.join(src, manifest.filename);
    const sha = hash(zip);
    assert.equal(acceptance.status, "passed");
    assert.equal(sha, manifest.sha256);
    assert.equal(sha, acceptance.editions[edition].zipSha256);
    const dir = path.join(fixture.root, edition);
    mkdirSync(dir);
    const result = spawnSync("tar", ["-xf", zip, "-C", dir], { windowsHide: true, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    for (const [file, digest] of Object.entries(manifest.files)) assert.equal(hash(path.join(dir, file)), digest, file);
    receipt.hashes[edition] = sha;
    targets[edition] = pathToFileURL(path.join(dir, "src", "server.js")).href;
  }
}
async function start(edition) {
  const { createUsageServer } = await import(targets[edition]);
  const server = createUsageServer({
    ...fixture.options,
    ...(solo && { databaseFile: undefined, importStoreFile: undefined }),
    pricingFetcher: async () => new Response("", { status: 503 }),
  });
  active = { server, edition, snapshots: [] };
  await listenOnFetchPort(server);
  active.base = `http://127.0.0.1:${server.address().port}`;
  stats.opens++;
  log({ event: "open", edition, count });
}
function verifyClosed() {
  assert.deepEqual(files(), []);
  const probe = `${db}.probe`;
  assert.ok(!existsSync(probe));
  renameSync(db, probe);
  renameSync(probe, db);
  const sqlite = new DatabaseSync(db, { readOnly: true });
  try {
    assert.equal(sqlite.prepare("PRAGMA quick_check").get().quick_check, "ok");
    assert.equal(sqlite.prepare("PRAGMA foreign_key_check").get(), undefined);
    const actual = sqlite
      .prepare(
        "SELECT count(*) AS n,sum(total) AS total, sum(input) AS input, sum(cached) AS cached,sum(output) AS output,sum(reasoning) AS reasoning FROM events",
      )
      .get();
    assert.deepEqual({ ...actual }, { n: count + 4, ...expected() });
  } finally {
    sqlite.close();
  }
  const wal = bytes(`${db}-wal`);
  assert.ok(wal <= 64 * 1024 * 1024);
  log({ event: "closed", wal, count, totals: expected(), snapshots: 0 });
  stats.closes++;
}
async function stop() {
  await active.server.close();
  active = null;
  // Process handles may retire on the tick following the child's exit event.
  for (let n = 0; n < 100 && process.getActiveResourcesInfo().includes("ProcessWrap"); n++) await wait(20);
  assert.ok(!process.getActiveResourcesInfo().includes("ProcessWrap"), "child process still retained after shutdown");
  verifyClosed();
}
async function request(route, init = {}) {
  const response = await fetch(active.base + route, { signal: AbortSignal.timeout(30000), ...init });
  const data = await response.json();
  assert.equal(response.status, 200, `${route} ${JSON.stringify(data).slice(0, 500)}`);
  stats.responses++;
  return data;
}
function check(data, totals = expected()) {
  assert.deepEqual(data.summary.totals, totals);
  assert.equal(data.summary.eventCount, totals.total - 310 + 4);
  assert.equal(data.summary.sessionCount, 4);
  assert.equal(data.summary.cacheHitRate, totals.cached / (totals.total - 310 + 150));
  assert.equal(data.periodComparison.totals.all.total, totals.total);
  assert.equal("costEstimate" in data.summary, active.edition === "waifu");
}
async function live() {
  const lite = active.edition === "lite";
  if (lite) assert.ok((await request("/api/usage/refresh", { method: "POST" })).checkedAt);
  const payload = await request(dashboard + (lite ? "&published=1" : ""));
  check(payload);
  if (solo) {
    assert.equal(payload.metadata.retention?.days, 92);
    assert.equal(payload.summary.range.coverage, "full");
    receipt.retentionDays = payload.metadata.retention.days;
  }
}
async function abortRead() {
  const abort = new AbortController();
  let received = false;
  const url = `${dashboard}&detail=full`;
  const interrupt = (req) => {
    if (req.url === url) {
      received = true;
      abort.abort();
    }
  };
  active.server.on("request", interrupt);
  try {
    await assert.rejects(request(url, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]) }), {
      name: "AbortError",
    });
    assert.ok(received);
    stats.cancelled++;
  } finally {
    active.server.off("request", interrupt);
  }
  check(await request(dashboard));
}
async function ranges() {
  for (const preset of ["today", "week", "month", "custom", "quota_5h", "quota_week"]) {
    const params = new URLSearchParams({ view: "dashboard", preset });
    if (preset === "custom") {
      params.set("startDate", customDate);
      params.set("endDate", customDate);
    }
    if (active.edition === "lite") params.set("published", "1");
    const { summary } = await request(`/api/usage?${params}`);
    const { range } = summary;
    assert.equal(range.preset, preset);
    if (preset.startsWith("quota_")) assert.equal(range.quotaWindow, true);
    const start = Date.parse(range.start),
      end = Date.parse(range.end);
    assert.ok(Number.isFinite(start) && Number.isFinite(end) && end >= start);
    const sum = facts.reduce((s, [time, value]) => s + (time >= start && time <= end ? value : 0), 0);
    assert.equal(summary.totals.total, sum, `${preset} ${JSON.stringify(range)}`);
    stats.ranges++;
  }
}
function writeEvent(revise) {
  if (revise) {
    cached = cached === 50 ? 51 : 50;
    writeFileSync(
      fixture.rolloutFiles[0],
      initialFile.replace('"cached_input_tokens":40', `"cached_input_tokens":${cached - 10}`),
    );
    stats.revisions++;
  }
  const time = Date.now() - 1000;
  const event = {
    type: "event_msg",
    timestamp: new Date(time).toISOString(),
    payload: {
      type: "token_count",
      info: {
        last_token_usage: {
          total_tokens: 1,
          input_tokens: 1,
          cached_input_tokens: 0,
          output_tokens: 0,
          reasoning_output_tokens: 0,
        },
      },
      rate_limits: {
        limit_id: "codex",
        primary: { window_minutes: 300, resets_at: Math.floor(issueTime / 1000) + 14400, used_percent: 42 },
        secondary: { window_minutes: 10080, resets_at: Math.floor(issueTime / 1000) + 86400, used_percent: 55 },
      },
    },
  };
  appendFileSync(fixture.rolloutFiles[1], `${JSON.stringify(event)}\n`);
  facts.push([time, 1]);
  count++;
}
function sample() {
  const wal = bytes(`${db}-wal`);
  const dirs = files();
  assert.ok(dirs.length <= 1);
  const snaps = dirs.flatMap((dir) =>
    readdirSync(path.join(scratch, dir))
      .filter((f) => f.endsWith(".sqlite"))
      .map((f) => bytes(path.join(scratch, dir, f))),
  );
  assert.ok(snaps.length <= 8);
  assert.ok(snaps.every((n) => n <= bytes(db) + wal + 1048576));
  assert.ok(wal <= 64 * 1024 * 1024);
  const mem = process.memoryUsage();
  log({
    event: "sample",
    edition: active.edition,
    count,
    cached,
    wal,
    db: bytes(db),
    snapshots: snaps.length,
    snapshotBytes: snaps.reduce((sum, n) => sum + n, 0),
    children: process.getActiveResourcesInfo().filter((name) => name === "ProcessWrap").length,
    rss: mem.rss,
    heap: mem.heapUsed,
    cpu: process.cpuUsage(),
    ...stats,
  });
}
async function exercise(phase) {
  stats = {
    phase,
    cycles: 0,
    opens: 0,
    closes: 0,
    responses: 0,
    ranges: 0,
    cancelled: 0,
    revisions: 0,
    frozen: 0,
    evictions: 0,
    bursts: 0,
  };
  receipt.phases.push(stats);
  const started = performance.now();
  const block = smoke ? 2 : phase === "switch" ? 30 : 120;
  log({ event: "begin", phase });
  while (smoke ? stats.cycles < 4 : performance.now() - started < durationMs) {
    const i = stats.cycles;
    if (!active) {
      const edition = phase === "switch" ? (Math.floor(i / block) % 2 === 0 ? "waifu" : "lite") : phase;
      await start(edition);
      await live();
    }
    const revise = i % (smoke ? 2 : 30) === 0;
    const prior = expected();
    let snapshotId;
    if (revise) {
      const captured = await request(`${dashboard}&freeze=1`);
      check(captured);
      snapshotId = captured.snapshotId;
      assert.ok(snapshotId);
      active.snapshots.push(snapshotId);
      if (active.snapshots.length > 8) {
        const oldest = active.snapshots.shift();
        const expired = await fetch(`${active.base}${dashboard}&snapshot=${encodeURIComponent(oldest)}`, {
          signal: AbortSignal.timeout(30000),
        });
        assert.equal(expired.status, 410);
        assert.equal((await expired.json()).code, "SNAPSHOT_EXPIRED");
        stats.evictions++;
      }
    }
    writeEvent(revise);
    await live();
    if (snapshotId) {
      check(await request(`${dashboard}&snapshot=${encodeURIComponent(snapshotId)}`), prior);
      stats.frozen++;
    }
    if (i % (smoke ? 2 : 20) === 0) {
      await abortRead();
      await ranges();
      if (phase === "switch") {
        await abortRead();
        await ranges();
      }
    }
    if (i % (smoke ? 2 : 15) === 0) {
      const lite = active.edition === "lite";
      if (lite) await Promise.all(Array.from({ length: 4 }, () => request("/api/usage/refresh", { method: "POST" })));
      const replies = await Promise.all(
        Array.from({ length: 4 }, () => request(dashboard + (lite ? "&published=1" : ""))),
      );
      for (const data of replies) check(data);
      stats.bursts++;
    }
    stats.cycles++;
    if (i % 10 === 0 || smoke) sample();
    if (!solo && stats.cycles % block === 0) await stop();
    if (!smoke) await wait(Math.max(0, Math.min(durationMs, stats.cycles * 2000) - (performance.now() - started)));
  }
  if (active) await stop();
  stats.seconds = (performance.now() - started) / 1000;
  assert.equal(stats.opens, stats.closes);
  assert.ok(stats.ranges && stats.frozen && stats.cancelled && stats.revisions && stats.bursts);
  if (!smoke) {
    assert.ok(stats.seconds >= durationMs / 1000);
    assert.ok(stats.cycles >= durationMs / 2500);
    if (solo) assert.ok(stats.evictions > 0);
  }
  log({ event: "end", ...stats });
}
try {
  setup();
  receipt.started = new Date().toISOString();
  for (const phase of phases) await exercise(phase);
  receipt.totals = expected();
  receipt.appends = count;
  receipt.passed = true;
} catch (error) {
  receipt.error = error.stack;
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    await active?.server.close();
    if (receipt.passed) fixture.close();
    else receipt.failureFixture = fixture.root;
  } catch (error) {
    receipt.passed = false;
    receipt.cleanupError = error.stack;
    process.exitCode = 1;
  }
  receipt.ended = new Date().toISOString();
  writeFileSync(path.join(out, "receipt.json"), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt));
}
