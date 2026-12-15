import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { sendFullDetailJson } from "../src/full-detail-response.js";
import { acceptReportPart, completeReport, sendReportParts } from "../src/usage-executor-protocol.js";

class TestResponse extends EventEmitter {
  headers = {};
  headersSent = false;
  destroyed = false;
  ended = false;
  backpressured = false;
  chunks = [];

  setHeader(name, value) {
    this.headers[name] = value;
  }

  write(chunk) {
    assert(!this.destroyed);
    assert(Buffer.byteLength(chunk) <= 64 * 1024);
    this.headersSent = true;
    this.chunks.push(Buffer.from(chunk));
    return !this.backpressured;
  }

  end() {
    assert(!this.destroyed);
    this.ended = true;
  }

  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
}

const oversizedEvent = { text: "汉🐈".repeat(40_000) };

test("full detail writes byte-identical JSON, including a large Unicode event", async () => {
  const response = new TestResponse();
  const body = {
    report: {
      omitted: undefined,
      session: { name: '引号 "、斜杠 \\ 和换行\n' },
      events: [oversizedEvent, null, undefined, { text: "\ud800" }],
      sessions: [oversizedEvent, { id: "session" }],
      rateLimitObservations: [{ limitName: "窗口" }, oversizedEvent],
      warnings: [],
    },
    total: NaN,
  };

  await sendFullDetailJson(response, body);

  assert.deepEqual(response.headers, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  assert(response.chunks.length > 1);
  assert.deepEqual(Buffer.concat(response.chunks), Buffer.from(JSON.stringify(body)));
  assert(response.ended);
});

test("published report IPC applies backpressure and commits only complete ordered arrays", async () => {
  const entry = { type: "publishedUsageReport" };
  const report = {
    events: Array.from({ length: 2500 }, (_, index) => ({
      sessionId: "会话",
      project: "p",
      cwd: "/p",
      model: "m",
      repositoryKey: "k",
      repositoryPath: "/p",
      index,
      total: { total: index, cached: 0 },
    })),
    rateLimitObservations: Array.from({ length: 2048 }, (_, index) => ({ sourcePath: "/p", index })),
    homes: [{ id: "h" }],
    sessions: Array.from({ length: 1025 }, (_, index) => ({ id: String(index) })),
  };
  // Sparse event shapes must not acquire missing optional fields at a batch boundary.
  delete report.events[1024].cwd;
  delete report.events[2048].repositoryPath;
  const expected = structuredClone(report);
  let count = 0,
    busy = false;
  const header = await sendReportParts(
    async (message) => {
      assert.equal(busy, false);
      busy = true;
      assert.equal(message.id, 42);
      assert.equal(message.type, "report-part");
      await setImmediate();
      acceptReportPart(entry, structuredClone(message));
      busy = false;
      count++;
    },
    42,
    report,
  );
  assert.equal(count, 7);
  assert.equal(report.events[0], null);
  const error = { code: "EXECUTOR_BAD_MESSAGE" };
  assert.throws(() => completeReport({ type: entry.type }, { ...header }), error);
  assert.throws(() => completeReport(entry, { ...header, sessions: header.sessions + 1 }), error);
  assert.throws(() => acceptReportPart(entry, { field: "events", offset: 0, rows: [{}] }), error);
  assert.throws(() => acceptReportPart(entry, { field: "__proto__", offset: 0, rows: [{}] }), error);
  assert.deepEqual(completeReport(entry, header), expected);
  await assert.rejects(
    sendReportParts(
      async () => {
        throw new Error("closed");
      },
      1,
      expected,
    ),
    /closed/,
  );
  assert.ok(expected.events[0]);
});

test("full detail waits for drain before continuing", { timeout: 2_000 }, async () => {
  const response = new TestResponse();
  response.backpressured = true;
  const body = { report: { events: [oversizedEvent] } };

  const sending = sendFullDetailJson(response, body);
  await setImmediate();
  assert.equal(response.chunks.length, 1);
  assert.equal(response.ended, false);

  response.backpressured = false;
  response.emit("drain");
  await sending;

  assert.deepEqual(Buffer.concat(response.chunks), Buffer.from(JSON.stringify(body)));
  assert(response.ended);
});

test("full detail stops writing when a backpressured client disconnects", { timeout: 2_000 }, async () => {
  const response = new TestResponse();
  response.backpressured = true;

  const sending = sendFullDetailJson(response, { report: { events: [oversizedEvent] } });
  await setImmediate();
  assert.equal(response.chunks.length, 1);

  response.destroy();
  await sending;

  assert.equal(response.chunks.length, 1);
  assert.equal(response.ended, false);
  for (const event of ["close", "error", "drain"]) assert.equal(response.listenerCount(event), 0);
});

test("full detail propagates an encoding error before headers are sent", async () => {
  const response = new TestResponse();
  const invalidEvent = {};
  invalidEvent.self = invalidEvent;

  await assert.rejects(sendFullDetailJson(response, { report: { events: [invalidEvent] } }), TypeError);

  assert.equal(response.headersSent, false);
  assert.equal(response.destroyed, false);
});
