// Offline Waifu backend benchmark. Both implementations see the same paths,
// bytes and query clocks, but own separate SQLite files and Node processes.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { zstdCompressSync } from "node:zlib";

const day = 86400000;
const clock = Date.parse("2026-12-14T13:30:00Z");
const sizes = {
  small: { files: 8, turns: 32, padding: 192 },
  medium: { files: 96, turns: 128, padding: 3584 },
  large: { files: 520, turns: 256, padding: 1280 },
};
const root = fileURLToPath(new URL("../../", import.meta.url));
const round = (ms) => Math.round(ms * 100) / 100;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const line = (value) => `${JSON.stringify(value)}\n`;
const stamp = (ms) => new Date(ms).toISOString();
const models = ["gpt-6-sol", "gpt-5.4", "gpt-6-mini", "codex-auto-review"];

function header(index) {
  const id = `bench-thread-${index}`;
  return (
    line({
      type: "session_meta",
      payload: {
        id,
        session_id: id,
        source: "cli",
        originator: "codex-tui",
        cwd: `/fixture/project-${index % 13}`,
      },
    }) + line({ type: "turn_context", payload: { model: models[index % models.length] } })
  );
}

function token(time, index) {
  const input = 1000 + (index % 10000);
  const output = 100 + (index % 300);
  const reset = (minutes) => ({
    window_minutes: minutes,
    used_percent: (index % 99) + 1,
    resets_at: Math.ceil((time + 1) / (minutes * 60000)) * minutes * 60,
  });
  return {
    total: input + output,
    json: line({
      type: "event_msg",
      timestamp: stamp(time),
      payload: {
        type: "token_count",
        info: {
          last_token_usage: {
            total_tokens: input + output,
            input_tokens: input,
            cached_input_tokens: index % 500,
            output_tokens: output,
            reasoning_output_tokens: 32,
          },
        },
        rate_limits: { limit_id: "codex", primary: reset(300), secondary: reset(10080) },
      },
    }),
  };
}

function fixture(directory, size) {
  const folder = path.join(directory, ".codex", "sessions");
  mkdirSync(folder, { recursive: true });
  const { files, turns, padding } = sizes[size];
  let tokens = 0;
  let bytes = 0;
  for (let i = 0; i < files; i++) {
    let text = header(i);
    for (let j = 0; j < turns; j++) {
      const ordinal = i * turns + j;
      // Stagger days out of ingestion order. Use incompressible, deterministic
      // tool output to exercise the real Zstd decoder and bounded lookahead.
      const time = clock - ((i * 23) % 84) * day - (turns - j) * 60000;
      const output = createHash("shake256", { outputLength: padding }).update(String(ordinal)).digest("base64");
      text += line({
        type: "response_item",
        timestamp: stamp(time),
        payload: { type: "function_call_output", output },
      });
      const event = token(time, ordinal);
      tokens += event.total;
      text += event.json;
    }
    const data = zstdCompressSync(text);
    const file = path.join(folder, `rollout-${String(i).padStart(4, "0")}.jsonl.zst`);
    writeFileSync(file, data, { flag: "wx" });
    bytes += data.length;
  }
  const active = path.join(folder, "rollout-live.jsonl");
  const last = token(clock - 10000, files * turns);
  const initial = header(files) + last.json;
  return {
    active,
    initial,
    bytes: bytes + Buffer.byteLength(initial),
    files: files + 1,
    events: files * turns + 1,
    tokens: tokens + last.total,
  };
}

function distribution(samples) {
  const times = samples.toSorted((a, b) => a - b);
  const at = (p) => round(times[Math.ceil(times.length * p) - 1]);
  return { n: times.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

// Ignore only wall-clock publication metadata. Preserve array order, every
// price component, quota visibility, records and requested as-of timestamps.
function digest(value) {
  return hash(
    JSON.stringify(value, (key, item) => {
      if (["generatedAt", "checkedAt", "fingerprint"].includes(key)) return undefined;
      if (item && typeof item === "object" && !Array.isArray(item))
        return Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((name) => [name, item[name]]),
        );
      return item;
    }),
  );
}

function checkFacts(db, eventCount, tokens) {
  assert.deepEqual(
    db
      .prepare("PRAGMA quick_check")
      .all()
      .map((row) => row.quick_check),
    ["ok"],
  );
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  const totals = db.prepare("SELECT count(*) AS events, sum(total) AS tokens FROM events").get();
  assert.equal(totals.events, eventCount);
  assert.equal(totals.tokens, tokens);
  const checks = {};
  for (const table of [
    "events",
    "rate_limit_observations",
    "quota_usage_sources",
    "usage_codex_guardian_evidence",
    "usage_rollup_days",
    "usage_rollup_daily",
    "usage_rollup_repositories",
    "usage_rollup_sessions",
    "usage_rollup_models",
  ]) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    const order =
      columns
        .filter((row) => row.pk)
        .sort((a, b) => a.pk - b.pk)
        .map((row) => row.name)
        .join(",") || "rowid";
    const read = db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`);
    read.setReturnArrays(true);
    const sha = createHash("sha256");
    let rows = 0;
    for (const row of read.iterate()) {
      sha.update(line(row));
      rows++;
    }
    checks[table] = { rows, sha256: sha.digest("hex") };
  }
  return checks;
}

async function run({ checkout, directory, data, samples, name }) {
  const load = (module) => import(pathToFileURL(path.join(checkout, "src", module)).href);
  const { UsageStore } = await load("usage-store.js");
  const { AchievementRuntime } = await load("achievement-runtime.js");
  const { getPricingCatalog } = await load("pricing.js");
  const databaseFile = path.join(directory, `${name}.sqlite`);
  const options = {
    homeDir: directory,
    databaseFile,
    importDirs: [],
    env: {},
    automaticDiscoveryEnabled: false,
    pricingRefreshSchedulerEnabled: false,
  };
  const pricingModels = getPricingCatalog().models;
  const stages = {};
  const checks = {};
  const timed = async (key, work) => {
    const cpu = process.cpuUsage();
    const start = performance.now();
    const result = await work();
    const elapsed = performance.now() - start;
    const { user, system } = process.cpuUsage(cpu);
    stages[key] ??= { wall: [], cpu: [] };
    const stage = stages[key];
    stage.wall.push(elapsed);
    stage.cpu.push((user + system) / 1000);
    return result;
  };
  let store = new UsageStore(options);
  let runtime;
  let tick = 0;
  const dashboard = async (key, preset, details = false, index = tick) => {
    const response = await timed(key, () =>
      store.dashboardHistory(
        { preset, calendarZone: "utc", now: new Date(clock + index * 1000), pricingModels },
        { includeDetails: details, includeTrendHistory: true },
      ),
    );
    if (preset === "all") {
      assert.equal(response.summary.eventCount, events);
      assert.equal(response.summary.totals.total, tokens);
    }
    checks[key] ??= [];
    checks[key].push(digest(response));
  };
  let { events, tokens } = data;
  let importedBytes;
  try {
    await timed("open", () => store.open());
    await timed("import", () => store.sync());
    importedBytes =
      store.database.prepare("PRAGMA page_count").get().page_count *
      store.database.prepare("PRAGMA page_size").get().page_size;
    checks.initial = checkFacts(store.database, events, tokens);
    await dashboard("todayFirst", "today");
    await dashboard("allFirst", "all");
    await dashboard("allDetails", "all", true);
    await dashboard("quotaWeek", "quota_week");
    for (let i = 0; i < samples; i++) {
      tick++;
      const status = await timed("unchanged", () => store.sync());
      assert.equal(status.updatedFileCount, 0);
      for (const preset of ["today", "week", "month", "all"]) await dashboard(preset, preset);
    }
    runtime = new AchievementRuntime({
      usageStore: store,
      databaseFile: `${databaseFile}.achievements`,
      clock: () => clock,
      timeZone: "UTC",
      pricingModels,
    });
    await runtime.start();
    const checkpoints = [];
    let last = performance.now();
    const snapshot = await timed("achievements", () =>
      runtime.update({
        pricingModels,
        checkpoint: async () => {
          checkpoints.push(performance.now() - last);
          await setImmediate();
          last = performance.now();
        },
      }),
    );
    checks.achievements = digest([snapshot.rows, snapshot.awards]);
    await timed("achievementsUnchanged", () => runtime.update({ pricingModels }));
    runtime.close();
    runtime = null;
    for (let i = 0; i < samples; i++) {
      tick++;
      const next = token(clock - 9800 + i * 100, events);
      appendFileSync(data.active, next.json);
      events++;
      tokens += next.total;
      await timed("append", () => store.sync());
      await dashboard("todayAfterAppend", "today");
      await dashboard("monthAfterAppend", "month");
      await dashboard("allAfterAppend", "all");
      await dashboard("quotaAfterAppend", "quota_week");
    }
    checks.appended = checkFacts(store.database, events, tokens);
    const replacement = token(clock - day, 777);
    writeFileSync(data.active, header(data.files - 1) + replacement.json);
    tokens = data.tokens - token(clock - 10000, data.events - 1).total + replacement.total;
    events = data.events;
    tick++;
    await timed("replace", () => store.sync());
    await dashboard("todayAfterReplace", "today");
    await dashboard("allAfterReplace", "all");
    // A delayed request crossing real quota observations must still use its
    // own clock. Follow it with a normal live request after reopening.
    await dashboard("historical", "today", false, -3600);
    checks.replaced = checkFacts(store.database, events, tokens);
    store.close();
    store = new UsageStore(options);
    tick++;
    await timed("reopen", () => store.sync());
    await dashboard("allReopened", "all", true);
    assert.deepEqual(checkFacts(store.database, events, tokens), checks.replaced);
    store.close();
    const timing = Object.fromEntries(
      Object.entries(stages).map(([key, value]) => [
        key,
        { ...distribution(value.wall), cpuP50: distribution(value.cpu).p50 },
      ]),
    );
    return {
      timing,
      checks,
      checkpointMs: checkpoints.length ? distribution(checkpoints) : null,
      importedBytes,
      closedBytes: statSync(databaseFile).size,
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
    };
  } finally {
    runtime?.close();
    store.close();
  }
}

function measure(args) {
  writeFileSync(args.data.active, args.data.initial);
  utimesSync(args.data.active, clock / 1000, clock / 1000);
  return new Promise((resolve, reject) => {
    let result;
    const child = fork(fileURLToPath(import.meta.url), ["--measure"], {
      execArgv: ["--max-semi-space-size=4", "--max-old-space-size=1024"],
      env: { ...process.env, TZ: "UTC" },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    child.once("error", reject);
    child.once("message", (value) => {
      result = value;
    });
    child.once("exit", (code, signal) => {
      if (code !== 0 || !result) reject(new Error(`${args.name} benchmark failed (${signal || code})`));
      else resolve(result);
    });
    child.send(args);
  });
}

async function benchmark() {
  const { values } = parseArgs({
    options: {
      baseline: { type: "string" },
      size: { type: "string", default: "medium" },
      samples: { type: "string", default: "5" },
    },
  });
  const samples = Number(values.samples);
  assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 64, "Use --samples 1..64");
  assert.ok(Object.hasOwn(sizes, values.size), "Use --size small, medium or large");
  const directory = mkdtempSync(path.join(tmpdir(), "waifu-backend-bench-"));
  try {
    const data = fixture(directory, values.size);
    const input = { data, samples, directory };
    const reference = values.baseline
      ? await measure({ ...input, name: "baseline", checkout: path.resolve(values.baseline) })
      : null;
    const current = await measure({ ...input, name: "current", checkout: root });
    if (reference) assert.deepEqual(current.checks, reference.checks, "Benchmark outputs differ");
    const { files, bytes, events, tokens } = data;
    const summarize = ({ checks, ...metrics }) => ({ ...metrics, digest: digest(checks) });
    console.log(
      JSON.stringify(
        {
          format: 1,
          node: process.version,
          platform: process.platform,
          size: values.size,
          samples,
          inventory: { files, bytes, events, tokens },
          timeUnit: "ms",
          ...(reference ? { baseline: summarize(reference), matched: true } : {}),
          current: summarize(current),
        },
        null,
        2,
      ),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[2] === "--measure" && process.send) {
  process.once("message", async (args) => {
    const result = await run(args);
    process.send(result);
    process.disconnect();
  });
} else {
  await benchmark();
}
