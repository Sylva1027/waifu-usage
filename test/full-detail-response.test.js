import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { sendFullDetailJson } from "../src/full-detail-response.js";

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
