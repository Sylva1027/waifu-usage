import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeGeneration,
  decodeParentReference,
  decodeStepMetadata,
  decodeTrajectoryMetadata,
} from "../src/antigravity-proto.js";

const hex = (s) => Buffer.from(s.replaceAll(" ", ""), "hex");
const join = (...parts) => Buffer.concat(parts);

function varint(value) {
  let n = BigInt(value);
  if (n < 0n) n = BigInt.asUintN(64, n);
  const out = [];
  while (n >= 128n) {
    out.push(128 + Number(n & 127n));
    n >>= 7n;
  }
  return Buffer.from([...out, Number(n)]);
}

const scalar = (id, value) => join(varint(id * 8), varint(value));
function block(id, ...parts) {
  const bytes = join(...parts.map((v) => (typeof v === "string" ? Buffer.from(v) : v)));
  return join(varint(id * 8 + 2), varint(bytes.length), bytes);
}

const emptyUsage = {
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  thinkingOutput: null,
  responseOutput: null,
  model: null,
  apiProvider: null,
  serviceTier: null,
};

test("Desktop 2.36 C3 generation 0 retains its native model, provider and omitted cache read", () => {
  // Hand-built fields and independent expected values from peer-2360-third-c3.json.
  const u = join(scalar(1, 1530), scalar(2, 10383), scalar(3, 465), scalar(6, 24), scalar(9, 326), scalar(10, 139));
  const bytes = join(
    block(
      1,
      scalar(3, 1530),
      block(4, u),
      block(9),
      block(17, block(2, u)),
      block(19, "gemini-4-hydrogen-tiered-high"),
      block(21, "Gemini 4 Hydrogen (High)"),
    ),
    hex("12 02 01 02"),
  );
  const usage = {
    ...emptyUsage,
    model: 1530,
    apiProvider: 24,
    input: 10383,
    output: 465,
    thinkingOutput: 326,
    responseOutput: 139,
  };
  assert.deepEqual(decodeGeneration(bytes), {
    stepIndices: [1, 2],
    model: 1530,
    responseModel: "gemini-4-hydrogen-tiered-high",
    responseModelFull: null,
    modelDisplayName: "Gemini 4 Hydrogen (High)",
    usage,
    retries: [{ usage, error: false, reason: 0 }],
    error: false,
    createdAtMs: null,
  });
});

test("R2 recover keeps two failed attempts, the final usage and the step's own origin/time", () => {
  const u = join(scalar(2, 100), scalar(3, 7), scalar(5, 13), scalar(10, 7));
  const failure = block(17, block(2), block(3, "transport"), scalar(5, 1), block(7, scalar(2, 50000000)));
  const g = decodeGeneration(join(block(1, block(4, u), failure, failure, block(17, block(2, u))), scalar(2, 3)));
  const usage = { ...emptyUsage, input: 100, output: 7, cacheRead: 13, responseOutput: 7 };
  assert.deepEqual(g.stepIndices, [3]);
  assert.deepEqual(g.usage, usage);
  assert.deepEqual(g.retries, [
    { usage: emptyUsage, error: true, reason: 1 },
    { usage: emptyUsage, error: true, reason: 1 },
    { usage, error: false, reason: 0 },
  ]);
  assert.equal(g.createdAtMs, null);
  const step = join(
    block(1, scalar(1, 1794691249), scalar(2, 26_999_999)),
    block(9, u),
    block(20, block(1, "db6be5a6951b3748"), scalar(2, 3), block(4, "813cc1fbbe0f64ab")),
  );
  assert.deepEqual(decodeStepMetadata(step), {
    usage,
    createdAtMs: 1794691249026,
    origin: { conversation: "813cc1fbbe0f64ab", trajectory: "db6be5a6951b3748", step: 3, generation: 0 },
  });
});

test("usage distinguishes absence, empty message, encoded zero, and native service-tier text", () => {
  assert.deepEqual(decodeStepMetadata(Buffer.alloc(0)), { usage: null, createdAtMs: null, origin: null });
  assert.deepEqual(decodeStepMetadata(hex("4a 00")).usage, emptyUsage);
  assert.deepEqual(decodeStepMetadata(block(9, scalar(1, 42567))).usage, { ...emptyUsage, model: 42567 });
  const values = [1, 2, 3, 4, 5, 6, 9, 10].map((id) => scalar(id, 0));
  assert.deepEqual(decodeStepMetadata(block(9, ...values, block(13, "priority"))).usage, {
    model: 0,
    input: 0,
    output: 0,
    cacheWrite: 0,
    cacheRead: 0,
    apiProvider: 0,
    thinkingOutput: 0,
    responseOutput: 0,
    serviceTier: "priority",
  });
  assert.deepEqual(decodeStepMetadata(block(9, scalar(4, 29), block(13))).usage, {
    ...emptyUsage,
    cacheWrite: 29,
    serviceTier: "",
  });
});

test("packed and unpacked uint32 associations retain wire order across segments", () => {
  const bytes = hex("10 01 12 04 00 80 01 02 12 00 10 03 12 05 ff ff ff ff 0f");
  assert.deepEqual(decodeGeneration(new Uint8Array(bytes)).stepIndices, [1, 0, 128, 2, 3, 0xffffffff]);
  assert.throws(() => decodeGeneration(hex("12 01 80 10 01")), /truncated varint/);
  for (const bad of [scalar(2, 1n << 32n), block(2, varint(1n << 32n)), scalar(2, -1)]) {
    assert.throws(() => decodeGeneration(bad), /overflow|oversized/);
  }
});

test("references decode the ten-byte signed -1 sentinel and default absent step indices to zero", () => {
  const ref = decodeParentReference(
    join(block(1, "T0"), hex("10 ff ff ff ff ff ff ff ff ff 01"), scalar(5, 2), block(6, "C1")),
  );
  assert.deepEqual(ref, { trajectory: "T0", conversation: "C1", step: -1, type: 2 });
  assert.deepEqual(decodeParentReference(Buffer.alloc(0)), { trajectory: null, conversation: null, step: 0, type: 0 });
  assert.deepEqual(decodeStepMetadata(block(20)).origin, {
    trajectory: null,
    conversation: null,
    step: 0,
    generation: 0,
  });
  assert.equal(decodeParentReference(scalar(2, 2147483647)).step, 2147483647);
  for (const n of [-2, 2147483648, 0xffffffff, 0x1ffffffffn]) {
    assert.throws(() => decodeParentReference(scalar(2, n)), /reference step|int32 overflow/);
  }
  assert.deepEqual(decodeTrajectoryMetadata(join(block(5, "C1"), block(6, "C0"), scalar(17, 2))), {
    parent: "C1",
    root: "C0",
    depth: 2,
  });
  assert.deepEqual(decodeTrajectoryMetadata(Buffer.alloc(0)), { parent: null, root: null, depth: 0 });
  assert.throws(() => decodeTrajectoryMetadata(scalar(17, -1)), /negative nesting depth/);
  assert.equal(decodeStepMetadata(block(20, scalar(3, 0xffffffff))).origin.generation, 0xffffffff);
});

test("timestamps honor seconds/nanos, including epoch, pre-epoch and representable endpoints", () => {
  const start = (...time) => decodeGeneration(block(1, block(9, block(4, ...time)))).createdAtMs;
  assert.equal(start(), 0);
  assert.equal(start(scalar(1, -1), scalar(2, 999999999)), -1);
  assert.equal(start(scalar(1, -62135596800)), Date.parse("0001-01-01T00:00:00Z"));
  assert.equal(start(scalar(1, 253402300799), scalar(2, 999999999)), Date.parse("9999-12-31T23:59:59.999Z"));
  for (const field of [scalar(1, -62135596801), scalar(1, 253402300800), scalar(2, -1), scalar(2, 1000000000)]) {
    assert.throws(() => start(field), /invalid timestamp/);
  }
});

test("uint64 token counts fail before precision loss, including overflow in byte ten", () => {
  const count = (bytes) => decodeStepMetadata(block(9, join(hex("10"), bytes))).usage.input;
  assert.equal(count(varint(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  for (const n of [2n ** 53n, 2n ** 64n - 1n]) assert.throws(() => count(varint(n)), /unsafe token count/);
  for (const bad of [varint(2n ** 64n), Buffer.alloc(11, 255)]) assert.throws(() => count(bad), /uint64 overflow/);
});

test("errors, configuration, trace IDs and unknown payloads stay opaque", () => {
  const opaque = join(hex("ff"), Buffer.from("PRIVATE-SENTINEL"));
  const chat = block(1, block(17, block(3, opaque), block(4, opaque), block(7, opaque)), block(22, "full-model"));
  const skipped = join(
    scalar(40, (1n << 64n) - 1n),
    hex("f1 01"),
    Buffer.alloc(8),
    hex("fd 01"),
    Buffer.alloc(4),
    hex("a3 02 ab 02 ac 02 a4 02"),
    block(400, opaque),
  );
  const g = decodeGeneration(join(block(3, opaque), block(4, opaque), block(5, opaque), skipped, chat));
  assert.equal(g.error, true);
  assert.deepEqual(g.retries, [{ usage: null, error: true, reason: 0 }]);
  assert.equal(g.responseModelFull, "full-model");
  assert.doesNotMatch(JSON.stringify(g), /PRIVATE|SENTINEL/);
  assert.equal(decodeGeneration(block(3, opaque)).error, false);
  assert.equal(decodeGeneration(block(5)).error, false);
});

test("rejects malformed framing, wrong known wires, invalid text and duplicate singular fields", () => {
  for (const bytes of [
    hex("00"),
    hex("06"),
    hex("80"),
    hex("80 80 80 80 10"),
    hex("12 05 ff"),
    hex("0a 01 1a"),
    hex("15 00 00 00 00"),
    hex("18 00"),
    hex("ba 01 ff ff ff ff 0f"),
    hex("c1 01 00"),
    hex("c5 01 00"),
    hex("c3 01"),
    hex("c3 01 cc 01"),
    hex("c4 01"),
    hex("c6 01"),
    block(1, block(4, scalar(13, 1))),
    block(1, block(4, block(6))),
    block(1, block(19, hex("ff"))),
    block(1, scalar(3, 1), scalar(3, 2)),
  ])
    assert.throws(() => decodeGeneration(bytes));
  assert.throws(() => decodeStepMetadata(block(20, scalar(3, 1n << 32n))), /uint32 overflow/);
});

test("bounds retained arrays, strings, group depth, field count and row size", () => {
  assert.throws(() => decodeGeneration(block(2, Buffer.alloc(16385))), /too many step indices/);
  assert.throws(() => decodeGeneration(block(1, ...Array(1025).fill(block(17)))), /too many retries/);
  assert.throws(() => decodeParentReference(block(6, Buffer.alloc(4097))), /oversized text/);
  assert.throws(() => decodeGeneration(Buffer.alloc(33, 0x3b)), /group nesting limit/);
  assert.throws(() => decodeGeneration(Buffer.alloc(2 * 65537, hex("38 00"))), /too many fields/);
  assert.throws(() => decodeGeneration(Buffer.alloc(16 * 1024 * 1024 + 1)), /oversized BLOB/);
});
