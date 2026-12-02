// Wire numbers are pinned to the Antigravity Cortex and codeium_common descriptors.
const MAX_BLOB_BYTES = 16 * 1024 * 1024;
const MAX_FIELDS = 65536;
const MAX_TEXT_BYTES = 4096;
const MAX_STEP_INDICES = 16384;
const MAX_RETRIES = 1024;
const MAX_GROUP_DEPTH = 32;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function check(condition, reason) {
  if (!condition) throw new Error(`Invalid Antigravity protobuf: ${reason}`);
}

class Reader {
  constructor(bytes) {
    check(bytes instanceof Uint8Array && bytes.length <= MAX_BLOB_BYTES, "invalid or oversized BLOB");
    this.bytes = bytes;
    this.at = 0;
    this.fields = 0;
    this.wire = 0;
  }

  varint(maxBytes = 10) {
    let value = 0n;
    for (let i = 0; i < maxBytes; i++) {
      check(this.at < this.bytes.length, "truncated varint");
      const byte = this.bytes[this.at++];
      check(i !== 9 || byte <= 1, "uint64 overflow");
      value |= BigInt(byte & 127) << BigInt(7 * i);
      if (!(byte & 128)) return value;
    }
    throw new Error("Invalid Antigravity protobuf: oversized varint");
  }

  uint32() {
    const value = this.varint(5);
    check(value <= 0xffffffffn, "uint32 overflow");
    return Number(value);
  }

  tag() {
    check(++this.fields <= MAX_FIELDS, "too many fields");
    const tag = this.uint32();
    check(tag >= 8 && (tag & 7) <= 5, "invalid tag");
    this.wire = tag & 7;
    return tag >>> 3;
  }

  expect(wire) {
    check(this.wire === wire, "wrong wire type");
  }

  advance(length) {
    const start = this.at;
    check(length <= this.bytes.length - start, "truncated field");
    this.at += length;
    return start;
  }

  block() {
    this.expect(2);
    const start = this.advance(this.uint32());
    return this.bytes.subarray(start, this.at);
  }

  skipGroup(id, depth) {
    check(depth < MAX_GROUP_DEPTH, "group nesting limit");
    while (this.at < this.bytes.length) {
      const nested = this.tag();
      if (this.wire === 4) {
        check(nested === id, "mismatched end group");
        return;
      }
      this.skip(nested, depth + 1);
    }
    throw new Error("Invalid Antigravity protobuf: unterminated group");
  }

  skip(id, depth = 0) {
    switch (this.wire) {
      case 0:
        this.varint();
        return;
      case 1:
        this.advance(8);
        return;
      case 2:
        this.advance(this.uint32());
        return;
      case 3:
        this.skipGroup(id, depth);
        return;
      case 5:
        this.advance(4);
        return;
      default:
        throw new Error("Invalid Antigravity protobuf: unexpected end group");
    }
  }
}

// Only selected fields reach a handler. Unknown length-delimited data is skipped in place.
function message(bytes, schema, target, repeatedField = 0) {
  const r = new Reader(bytes);
  const seen = new Set();
  while (r.at < bytes.length) {
    const id = r.tag();
    const read = schema[id];
    if (!read) {
      r.skip(id);
      continue;
    }
    if (id !== repeatedField) {
      check(!seen.has(id), "duplicate singular field");
      seen.add(id);
    }
    read(r, target);
  }
  return target;
}

function integer(r) {
  r.expect(0);
  return r.varint();
}

function uint32(r) {
  r.expect(0);
  return r.uint32();
}

function int32(r) {
  const raw = integer(r);
  const signed = BigInt.asIntN(32, raw);
  check(raw === BigInt.asUintN(64, signed), "int32 overflow");
  return Number(signed);
}

function tokenCount(r) {
  const n = integer(r);
  check(n <= BigInt(Number.MAX_SAFE_INTEGER), "unsafe token count");
  return Number(n);
}

function text(r) {
  const bytes = r.block();
  check(bytes.length <= MAX_TEXT_BYTES, "oversized text field");
  return utf8.decode(bytes);
}

const assign = (key, read) => (r, target) => {
  target[key] = read(r);
};
const skipBytes = (r) => {
  r.expect(2);
  r.advance(r.uint32());
};
const hasError = (r) => r.block().length > 0;

const usageFields = {
  1: assign("model", int32),
  2: assign("input", tokenCount),
  3: assign("output", tokenCount),
  4: assign("cacheWrite", tokenCount),
  5: assign("cacheRead", tokenCount),
  6: assign("apiProvider", int32),
  9: assign("thinkingOutput", tokenCount),
  10: assign("responseOutput", tokenCount),
  13: assign("serviceTier", text),
};

function usage(r) {
  return message(r.block(), usageFields, {
    input: null,
    output: null,
    cacheRead: null,
    cacheWrite: null,
    thinkingOutput: null,
    responseOutput: null,
    model: null,
    apiProvider: null,
    serviceTier: null,
  });
}

const timestampFields = {
  1: assign("seconds", (r) => BigInt.asIntN(64, integer(r))),
  2: assign("nanos", int32),
};

function timestamp(r) {
  const { seconds, nanos } = message(r.block(), timestampFields, { seconds: 0n, nanos: 0 });
  // google.protobuf.Timestamp permits UTC years 0001 through 9999.
  check(seconds >= -62135596800n && seconds <= 253402300799n, "invalid timestamp seconds");
  check(nanos >= 0 && nanos < 1e9, "invalid timestamp nanos");
  return Number(seconds) * 1000 + Math.floor(nanos / 1e6);
}

const startFields = { 4: assign("createdAtMs", timestamp) };
const retryFields = {
  2: assign("usage", usage),
  3: assign("error", hasError),
  4: skipBytes, // trace_id
  5: assign("reason", int32),
  7: skipBytes, // wait_time is a Duration
};
const chatFields = {
  3: assign("model", int32),
  4: assign("usage", usage),
  9: (r, g) => message(r.block(), startFields, g),
  14: uint32, // retries counter
  17: (r, g) => {
    check(g.retries.length < MAX_RETRIES, "too many retries");
    g.retries.push(message(r.block(), retryFields, { usage: null, error: false, reason: 0 }));
  },
  19: assign("responseModel", text),
  21: assign("modelDisplayName", text),
  22: assign("responseModelFull", text),
};

function readStepIndices(r, g) {
  function append(reader) {
    check(g.stepIndices.length < MAX_STEP_INDICES, "too many step indices");
    g.stepIndices.push(reader.uint32());
  }
  if (r.wire === 0) return append(r);
  const packed = new Reader(r.block());
  while (packed.at < packed.bytes.length) append(packed);
}

const generationFields = {
  1: (r, g) => message(r.block(), chatFields, g, 17),
  2: readStepIndices,
  3: skipBytes, // planner_config
  4: skipBytes, // execution_id
  5: assign("error", hasError),
};

export function decodeGeneration(buf) {
  return message(
    buf,
    generationFields,
    {
      stepIndices: [],
      model: null,
      responseModel: null,
      responseModelFull: null,
      modelDisplayName: null,
      usage: null,
      retries: [],
      error: false,
      createdAtMs: null,
    },
    2,
  );
}

const originFields = {
  1: assign("trajectory", text),
  2: assign("step", uint32),
  3: assign("generation", uint32),
  4: assign("conversation", text),
};
const stepFields = {
  1: assign("createdAtMs", timestamp),
  3: int32, // source
  9: assign("usage", usage),
  11: int32, // generator_model
  13: skipBytes, // requested_model
  20: assign("origin", (r) =>
    message(r.block(), originFields, { conversation: null, trajectory: null, step: 0, generation: 0 }),
  ),
  24: skipBytes, // model_info
};

export function decodeStepMetadata(buf) {
  return message(buf, stepFields, { usage: null, createdAtMs: null, origin: null });
}

const trajectoryFields = {
  5: assign("parent", text),
  6: assign("root", text),
  17: assign("depth", int32),
};

export function decodeTrajectoryMetadata(buf) {
  const meta = message(buf, trajectoryFields, { parent: null, root: null, depth: 0 });
  check(meta.depth >= 0, "negative nesting depth");
  return meta;
}

const referenceFields = {
  1: assign("trajectory", text),
  2: assign("step", int32),
  5: assign("type", int32),
  6: assign("conversation", text),
};

export function decodeParentReference(buf) {
  const ref = message(buf, referenceFields, { conversation: null, trajectory: null, step: 0, type: 0 });
  check(ref.step >= -1, "invalid reference step");
  return ref;
}
