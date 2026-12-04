import { mkdirSync, renameSync, utimesSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Minimal native wire fields from the P0 snapshots. No adapter code or external data files.
export const fixtureTime = Date.UTC(2026, 10, 15, 1);
export const privateMarker = "AGY-PRIVATE-FIXTURE";
export const usageA = { input: 100, read: 13, output: 7, response: 7 };
export const usageB = { input: 200, read: 23, output: 11, response: 11 };
export const usageC = { input: 40, read: 5, output: 3, response: 3 };

function varint(value) {
  let n = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  while (n >= 128n) {
    bytes.push(Number(n & 127n) | 128);
    n >>= 7n;
  }
  bytes.push(Number(n));
  return Buffer.from(bytes);
}

const message = (...fields) => Buffer.concat(fields.flat().filter((field) => field != null));
const uint = (tag, value) => value == null ? null : message(varint(tag * 8), varint(value));
function bytes(tag, value) {
  if (value == null) return null;
  const data = Buffer.from(value);
  return message(varint(tag * 8 + 2), varint(data.length), data);
}

function usageBlob(usage, modelEnum) {
  if (!usage) return null;
  return message(uint(1, modelEnum), uint(2, usage.input), uint(3, usage.output), uint(4, usage.write),
    uint(5, usage.read), uint(6, usage.provider), uint(9, usage.thinking), uint(10, usage.response));
}

function timestamp(ms) {
  if (ms == null) return null;
  return message(uint(1, Math.floor(ms / 1000)), uint(2, (ms % 1000) * 1_000_000));
}

function generationBlob(gen) {
  const { modelEnum = 1318, model = "p0-synthetic-model", attempts = [{ usage: gen.usage }] } = gen;
  const retryInfos = attempts.map((attempt) => bytes(17, message(
    bytes(2, usageBlob(attempt.usage, modelEnum)), bytes(3, attempt.error), bytes(4, attempt.trace),
    uint(5, attempt.reason), bytes(7, attempt.wait && message(uint(1, attempt.wait.seconds), uint(2, attempt.wait.nanos))),
  )));
  const chat = message(uint(3, modelEnum), bytes(4, usageBlob(gen.usage, modelEnum)), bytes(9, message(bytes(4, timestamp(gen.start)))),
    uint(14, attempts.length > 1 ? attempts.length - 1 : null), retryInfos, bytes(19, model),
    bytes(21, gen.display), bytes(22, gen.fullModel));
  const indices = gen.unpacked ? gen.stepIndices.map((i) => uint(2, i))
    : gen.stepIndices.length ? bytes(2, message(gen.stepIndices.map(varint))) : null;
  return message(bytes(1, chat), indices, bytes(3, message(bytes(101, privateMarker))),
    bytes(4, gen.execution ?? "shared-execution"), bytes(5, gen.error), bytes(100, privateMarker));
}

function stepBlob(step) {
  const o = step.origin;
  // Native proto3 writers omit zero indices. Token fields retain presence even for encoded zero.
  const origin = o && message(bytes(1, o.trajectory), uint(2, o.step || null), uint(3, o.generation || null), bytes(4, o.id));
  return message(bytes(1, timestamp(step.at)), bytes(9, usageBlob(step.usage, step.modelEnum ?? 1318)),
    uint(11, step.modelEnum), bytes(13, step.requestedModel == null ? null : uint(1, step.requestedModel)), bytes(20, origin), bytes(100, privateMarker));
}

function withDatabase(file, fn) {
  const db = new DatabaseSync(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export function createAntigravityHome(directory, id = "antigravity:fixture") {
  mkdirSync(path.join(directory, "conversations"), { recursive: true });
  const usageLogPath = path.join(directory, "conversation_summaries.db");
  withDatabase(usageLogPath, (db) => db.exec(`
    CREATE TABLE conversation_summaries(conversation_id TEXT PRIMARY KEY, workspace_uris TEXT,
      parent_conversation_id TEXT, nesting_depth INTEGER, step_count INTEGER, status TEXT, app_data_dir TEXT);
  `));
  return { id, label: "Antigravity", path: directory, kind: "antigravity", usageLogPath };
}

// Native conversation database filenames are UUIDs.
export function fixtureId(number) {
  return `11111111-0000-4000-8000-${String(number).padStart(12, "0")}`;
}

// A number adds an unlinked native step. An object adds one generation and its linked steps.
// The expanded rows can be revised independently before writing a new snapshot of the same DB.
export function conversationFixture(id, entries = [], trajectory = `22222222${id.slice(8)}`) {
  const generations = [];
  const steps = [];
  function addStep(type, generation, fields = {}) {
    const index = steps.length;
    steps.push({
      type, at: fixtureTime + 1000 * index,
      origin: { id, trajectory, step: index, generation }, ...fields,
    });
    return index;
  }
  for (const entry of entries) {
    if (typeof entry === "number") {
      addStep(entry, 0);
      continue;
    }
    const stepIndices = (entry.linkedTypes ?? [15]).map((type) => {
      const fields = { modelEnum: entry.modelEnum };
      if (type === 15) {
        fields.usage = entry.usage;
        if ("at" in entry) fields.at = entry.at;
      }
      return addStep(type, generations.length, fields);
    });
    generations.push({ ...entry, stepIndices });
  }
  return { id, trajectory, steps, generations };
}

export function writeAntigravityConversation(source, conv) {
  const { id, trajectory, steps, generations, parent = null, root = parent, depth = 0, references = [] } = conv;
  const file = path.join(source.path, "conversations", id + ".db");
  withDatabase(file, (db) => {
    db.exec(`BEGIN;
      CREATE TABLE IF NOT EXISTS trajectory_meta(cascade_id TEXT, trajectory_id TEXT, source INTEGER);
      CREATE TABLE IF NOT EXISTS gen_metadata(idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE IF NOT EXISTS steps(idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);
      CREATE TABLE IF NOT EXISTS trajectory_metadata_blob(data BLOB);
      CREATE TABLE IF NOT EXISTS parent_references(idx INTEGER PRIMARY KEY, data BLOB);
      DELETE FROM trajectory_meta; DELETE FROM gen_metadata; DELETE FROM steps;
      DELETE FROM trajectory_metadata_blob; DELETE FROM parent_references;`);
    db.prepare("INSERT INTO trajectory_meta VALUES(?,?,?)").run(id, trajectory, conv.source ?? 19);
    db.prepare("INSERT INTO trajectory_metadata_blob VALUES(?)").run(
      message(bytes(5, parent), bytes(6, root), uint(17, depth || null), bytes(100, privateMarker)));
    const ref = db.prepare("INSERT INTO parent_references VALUES(?,?)");
    references.forEach((r, i) => ref.run(i, message(bytes(1, r.trajectory), uint(2, r.step || null), uint(5, 2), bytes(6, r.id))));
    const gen = db.prepare("INSERT INTO gen_metadata VALUES(?,?)");
    generations.forEach((g, i) => gen.run(i, g.rawData ?? generationBlob(g)));
    const insert = db.prepare("INSERT INTO steps VALUES(?,?,?,?,?)");
    steps.forEach((s, i) => insert.run(i, s.type, s.status ?? 3, s.rawMetadata ?? stepBlob(s), Buffer.from(privateMarker)));
    db.exec("COMMIT");
  });
  withDatabase(source.usageLogPath, (db) => {
    if (conv.summary === null) {
      db.prepare("DELETE FROM conversation_summaries WHERE conversation_id=?").run(id);
      return;
    }
    const summary = { parent, depth, stepCount: steps.length, workspaceUris: [], ...conv.summary };
    db.prepare("INSERT OR REPLACE INTO conversation_summaries VALUES(?,?,?,?,?,?,?)")
      .run(id, JSON.stringify(summary.workspaceUris), summary.parent, summary.depth, summary.stepCount,
        "CASCADE_RUN_STATUS_IDLE", "");
  });
  return file;
}

// Exercise SQLite's physical rewrite with the same ledger, backup layout and mtime as a CLI compaction.
export function writeAntigravityCompactionFixture(source, id = fixtureId(201)) {
  const entries = [
    14, { model: "fixture-model-a", usage: usageA },
    14, { model: "fixture-model-b", usage: { ...usageB, thinking: 3, response: 8 } },
    14, { model: "fixture-model-c", usage: { ...usageC, write: 0 } },
    14,
  ];
  const filePath = writeAntigravityConversation(source, conversationFixture(id, entries));
  const mtime = new Date(fixtureTime);
  const backupPath = path.join(source.path, "conversations_precompact", path.basename(filePath));
  withDatabase(filePath, (db) => db.exec(`
    CREATE TABLE compact_fixture_scratch(data BLOB);
    INSERT INTO compact_fixture_scratch VALUES(zeroblob(131072));
    DROP TABLE compact_fixture_scratch;
  `));
  utimesSync(filePath, mtime, mtime);
  return {
    id, filePath, backupPath,
    compact() {
      const compacted = `${filePath}.compacted`;
      withDatabase(filePath, (db) => db.prepare("VACUUM INTO ?").run(compacted));
      utimesSync(compacted, mtime, mtime);
      mkdirSync(path.dirname(backupPath), { recursive: true });
      renameSync(filePath, backupPath);
      renameSync(compacted, filePath);
    },
    append() {
      writeAntigravityConversation(source, conversationFixture(id, [
        ...entries, { model: "fixture-model-d", usage: { input: 64, read: 6, output: 7 } },
      ]));
    },
    undo() {
      // The summary can still carry the later step_count after the ledger is restored.
      renameSync(backupPath, filePath);
    },
  };
}

const transport = "transport EOF";
const wait = { nanos: 50_000_000 };
const emptyAttempt = { usage: {}, reason: 1, error: transport, wait };
const lastEmpty = { usage: {}, reason: 1, error: transport };
const failedA = { usage: usageA, reason: 1, error: transport, wait };
const successB = { usage: usageB };

// §1.6, twelve native generations across seven CCPA scenarios. latestSnapshot stores only final C.
export function writeR2Fixture(source) {
  const interrupted = { usage: usageA, attempts: [failedA], error: transport, linkedTypes: [15, 17] };
  const cases = {
    recover: [14, 17, 17, { usage: usageA, attempts: [emptyAttempt, emptyAttempt, { usage: usageA }] }],
    exhaust: [14, 17, 17, 17, { model: null, usage: {}, error: transport, linkedTypes: [],
      attempts: [emptyAttempt, emptyAttempt, lastEmpty] }],
    midstream: [14, interrupted, successB],
    usageOnly: [14, { ...interrupted, model: null, display: "P0 Offline", at: 1794691249660 }, successB],
    mixed: [14, 17, { ...interrupted, attempts: [emptyAttempt, failedA] }, successB],
    midstreamExhaust: [14, interrupted, interrupted, { ...interrupted, linkedTypes: [15],
      attempts: [{ usage: usageA, error: transport, reason: 1 }] }, 17],
    latestSnapshot: [14, { usage: usageC }],
  };
  const sessions = {};
  for (const [index, [name, entries]] of Object.entries(cases).entries()) {
    sessions[name] = fixtureId(index + 1);
    writeAntigravityConversation(source, conversationFixture(sessions[name], entries));
  }
  return sessions;
}

// Desktop 2.36.0, third peer return (C2/C3). Only numeric accounting columns and step types.
// [first linked step, link count, execution alias, usage-step ms, native input, cache read, output, thinking]
// In both captures every linked range is contiguous and response + thinking equals output.
const parentSteps = [
  14, 15, 132, 132, 132, 132, 132, 15, 101, 15, 132, 15, 101, 15, 132, 15, 14, 15, 101, 101,
  15, 132, 132, 132, 15, 14, 15, 132, 132, 132, 15, 132, 132, 132, 132, 132, 15, 101, 101, 15,
  132, 15, 14, 15, 132, 132, 132, 15, 101, 101, 15, 132, 132, 132, 15, 101, 15, 132, 15, 14,
  15, 14, 15, 132, 132, 15, 132, 15, 14, 15, 132, 15, 101, 15, 14, 15,
];
const parentRows = [
  [1, 6, 0, 1796096104971, 18005, null, 3369, 1200],
  [7, 1, 0, 1796096158817, 7788, 18006, 1210, 1117],
  [9, 2, 0, 1796096172815, 2179, 25795, 843, 601],
  [11, 1, 0, 1796096196993, 2525, 27005, 189, 164],
  [13, 2, 1, 1796096209742, 3186, 29531, 674, 537],
  [15, 1, 1, 1796096221781, 3081, 30668, 218, 190],
  [17, 1, 2, 1796096249035, 2445, 31700, 186, 112],
  [20, 4, 3, 1796096647426, 2178, 34146, 623, 423],
  [24, 1, 3, 1796096661503, 2947, 34275, 7912, 4178],
  [26, 4, 4, 1796096971837, 7983, 37223, 1289, 874],
  [30, 6, 4, 1796096994864, 2102, 45207, 3378, 1282],
  [36, 1, 4, 1796097034499, 3809, 47310, 97, 54],
  [39, 2, 5, 1796097545601, 52546, null, 826, 665],
  [41, 1, 5, 1796097558443, 2236, 51217, 939, 12],
  [43, 4, 6, 1796098128797, 3155, 51404, 1021, 361],
  [47, 1, 6, 1796098143249, 2386, 53466, 94, 12],
  [50, 4, 7, 1796098385961, 3203, 53803, 1841, 299],
  [54, 1, 7, 1796098414861, 2567, 57007, 440, 323],
  [56, 2, 8, 1796098429806, 2074, 59575, 1139, 978],
  [58, 1, 8, 1796098442933, 3269, 59600, 1420, 23],
  [60, 1, 9, 1796099262053, 2728, 61642, 1540, 925],
  [62, 3, 10, 1796099481195, 3104, 62893, 146, 69],
  [65, 2, 10, 1796099500766, 5130, 65998, 107, 70],
  [67, 1, 10, 1796099510185, 3852, 69079, 833, 429],
  [69, 2, 11, 1796099543564, 2957, 70882, 380, 85],
  [71, 1, 11, 1796099561770, 3038, 71790, 56, 40],
  [73, 1, 12, 1796099580689, 2151, 74220, 647, 292],
  [75, 1, 13, 1796099654782, 2216, 74885, 1144, 743],
];

const childSteps = [
  101, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15,
  132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 23, 101, 101, 15, 132,
  132, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132,
  15, 132, 15, 132, 15, 101, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 23, 101,
  101, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15,
  132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 23,
  101, 101, 15, 132, 15, 132, 15, 101, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132,
  15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132, 15, 132,
  17, 15, 132, 15, 132, 15,
];
const childRows = [
  [1, 2, 0, 1796096158898, 10383, null, 465, 326],
  [3, 2, 0, 1796096172334, 2613, 9729, 261, 87],
  [5, 2, 0, 1796096179358, 3794, 10293, 190, 78],
  [7, 2, 0, 1796096185650, 2228, 14085, 454, 256],
  [9, 2, 0, 1796096197189, 2448, 16311, 324, 151],
  [11, 2, 0, 1796096211308, 2855, 18757, 259, 95],
  [13, 2, 0, 1796096223718, 2603, 21610, 272, 130],
  [15, 2, 0, 1796096231804, 3857, 24211, 618, 310],
  [17, 2, 0, 1796096242572, 4960, 28066, 839, 556],
  [19, 2, 0, 1796096257918, 7213, 33024, 884, 535],
  [21, 2, 0, 1796096270873, 4939, 40235, 419, 197],
  [23, 2, 0, 1796096282129, 4386, 45172, 609, 293],
  [25, 2, 0, 1796096293670, 8192, 49556, 1041, 326],
  [27, 2, 0, 1796096306847, 7841, 57746, 1201, 404],
  [29, 2, 0, 1796096322429, 7549, 65585, 1144, 722],
  [31, 2, 0, 1796096336127, 5948, 73132, 824, 328],
  [33, 2, 0, 1796096354264, 7983, 79078, 1267, 856],
  [38, 4, 0, 1796096369764, 17260, null, 1404, 963],
  [42, 2, 0, 1796096381716, 12782, 17261, 750, 373],
  [44, 2, 0, 1796096390543, 2685, 30041, 1062, 734],
  [46, 2, 0, 1796096405185, 5519, 32724, 3075, 2481],
  [48, 2, 0, 1796096433920, 7571, 38241, 419, 150],
  [50, 2, 0, 1796096442007, 5183, 45810, 2815, 2513],
  [52, 2, 0, 1796096467084, 5918, 50991, 785, 437],
  [54, 2, 0, 1796096475935, 6256, 56907, 7814, 7246],
  [56, 2, 0, 1796096517864, 11421, 63161, 4354, 4088],
  [58, 2, 0, 1796096560097, 6020, 74580, 4493, 4063],
  [60, 2, 0, 1796096595157, 7273, 80598, 3464, 2984],
  [62, 2, 0, 1796096622836, 5388, 87869, 3917, 2290],
  [64, 1, 0, 1796096647316, 4037, 93255, 110, 11],
  [66, 2, 1, 1796097034592, 2630, 95243, 872, 577],
  [68, 2, 1, 1796097052845, 6951, 97403, 1001, 565],
  [70, 2, 1, 1796097072110, 5242, 104352, 899, 470],
  [72, 2, 1, 1796097085712, 5068, 109592, 718, 411],
  [74, 2, 1, 1796097099744, 5185, 114658, 904, 536],
  [76, 2, 1, 1796097112836, 7939, 119841, 843, 437],
  [81, 2, 1, 1796097126154, 21068, null, 676, 599],
  [83, 2, 1, 1796097132972, 3489, 21069, 1450, 1023],
  [85, 2, 1, 1796097146484, 6813, 24556, 1577, 1499],
  [87, 2, 1, 1796097158167, 3959, 29320, 1666, 1033],
  [89, 2, 1, 1796097171836, 7167, 33277, 1401, 884],
  [91, 2, 1, 1796097187033, 7439, 40442, 791, 283],
  [93, 2, 1, 1796097200170, 6195, 47879, 1042, 453],
  [95, 2, 1, 1796097213292, 7314, 54072, 1172, 804],
  [97, 2, 1, 1796097225445, 6474, 61384, 1254, 843],
  [99, 2, 1, 1796097237770, 5888, 67856, 622, 260],
  [101, 2, 1, 1796097248769, 5186, 73742, 1121, 691],
  [103, 2, 1, 1796097261859, 5696, 78926, 1201, 886],
  [105, 2, 1, 1796097274570, 6047, 84620, 974, 586],
  [107, 2, 1, 1796097286997, 5608, 90665, 946, 591],
  [109, 2, 1, 1796097304263, 6648, 96271, 1840, 1163],
  [111, 2, 1, 1796097324605, 7704, 102917, 1233, 531],
  [113, 2, 1, 1796097346998, 5864, 110619, 1232, 677],
  [115, 2, 1, 1796097362791, 5745, 116481, 726, 362],
  [117, 2, 1, 1796097375885, 4597, 122224, 709, 271],
  [122, 2, 1, 1796097518281, 23939, null, 1010, 931],
  [124, 2, 1, 1796097525815, 2336, 23940, 1788, 825],
  [126, 1, 1, 1796097545501, 3955, 24227, 41, 10],
  [128, 2, 2, 1796098143354, 28751, null, 949, 221],
  [130, 2, 2, 1796098155803, 8093, 28752, 673, 381],
  [132, 2, 2, 1796098168841, 9299, 36843, 1453, 700],
  [134, 2, 2, 1796098181934, 6701, 46140, 1305, 847],
  [136, 2, 2, 1796098193515, 7455, 52839, 1871, 1207],
  [138, 2, 2, 1796098208918, 7095, 60292, 655, 576],
  [140, 2, 2, 1796098216705, 2059, 67385, 325, 246],
  [142, 2, 2, 1796098224354, 2920, 67395, 1087, 779],
  [144, 2, 2, 1796098238414, 6063, 70313, 1318, 976],
  [146, 2, 2, 1796098251687, 7104, 76374, 1043, 556],
  [148, 2, 2, 1796098263163, 6082, 83476, 653, 258],
  [150, 2, 2, 1796098275244, 6009, 89556, 508, 180],
  [152, 2, 2, 1796098285712, 5604, 95563, 765, 360],
  [154, 2, 2, 1796098298098, 5852, 101165, 642, 134],
  [156, 2, 2, 1796098308515, 5720, 107015, 1008, 405],
  [158, 2, 2, 1796098322634, 6642, 112733, 896, 415],
  [161, 2, 2, 1796098353099, 6554, 119373, 1093, 272],
  [163, 2, 2, 1796098372843, 6404, 125925, 1126, 433],
  [165, 1, 2, 1796098385848, 3293, 130280, 79, 9],
];

export function writeThirdPeerFixture(source) {
  const parent = fixtureId(102);
  const child = fixtureId(103);
  for (const [id, types, rows, model, display, modelEnum] of [
    [parent, parentSteps, parentRows, "gemini-4-neon", "Gemini 4 Neon (Medium)", 1533],
    [child, childSteps, childRows, "gemini-4-hydrogen-tiered-high", "Gemini 4 Hydrogen (High)", 1530],
  ]) {
    const conv = conversationFixture(id, types);
    conv.source = 1;
    if (id === child) {
      conv.parent = parent;
      conv.depth = 1;
    } else {
      conv.references = [{ id, trajectory: fixtureId(190), step: -1 }];
    }
    for (const [index, row] of rows.entries()) {
      const [first, count, execution, at, input, read, output, thinking] = row;
      const usage = { input, read, output, thinking, response: output - thinking, provider: 24 };
      const stepIndices = Array.from({ length: count }, (_, offset) => first + offset);
      for (const step of stepIndices) conv.steps[step].origin.generation = index;
      Object.assign(conv.steps[first], { at, usage, modelEnum });
      const success = { usage, trace: privateMarker };
      const attempts = id === child && index === 74
        ? [{ usage: {}, reason: 1, error: "transport EOF", wait: { seconds: 4 } }, success]
        : [success];
      conv.generations.push({ model, modelEnum, display, usage, stepIndices, execution: "batch-" + execution, attempts });
    }
    writeAntigravityConversation(source, conv);
  }
  return { parent, child };
}
