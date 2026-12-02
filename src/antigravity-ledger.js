import { DatabaseSync } from "node:sqlite";
import {
  decodeGeneration,
  decodeParentReference,
  decodeStepMetadata,
  decodeTrajectoryMetadata,
} from "./antigravity-proto.js";
import { sqliteSourceStat } from "./sqlite-source-stat.js";
import { UsageSourceRows } from "./usage-source-rows.js";

const MAX_ROW_BYTES = 16 * 1024 * 1024;
const MAX_ID_BYTES = 4096;
const MAX_REFERENCES = 1024;
const MAX_ASSOCIATIONS = 4096;
const TOKEN_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "thinkingOutput", "responseOutput"];

function invalid(reason) {
  throw new Error(`Invalid Antigravity ${reason}`);
}

function changed() {
  return Object.assign(new Error("Antigravity source changed or is incomplete"), {
    code: "LIVE_SOURCE_CHANGED",
    retryable: true,
  });
}

function rowLimit(options) {
  const limit = options.maxRowBytes ?? MAX_ROW_BYTES;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ROW_BYTES) invalid("row byte limit");
  return limit;
}

// A CASE projection checks size and storage class before node:sqlite can materialize the value.
// SQL NULL stays distinguishable from a non-null malformed value.
function bounded(column, type, limit) {
  return `CASE WHEN typeof(${column})='${type}' AND octet_length(${column})<=${limit}
    THEN ${column} WHEN ${column} IS NOT NULL THEN -1 END AS ${column}`;
}

function integer(column) {
  return `CASE WHEN typeof(${column})='integer' THEN ${column} WHEN ${column} IS NOT NULL THEN -1 END AS ${column}`;
}

function uint32(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) invalid("integer");
  return value;
}

function id(value) {
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > MAX_ID_BYTES) invalid("identity");
  return value;
}

function blob(value) {
  if (!(value instanceof Uint8Array)) invalid("metadata blob or row size");
  return value;
}

function tableExists(db, name) {
  const row = db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=?").get(name);
  if (row && row.type !== "table") invalid("table schema");
  return Boolean(row);
}

function requireTable(db, name) {
  if (!tableExists(db, name)) invalid(`schema (missing ${name})`);
}

function singleton(db, query) {
  const rows = db.prepare(`${query} LIMIT 2`).all();
  if (rows.length > 1) invalid("multiple trajectory metadata rows");
  return rows[0];
}

async function readStable(filePath, optional, read, emit = null) {
  let before;
  try {
    before = await sqliteSourceStat(filePath);
  } catch (error) {
    if (optional && error.code === "ENOENT") return;
    throw error;
  }
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    const version = db.prepare("PRAGMA data_version");
    const initialVersion = version.get().data_version;
    const assertStable = async () => {
      const after = await sqliteSourceStat(filePath);
      if (after.sqliteObservation !== before.sqliteObservation || version.get().data_version !== initialVersion) {
        throw changed();
      }
    };
    db.exec("BEGIN");
    const result = await read(db);
    db.exec("COMMIT");
    await assertStable();
    if (emit) {
      await emit(result);
      await assertStable();
    }
    return result;
  } finally {
    try {
      if (db.isTransaction) db.exec("ROLLBACK");
    } finally {
      db.close();
    }
  }
}

function readMetadata(db, expectedId, limit) {
  requireTable(db, "trajectory_meta");
  const row = singleton(
    db,
    `SELECT ${bounded("trajectory_id", "text", MAX_ID_BYTES)},
    ${bounded("cascade_id", "text", MAX_ID_BYTES)}, ${integer("source")} FROM trajectory_meta`,
  );
  if (!row || id(row.cascade_id) !== expectedId) invalid("conversation owner");
  const trajectory = id(row.trajectory_id);
  const source = uint32(row.source);
  let relation = { parent: null, root: null, depth: null };
  if (tableExists(db, "trajectory_metadata_blob")) {
    const meta = singleton(db, `SELECT ${bounded("data", "blob", limit)} FROM trajectory_metadata_blob`);
    if (meta?.data != null) relation = decodeTrajectoryMetadata(blob(meta.data));
  }
  const references = [];
  if (tableExists(db, "parent_references")) {
    const values = db.prepare(`SELECT ${bounded("data", "blob", limit)} FROM parent_references`);
    for (const ref of values.iterate()) {
      if (references.length >= MAX_REFERENCES) invalid("parent reference count");
      const decoded = decodeParentReference(blob(ref.data));
      id(decoded.conversation);
      id(decoded.trajectory);
      if (decoded.step < -1) invalid("parent reference step");
      references.push(decoded);
    }
  }
  return { trajectory, source, parent: relation.parent, root: relation.root, depth: relation.depth, references };
}

function hasPositiveUsage(usage) {
  return TOKEN_FIELDS.some((field) => usage?.[field] > 0);
}

function readSteps(db, steps, limit) {
  requireTable(db, "steps");
  const query = db.prepare(`SELECT ${integer("idx")}, ${integer("step_type")}, ${integer("status")},
    ${bounded("metadata", "blob", limit)} FROM steps`);
  let positive = 0;
  let pending = false;
  for (const row of query.iterate()) {
    const index = uint32(row.idx);
    const key = String(index);
    if (steps.has(key)) invalid("duplicate step index");
    const type = uint32(row.step_type);
    const status = uint32(row.status);
    // DONE=3. A planner response (15) with no persisted generation cannot certify a reset.
    if (status !== 3 || type === 15) pending = true;
    const { usage, createdAtMs, origin } = decodeStepMetadata(blob(row.metadata));
    if (hasPositiveUsage(usage)) positive++;
    steps.set(key, usage ? { index, usage, createdAtMs, origin } : false);
  }
  return { positive, pending };
}

function checkStepOwner(step, index, expectedId, metadata) {
  const origin = step.origin;
  // Even an explicitly encoded zero belongs to its original generation.
  if (!TOKEN_FIELDS.some((field) => step.usage[field] != null)) return;
  if (!origin) invalid("missing usage step origin");
  id(origin.conversation);
  id(origin.trajectory);
  if (origin.conversation === expectedId && origin.trajectory === metadata.trajectory) {
    if (origin.step !== step.index || origin.generation !== index) invalid("self-origin step ownership");
  } else if (
    !metadata.references.some(
      (ref) =>
        ref.type === 2 &&
        ref.conversation === origin.conversation &&
        ref.trajectory === origin.trajectory &&
        origin.step <= ref.step,
    )
  ) {
    invalid("inherited usage step reference");
  }
}

function readGenerations(db, steps, rows, limit, expectedId, metadata) {
  const state = readSteps(db, steps, limit);
  requireTable(db, "gen_metadata");
  // Sort decoded projections only if necessary. Sorting an unindexed SQL source would spool private raw BLOBs.
  const query = db.prepare(`SELECT ${integer("idx")}, ${bounded("data", "blob", limit)} FROM gen_metadata`);
  let previousIndex = -1;
  let sorted = true;
  for (const row of query.iterate()) {
    const index = uint32(row.idx);
    if (rows.has(String(index))) invalid("duplicate generation index");
    if (index < previousIndex) sorted = false;
    previousIndex = index;
    const gen = decodeGeneration(blob(row.data));
    if (gen.stepIndices.length > MAX_ASSOCIATIONS) invalid("generation association count");
    const usageSteps = [];
    for (const stepIndex of gen.stepIndices) {
      const key = String(stepIndex);
      const step = steps.get(key);
      if (step === undefined) invalid("missing associated step");
      if (step === true) invalid("duplicate step association");
      if (step) {
        if (hasPositiveUsage(step.usage)) state.positive--;
        checkStepOwner(step, index, expectedId, metadata);
        usageSteps.push(step);
      }
      // Mark even non-usage steps so another generation cannot claim them.
      steps.set(key, true);
    }
    rows.set(String(index), { index, gen, usageSteps });
  }
  if (state.positive) invalid("orphan positive usage step");
  return { sorted, pendingTail: !rows.size && state.pending };
}

/** Callbacks run in generation order after the source transaction and ownership checks finish. */
export async function readAntigravityLedger(filePath, expectedId, onGeneration, options = {}) {
  const limit = rowLimit(options);
  const rows = new UsageSourceRows(options.maxBytes);
  let sorted;
  try {
    return await readStable(
      filePath,
      false,
      (db) => {
        const metadata = readMetadata(db, id(expectedId), limit);
        const steps = new UsageSourceRows(options.maxBytes);
        try {
          const state = readGenerations(db, steps, rows, limit, expectedId, metadata);
          sorted = state.sorted;
          return { ...metadata, pendingTail: state.pendingTail };
        } finally {
          steps.close();
        }
      },
      async (metadata) => {
        const ordered = sorted
          ? rows.values()
          : rows.ordered(
              (a, b) => a - b,
              (row) => row.index,
            );
        for (const row of ordered) await onGeneration(row, metadata);
      },
    );
  } finally {
    rows.close();
  }
}

function workspaceUris(raw) {
  if (raw === null || raw === "") return [];
  if (typeof raw !== "string") invalid("workspace URI list");
  let values;
  try {
    values = JSON.parse(raw);
  } catch {
    invalid("workspace URI JSON");
  }
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) invalid("workspace URI list");
  return values;
}

/** Stream one projection at a time. Only a resolved read certifies the caller's staged summary rows. */
export async function readAntigravitySummaries(filePath, onRow, options = {}) {
  const limit = rowLimit(options);
  await readStable(filePath, true, async (db) => {
    requireTable(db, "conversation_summaries");
    const column = db.prepare("SELECT 1 FROM pragma_table_info('conversation_summaries') WHERE name=?");
    const optional = (name, projection) => (column.get(name) ? projection : `NULL AS ${name}`);
    // Check bounded keys only, so an unindexed summary table never sorts the workspace arrays.
    if (
      db
        .prepare(`SELECT 1 FROM conversation_summaries
      WHERE typeof(conversation_id)='text' AND octet_length(conversation_id)<=${MAX_ID_BYTES}
      GROUP BY conversation_id COLLATE BINARY HAVING count(*)>1 LIMIT 1`)
        .get()
    )
      invalid("duplicate summary identity");
    const query = db.prepare(`SELECT ${bounded("conversation_id", "text", MAX_ID_BYTES)},
      ${optional("parent_conversation_id", bounded("parent_conversation_id", "text", MAX_ID_BYTES))},
      ${optional("nesting_depth", integer("nesting_depth"))},
      ${optional("workspace_uris", bounded("workspace_uris", "text", Math.min(limit, 1024 * 1024)))}
      FROM conversation_summaries`);
    for (const row of query.iterate()) {
      const conversation = id(row.conversation_id);
      await onRow({
        conversation,
        parent:
          row.parent_conversation_id === null || row.parent_conversation_id === ""
            ? null
            : id(row.parent_conversation_id),
        depth: row.nesting_depth === null ? null : uint32(row.nesting_depth),
        workspaceUris: workspaceUris(row.workspace_uris),
      });
    }
  });
}
