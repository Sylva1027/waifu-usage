import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";

import { createQuotaSourceTracker } from "../public/quota-usage.js";
import { readRolloutLines } from "../src/codex-rollout.js";
import { CodexGiantLine } from "../src/codex-giant-line.js";
import { streamUsageFileEvents } from "../src/usage-core.js";
import { readCodexJsonlProgressRows } from "../src/usage-jsonl-progress.js";

const SESSION_ID = "progress-session";
const START = "2026-11-03T01:00:00.000Z";
const RESET_AT = Date.parse("2026-11-03T02:00:00.000Z") / 1000;

function usage(total) {
  return {
    total_tokens: total,
    input_tokens: total,
    cached_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
  };
}

function tokenRow(timestamp, total, lastTotal, rate = {}) {
  return {
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: usage(total),
        last_token_usage: usage(lastTotal),
      },
      rate_limits: {
        limit_id: "codex",
        ...(rate.omitCredits ? {} : { credits: { has_credits: rate.credits ?? true } }),
        primary: {
          used_percent: rate.usedPercent ?? 100,
          window_minutes: 300,
          resets_at: rate.resetsAt ?? RESET_AT,
        },
      },
    },
  };
}

function line(row) {
  return `${JSON.stringify(row)}\r\n`;
}

test("a Codex response can supply the model across a checkpoint only for the matching usage", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-model-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "rollout-model.jsonl");
  const response = (id, single, total, model = "model-B", turnId = "turn") => ({
    type: "token_usage_record",
    payload: {
      thread_id: SESSION_ID,
      turn_id: turnId,
      response_id: id,
      model,
      usage: usage(single),
      thread_token_usage: usage(total),
    },
  });
  const secondResponse = response("r2", 40, 140);
  const initial = [
    { type: "session_meta", payload: { id: SESSION_ID, source: "cli" }, timestamp: START },
    { type: "turn_context", payload: { model: "model-A", turn_id: "turn" } },
    response("r1", 100, 100, "model-A"),
    tokenRow("2026-11-03T01:01:00Z", 100, 100),
    secondResponse,
    tokenRow("2026-11-03T01:01:30Z", 100, 100),
    { type: "response_item", payload: { type: "function_call" } },
  ]
    .map(line)
    .join("");
  await writeFile(filePath, initial);
  const { events, progress } = await collect(filePath, { progress: true });
  assert.deepEqual(
    events.map((event) => [event.model, event.usage.total]),
    [["model-A", 100]],
  );
  const conflicting = response("r3", 40, 180);
  conflicting.payload.usage.input_tokens = 39;
  conflicting.payload.usage.output_tokens = 1;
  const legacy = response("r5", 10, 230);
  delete legacy.payload.model;
  const suffix = [
    tokenRow("2026-11-03T01:02:00Z", 140, 40),
    conflicting,
    tokenRow("2026-11-03T01:03:00Z", 180, 40),
    response("r2", 40, 220),
    tokenRow("2026-11-03T01:04:00Z", 220, 40),
    legacy,
    tokenRow("2026-11-03T01:05:00Z", 230, 10),
    response("r6", 10, 240, "model-B", "other-turn"),
    tokenRow("2026-11-03T01:06:00Z", 240, 10),
    { type: "compacted", payload: { latest_token_usage_record: response("r7", 10, 250).payload } },
    tokenRow("2026-11-03T01:07:00Z", 250, 10),
    response("r8", 10, 260),
    response("r9", 10, 270),
    tokenRow("2026-11-03T01:08:00Z", 270, 10),
  ];
  await appendFile(filePath, suffix.map(line).join(""));
  const resumed = await collect(filePath, { resume: JSON.parse(JSON.stringify(progress[0])) });
  const full = await collect(filePath);
  assert.deepEqual([...events, ...resumed.events], full.events);
  assert.deepEqual(
    full.events.map((event) => [event.model, event.usage.total]),
    [
      ["model-A", 100],
      ["model-B", 40],
      ["model-A", 40],
      ["model-A", 40],
      ["model-A", 10],
      ["model-A", 10],
      ["model-A", 10],
      ["model-A", 20],
    ],
  );
  const compressed = `${filePath}.zst`;
  await writeFile(compressed, zstdCompressSync(Buffer.from(initial + suffix.map(line).join(""))));
  assert.deepEqual((await collect(compressed)).events, full.events);
});

async function collect(filePath, options = {}) {
  const events = [];
  const observations = [];
  const quotaSources = [];
  const progress = [];
  const parseOptions = {
    repositoryResolver: async (cwd) => ({
      key: `directory:${cwd}`,
      path: cwd,
      kind: "directory",
    }),
    onRateLimit: (observation) => observations.push(observation),
    onQuotaSource: (source) => quotaSources.push(source),
    ...options,
  };
  delete parseOptions.progress;
  if (options.progress) {
    parseOptions.onProgress = (checkpoint) => progress.push(checkpoint);
  }
  await streamUsageFileEvents(
    filePath,
    { id: "main", label: "Main Codex", path: path.dirname(filePath), kind: "main" },
    (event) => events.push(event),
    parseOptions,
  );
  return { events, observations, quotaSources, progress };
}

test("quota tracker snapshots restore provider and credits routing state", () => {
  const tracker = createQuotaSourceTracker({
    provider: "openai",
    hasCredits: true,
    creditsUntil: 2_000,
    recovered: false,
  });
  assert.equal(tracker({ timestamp: new Date(1_000).toISOString() }).quotaSource, "credits");
  const snapshot = tracker.snapshot();
  assert.deepEqual(snapshot, {
    provider: "openai",
    hasCredits: true,
    creditsUntil: 2_000,
    recovered: false,
  });
  assert.equal(createQuotaSourceTracker(snapshot)({ timestamp: new Date(1_500).toISOString() }).quotaSource, "credits");
  assert.equal(
    createQuotaSourceTracker({ provider: "external" })({ timestamp: new Date(1_500).toISOString() }).quotaSource,
    "external",
  );
});

test("initial plus resumed Codex JSONL matches one full parse across parser and quota state", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-parity-"));
  const filePath = path.join(root, "rollout-progress.jsonl");
  const initialRows = [
    {
      timestamp: START,
      type: "session_meta",
      payload: {
        id: SESSION_ID,
        source: "cli",
        originator: "codex-tui",
        cwd: "/work/项目",
        model_provider: "openai",
      },
    },
    {
      timestamp: START,
      type: "turn_context",
      payload: { model: "gpt-5.1-codex" },
    },
    tokenRow("2026-11-03T01:01:00.000Z", 100, 100, { usedPercent: 100, credits: true }),
  ];
  const initialText = initialRows.map(line).join("");
  await writeFile(filePath, initialText);

  let baselineCalls = 0;
  const initial = await collect(filePath, {
    progress: true,
    endOffset: Buffer.byteLength(initialText),
    previousCumulativeForSession: () => {
      baselineCalls += 1;
      return {
        usage: { total: 40, input: 40, cached: 0, output: 0, reasoning: 0 },
        detailMask: 15,
        cacheWrite: { tokens: 0, known: true },
      };
    },
  });
  assert.equal(initial.progress.length, 1);
  const checkpoint = initial.progress[0];
  assert.ok(checkpoint);
  assert.deepEqual(JSON.parse(JSON.stringify(checkpoint)), checkpoint);
  assert.equal(checkpoint.offset, Buffer.byteLength(initialText));
  assert.equal(checkpoint.lineNumber, 3);
  assert.equal(checkpoint.state.meta.id, SESSION_ID);
  assert.equal(checkpoint.state.model, "gpt-5.1-codex");
  assert.equal(checkpoint.state.previousCumulative.total, 100);
  assert.equal(checkpoint.state.baselineLoaded, true);
  assert.equal(checkpoint.state.quota.provider, "openai");
  assert.equal(checkpoint.state.quota.hasCredits, true);
  assert.equal(checkpoint.state.quota.creditsUntil, RESET_AT * 1000);
  assert.equal(checkpoint.state.quota.recovered, false);

  const suffixRows = [
    {
      timestamp: "2026-11-03T01:01:30.000Z",
      type: "note",
      text: `跨块 Unicode ${"漢".repeat(70_000)}`,
    },
    {
      timestamp: "2026-11-03T01:01:40.000Z",
      type: "turn_context",
      payload: { model: "gpt-6-late-context" },
    },
    tokenRow("2026-11-03T01:01:50.000Z", 130, 30, { usedPercent: 100, omitCredits: true }),
    {
      timestamp: "2026-11-03T01:01:55.000Z",
      type: "session_meta",
      payload: { originator: "codex-vscode" },
    },
    tokenRow("2026-11-03T01:02:00.000Z", 100, 0, { usedPercent: 1, credits: true }),
    tokenRow("2026-11-03T01:03:00.000Z", 50, 0, { usedPercent: 20, credits: true }),
    tokenRow("2026-11-03T01:04:00.000Z", 80, 30, { usedPercent: 21, credits: true }),
    { timestamp: "2026-11-03T01:05:00.000Z", type: "note", text: "tail" },
  ];
  const suffixText = `${suffixRows.slice(0, 5).map(line).join("")}{malformed}\r\n\r\n${suffixRows
    .slice(5)
    .map(line)
    .join("")}`;
  await appendFile(filePath, suffixText);

  const resumed = await collect(filePath, {
    progress: true,
    resume: checkpoint,
    endOffset: Buffer.byteLength(initialText + suffixText),
    previousCumulativeForSession: () => {
      throw new Error("resume must use its saved cross-file baseline");
    },
  });
  const full = await collect(filePath, {
    previousCumulativeForSession: () => ({
      usage: { total: 40, input: 40, cached: 0, output: 0, reasoning: 0 },
      detailMask: 15,
      cacheWrite: { tokens: 0, known: true },
    }),
  });

  assert.equal(baselineCalls, 1);
  assert.equal(resumed.progress.length, 1);
  assert.ok(resumed.progress[0]);
  assert.equal(resumed.progress[0].offset, Buffer.byteLength(initialText + suffixText));
  assert.equal(resumed.progress[0].lineNumber, 13);
  assert.equal(resumed.progress[0].state.quota.recovered, true);
  assert.deepEqual([...initial.events, ...resumed.events], full.events);
  assert.deepEqual([...initial.quotaSources, ...resumed.quotaSources], full.quotaSources);
  assert.deepEqual([...initial.observations, ...resumed.observations], full.observations);
  assert.deepEqual(
    initial.events.map((event) => event.usage.total),
    [60],
  );
  assert.deepEqual(
    resumed.events.map((event) => event.usage.total),
    [30, 30],
  );
  assert.equal(resumed.events[0].model, "gpt-6-late-context");
  assert.equal(resumed.events[0].sessionId, SESSION_ID);
  assert.equal(resumed.events[0].project, "/work/项目");
  assert.equal(resumed.events[0].quotaSource, "credits");
  assert.equal(resumed.events[1].quotaSource, "plan");
});

test("earlier cumulative replays preserve the newer baseline and still emit quota observations", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-counter-replay-"));
  const filePath = path.join(root, "rollout.jsonl");
  const first = tokenRow(START, 100, 100);
  await writeFile(filePath, line(first) + line(tokenRow("2026-11-03T01:01:00.000Z", 150, 50)));
  const prefix = await collect(filePath, { progress: true });
  await appendFile(filePath, line(first) + line(tokenRow("2026-11-03T01:02:00.000Z", 200, 50)));
  const resumed = await collect(filePath, { progress: true, resume: prefix.progress[0] });
  const full = await collect(filePath);
  assert.deepEqual(
    full.events.map((event) => event.usage.total),
    [100, 50, 50],
  );
  assert.deepEqual([...prefix.events, ...resumed.events], full.events);
  assert.deepEqual([...prefix.observations, ...resumed.observations], full.observations);
  assert.deepEqual(
    full.observations.map(({ lineNumber }) => lineNumber),
    [1, 2, 3, 4],
  );
});

test("progress keeps the last complete boundary through partial and invalid tails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-tail-"));
  const partialPath = path.join(root, "partial.jsonl");
  const prefix = line({
    timestamp: START,
    type: "session_meta",
    payload: { id: SESSION_ID, source: "cli", cwd: "/work/project" },
  });
  await writeFile(partialPath, `${prefix}{"timestamp":"${START}","type":"event_msg"`);

  const invalidTail = await collect(partialPath, { progress: true });
  assert.equal(invalidTail.progress.length, 1);
  assert.equal(invalidTail.progress[0].offset, Buffer.byteLength(prefix));
  assert.equal(invalidTail.progress[0].lineNumber, 1);

  const limitedPath = path.join(root, "limited.jsonl");
  const tokenText = line(tokenRow("2026-11-03T01:01:00.000Z", 100, 100));
  await writeFile(limitedPath, prefix + tokenText);
  const limited = await collect(limitedPath, {
    progress: true,
    endOffset: Buffer.byteLength(prefix) + 20,
  });
  assert.deepEqual(limited.events, []);
  assert.equal(limited.progress[0].offset, Buffer.byteLength(prefix));
  assert.equal(limited.progress[0].lineNumber, 1);

  const resumed = await collect(limitedPath, { progress: true, resume: limited.progress[0] });
  assert.equal(resumed.events.length, 1);
  assert.equal(resumed.events[0].usage.total, 100);
  assert.equal(resumed.progress[0].lineNumber, 2);

  const unterminatedPath = path.join(root, "unterminated.jsonl");
  await writeFile(unterminatedPath, JSON.stringify(tokenRow("2026-11-03T01:01:00.000Z", 100, 100)));
  const unterminated = await collect(unterminatedPath, { progress: true });
  assert.equal(unterminated.events.length, 1);
  assert.deepEqual(unterminated.progress, [null]);

  const unterminatedAtLimit = await collect(unterminatedPath, {
    progress: true,
    endOffset: Buffer.byteLength(JSON.stringify(tokenRow("2026-11-03T01:01:00.000Z", 100, 100))),
  });
  assert.equal(unterminatedAtLimit.events.length, 1);
  assert.deepEqual(unterminatedAtLimit.progress, [null]);
});

test("JSONL ignores non-object records while preserving physical offsets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-null-"));
  const filePath = path.join(root, "rollout.jsonl");
  const text = [
    tokenRow("2026-11-03T01:00:00.000Z", 100, 100),
    null,
    [],
    42,
    tokenRow("2026-11-03T01:01:00.000Z", 150, 50),
  ]
    .map(line)
    .join("");
  await writeFile(filePath, text);
  const full = await collect(filePath);
  const streamed = await collect(filePath, { progress: true });
  assert.deepEqual(
    full.events.map(({ usage }) => usage.total),
    [100, 50],
  );
  assert.deepEqual(streamed.events, full.events);
  assert.deepEqual(
    streamed.observations.map(({ lineNumber }) => lineNumber),
    [1, 5],
  );
  assert.equal(streamed.progress[0].lineNumber, 5);
  assert.equal(streamed.progress[0].offset, Buffer.byteLength(text));
});

test("a fixed endOffset beyond physical EOF fails without advancing progress", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-short-read-"));
  const filePath = path.join(root, "rollout.jsonl");
  const text = line({
    timestamp: START,
    type: "session_meta",
    payload: { id: SESSION_ID, source: "cli", cwd: "/work/project" },
  });
  await writeFile(filePath, text);
  const source = { id: "main", label: "Main Codex", path: root, kind: "main" };

  const initial = await collect(filePath, { progress: true });
  const checkpoint = initial.progress[0];
  const originalCheckpoint = structuredClone(checkpoint);
  const resumedProgress = [];
  await assert.rejects(
    streamUsageFileEvents(filePath, source, () => {}, {
      resume: checkpoint,
      endOffset: checkpoint.offset + 1,
      onProgress: (value) => resumedProgress.push(value),
    }),
    (error) => error.code === "SOURCE_PROGRESS_UNSUPPORTED",
  );
  assert.deepEqual(resumedProgress, []);
  assert.deepEqual(checkpoint, originalCheckpoint);

  const initialProgress = [];
  await assert.rejects(
    streamUsageFileEvents(filePath, source, () => {}, {
      endOffset: Buffer.byteLength(text) + 1,
      onProgress: (value) => initialProgress.push(value),
    }),
    (error) => error.code === "SOURCE_PROGRESS_UNSUPPORTED",
  );
  assert.deepEqual(initialProgress, []);
});

test("unsupported checkpoints fail with the stable source-progress code", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-unsupported-"));
  const filePath = path.join(root, "rollout.jsonl");
  const text = line({
    timestamp: START,
    type: "session_meta",
    payload: { id: SESSION_ID, source: "cli", cwd: "/work/project" },
  });
  await writeFile(filePath, text);
  const initial = await collect(filePath, { progress: true });
  const checkpoint = initial.progress[0];

  for (const candidate of [
    { ...checkpoint, format: 1 },
    { ...checkpoint, adapter: "other" },
    { ...checkpoint, state: { ...checkpoint.state, previousCumulative: null } },
    null,
  ]) {
    await assert.rejects(
      collect(filePath, { progress: true, resume: candidate }),
      (error) => error.code === "SOURCE_PROGRESS_UNSUPPORTED",
    );
  }
});

test("compressed Codex rollouts retain verified full parsing and report null progress", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-zstd-"));
  const plainPath = path.join(root, "rollout.jsonl");
  const compressedPath = `${plainPath}.zst`;
  const text = `${line({
    timestamp: START,
    type: "session_meta",
    payload: { id: SESSION_ID, source: "cli", cwd: "/work/project" },
  })}${line(tokenRow("2026-11-03T01:01:00.000Z", 100, 100))}`;
  await writeFile(plainPath, text);
  await writeFile(compressedPath, zstdCompressSync(text));

  const plain = await collect(plainPath);
  const compressed = await collect(compressedPath, { progress: true });
  assert.deepEqual(compressed.events, plain.events);
  assert.deepEqual(compressed.progress, [null]);
});

const COMPACTED_AT = "2026-11-03T01:01:00.000Z";

function giantCompaction() {
  const image = `${"A".repeat(1152 * 1024)}尾😀\u2028\u2029\n"\\`;
  return line({
    timestamp: COMPACTED_AT,
    type: "compacted",
    payload: {
      replacement_history: [
        { content: [{ image_url: image, text: "keep" }, { image_url: { text: "keep" } }] },
        { content: { image_url: "keep outside the array path" } },
      ],
      unrelated: { image_url: "keep" },
    },
  }).replace('"image_url":', '"image_ur\\u006c":');
}

test("giant Codex image history preserves usage, original source bytes and the append checkpoint", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-giant-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plainPath = path.join(root, "rollout.jsonl");
  const compressedPath = `${plainPath}.zst`;
  const head = line({ type: "session_meta", timestamp: START, payload: { id: SESSION_ID, source: "cli" } });
  const compacted = giantCompaction();
  const prefix = Buffer.from(head + compacted);
  const tail = line(tokenRow(undefined, 100, 100));
  const bytes = Buffer.concat([prefix, Buffer.from(tail)]);
  await writeFile(plainPath, bytes);
  const hash = createHash("sha256");
  const initial = await collect(plainPath, {
    progress: true,
    endOffset: prefix.length,
    onSourceBytes: (chunk) => hash.update(chunk),
  });
  assert.deepEqual(initial.events, []);
  assert.equal(hash.digest("hex"), createHash("sha256").update(prefix).digest("hex"));
  assert.equal(initial.progress[0].offset, prefix.length);
  assert.equal(initial.progress[0].lineNumber, 2);
  const resumed = await collect(plainPath, { progress: true, resume: initial.progress[0] });
  assert.deepEqual(
    resumed.events.map((event) => [event.timestampMs, event.usage.total]),
    [[Date.parse(COMPACTED_AT), 100]],
  );
  assert.equal(resumed.progress[0].offset, bytes.length);
  assert.equal(resumed.progress[0].lineNumber, 3);

  const expected = JSON.parse(compacted);
  expected.payload.replacement_history[0].content[0].image_url = "";
  const [, plain] = await Array.fromAsync(readCodexJsonlProgressRows(plainPath, { offset: 0, lineNumber: 0 }));
  assert.equal(plain.row.payload.replacement_history[0].content[0].image_url.length, 0);
  assert.deepEqual(plain.row, expected);

  const split = bytes.indexOf(Buffer.from("尾")) + 1;
  await writeFile(
    compressedPath,
    Buffer.concat([zstdCompressSync(bytes.subarray(0, split)), zstdCompressSync(bytes.subarray(split))]),
  );
  const compressed = await collect(compressedPath, { progress: true });
  assert.deepEqual(compressed.events, resumed.events);
  assert.deepEqual(compressed.progress, [null]);
  const [, projected] = await Array.fromAsync(readRolloutLines(compressedPath, { projectCodexHistory: true }));
  const projectedRow = JSON.parse(projected);
  assert.equal(projectedRow.payload.replacement_history[0].content[0].image_url.length, 0);
  assert.deepEqual(projectedRow, expected);
  const [, preserved] = await Array.fromAsync(readRolloutLines(compressedPath));
  assert.deepEqual(JSON.parse(preserved), JSON.parse(compacted));
});

test("invalid escapes inside giant history retain plain skip and compressed rejection", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-progress-giant-invalid-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "rollout.jsonl");
  const compressedPath = `${filePath}.zst`;
  const head = line(tokenRow(START, 100, 100));
  const tail = line(tokenRow(undefined, 140, 40));
  const compacted = giantCompaction();
  for (const invalid of ["\\q", "\\u00X1", "\u0001"]) {
    const bytes = Buffer.from(head + compacted.replace("尾", invalid) + tail);
    await writeFile(filePath, bytes);
    await writeFile(compressedPath, zstdCompressSync(bytes));
    const plain = await collect(filePath, { progress: true });
    assert.deepEqual(
      plain.events.map((event) => [event.timestampMs, event.usage.total]),
      [
        [Date.parse(START), 100],
        [Date.parse(START), 40],
      ],
    );
    assert.equal(plain.progress[0].offset, bytes.length);
    assert.equal(plain.progress[0].lineNumber, 3);
    await assert.rejects(collect(compressedPath), /Invalid compressed rollout JSON at line 2/);
  }
});

test("projected image and tool strings validate split escapes without dropping adjacent metadata", () => {
  const image = '\\u5c3e\\n\\\\\\"尾';
  const prefix = '{"payload":{"content":[{"image_url":"';
  const suffix =
    '","text":"keep"}],"output":[{"image_url":"skip"}],"item":{"result":"skip","content":[{"image_url":"skip"}]},"guardian_history":[{"output":[{"image_url":"skip"}]}],"other":{"image_url":"keep"}},"type":"event_msg","timestamp":"keep"}';
  const expected = {
    payload: {
      content: [{ image_url: "", text: "keep" }],
      output: [{ image_url: "" }],
      item: { result: "", content: [{ image_url: "" }] },
      guardian_history: [{ output: [{ image_url: "" }] }],
      other: { image_url: "keep" },
    },
    type: "event_msg",
    timestamp: "keep",
  };
  for (const middle of [image, "\\u123x", "\\z", "\u001f", "\\"]) {
    const input = prefix + middle + suffix;
    for (let split = 0; split <= input.length; split++) {
      const line = new CodexGiantLine();
      line.feed(input.slice(0, split));
      line.feed(input.slice(split));
      if (middle === image) assert.deepEqual(JSON.parse(line.finish()), expected);
      else assert.throws(() => JSON.parse(line.finish()), SyntaxError);
    }
  }
});
