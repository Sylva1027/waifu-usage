import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { appendStatement } from "../src/usage-append-statements.js";
import { UsageStore } from "../src/usage-store.js";
import { UsageSourceProof } from "../src/usage-source-proof.js";

class PortableProof extends UsageSourceProof {
  async provider() {
    return null;
  }
}

function tokens(n) {
  return {
    total_tokens: n,
    input_tokens: n,
    cached_input_tokens: 0,
    output_tokens: 0,
    reasoning_output_tokens: 0,
    cache_write_input_tokens: 0,
  };
}

function line(type, payload, ms) {
  return JSON.stringify({ type, payload, timestamp: new Date(1783814400000 + ms).toISOString() }) + "\n";
}

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "receipt-progress-"));
  const source = { kind: "main", id: "main", label: "Main", path: path.join(root, "mock") };
  const filePath = path.join(source.path, "sessions", "rollout-thread.jsonl");
  const config = {
    homeDir: root,
    env: {},
    databaseFile: path.join(root, "usage.sqlite"),
    confirmedSources: [source],
    onlyConfiguredSources: true,
    automaticPricingEnabled: false,
  };
  const connect = () => {
    const s = new UsageStore(config);
    s.sourceProof = new PortableProof();
    return s;
  };
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, line("session_meta", { id: "thread", source: "cli", cwd: root }, 0));
  const f = { store: connect(), filePath, source };
  t.after(async () => {
    f.store.close();
    await rm(root, { recursive: true, force: true });
  });
  let n = 0,
    paid = 0,
    thread = 0;
  const turns = new Map();
  function response({ gap = false, value = gap ? 1000 : 51, turn, id, catchUp = false } = {}) {
    const ms = 10 * ++n;
    turn ||= "t" + n;
    id ||= "id" + n;
    thread += value;
    turns.set(turn, (turns.get(turn) || 0) + value);
    paid = catchUp ? thread : gap ? paid : paid + value;
    return [
      line("turn_context", { turn_id: turn, model: "gpt-5.4" }, ms),
      line(
        "token_usage_record",
        {
          thread_id: "thread",
          turn_id: turn,
          response_id: id,
          usage: tokens(value),
          model: "gpt-5.4",
          turn_token_usage: tokens(turns.get(turn)),
          thread_token_usage: tokens(thread),
        },
        ms + 1,
      ),
      gap ? line("compacted", { compaction_response_id: id, replacement_history: [] }, ms + 2) : "",
      line(
        "event_msg",
        {
          type: "token_count",
          info: {
            total_token_usage: tokens(paid),
            last_token_usage: gap ? { ...tokens(0), total_tokens: 99 } : tokens(value),
          },
        },
        ms + 3,
      ),
    ];
  }
  async function sync(text, mode, expected) {
    await appendFile(filePath, text);
    const s = f.store;
    await s.sync();
    assert.equal(s.warnings.length, 0);
    assert.equal(s.lastSyncSourceWork[mode + "Files"], 1);
    if (mode === "appended") assert.equal(s.lastSyncSourceWork.parsedBytes, Buffer.byteLength(text));
    assert.equal(s.database.prepare("SELECT SUM(total) n FROM events").get().n, expected);
    assert.equal(s.database.prepare("PRAGMA foreign_key_check").get(), undefined);
  }
  function reopen() {
    f.store.close();
    f.store = connect();
  }
  function state() {
    const db = f.store.database;
    return {
      progress: db.prepare("SELECT * FROM usage_source_progress").get(),
      block: db.prepare("SELECT packed FROM usage_codex_receipt_prefix").get()?.packed,
      source: db.prepare("SELECT * FROM source_files").get(),
      events: db.prepare("SELECT * FROM events ORDER BY id").all(),
      rate: db.prepare("SELECT * FROM rate_limit_observations ORDER BY line_number").all(),
      quota: db.prepare("SELECT * FROM quota_usage_sources ORDER BY timestamp_ms").all(),
    };
  }
  const batch = (size) => Array.from({ length: size }, () => response().join("")).join("");
  return Object.assign(f, { response, batch, reopen, sync, state });
}

test("compaction split across restarts is posted once and kept separate from ordinary usage", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join(""), "replaced", 51);
  const [context, response, marker, flat] = f.response({ gap: true });
  for (const row of [context + response, marker]) {
    f.reopen();
    await f.sync(row, "appended", 51);
  }
  f.reopen();
  await f.sync(flat, "appended", 1051);
  await f.sync(f.response().join(""), "appended", 1102);
  await f.store.sync();
  assert.equal(f.state().events.filter((e) => e.source_event_id?.startsWith("codex:compaction:")).length, 1);
  await f.sync(f.response({ catchUp: true }).join(""), "replaced", 1153);
  assert.equal(f.state().events.filter((e) => e.source_event_id?.startsWith("codex:compaction:")).length, 0);
  assert.ok(f.store.database.prepare("SELECT 1 FROM history_replaced_facts LIMIT 1").get());
});

test("an earlier ambiguous response retracts tentative credit through full reconciliation", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join("") + f.response({ gap: true }).join(""), "replaced", 1051);
  await f.sync(f.response({ value: 1000 }).join(""), "replaced", 1051);
  assert.equal(f.state().events.length, 2);
  assert.ok(f.state().events.every((r) => !r.source_event_id?.startsWith("codex:compaction:")));
  await f.sync(f.response().join(""), "appended", 1102);
});

test("interleaved recent turns keep independent watermarks through a saturated model matcher", async (t) => {
  const f = await fixture(t);
  await f.sync(Array.from({ length: 256 }, () => f.response({ turn: "a" }).join("")).join(""), "replaced", 256 * 51);
  f.reopen();
  await f.sync(f.response({ turn: "a" }).join(""), "appended", 257 * 51);
  await f.sync(f.response({ turn: "b", gap: true }).join(""), "appended", 257 * 51 + 1000);
  await f.sync(f.response({ turn: "a" }).join(""), "appended", 258 * 51 + 1000);
  await f.sync(f.response({ turn: "b" }).join(""), "appended", 259 * 51 + 1000);
});

test("a duplicate prefix ID outside the inline block requires full revalidation", async (t) => {
  const f = await fixture(t);
  await f.sync(f.batch(262) + f.response({ gap: true }).join(""), "replaced", 262 * 51 + 1000);
  f.reopen();
  await f.sync(f.response({ id: "id2" }).join(""), "replaced", 263 * 51);
  assert.equal(f.state().events.length, 263);
});

test("missing and corrupted progress can only force a reread", async (t) => {
  const f = await fixture(t);
  await f.sync(f.batch(262) + f.response({ gap: true }).join(""), "replaced", 262 * 51 + 1000);
  let ordinary = 262;
  for (const damage of ["same size", "short", "missing", "quota", "counts", "tail"]) {
    const { block, progress } = f.state();
    assert.ok(block.length > 0);
    const db = f.store.database;
    if (damage === "missing") db.exec("DELETE FROM usage_codex_receipt_prefix");
    else if (damage === "short" || damage === "same size") {
      block[0] ^= 1;
      db.prepare("UPDATE usage_codex_receipt_prefix SET packed=?").run(damage === "short" ? block.slice(1) : block);
    } else {
      const cp = JSON.parse(progress.checkpoint_json);
      if (damage === "quota") cp.store.lastQuotaSource = "plan:1";
      if (damage === "counts") cp.state.receipts.paid[0]++;
      if (damage === "tail") cp.state.receipts.tail = "";
      db.prepare("UPDATE usage_source_progress SET checkpoint_json=?").run(JSON.stringify(cp));
    }
    f.reopen();
    await f.sync(f.response().join(""), "replaced", ++ordinary * 51 + 1000);
    await f.sync(f.response().join(""), "appended", ++ordinary * 51 + 1000);
  }
});

test("a late proof failure rolls back the block, all facts, source metadata and parser state together", async (t) => {
  const f = await fixture(t);
  await f.sync(f.batch(256) + f.response({ gap: true }).join(""), "replaced", 256 * 51 + 1000);
  const before = f.state();
  const text = f.batch(256);
  await appendFile(f.filePath, text);
  let hit = false;
  f.store.sourceProof.capture = async () => {
    assert.ok(f.state().block.length > before.block.length);
    hit = true;
    throw new Error("stop before commit");
  };
  const file = { filePath: f.filePath, source: f.source, info: await stat(f.filePath) };
  await assert.rejects(f.store.appendFile(file), /stop before commit/);
  assert.ok(hit);
  assert.equal(f.store.database.isTransaction, false);
  assert.deepEqual(f.state(), before);
  f.reopen();
  await f.store.sync();
  assert.equal(f.store.lastSyncSourceWork.parsedBytes, Buffer.byteLength(text));
  assert.equal(f.store.database.prepare("SELECT SUM(total) n FROM events").get().n, 512 * 51 + 1000);
});

test("a verified response ending at EOF needs a real separator, including after restart", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join("") + f.response({ gap: true }).join(""), "replaced", 1051);
  await f.sync(f.response().join("").slice(0, -1), "appended", 1102);
  const cp = JSON.parse(f.state().progress.checkpoint_json);
  assert.equal(cp.state.awaitingNewline, true);
  f.reopen();
  await f.sync("\r\n", "appended", 1102);
  const after = JSON.parse(f.state().progress.checkpoint_json);
  assert.equal(after.lineNumber, cp.lineNumber);
  assert.equal(after.offset, cp.offset + 2);
  assert.equal(after.state.awaitingNewline, undefined);
  await f.sync(f.response().join("").slice(0, -1), "appended", 1153);
  // Whitespace before LF is valid JSON, but does not prove a direct delimiter.
  await f.sync("  \n", "replaced", 1153);
  await f.sync(f.response().join("").slice(0, -1), "appended", 1204);
  // A second JSON value on this line invalidates both its count and proof.
  await f.sync("{}\n", "replaced", 153);
  assert.ok(f.store.database.prepare("SELECT 1 FROM history_replaced_facts LIMIT 1").get());
});

test("a refused optional native upgrade never skips SHA verification of the growing source", async (t) => {
  const f = await fixture(t);
  const p = new UsageSourceProof();
  t.after(() => p.close());
  let begins = 0,
    verifies = 0;
  const fake = {
    async begin() {
      begins++;
      return null;
    },
    async verify() {
      verifies++;
      return null;
    },
    close() {},
  };
  p.provider = async () => fake;
  const file = f.filePath;
  const before = await stat(file);
  assert.equal(await p.begin(file, before), null);
  const a = await p.capture(file, before.size, before);
  await appendFile(file, " \n");
  const after = await stat(file);
  const proof = await p.verify(file, a.validation, before.size, after);
  assert.equal(proof.readBytes, before.size);
  assert.equal(proof.nativeFence, null);
  const b = await p.capture(file, after.size, after, proof);
  assert.equal(b.readBytes, after.size);
  if (before.ino) assert.equal(begins, 1);
  const tried = begins;
  await p.verify(file, b.validation, after.size, after);
  assert.equal(begins, tried + 1);
  assert.equal(await p.verify(file, { kind: "ntfs-usn-v1" }, before.size, after), null);
  assert.equal(verifies, 1);
  await writeFile(file, Buffer.alloc(after.size + 3, 65));
  assert.equal(await p.verify(file, a.validation, before.size, await stat(file)), null);
});

test("an ordinary event tied to a previous receipt keeps full-read order", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join("") + f.response({ gap: true }).join(""), "replaced", 1051);
  const tied = f
    .response()
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line);
      row.timestamp = new Date(1783814400021).toISOString();
      return JSON.stringify(row) + "\n";
    })
    .join("");
  await f.sync(tied, "replaced", 1102);
  const events = f.store.database.prepare("SELECT total FROM events ORDER BY timestamp_ms,id").all();
  assert.deepEqual(
    events.map((e) => e.total),
    [51, 51, 1000],
  );
});

test("cached SQL uses fresh bindings, honors triggers and never repeats a failed write", (t) => {
  const a = new DatabaseSync(":memory:");
  const b = new DatabaseSync(":memory:");
  t.after(() => {
    a.close();
    b.close();
  });
  const reset = (db) => db.exec("CREATE TABLE facts(id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT");
  reset(a);
  reset(b);
  const sql = "INSERT INTO facts VALUES(?,?)";
  const stmt = appendStatement(a, sql);
  assert.equal(stmt, appendStatement(a, sql));
  stmt.run(1, 100);
  appendStatement(b, sql).run(1, 10);
  a.exec("BEGIN");
  stmt.run(2, 200);
  a.exec("ROLLBACK");
  let tries = 0;
  a.function("try_count", () => ++tries);
  a.exec("CREATE TRIGGER hit BEFORE INSERT ON facts BEGIN SELECT try_count(); SELECT RAISE(ABORT,'reject'); END");
  assert.throws(() => stmt.run(2, 300), /reject/);
  assert.equal(tries, 1);
  a.exec("DROP TRIGGER hit");
  stmt.run(2, 400);
  assert.equal(a.prepare("SELECT SUM(n) n FROM facts").get().n, 500);
  assert.equal(b.prepare("SELECT SUM(n) n FROM facts").get().n, 10);
  a.close();
  a.open();
  reset(a);
  stmt.run(3, 700);
  assert.equal(a.prepare("SELECT SUM(n) n FROM facts").get().n, 700);
});

test("first rate limit after ordinary appends and a correction uses the original line number", async (t) => {
  const f = await fixture(t);
  await f.sync(f.batch(6), "replaced", 306);
  await f.sync(f.response().join(""), "appended", 357);
  await f.sync(f.response({ gap: true }).join(""), "appended", 1357);
  assert.equal(f.state().rate.length, 0);
  const rows = f.response();
  const last = JSON.parse(rows.pop());
  last.payload.rate_limits = {
    limit_id: "codex",
    primary: { used_percent: 39, window_minutes: 300, resets_at: 1783818800 },
    credits: { has_credits: false },
  };
  rows.push(JSON.stringify(last) + "\n");
  await f.sync(rows.join(""), "appended", 1408);
  const state = f.state();
  assert.equal(state.rate.length, 1);
  assert.equal(state.rate[0].used_percent, 39);
  assert.equal(state.rate[0].line_number, 29);
  assert.equal(state.events.length, 9);
  assert.ok(state.quota.length >= 1);
  await f.store.sync();
  assert.equal(f.state().rate.length, 1);
});

test("journal preflight only skips an optional SHA upgrade for an explicitly inactive target", async (t) => {
  const f = await fixture(t);
  await f.sync(f.batch(2), "replaced", 102);
  const file = f.filePath;
  const before = await stat(file);
  const { validation } = await f.store.sourceProof.capture(file, before.size, before);
  await appendFile(file, " \n");
  const info = await stat(file);
  for (const mode of ["inactive", "permission", "active", "unknown"]) {
    const p = new UsageSourceProof();
    let probes = 0,
      begins = 0,
      verifies = 0;
    const helper = {
      async journal(pathToCheck) {
        assert.equal(pathToCheck, file);
        probes++;
        this.lastDirectoryFailure =
          mode === "unknown"
            ? null
            : {
                operation: "journal",
                reason:
                  mode === "inactive"
                    ? "DeviceIoControl failed with Win32 error 1179"
                    : "DeviceIoControl failed with Win32 error 5",
              };
        return mode === "active" ? { supported: true } : null;
      },
      async begin() {
        begins++;
        return null;
      },
      async verify() {
        verifies++;
        return null;
      },
    };
    p.provider = async () => helper;
    const a = await p.verify(file, validation, before.size, info);
    assert.equal(a.readBytes, before.size);
    const next = await p.capture(file, info.size, info, a);
    assert.equal(next.readBytes, info.size);
    assert.equal(probes, 1);
    assert.equal(begins, mode === "inactive" ? 0 : 1);
    assert.equal(await p.verify(file, { kind: "ntfs-usn-v1" }, before.size, info), null);
    assert.equal(verifies, 1);
    await p.verify(file, next.validation, info.size, info);
    assert.equal(probes, 1);
    assert.equal(begins, mode === "inactive" ? 1 : 2);
    p.close();
  }
});
test("a spawned worker keeps its own channel and owner after reopen without storing private spawn metadata", async (t) => {
  const f = await fixture(t);
  const source = {
    subagent: {
      thread_spawn: {
        parent_thread_id: "parent",
        depth: 2,
        agent_nickname: "discard-me",
        misc: [{ model: "not-a-fact" }],
      },
    },
  };
  const originator = "codex_work_desktop";
  await writeFile(
    f.filePath,
    line("session_meta", { id: "thread", originator, source, forked_from_id: "parent" }, 0) +
      line("session_meta", { id: "parent", source: "exec", originator: "codex-exec" }, 1),
  );
  await f.sync(f.batch(260), "replaced", 260 * 51);
  const before = f.state();
  assert.ok(before.progress);
  assert.ok(!before.progress.checkpoint_json.includes("discard-me"));
  assert.ok(!before.progress.checkpoint_json.includes("not-a-fact"));
  f.reopen();
  await f.sync(f.response({ gap: true }).join(""), "appended", 260 * 51 + 1000);
  f.reopen();
  await f.sync(f.response().join(""), "appended", 261 * 51 + 1000);
  const { events } = f.state();
  assert.equal(events.length, 262);
  for (const event of events) {
    assert.equal(event.session_id, "thread");
    assert.equal(event.channel, originator);
  }
  assert.equal(events.filter((e) => e.source_event_id?.startsWith("codex:compaction:")).length, 1);
});

test("unrecognized, ambiguous or malformed worker origins have no resumable source projection", async (t) => {
  const f = await fixture(t);
  const thread_spawn = { parent_thread_id: "parent", depth: 1 };
  const originator = "codex-tui";
  for (const source of [
    { subagent: { thread_spawn, other: "guardian" } },
    { subagent: { thread_spawn }, other: true },
    { subagent: { other: "other" } },
    { subagent: { thread_spawn: { depth: 0, parent_thread_id: "p" } } },
    { subagent: { thread_spawn: { depth: 1, parent_thread_id: "thread" } } },
    { subagent: { thread_spawn: { depth: 1 } } },
    ["cli"],
  ]) {
    await writeFile(f.filePath, line("session_meta", { id: "thread", originator, source }, 0));
    await f.store.sync();
    assert.equal(f.state().progress, undefined);
  }
});

test("upgrades the earlier event insert trigger and preserves facts, including an explicit negative ID", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join("") + f.response({ gap: true }).join(""), "replaced", 1051);
  const legacy = `CREATE TRIGGER events_source_event_id_insert BEFORE INSERT ON events
      WHEN NEW.source_event_id <> '' AND EXISTS(SELECT 1 FROM events WHERE source_path=NEW.source_path
        AND source_event_id=NEW.source_event_id AND id<>NEW.id)
      BEGIN SELECT RAISE(ABORT,'duplicate source event identity'); END`;
  f.store.database.exec("DROP TRIGGER events_source_event_id_insert;" + legacy);
  const prior = f.state();
  f.reopen();
  await f.store.open();
  assert.deepEqual(f.state(), prior);
  const db = f.store.database;
  const installed = db.prepare("SELECT sql FROM sqlite_schema WHERE name='events_source_event_id_insert'").get().sql;
  assert.match(installed, /AND source_event_id <> '' AND/);
  assert.match(installed, /NEW\.id=-1 OR/);
  const names = db
    .prepare("PRAGMA table_info(events)")
    .all()
    .map((row) => row.name)
    .filter((n) => n !== "id")
    .join(",");
  db.exec("SAVEPOINT test_identity");
  try {
    db.exec("UPDATE events SET id=-1 WHERE source_event_id <> ''");
    const copy = db.prepare("INSERT INTO events(" + names + ") SELECT " + names + " FROM events WHERE id=-1");
    assert.throws(() => copy.run(), /duplicate source event identity/);
  } finally {
    db.exec("ROLLBACK TO test_identity; RELEASE test_identity");
  }
  assert.deepEqual(f.state(), prior);
  await f.sync(f.response().join(""), "appended", 1102);
});

test("custom identity trigger text is never guessed to be a built-in definition", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join(""), "replaced", 51);
  const read = () =>
    f.store.database.prepare("SELECT sql FROM sqlite_schema WHERE name='events_source_event_id_insert'").get().sql;
  const custom = read().replace("duplicate source event identity", "custom event rule");
  f.store.database.exec("DROP TRIGGER events_source_event_id_insert;" + custom);
  f.reopen();
  await f.store.open();
  assert.equal(read(), custom);
});

for (const change of ["owner", "other-parent", "timestamp", "model", "missing-copy", "ambiguous"]) {
  test("archived two-header fork checks all facts, case " + change, async (t) => {
    const f = await fixture(t);
    const owner = "00000000-0000-7000-8000-000000000001";
    const parent = "00000000-0000-7000-8000-000000000002";
    const other = "00000000-0000-7000-8000-000000000003";
    const name = "rollout-2026-07-12T00-00-00-" + owner + ".jsonl";
    const from = path.join(f.source.path, "sessions", name);
    const to = path.join(f.source.path, "archived_sessions", name);
    await mkdir(path.dirname(to), { recursive: true });
    const header =
      line("session_meta", { id: owner, source: "cli", forked_from_id: parent }, 0) +
      line("session_meta", { id: parent, source: "cli" }, 1);
    const count = { type: "token_count", info: { total_token_usage: tokens(41), last_token_usage: tokens(41) } };
    const body = (model, at) => line("turn_context", { model }, 2) + line("event_msg", count, at);
    await writeFile(from, header + body("gpt-5.4", 4));
    await f.store.open();
    const db = f.store.database;
    const file = async (filePath) => ({ filePath, source: f.source, info: await stat(filePath) });
    await f.store.replaceFile(await file(from));
    db.prepare("UPDATE events SET session_id=? WHERE source_path=?").run(
      change === "other-parent" ? other : parent,
      from,
    );
    if (change === "missing-copy") {
      const fields = db
        .prepare("PRAGMA table_info(events)")
        .all()
        .map((r) => r.name)
        .filter((k) => k !== "id")
        .join(",");
      db.exec("INSERT INTO events (" + fields + ") SELECT " + fields + " FROM events");
    }
    const saved = db.prepare("SELECT * FROM events ORDER BY id").all();
    assert.equal(saved.length, change === "missing-copy" ? 2 : 1);
    await rm(from);
    await writeFile(
      to,
      header +
        (change === "ambiguous" ? line("session_meta", { id: owner, source: "cli" }, 2) : "") +
        body(change === "model" ? "gpt-5.5" : "gpt-5.4", change === "timestamp" ? 5 : 4),
    );
    const promise = f.store.replaceFile({ ...(await file(to)), relocatedFrom: from });
    if (change !== "owner") {
      await assert.rejects(promise, { code: "SOURCE_RELOCATION_MISMATCH" });
      assert.deepEqual(db.prepare("SELECT * FROM events ORDER BY id").all(), saved);
      assert.equal(db.prepare("SELECT path FROM source_files").get().path, from);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM history_replaced_facts").get().n, 0);
      return;
    }
    await promise;
    const rows = db.prepare("SELECT * FROM events").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].session_id, owner);
    assert.equal(rows[0].total, 41);
    assert.equal(rows[0].source_path, to);
    const old = db.prepare("SELECT payload FROM history_replaced_facts WHERE fact_table='events'").get();
    assert.equal(JSON.parse(old.payload).session_id, parent);
  });
}

for (const collision of [false, true]) {
  test("a relocated source keeps its opaque cascade links, collision=" + collision, async (t) => {
    const f = await fixture(t);
    await f.sync(f.response().join(""), "replaced", 51);
    const db = f.store.database;
    db.exec(`
      CREATE TABLE perf_samples(
        sample_key TEXT PRIMARY KEY,
        source_path TEXT NOT NULL REFERENCES source_files(path) ON DELETE CASCADE,
        opaque BLOB NOT NULL
      ) STRICT;
      CREATE TABLE perf_sample_sources(
        sample_key TEXT REFERENCES perf_samples(sample_key) ON DELETE CASCADE,
        source_path TEXT NOT NULL REFERENCES source_files(path) ON DELETE CASCADE,
        PRIMARY KEY(sample_key, source_path)
      ) STRICT;
      CREATE TABLE perf_rollout_threads(
        source_path TEXT PRIMARY KEY REFERENCES source_files(path) ON DELETE CASCADE,
        thread_id TEXT NOT NULL
      ) STRICT`);
    const prev = f.filePath;
    const next = path.join(f.source.path, "archived_sessions", path.basename(prev));
    await mkdir(path.dirname(next), { recursive: true });
    db.prepare("INSERT INTO perf_samples VALUES ('a', ?, X'FF1122')").run(prev);
    db.prepare("INSERT INTO perf_sample_sources VALUES ('a', ?)").run(prev);
    db.prepare("INSERT INTO perf_rollout_threads VALUES (?, 'original')").run(prev);
    if (collision) {
      db.prepare(`INSERT INTO source_files(path,kind,home_id,home_label,home_path,size,mtime_ms,indexed_at)
        SELECT ?,kind,home_id,home_label,home_path,size,mtime_ms,indexed_at FROM source_files WHERE path=?`).run(
        next,
        prev,
      );
      db.prepare("INSERT INTO perf_sample_sources VALUES ('a', ?)").run(next);
    }
    await rename(prev, next);
    const result = f.store.replaceFile({
      source: f.source,
      filePath: next,
      info: await stat(next),
      relocatedFrom: prev,
    });
    if (collision) await assert.rejects(result, /UNIQUE/);
    else await result;
    const expected = collision ? prev : next;
    assert.equal(db.prepare("SELECT source_path FROM events").get().source_path, expected);
    assert.equal(db.prepare("SELECT source_path FROM perf_samples").get().source_path, expected);
    assert.equal(db.prepare("SELECT hex(opaque) AS data FROM perf_samples").get().data, "FF1122");
    assert.equal(db.prepare("SELECT source_path FROM perf_rollout_threads").get().source_path, expected);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM perf_sample_sources WHERE source_path=?").get(expected).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM perf_sample_sources").get().n, collision ? 2 : 1);
    assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
  });
}

test("a zero response keeps its identity without masking later compaction usage", async (t) => {
  const f = await fixture(t);
  await f.sync(f.response().join("") + f.response({ value: 0, id: "zero" }).join(""), "replaced", 51);
  f.reopen();
  await f.sync(f.response({ gap: true }).join(""), "appended", 1051);
  f.reopen();
  await f.sync(f.response({ id: "zero" }).join(""), "replaced", 102);
  assert.equal(f.state().events.length, 2);
});

test("a zero total with nonzero detail cannot certify compaction", async (t) => {
  const f = await fixture(t);
  const start = f.response();
  const entries = f.response({ value: 0 });
  const raw = JSON.parse(entries[1]);
  raw.payload.usage.input_tokens = 1;
  entries[1] = JSON.stringify(raw) + "\n";
  await f.sync(start.join("") + entries.join("") + f.response({ gap: true }).join(""), "replaced", 51);
});

for (const mode of [
  "fork",
  "continuation",
  "initial-segment",
  "wrong-parent",
  "wrong-ordinal",
  "wrong-segment",
  "wrong-session",
  "invalid-offset",
  "jumping-thread",
  "drifting-paid",
  "missing-cursor",
]) {
  test("compaction in resumed history checks both inherited counters, case " + mode, async (t) => {
    const f = await fixture(t);
    const owner = "00000000-0000-7000-8000-000000000001";
    const parent = "00000000-0000-7000-8000-000000000002";
    const segment = "00000000-0000-7000-8000-000000000003";
    const split = ["continuation", "initial-segment", "wrong-segment"].includes(mode);
    const noBase = mode === "initial-segment";
    const name = "rollout-2026-07-12T00-00-00-" + owner + (split ? "_" + segment : "") + ".jsonl";
    const file = path.join(path.dirname(f.filePath), name);
    const id = mode === "wrong-segment" ? segment : owner;
    const approve = ["fork", "continuation", "initial-segment"].includes(mode);
    const base = {
      thread_id: split ? owner : mode === "wrong-parent" ? segment : parent,
      end_ordinal_exclusive: 17,
      end_byte_offset: mode === "missing-cursor" ? 0 : 4096,
    };
    let ordinal = mode === "wrong-ordinal" ? 18 : noBase ? 0 : 17;
    const header = JSON.parse(
      line(
        "session_meta",
        {
          id,
          session_id: mode === "wrong-session" ? parent : id,
          source: "cli",
          ...(split ? {} : { forked_from_id: parent, forked_from_ordinal_exclusive: 17 }),
          ...(noBase ? {} : { history_base: base }),
        },
        0,
      ),
    );
    header.ordinal = ordinal++;
    await rm(f.filePath);
    await writeFile(file, JSON.stringify(header) + "\n");
    function transform(entries, changed = false) {
      return entries.filter(Boolean).map((s) => {
        const r = JSON.parse(s);
        r.ordinal = ordinal++;
        if (r.type === "token_usage_record") {
          r.payload.thread_id = id;
          const start = noBase ? 0 : mode === "invalid-offset" ? 20 : 540;
          const drift = mode === "jumping-thread" && changed ? 1 : 0;
          r.payload.thread_token_usage = tokens(start + drift + r.payload.thread_token_usage.total_tokens);
        } else if (r.type === "event_msg") {
          const extra = (noBase ? 0 : 240) + (mode === "drifting-paid" && changed ? 1 : 0);
          r.payload.info.total_token_usage = tokens(extra + r.payload.info.total_token_usage.total_tokens);
        }
        return JSON.stringify(r) + "\n";
      });
    }
    async function append(data) {
      await appendFile(file, data);
      await f.store.sync();
      assert.equal(f.store.warnings.length, 0);
    }
    await append(transform(f.response()).join(""));
    assert.equal(f.state().events[0].total, 51);
    const [ctx, response, marker, flat] = transform(f.response({ gap: true }), true);
    f.reopen();
    await append(ctx + response + marker);
    if (approve) assert.equal(f.store.lastSyncSourceWork.appendedFiles, 1);
    f.reopen();
    await append(flat);
    if (approve) assert.equal(f.store.lastSyncSourceWork.appendedFiles, 1);
    const compact = () => f.state().events.filter((r) => r.source_event_id.startsWith("codex:compaction:"));
    assert.equal(compact().length, Number(approve));
    if (approve) {
      assert.equal(compact()[0].session_id, owner);
      assert.equal(compact()[0].total, 1000);
      await append(transform(f.response()).join(""));
      assert.equal(
        f.state().events.reduce((n, e) => n + e.total, 0),
        1102,
      );
    }
    await f.store.sync({ forceFull: true });
    assert.equal(compact().length, Number(approve));
  });
}

test("synthetic compaction does not claim an external provider's quota", async (t) => {
  const f = await fixture(t);
  await writeFile(f.filePath, line("session_meta", { id: "thread", source: "cli", model_provider: "other" }, 0));
  await f.sync(f.response().join("") + f.response({ gap: true }).join(""), "replaced", 1051);
  f.reopen();
  await f.sync(f.response().join(""), "appended", 1102);
  const { events, quota } = f.state();
  assert.deepEqual(
    quota.map((r) => r.quota_source),
    ["external"],
  );
  for (const r of events) assert.equal(f.store.quotaSourceFor(r.home_id, r.session_id, r.timestamp_ms), "external");
});
