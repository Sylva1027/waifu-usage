import { appendStatement } from "./usage-append-statements.js";
import { addPeriodEvent, emptyPeriodMetrics } from "../public/period-comparison.js";
import { emptyUsage } from "../public/usage-fields.js";

const TABLE = "usage_rollup_daily";
const DAY_TABLE = "usage_rollup_days";
const DAY_RANGE_INDEX_DDL = `CREATE INDEX IF NOT EXISTS usage_rollup_days_end_start_idx ON ${DAY_TABLE}(end_ms, start_ms)`;
const MODEL_TABLE = "usage_rollup_models";
const REPOSITORY_TABLE = "usage_rollup_repositories";
const SESSION_TABLE = "usage_rollup_sessions";
const FORMAT_TABLE = "usage_rollup_format";
const DIRTY_TABLE = "usage_rollup_dirty_days";
const EVENT_TABLE = "events";
const PROGRESS_TABLE = "usage_rollup_progress";
const PROGRESS_DAY_TABLE = "usage_rollup_progress_days";
const COMPLETE_EVENT_TABLE = "usage_rollup_complete_events";
const COMPLETE_EVENT_SOURCE = `temp.${COMPLETE_EVENT_TABLE}`;
const FORMAT_VERSION = 9;
const PROGRESS_FORMAT_VERSION = 2;
const localCalendarDatabases = new WeakSet();
const DAY_MS = 86_400_000;
const INSERT_TRIGGER = "usage_rollup_invalidate_insert";
const UPDATE_TRIGGER = "usage_rollup_invalidate_update";
const DELETE_TRIGGER = "usage_rollup_invalidate_delete";
const PROGRESS_REPLACE_TRIGGER = "usage_rollup_progress_invalidate_replace";
const PROGRESS_INSERT_TRIGGER = "usage_rollup_progress_invalidate_insert";
const PROGRESS_UPDATE_TRIGGER = "usage_rollup_progress_invalidate_update";
const PROGRESS_DELETE_TRIGGER = "usage_rollup_progress_invalidate_delete";
const PROGRESS_DAY_INSERT_TRIGGER = "usage_rollup_progress_day_insert";
const WRITE_SAVEPOINT = "usage_rollups_write";
export const USAGE_ROLLUP_PROGRESS_TABLES = Object.freeze([PROGRESS_TABLE, PROGRESS_DAY_TABLE]);
const modelGroupSql = (canonicalModels) => (canonicalModels ? "usage_model_group(model)" : "model");
const utcDirtyDaySql = (timestamp) => `date(${timestamp} / 1000.0, 'unixepoch')`;
const detailSum = (expression) => `COALESCE(SUM(${expression}), 0)`;
const DETAIL_SUM = {
  total: detailSum("total"),
  input: detailSum("input"),
  cached: detailSum("cached"),
  output: detailSum("output"),
  reasoning: detailSum("reasoning"),
  inputKnownTokens: detailSum("CASE WHEN (detail_mask & 1) != 0 THEN input ELSE 0 END"),
  inputUnavailableTokens: detailSum("CASE WHEN (detail_mask & 1) = 0 THEN total ELSE 0 END"),
  outputKnownTokens: detailSum("CASE WHEN (detail_mask & 4) != 0 THEN output ELSE 0 END"),
  outputUnavailableTokens: detailSum("CASE WHEN (detail_mask & 4) = 0 THEN total ELSE 0 END"),
  cachedKnownTokens: detailSum("CASE WHEN (detail_mask & 2) != 0 THEN cached ELSE 0 END"),
  cachedUnavailableTokens: detailSum("CASE WHEN (detail_mask & 2) = 0 THEN total ELSE 0 END"),
  reasoningKnownTokens: detailSum("CASE WHEN (detail_mask & 8) != 0 THEN reasoning ELSE 0 END"),
  reasoningUnavailableTokens: detailSum("CASE WHEN (detail_mask & 8) = 0 THEN total ELSE 0 END"),
  uncachedInput: detailSum("CASE WHEN (detail_mask & 3) = 3 THEN MAX(input - cached, 0) ELSE 0 END"),
  uncachedInputUnavailableTokens: detailSum("CASE WHEN (detail_mask & 3) != 3 THEN total ELSE 0 END"),
  cacheRateInput: detailSum("CASE WHEN (detail_mask & 3) = 3 THEN input ELSE 0 END"),
  cacheRateCached: detailSum("CASE WHEN (detail_mask & 3) = 3 THEN cached ELSE 0 END"),
  unattributedDetailTokens: detailSum("CASE WHEN (detail_mask & 15) != 15 THEN total ELSE 0 END"),
  inconsistentTokens: detailSum("CASE WHEN (detail_mask & 16) != 0 THEN total ELSE 0 END"),
  reconciliationGap: detailSum("reconciliation_gap"),
};
const MODEL_DETAIL_FIELDS = [
  ["total", DETAIL_SUM.total],
  ["input", DETAIL_SUM.inputKnownTokens],
  ["input_unavailable_tokens", DETAIL_SUM.inputUnavailableTokens],
  ["cached", DETAIL_SUM.cachedKnownTokens],
  ["cached_unavailable_tokens", DETAIL_SUM.cachedUnavailableTokens],
  ["uncached_input_tokens", DETAIL_SUM.uncachedInput],
  ["uncached_input_unavailable_tokens", DETAIL_SUM.uncachedInputUnavailableTokens],
  ["cache_rate_input_tokens", DETAIL_SUM.cacheRateInput],
  ["cache_rate_cached_tokens", DETAIL_SUM.cacheRateCached],
  ["output", DETAIL_SUM.outputKnownTokens],
  ["output_unavailable_tokens", DETAIL_SUM.outputUnavailableTokens],
  ["reasoning", DETAIL_SUM.reasoningKnownTokens],
  ["reasoning_unavailable_tokens", DETAIL_SUM.reasoningUnavailableTokens],
  ["unattributed_detail_tokens", DETAIL_SUM.unattributedDetailTokens],
  ["inconsistent_tokens", DETAIL_SUM.inconsistentTokens],
  ["reconciliation_gap_tokens", DETAIL_SUM.reconciliationGap],
];
const MODEL_DETAIL_COLUMNS = MODEL_DETAIL_FIELDS.map(([column]) => column).join(", ");
const MODEL_DETAIL_SELECT = MODEL_DETAIL_FIELDS.map(([, expression]) => expression).join(", ");
const MODEL_TOTAL_SELECT = MODEL_DETAIL_FIELDS.map(([column]) => `COALESCE(SUM(${column}), 0) AS ${column}`).join(", ");
const MODEL_DETAIL_ALIASED_SELECT = MODEL_DETAIL_FIELDS.map(
  ([column, expression]) => `${expression} AS ${column}`,
).join(", ");
const MODEL_VALUE_FIELDS = [
  "total",
  "input",
  "inputUnavailableTokens",
  "cached",
  "cachedUnavailableTokens",
  "uncachedInput",
  "uncachedInputUnavailableTokens",
  "cacheRateInput",
  "cacheRateCached",
  "output",
  "outputUnavailableTokens",
  "reasoning",
  "reasoningUnavailableTokens",
  "unattributedDetailTokens",
  "inconsistentTokens",
  "reconciliationGap",
];
const modelRollupRow = (row) => ({
  model: String(row.model),
  total: Number(row.total),
  input: Number(row.input),
  inputUnavailableTokens: Number(row.input_unavailable_tokens),
  cached: Number(row.cached),
  cachedUnavailableTokens: Number(row.cached_unavailable_tokens),
  uncachedInput: Number(row.uncached_input_tokens),
  uncachedInputUnavailableTokens: Number(row.uncached_input_unavailable_tokens),
  cacheRateInput: Number(row.cache_rate_input_tokens),
  cacheRateCached: Number(row.cache_rate_cached_tokens),
  output: Number(row.output),
  outputUnavailableTokens: Number(row.output_unavailable_tokens),
  reasoning: Number(row.reasoning),
  reasoningUnavailableTokens: Number(row.reasoning_unavailable_tokens),
  unattributedDetailTokens: Number(row.unattributed_detail_tokens),
  inconsistentTokens: Number(row.inconsistent_tokens),
  reconciliationGap: Number(row.reconciliation_gap_tokens),
});

function mergeModelRollupRows(rows) {
  const merged = new Map();
  for (const row of rows) {
    let target = merged.get(row.model);
    if (!target) {
      target = { model: row.model };
      for (const field of MODEL_VALUE_FIELDS) target[field] = 0;
      merged.set(row.model, target);
    }
    for (const field of MODEL_VALUE_FIELDS) target[field] += row[field];
  }
  return [...merged.values()].sort((left, right) => (left.model < right.model ? -1 : left.model > right.model ? 1 : 0));
}

function repositoryRollupRow(row) {
  return {
    key: String(row.key),
    name: String(row.name),
    kind: String(row.kind),
    pathCount: Number(row.path_count),
    ...Object.fromEntries(
      MODEL_VALUE_FIELDS.map((field, index) => [field, Number(row[MODEL_DETAIL_FIELDS[index][0]])]),
    ),
  };
}

function queryRawModelRollupRows(db, startMs, endMs, excludeHomes, canonicalModels) {
  const homeFilter = excludeHomes.length > 0 ? `AND home_id NOT IN (${excludeHomes.map(() => "?").join(", ")})` : "";
  const groupSql = modelGroupSql(canonicalModels);
  return db
    .prepare(`
      SELECT ${groupSql} AS model, ${MODEL_DETAIL_ALIASED_SELECT}
      FROM events
      WHERE timestamp_ms >= ? AND timestamp_ms < ? ${homeFilter}
      GROUP BY ${groupSql}
      ORDER BY model ASC
    `)
    .all(startMs, endMs, ...excludeHomes)
    .map(modelRollupRow);
}

function calendarZone(zone = "utc") {
  if (zone !== "utc" && zone !== "local") {
    throw new TypeError(`calendarZone must be "utc" or "local": ${String(zone)}`);
  }
  return zone;
}

function dayParts(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new TypeError(`day must be a YYYY-MM-DD string: ${String(day)}`);
  }
  const [year, month, date] = day.split("-").map(Number);
  return { year, month, date };
}

function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dayBounds(day, zone = "utc") {
  zone = calendarZone(zone);
  const { year, month, date } = dayParts(day);
  const start = zone === "utc" ? Date.UTC(year, month - 1, date) : new Date(year, month - 1, date).getTime();
  const next = zone === "utc" ? Date.UTC(year, month - 1, date + 1) : new Date(year, month - 1, date + 1).getTime();
  const startDate = new Date(start);
  const actualDay = zone === "utc" ? startDate.toISOString().slice(0, 10) : localDayKey(startDate);
  if (!Number.isFinite(start) || actualDay !== day) {
    throw new RangeError(`invalid ${zone} day: ${day}`);
  }
  return { start, end: next };
}

function calendarDays(startDay, endDay, zone = "utc") {
  const start = dayBounds(startDay, zone);
  const end = dayBounds(endDay, zone);
  if (start.start > end.start) {
    throw new RangeError(`startDay must not be after endDay: ${startDay} > ${endDay}`);
  }
  const days = [];
  for (let cursor = new Date(start.start); cursor.getTime() <= end.start; ) {
    days.push(zone === "utc" ? cursor.toISOString().slice(0, 10) : localDayKey(cursor));
    if (zone === "utc") cursor = new Date(cursor.getTime() + DAY_MS);
    else cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
  }
  return days;
}

function missingRollupDaysError(days) {
  return Object.assign(new Error(`usage rollups missing for day(s): ${days.join(", ")}`), {
    code: "ROLLUP_DAYS_MISSING",
    missingDays: days,
  });
}

function missingRollupCacheError() {
  return Object.assign(new Error("usage rollups cache missing"), {
    code: "ROLLUP_CACHE_MISSING",
  });
}

function withReadSnapshot(db, read) {
  db.exec("SAVEPOINT usage_rollups_read");
  try {
    const result = read();
    db.exec("RELEASE usage_rollups_read");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO usage_rollups_read");
    db.exec("RELEASE usage_rollups_read");
    throw error;
  }
}

function withWriteTransaction(db, write) {
  db.exec(`SAVEPOINT ${WRITE_SAVEPOINT}`);
  try {
    const result = write();
    db.exec(`RELEASE ${WRITE_SAVEPOINT}`);
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO ${WRITE_SAVEPOINT}`);
    db.exec(`RELEASE ${WRITE_SAVEPOINT}`);
    throw error;
  }
}

function rollupFormatVersion(db) {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(FORMAT_TABLE);
  if (!exists) return null;
  const row = db.prepare(`SELECT format_version FROM ${FORMAT_TABLE} WHERE id = 1`).get();
  return row ? Number(row.format_version) : null;
}

function hasCurrentRollupFormat(db) {
  return rollupFormatVersion(db) === FORMAT_VERSION;
}

function normalizeTriggerSql(sql) {
  return String(sql ?? "")
    .replace(/;+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function coreTriggerDefinitions() {
  return [
    {
      name: INSERT_TRIGGER,
      table: EVENT_TABLE,
      sql: `CREATE TRIGGER ${INSERT_TRIGGER}
        AFTER INSERT ON events
        BEGIN
          INSERT INTO ${DIRTY_TABLE} (day_key)
            VALUES (${utcDirtyDaySql("NEW.timestamp_ms")}) ON CONFLICT(day_key) DO NOTHING;
          DELETE FROM ${DAY_TABLE}
          WHERE NEW.timestamp_ms >= start_ms AND NEW.timestamp_ms < end_ms;
        END`,
    },
    {
      name: UPDATE_TRIGGER,
      table: EVENT_TABLE,
      sql: `CREATE TRIGGER ${UPDATE_TRIGGER}
        AFTER UPDATE ON events
        BEGIN
          INSERT INTO ${DIRTY_TABLE} (day_key)
            VALUES (${utcDirtyDaySql("OLD.timestamp_ms")}) ON CONFLICT(day_key) DO NOTHING;
          INSERT INTO ${DIRTY_TABLE} (day_key)
            VALUES (${utcDirtyDaySql("NEW.timestamp_ms")}) ON CONFLICT(day_key) DO NOTHING;
          DELETE FROM ${DAY_TABLE}
          WHERE (OLD.timestamp_ms >= start_ms AND OLD.timestamp_ms < end_ms)
             OR (NEW.timestamp_ms >= start_ms AND NEW.timestamp_ms < end_ms);
        END`,
    },
    {
      name: DELETE_TRIGGER,
      table: EVENT_TABLE,
      sql: `CREATE TRIGGER ${DELETE_TRIGGER}
        AFTER DELETE ON events
        BEGIN
          INSERT INTO ${DIRTY_TABLE} (day_key)
            VALUES (${utcDirtyDaySql("OLD.timestamp_ms")}) ON CONFLICT(day_key) DO NOTHING;
          DELETE FROM ${DAY_TABLE}
          WHERE OLD.timestamp_ms >= start_ms AND OLD.timestamp_ms < end_ms;
        END`,
    },
  ];
}

function progressTriggerDefinitions(hasEventId) {
  const definitions = [
    {
      name: PROGRESS_UPDATE_TRIGGER,
      table: EVENT_TABLE,
      sql: `CREATE TRIGGER ${PROGRESS_UPDATE_TRIGGER}
        AFTER UPDATE ON events
        BEGIN
          UPDATE ${PROGRESS_TABLE} SET certified = 0 WHERE singleton = 1;
        END`,
    },
    {
      name: PROGRESS_DELETE_TRIGGER,
      table: EVENT_TABLE,
      sql: `CREATE TRIGGER ${PROGRESS_DELETE_TRIGGER}
        AFTER DELETE ON events
        BEGIN
          UPDATE ${PROGRESS_TABLE} SET certified = 0 WHERE singleton = 1;
        END`,
    },
    {
      name: PROGRESS_DAY_INSERT_TRIGGER,
      table: DAY_TABLE,
      sql: `CREATE TRIGGER ${PROGRESS_DAY_INSERT_TRIGGER}
        AFTER INSERT ON ${DAY_TABLE}
        BEGIN
          INSERT INTO ${PROGRESS_DAY_TABLE} (calendar_zone, day_key, start_ms, end_ms)
            VALUES (NEW.calendar_zone, NEW.day_key, NEW.start_ms, NEW.end_ms)
            ON CONFLICT(calendar_zone, day_key) DO UPDATE SET
              start_ms = excluded.start_ms,
              end_ms = excluded.end_ms;
        END`,
    },
  ];
  if (hasEventId) {
    definitions.push(
      {
        name: PROGRESS_REPLACE_TRIGGER,
        table: EVENT_TABLE,
        sql: `CREATE TRIGGER ${PROGRESS_REPLACE_TRIGGER}
          BEFORE INSERT ON events
          WHEN NEW.id >= 0 AND EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
          BEGIN
            UPDATE ${PROGRESS_TABLE} SET certified = 0 WHERE singleton = 1;
            INSERT INTO ${DIRTY_TABLE} (day_key)
              SELECT ${utcDirtyDaySql("timestamp_ms")}
              FROM events
              WHERE id = NEW.id
              ON CONFLICT(day_key) DO NOTHING;
            DELETE FROM ${DAY_TABLE}
            WHERE EXISTS (
              SELECT 1
              FROM events
              WHERE events.id = NEW.id
                AND events.timestamp_ms >= ${DAY_TABLE}.start_ms
                AND events.timestamp_ms < ${DAY_TABLE}.end_ms
            );
          END`,
      },
      {
        name: PROGRESS_INSERT_TRIGGER,
        table: EVENT_TABLE,
        sql: `CREATE TRIGGER ${PROGRESS_INSERT_TRIGGER}
          AFTER INSERT ON events
          BEGIN
            UPDATE ${PROGRESS_TABLE}
            SET certified = 0
            WHERE singleton = 1 AND NEW.id <= last_id;
          END`,
      },
    );
  }
  return definitions;
}

function createTriggerDefinitions(db, definitions) {
  for (const definition of definitions) db.exec(definition.sql);
}

function tablesHaveColumns(db, requiredTables) {
  for (const [table, columns] of requiredTables) {
    if (!tableExists(db, table)) return false;
    try {
      const actual = new Set(
        db
          .prepare(`SELECT name FROM pragma_table_info('${table}')`)
          .all()
          .map((row) => String(row.name)),
      );
      if (columns.some((column) => !actual.has(column))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function triggersAreReady(db, definitions) {
  try {
    const placeholders = definitions.map(() => "?").join(", ");
    const rows = db
      .prepare(`
        SELECT name, tbl_name, sql FROM sqlite_master
        WHERE type = 'trigger' AND name IN (${placeholders})
      `)
      .all(...definitions.map(({ name }) => name));
    const actual = new Map(rows.map((row) => [String(row.name), row]));
    return definitions.every(({ name, table, sql }) => {
      const row = actual.get(name);
      return row && String(row.tbl_name) === table && normalizeTriggerSql(row.sql) === normalizeTriggerSql(sql);
    });
  } catch {
    return false;
  }
}

const CORE_TABLE_COLUMNS = new Map([
  [FORMAT_TABLE, ["id", "format_version"]],
  [DAY_TABLE, ["calendar_zone", "day_key", "start_ms", "end_ms"]],
  [
    TABLE,
    [
      "calendar_zone",
      "day_key",
      "home_id",
      "event_count",
      "total",
      "input",
      "cached",
      "output",
      "reasoning",
      "input_known_tokens",
      "input_unavailable_tokens",
      "output_known_tokens",
      "output_unavailable_tokens",
      "cached_known_tokens",
      "cached_unavailable_tokens",
      "reasoning_known_tokens",
      "reasoning_unavailable_tokens",
      "uncached_input_tokens",
      "uncached_input_unavailable_tokens",
      "cache_rate_input_tokens",
      "cache_rate_cached_tokens",
      "unattributed_detail_tokens",
      "inconsistent_tokens",
      "reconciliation_gap_tokens",
      "input_known_count",
      "cached_known_count",
      "output_known_count",
      "reasoning_known_count",
      "reconciliation_gap_count",
    ],
  ],
  [MODEL_TABLE, ["calendar_zone", "day_key", "home_id", "model", ...MODEL_DETAIL_FIELDS.map(([column]) => column)]],
  [
    REPOSITORY_TABLE,
    [
      "calendar_zone",
      "day_key",
      "home_id",
      "repository_key",
      "cwd",
      "repository_path",
      "repository_kind",
      ...MODEL_DETAIL_FIELDS.map(([column]) => column),
    ],
  ],
  [SESSION_TABLE, ["calendar_zone", "day_key", "home_id", "session_id"]],
  [DIRTY_TABLE, ["day_key"]],
]);

const PROGRESS_TABLE_COLUMNS = new Map([
  [
    PROGRESS_TABLE,
    ["singleton", "format_version", "rollup_format_version", "last_id", "certified", "local_zone_identity"],
  ],
  [PROGRESS_DAY_TABLE, ["calendar_zone", "day_key", "start_ms", "end_ms"]],
]);

function dropRollupCache(db) {
  db.exec(`
    DROP TRIGGER IF EXISTS ${INSERT_TRIGGER};
    DROP TRIGGER IF EXISTS ${UPDATE_TRIGGER};
    DROP TRIGGER IF EXISTS ${DELETE_TRIGGER};
    DROP TRIGGER IF EXISTS ${PROGRESS_REPLACE_TRIGGER};
    DROP TRIGGER IF EXISTS ${PROGRESS_INSERT_TRIGGER};
    DROP TRIGGER IF EXISTS ${PROGRESS_UPDATE_TRIGGER};
    DROP TRIGGER IF EXISTS ${PROGRESS_DELETE_TRIGGER};
    DROP TRIGGER IF EXISTS ${PROGRESS_DAY_INSERT_TRIGGER};
    DROP TABLE IF EXISTS ${MODEL_TABLE};
    DROP TABLE IF EXISTS ${REPOSITORY_TABLE};
    DROP TABLE IF EXISTS ${TABLE};
    DROP TABLE IF EXISTS ${SESSION_TABLE};
    DROP TABLE IF EXISTS ${DIRTY_TABLE};
    DROP TABLE IF EXISTS ${PROGRESS_DAY_TABLE};
    DROP TABLE IF EXISTS ${PROGRESS_TABLE};
    DROP TABLE IF EXISTS ${DAY_TABLE};
    DROP TABLE IF EXISTS ${FORMAT_TABLE}
  `);
}

function ensureModelRollupSchema(db) {
  db.exec(`
      CREATE TABLE IF NOT EXISTS ${MODEL_TABLE} (
        calendar_zone TEXT NOT NULL,
        day_key TEXT NOT NULL,
        home_id TEXT NOT NULL,
        model TEXT NOT NULL,
        total INTEGER NOT NULL,
        input INTEGER NOT NULL,
        input_unavailable_tokens INTEGER NOT NULL,
        cached INTEGER NOT NULL,
        cached_unavailable_tokens INTEGER NOT NULL,
        uncached_input_tokens INTEGER NOT NULL,
        uncached_input_unavailable_tokens INTEGER NOT NULL,
        cache_rate_input_tokens INTEGER NOT NULL,
        cache_rate_cached_tokens INTEGER NOT NULL,
        output INTEGER NOT NULL,
        output_unavailable_tokens INTEGER NOT NULL,
        reasoning INTEGER NOT NULL,
        reasoning_unavailable_tokens INTEGER NOT NULL,
        unattributed_detail_tokens INTEGER NOT NULL,
        inconsistent_tokens INTEGER NOT NULL,
        reconciliation_gap_tokens INTEGER NOT NULL,
        PRIMARY KEY (calendar_zone, day_key, home_id, model)
      ) STRICT
    `);
}

function progressSchemaState(db) {
  const hasEventId = eventHasId(db);
  const coreTablesReady = tablesHaveColumns(db, CORE_TABLE_COLUMNS);
  const coreTriggersReady = triggersAreReady(db, coreTriggerDefinitions());
  const coreReady = coreTablesReady && coreTriggersReady;
  const progressTablesReady = tablesHaveColumns(db, PROGRESS_TABLE_COLUMNS);
  const progressTriggersReady = triggersAreReady(db, progressTriggerDefinitions(hasEventId));
  const rowReady =
    progressTablesReady &&
    (() => {
      try {
        const row = db.prepare(`SELECT format_version, rollup_format_version FROM ${PROGRESS_TABLE}`).get();
        return (
          row &&
          Number(row.format_version) === PROGRESS_FORMAT_VERSION &&
          Number(row.rollup_format_version) === FORMAT_VERSION
        );
      } catch {
        return false;
      }
    })();
  const progressReady = rowReady && progressTriggersReady;
  if (coreReady && progressReady) return "ready";

  const progressTriggerNames = progressTriggerDefinitions(true).map(({ name }) => name);
  const progressObjectsPresent =
    tableExists(db, PROGRESS_TABLE) ||
    tableExists(db, PROGRESS_DAY_TABLE) ||
    Boolean(
      db
        .prepare(`
          SELECT 1 FROM sqlite_master
          WHERE type = 'trigger' AND name IN (${progressTriggerNames.map(() => "?").join(", ")})
          LIMIT 1
        `)
        .get(...progressTriggerNames),
    );
  return coreReady && !progressObjectsPresent ? "missing" : "partial";
}

function createProgressSchema(db) {
  db.exec(`
    CREATE TABLE ${PROGRESS_TABLE} (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      format_version INTEGER NOT NULL,
      rollup_format_version INTEGER NOT NULL,
      last_id INTEGER NOT NULL,
      certified INTEGER NOT NULL CHECK (certified IN (0, 1)),
      local_zone_identity TEXT NOT NULL
    ) STRICT;
    INSERT INTO ${PROGRESS_TABLE}
      (singleton, format_version, rollup_format_version, last_id, certified, local_zone_identity)
      VALUES (1, ${PROGRESS_FORMAT_VERSION}, ${FORMAT_VERSION}, 0, 0, '');
    CREATE TABLE ${PROGRESS_DAY_TABLE} (
      calendar_zone TEXT NOT NULL,
      day_key TEXT NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      PRIMARY KEY (calendar_zone, day_key)
    ) STRICT;
  `);
  createTriggerDefinitions(db, progressTriggerDefinitions(eventHasId(db)));
}

export function ensureUsageRollupProgressSchema(db) {
  const state = progressSchemaState(db);
  if (state === "ready") return true;
  return withWriteTransaction(db, () => {
    const current = progressSchemaState(db);
    if (current === "ready") return true;
    if (current === "missing") {
      createProgressSchema(db);
    } else {
      dropRollupCache(db);
      ensureCurrentRollupFormat(db);
    }
    return progressSchemaState(db) === "ready";
  });
}

function ensureCurrentRollupFormat(db) {
  if (hasCurrentRollupFormat(db)) return;
  dropRollupCache(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${FORMAT_TABLE} (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      format_version INTEGER NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO ${FORMAT_TABLE} (id, format_version) VALUES (1, ${FORMAT_VERSION});
    CREATE TABLE IF NOT EXISTS ${DAY_TABLE} (
      calendar_zone TEXT NOT NULL,
      day_key TEXT NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      PRIMARY KEY (calendar_zone, day_key)
    ) STRICT;
    ${DAY_RANGE_INDEX_DDL};
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      calendar_zone TEXT NOT NULL,
      day_key TEXT NOT NULL,
      home_id TEXT NOT NULL,
      event_count INTEGER NOT NULL,
      total INTEGER NOT NULL,
      input INTEGER NOT NULL,
      cached INTEGER NOT NULL,
      output INTEGER NOT NULL,
      reasoning INTEGER NOT NULL,
      input_known_tokens INTEGER NOT NULL,
      input_unavailable_tokens INTEGER NOT NULL,
      output_known_tokens INTEGER NOT NULL,
      output_unavailable_tokens INTEGER NOT NULL,
      cached_known_tokens INTEGER NOT NULL,
      cached_unavailable_tokens INTEGER NOT NULL,
      reasoning_known_tokens INTEGER NOT NULL,
      reasoning_unavailable_tokens INTEGER NOT NULL,
      uncached_input_tokens INTEGER NOT NULL,
      uncached_input_unavailable_tokens INTEGER NOT NULL,
      cache_rate_input_tokens INTEGER NOT NULL,
      cache_rate_cached_tokens INTEGER NOT NULL,
      unattributed_detail_tokens INTEGER NOT NULL,
      inconsistent_tokens INTEGER NOT NULL,
      reconciliation_gap_tokens INTEGER NOT NULL,
      input_known_count INTEGER NOT NULL,
      cached_known_count INTEGER NOT NULL,
      output_known_count INTEGER NOT NULL,
      reasoning_known_count INTEGER NOT NULL,
      reconciliation_gap_count INTEGER NOT NULL,
      PRIMARY KEY (calendar_zone, day_key, home_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ${REPOSITORY_TABLE} (
      calendar_zone TEXT NOT NULL,
      day_key TEXT NOT NULL,
      home_id TEXT NOT NULL,
      repository_key TEXT NOT NULL,
      cwd TEXT NOT NULL,
      repository_path TEXT NOT NULL,
      repository_kind TEXT NOT NULL,
      ${MODEL_DETAIL_FIELDS.map(([column]) => `${column} INTEGER NOT NULL`).join(",\n      ")},
      PRIMARY KEY (calendar_zone, day_key, home_id, repository_key, cwd)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ${SESSION_TABLE} (
      calendar_zone TEXT NOT NULL,
      day_key TEXT NOT NULL,
      home_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      PRIMARY KEY (calendar_zone, day_key, home_id, session_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ${DIRTY_TABLE} (
      day_key TEXT NOT NULL PRIMARY KEY
    ) STRICT;
    INSERT OR IGNORE INTO ${DIRTY_TABLE} (day_key)
      SELECT DISTINCT ${utcDirtyDaySql("timestamp_ms")} FROM events
  `);
  createTriggerDefinitions(db, coreTriggerDefinitions());
  ensureModelRollupSchema(db);
  ensureUsageRollupProgressSchema(db);
}

export function createUsageRollups(db) {
  if (hasCurrentRollupFormat(db)) {
    ensureModelRollupSchema(db);
    ensureUsageRollupProgressSchema(db);
    db.exec(DAY_RANGE_INDEX_DDL);
    return;
  }
  withWriteTransaction(db, () => ensureCurrentRollupFormat(db));
}

export function rebuildUsageRollups(db, args) {
  return rebuildUsageRollupsFromSource(db, args, EVENT_TABLE);
}

function rebuildUsageRollupsFromSource(db, { days, calendarZone: zone = "utc" }, sourceTable) {
  if (!Array.isArray(days)) {
    throw new TypeError("days must be an array of YYYY-MM-DD strings");
  }
  zone = calendarZone(zone);
  const targets = [...new Set(days)].map((day) => ({ day, ...dayBounds(day, zone) }));
  withWriteTransaction(db, () => {
    ensureCurrentRollupFormat(db);
    if (targets.length === 0) return;
    const repositoryColumns =
      sourceTable === COMPLETE_EVENT_SOURCE
        ? 4
        : Number(
            db
              .prepare(`
                SELECT COUNT(*) AS count
                FROM pragma_table_info('events')
                WHERE name IN ('cwd', 'repository_key', 'repository_path', 'repository_kind')
              `)
              .get().count,
          );
    const canStoreRepositories = repositoryColumns === 4;
    // Model and repository rows store the 16 periodAggregate fields; detail values are known-only.
    ensureModelRollupSchema(db);
    const deleteDay = db.prepare(`DELETE FROM ${TABLE} WHERE calendar_zone = ? AND day_key = ?`);
    const deleteModels = db.prepare(`DELETE FROM ${MODEL_TABLE} WHERE calendar_zone = ? AND day_key = ?`);
    const deleteRepositories = db.prepare(`DELETE FROM ${REPOSITORY_TABLE} WHERE calendar_zone = ? AND day_key = ?`);
    const deleteSessions = db.prepare(`DELETE FROM ${SESSION_TABLE} WHERE calendar_zone = ? AND day_key = ?`);
    const markDay = db.prepare(
      `INSERT OR REPLACE INTO ${DAY_TABLE} (calendar_zone, day_key, start_ms, end_ms) VALUES (?, ?, ?, ?)`,
    );
    const insertDay = db.prepare(`
      INSERT INTO ${TABLE} (
        calendar_zone, day_key, home_id, event_count, total, input, cached, output, reasoning,
        input_known_tokens, input_unavailable_tokens, output_known_tokens, output_unavailable_tokens,
        cached_known_tokens, cached_unavailable_tokens, reasoning_known_tokens, reasoning_unavailable_tokens,
        uncached_input_tokens, uncached_input_unavailable_tokens,
        cache_rate_input_tokens, cache_rate_cached_tokens,
        unattributed_detail_tokens, inconsistent_tokens, reconciliation_gap_tokens,
        input_known_count, cached_known_count, output_known_count, reasoning_known_count,
        reconciliation_gap_count
      )
      SELECT
        ?,
        ?,
        home_id,
        COUNT(*),
        ${DETAIL_SUM.total},
        ${DETAIL_SUM.input},
        ${DETAIL_SUM.cached},
        ${DETAIL_SUM.output},
        ${DETAIL_SUM.reasoning},
        ${DETAIL_SUM.inputKnownTokens},
        ${DETAIL_SUM.inputUnavailableTokens},
        ${DETAIL_SUM.outputKnownTokens},
        ${DETAIL_SUM.outputUnavailableTokens},
        ${DETAIL_SUM.cachedKnownTokens},
        ${DETAIL_SUM.cachedUnavailableTokens},
        ${DETAIL_SUM.reasoningKnownTokens},
        ${DETAIL_SUM.reasoningUnavailableTokens},
        ${DETAIL_SUM.uncachedInput},
        ${DETAIL_SUM.uncachedInputUnavailableTokens},
        ${DETAIL_SUM.cacheRateInput},
        ${DETAIL_SUM.cacheRateCached},
        ${DETAIL_SUM.unattributedDetailTokens},
        ${DETAIL_SUM.inconsistentTokens},
        ${DETAIL_SUM.reconciliationGap},
        COUNT(CASE WHEN (detail_mask & 1) != 0 THEN 1 END),
        COUNT(CASE WHEN (detail_mask & 2) != 0 THEN 1 END),
        COUNT(CASE WHEN (detail_mask & 4) != 0 THEN 1 END),
        COUNT(CASE WHEN (detail_mask & 8) != 0 THEN 1 END),
        COUNT(CASE WHEN reconciliation_gap != 0 THEN 1 END)
      FROM ${sourceTable}
      WHERE timestamp_ms >= ? AND timestamp_ms < ?
      GROUP BY home_id
    `);
    const insertModels = db.prepare(`
      INSERT INTO ${MODEL_TABLE} (
        calendar_zone, day_key, home_id, model, ${MODEL_DETAIL_COLUMNS}
      )
      SELECT ?, ?, home_id, model, ${MODEL_DETAIL_SELECT}
      FROM ${sourceTable}
      WHERE timestamp_ms >= ? AND timestamp_ms < ?
      GROUP BY home_id, model
    `);
    const insertRepositories = canStoreRepositories
      ? db.prepare(`
          INSERT INTO ${REPOSITORY_TABLE} (
            calendar_zone, day_key, home_id, repository_key, cwd, repository_path, repository_kind,
            ${MODEL_DETAIL_COLUMNS}
          )
          SELECT
            ?, ?, home_id, repository_key, cwd, MIN(repository_path), MIN(repository_kind),
            ${MODEL_DETAIL_SELECT}
          FROM ${sourceTable}
          WHERE timestamp_ms >= ? AND timestamp_ms < ?
          GROUP BY home_id, repository_key, cwd
        `)
      : null;
    const insertSessions = db.prepare(`
      INSERT INTO ${SESSION_TABLE} (calendar_zone, day_key, home_id, session_id)
      SELECT DISTINCT ?, ?, home_id, session_id
      FROM ${sourceTable}
      WHERE timestamp_ms >= ? AND timestamp_ms < ? AND session_id IS NOT NULL
    `);
    const clearDirty = db.prepare(`DELETE FROM ${DIRTY_TABLE} WHERE day_key = ?`);
    for (const { day, start, end } of targets) {
      deleteDay.run(zone, day);
      deleteModels.run(zone, day);
      deleteRepositories.run(zone, day);
      deleteSessions.run(zone, day);
      markDay.run(zone, day, start, end);
      insertDay.run(zone, day, start, end);
      insertModels.run(zone, day, start, end);
      insertRepositories?.run(zone, day, start, end);
      insertSessions.run(zone, day, start, end);
      if (zone === "utc") clearDirty.run(day);
    }
  });
}

export function rebuildUsageRollupsFromEvents(db, { days, events, calendarZone = "utc" }) {
  if (!Array.isArray(days)) throw new TypeError("days must be an array of YYYY-MM-DD strings");
  if (events == null || typeof events === "string" || typeof events[Symbol.iterator] !== "function") {
    throw new TypeError("events must be a synchronous iterable");
  }
  db.exec(`
    DROP TABLE IF EXISTS temp.${COMPLETE_EVENT_TABLE};
    CREATE TEMP TABLE ${COMPLETE_EVENT_TABLE} (
      timestamp_ms INTEGER NOT NULL,
      session_id TEXT,
      home_id TEXT NOT NULL,
      model TEXT NOT NULL,
      cwd TEXT NOT NULL,
      repository_key TEXT NOT NULL,
      repository_path TEXT NOT NULL,
      repository_kind TEXT NOT NULL,
      detail_mask INTEGER NOT NULL,
      reconciliation_gap INTEGER NOT NULL,
      total INTEGER NOT NULL,
      input INTEGER NOT NULL,
      cached INTEGER NOT NULL,
      output INTEGER NOT NULL,
      reasoning INTEGER NOT NULL
    ) STRICT
  `);
  try {
    const insert = db.prepare(`
      INSERT INTO temp.${COMPLETE_EVENT_TABLE} (
        timestamp_ms, session_id, home_id, model, cwd, repository_key, repository_path, repository_kind, detail_mask,
        reconciliation_gap, total, input, cached, output, reasoning
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const iterator = events[Symbol.iterator]();
    let completed = false;
    try {
      while (!completed) {
        const step = iterator.next();
        if (!step || typeof step !== "object") throw new TypeError("events iterator returned an invalid result");
        if (step.done) {
          completed = true;
          break;
        }
        const event = step.value;
        const timestampMs = Date.parse(event.timestamp);
        if (!Number.isFinite(timestampMs)) throw new TypeError(`invalid event timestamp: ${String(event.timestamp)}`);
        const usage = event.total;
        if (!usage || typeof usage !== "object") throw new TypeError("event.total must be an object");
        const cwd = String(event.cwd || event.project || "");
        insert.run(
          timestampMs,
          event.sessionId ?? null,
          String(event.homeId),
          String(event.model),
          cwd,
          String(event.repositoryKey || (cwd ? `directory:${cwd}` : "unknown:cwd")),
          String(event.repositoryPath || cwd || "Unknown cwd"),
          String(event.repositoryKind || (cwd ? "directory" : "unknown")),
          Number(event.detailMask || 0),
          Number(event.reconciliationGap || 0),
          Number(usage.total),
          Number(usage.input),
          Number(usage.cached),
          Number(usage.output),
          Number(usage.reasoning),
        );
      }
    } finally {
      if (!completed && typeof iterator.return === "function") iterator.return();
    }
    return rebuildUsageRollupsFromSource(db, { days, calendarZone }, COMPLETE_EVENT_SOURCE);
  } finally {
    db.exec(`DROP TABLE IF EXISTS temp.${COMPLETE_EVENT_TABLE}`);
  }
}

function tableExists(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function eventHasId(db) {
  return Boolean(db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'id'").get());
}

function eventSupportsRollupAppend(db) {
  const required = new Set([
    "id",
    "timestamp_ms",
    "session_id",
    "home_id",
    "model",
    "cwd",
    "repository_key",
    "repository_path",
    "repository_kind",
    "detail_mask",
    "reconciliation_gap",
    "total",
    "input",
    "cached",
    "output",
    "reasoning",
  ]);
  for (const row of db.prepare("SELECT name FROM pragma_table_info('events')").all()) required.delete(String(row.name));
  return required.size === 0;
}

function usageEventDayKeySql(db, zone) {
  if (zone === "utc") return "date(timestamp_ms / 1000.0, 'unixepoch')";
  // Windows SQLite's libc localtime does not understand the executor's IANA TZ.
  if (!localCalendarDatabases.has(db)) {
    db.function("usage_rollup_local_day", (time) => localDayKey(new Date(Number(time))));
    localCalendarDatabases.add(db);
  }
  return "usage_rollup_local_day(timestamp_ms)";
}

function progressState(db, zoneIdentity) {
  try {
    if (!hasCurrentRollupFormat(db) || !eventHasId(db) || !eventSupportsRollupAppend(db)) return null;
    const required = [DAY_TABLE, TABLE, MODEL_TABLE, REPOSITORY_TABLE, SESSION_TABLE, DIRTY_TABLE, PROGRESS_TABLE];
    if (required.some((table) => !tableExists(db, table))) return null;
    const progress = db.prepare(`SELECT * FROM ${PROGRESS_TABLE} WHERE singleton = 1`).get();
    if (
      !progress ||
      Number(progress.format_version) !== PROGRESS_FORMAT_VERSION ||
      Number(progress.rollup_format_version) !== FORMAT_VERSION ||
      Number(progress.certified) !== 1 ||
      !Number.isSafeInteger(Number(progress.last_id)) ||
      Number(progress.last_id) < 0 ||
      String(progress.local_zone_identity) !== zoneIdentity
    ) {
      return null;
    }
    return { lastId: Number(progress.last_id) };
  } catch {
    return null;
  }
}

function fallbackResult(reason, readEvents = 0) {
  return { applied: false, readEvents, reason };
}

// An ordinary local-day expiry removes whole local days. The only day
// that may still contain a mix of expired and retained events is the UTC
// day containing the new cutoff. A stale or partially built index must
// still go through the normal repair path.
export function prepareRollupExpiry(db, cutoff, zoneIdentity) {
  if (!db.isTransaction) throw new Error("Rollup expiry requires a write transaction");
  const state = progressState(db, zoneIdentity);
  if (!state || dirtyDaySet(db).size || db.prepare("SELECT 1 FROM events WHERE id>? LIMIT 1").get(state.lastId)) return;
  const boundary = new Date(cutoff).toISOString().slice(0, 10);
  return () => {
    const dirty = dirtyDaySet(db);
    if (dirty.size && (dirty.size !== 1 || !dirty.has(boundary))) return;
    if (dirty.size) rebuildUsageRollups(db, { days: [boundary], calendarZone: "utc" });
    db.prepare(`UPDATE ${PROGRESS_TABLE} SET certified=1,last_id=(SELECT COALESCE(MAX(id),0) FROM events)
      WHERE singleton=1 AND last_id=?`).run(state.lastId);
  };
}

function checkpointFallback(db, reason) {
  if (tableExists(db, PROGRESS_TABLE)) {
    const columns = new Set(
      db
        .prepare(`SELECT name FROM pragma_table_info('${PROGRESS_TABLE}')`)
        .all()
        .map((row) => String(row.name)),
    );
    if (columns.has("certified")) {
      db.prepare(`UPDATE ${PROGRESS_TABLE} SET certified = 0 WHERE singleton = 1`).run();
    }
  }
  return { applied: false, certified: false, reason };
}

function isSqliteBusy(error) {
  return error?.code === "ERR_SQLITE_ERROR" && /busy|locked/i.test(String(error.message));
}

function eventBatch(db, lastId) {
  const row = db
    .prepare(`
      SELECT COUNT(*) AS read_events, MIN(id) AS first_id, MAX(id) AS last_id
      FROM ${EVENT_TABLE}
      WHERE id > ?
    `)
    .get(lastId);
  return {
    readEvents: Number(row.read_events),
    firstId: row.first_id === null ? null : Number(row.first_id),
    lastId: row.last_id === null ? lastId : Number(row.last_id),
  };
}

function eventDaysInBatch(db, zone, lastId, targetId) {
  const expression = usageEventDayKeySql(db, zone);
  try {
    return db
      .prepare(`
        SELECT ${expression} AS day_key, COUNT(*) AS event_count,
          MIN(timestamp_ms) AS minimum, MAX(timestamp_ms) AS maximum
        FROM ${EVENT_TABLE}
        WHERE id > ? AND id <= ?
        GROUP BY ${expression}
        ORDER BY day_key
      `)
      .all(lastId, targetId)
      .map((row) => {
        const day = String(row.day_key);
        const bounds = dayBounds(day, zone);
        // SQLite and Node can use different local zones on Windows with an explicit TZ override.
        if (Number(row.minimum) < bounds.start || Number(row.maximum) >= bounds.end)
          throw new Error("Rollup calendar does not match event bounds");
        return { day, ...bounds, eventCount: Number(row.event_count) };
      });
  } catch {
    return null;
  }
}

function dirtyDaySet(db) {
  return new Set(
    db
      .prepare(`SELECT day_key FROM ${DIRTY_TABLE}`)
      .all()
      .map((row) => String(row.day_key)),
  );
}

function sameStringSet(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function dayRollupShape(db, zone, day) {
  const exists = (table) =>
    Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE calendar_zone = ? AND day_key = ? LIMIT 1`).get(zone, day));
  const daily = exists(TABLE);
  const models = exists(MODEL_TABLE);
  const repositories = exists(REPOSITORY_TABLE);
  if (!daily && !models && !repositories) return "empty";
  return daily && models && repositories ? "complete" : "partial";
}

function dayNeedsAppendProof(db, zone, day, bounds, lastId) {
  try {
    const progress = db
      .prepare(`
        SELECT start_ms, end_ms FROM ${PROGRESS_DAY_TABLE}
        WHERE calendar_zone = ? AND day_key = ?
      `)
      .get(zone, day);
    if (progress) {
      return (
        Number(progress.start_ms) === bounds.start &&
        Number(progress.end_ms) === bounds.end &&
        dayRollupShape(db, zone, day) !== "partial"
      );
    }
    const olderFact = db
      .prepare(`
        SELECT 1 FROM ${EVENT_TABLE}
        WHERE timestamp_ms >= ? AND timestamp_ms < ? AND id <= ?
        LIMIT 1
      `)
      .get(bounds.start, bounds.end, lastId);
    return !olderFact && dayRollupShape(db, zone, day) === "empty";
  } catch {
    return false;
  }
}

function applyAppendForZone(db, { zone, lastId, targetId, days }) {
  const dayExpression = usageEventDayKeySql(db, zone);
  const dailyFields = [
    ["event_count", "COUNT(*)"],
    ["total", DETAIL_SUM.total],
    ["input", DETAIL_SUM.input],
    ["cached", DETAIL_SUM.cached],
    ["output", DETAIL_SUM.output],
    ["reasoning", DETAIL_SUM.reasoning],
    ["input_known_tokens", DETAIL_SUM.inputKnownTokens],
    ["input_unavailable_tokens", DETAIL_SUM.inputUnavailableTokens],
    ["output_known_tokens", DETAIL_SUM.outputKnownTokens],
    ["output_unavailable_tokens", DETAIL_SUM.outputUnavailableTokens],
    ["cached_known_tokens", DETAIL_SUM.cachedKnownTokens],
    ["cached_unavailable_tokens", DETAIL_SUM.cachedUnavailableTokens],
    ["reasoning_known_tokens", DETAIL_SUM.reasoningKnownTokens],
    ["reasoning_unavailable_tokens", DETAIL_SUM.reasoningUnavailableTokens],
    ["uncached_input_tokens", DETAIL_SUM.uncachedInput],
    ["uncached_input_unavailable_tokens", DETAIL_SUM.uncachedInputUnavailableTokens],
    ["cache_rate_input_tokens", DETAIL_SUM.cacheRateInput],
    ["cache_rate_cached_tokens", DETAIL_SUM.cacheRateCached],
    ["unattributed_detail_tokens", DETAIL_SUM.unattributedDetailTokens],
    ["inconsistent_tokens", DETAIL_SUM.inconsistentTokens],
    ["reconciliation_gap_tokens", DETAIL_SUM.reconciliationGap],
    ["input_known_count", "COUNT(CASE WHEN (detail_mask & 1) != 0 THEN 1 END)"],
    ["cached_known_count", "COUNT(CASE WHEN (detail_mask & 2) != 0 THEN 1 END)"],
    ["output_known_count", "COUNT(CASE WHEN (detail_mask & 4) != 0 THEN 1 END)"],
    ["reasoning_known_count", "COUNT(CASE WHEN (detail_mask & 8) != 0 THEN 1 END)"],
    ["reconciliation_gap_count", "COUNT(CASE WHEN reconciliation_gap != 0 THEN 1 END)"],
  ];
  const dailyColumns = dailyFields.map(([column]) => column).join(", ");
  const dailySelect = dailyFields.map(([, expression]) => expression).join(", ");
  const dailyUpdate = dailyFields
    .map(([column]) => `${column} = ${TABLE}.${column} + excluded.${column}`)
    .join(",\n          ");
  appendStatement(
    db,
    `
    INSERT INTO ${TABLE} (calendar_zone, day_key, home_id, ${dailyColumns})
    SELECT ?, ${dayExpression}, home_id, ${dailySelect}
    FROM ${EVENT_TABLE}
    WHERE id > ? AND id <= ?
    GROUP BY ${dayExpression}, home_id
    ON CONFLICT(calendar_zone, day_key, home_id) DO UPDATE SET
          ${dailyUpdate}
  `,
  ).run(zone, lastId, targetId);
  appendStatement(
    db,
    `
    INSERT INTO ${MODEL_TABLE} (
      calendar_zone, day_key, home_id, model, ${MODEL_DETAIL_COLUMNS}
    )
    SELECT ?, ${dayExpression}, home_id, model, ${MODEL_DETAIL_SELECT}
    FROM ${EVENT_TABLE}
    WHERE id > ? AND id <= ?
    GROUP BY ${dayExpression}, home_id, model
    ON CONFLICT(calendar_zone, day_key, home_id, model) DO UPDATE SET
      ${MODEL_DETAIL_FIELDS.map(([column]) => `${column} = ${MODEL_TABLE}.${column} + excluded.${column}`).join(
        ",\n      ",
      )}
  `,
  ).run(zone, lastId, targetId);
  appendStatement(
    db,
    `
    INSERT INTO ${REPOSITORY_TABLE} (
      calendar_zone, day_key, home_id, repository_key, cwd, repository_path, repository_kind,
      ${MODEL_DETAIL_COLUMNS}
    )
    SELECT
      ?, ${dayExpression}, home_id, repository_key, cwd, MIN(repository_path), MIN(repository_kind),
      ${MODEL_DETAIL_SELECT}
    FROM ${EVENT_TABLE}
    WHERE id > ? AND id <= ?
    GROUP BY ${dayExpression}, home_id, repository_key, cwd
    ON CONFLICT(calendar_zone, day_key, home_id, repository_key, cwd) DO UPDATE SET
      repository_path = MIN(${REPOSITORY_TABLE}.repository_path, excluded.repository_path),
      repository_kind = MIN(${REPOSITORY_TABLE}.repository_kind, excluded.repository_kind),
      ${MODEL_DETAIL_FIELDS.map(([column]) => `${column} = ${REPOSITORY_TABLE}.${column} + excluded.${column}`).join(
        ",\n      ",
      )}
  `,
  ).run(zone, lastId, targetId);
  db.prepare(`
    INSERT OR IGNORE INTO ${SESSION_TABLE} (calendar_zone, day_key, home_id, session_id)
    SELECT ?, ${dayExpression}, home_id, session_id
    FROM ${EVENT_TABLE}
    WHERE id > ? AND id <= ? AND session_id IS NOT NULL
    GROUP BY ${dayExpression}, home_id, session_id
  `).run(zone, lastId, targetId);
  const markDay = db.prepare(`
    INSERT OR REPLACE INTO ${DAY_TABLE} (calendar_zone, day_key, start_ms, end_ms)
    VALUES (?, ?, ?, ?)
  `);
  for (const day of days) markDay.run(zone, day.day, day.start, day.end);
}

export function compareSqliteText(left, right) {
  return left === right ? 0 : Buffer.compare(Buffer.from(left), Buffer.from(right));
}

// An initial build has no existing rows to merge or retract. Read all
// pricing-independent facts once for both calendars. The ordinary SQL path
// remains authoritative if cardinality or integer precision exceeds the budget.
function initialRollupGroups(db, lastId, targetId) {
  const utc = new Map(),
    local = new Map();
  let remaining = 12 * 1024 * 1024;
  let magnitude = 0;
  const source = db.prepare(`SELECT timestamp_ms,home_id,session_id,model,repository_key,cwd,
    repository_path,repository_kind,total,input,cached,output,reasoning,detail_mask,reconciliation_gap
    FROM events WHERE id>? AND id<=? ORDER BY id`);
  source.setReturnArrays(true);
  function group(days, day, zone, time, id) {
    let bucket = days.get(day);
    if (!bucket) {
      const { start, end } = dayBounds(day, zone);
      bucket = { start, end, homes: new Map() };
      days.set(day, bucket);
      remaining -= 384;
    }
    if (time < bucket.start || time >= bucket.end) return null;
    let home = bucket.homes.get(id);
    if (!home) {
      home = {
        metrics: emptyPeriodMetrics(),
        events: 0,
        raw: emptyUsage(),
        known: emptyUsage(),
        gaps: 0,
        models: new Map(),
        repositories: new Map(),
        sessions: new Set(),
      };
      bucket.homes.set(id, home);
      remaining -= 1536 + 2 * id.length;
    }
    return home;
  }
  function add(home, event, session, model, key, cwd, path, kind) {
    const { total, detailMask } = event;
    home.events++;
    home.raw.input += total.input;
    home.raw.cached += total.cached;
    home.raw.output += total.output;
    home.raw.reasoning += total.reasoning;
    if (detailMask & 1) home.known.input++;
    if (detailMask & 2) home.known.cached++;
    if (detailMask & 4) home.known.output++;
    if (detailMask & 8) home.known.reasoning++;
    if (event.reconciliationGap) home.gaps++;
    addPeriodEvent(home.metrics, event);
    if (session !== null && !home.sessions.has(session)) {
      home.sessions.add(session);
      remaining -= 128 + 2 * session.length;
    }
    let metrics = home.models.get(model);
    if (!metrics) {
      metrics = emptyPeriodMetrics();
      home.models.set(model, metrics);
      remaining -= 480 + 2 * model.length;
    }
    addPeriodEvent(metrics, event);
    let paths = home.repositories.get(key);
    if (!paths) {
      paths = new Map();
      home.repositories.set(key, paths);
      remaining -= 256 + 2 * key.length;
    }
    let repository = paths.get(cwd);
    if (!repository) {
      repository = { path, kind, metrics: emptyPeriodMetrics() };
      paths.set(cwd, repository);
      remaining -= 608 + 2 * (path.length + kind.length + cwd.length);
    } else {
      if (compareSqliteText(path, repository.path) < 0) {
        repository.path = path;
        remaining -= 2 * path.length;
      }
      if (compareSqliteText(kind, repository.kind) < 0) {
        repository.kind = kind;
        remaining -= 2 * kind.length;
      }
    }
    addPeriodEvent(repository.metrics, event);
  }
  for (const row of /** @type {any} */ (source.iterate(lastId, targetId))) {
    const [
      time,
      id,
      session,
      model,
      key,
      cwd,
      path,
      kind,
      total,
      input,
      cached,
      output,
      reasoning,
      detailMask,
      reconciliationGap,
    ] = row;
    if (
      !Number.isSafeInteger(time) ||
      !Number.isSafeInteger(detailMask) ||
      ![id, model, key, cwd, path, kind, session ?? ""].every(
        (value) => typeof value === "string" && !value.includes("\ufffd"),
      )
    )
      return null;
    magnitude +=
      Math.abs(total) +
      Math.abs(input) +
      Math.abs(cached) +
      Math.abs(output) +
      Math.abs(reasoning) +
      Math.abs(reconciliationGap);
    if (!Number.isSafeInteger(magnitude)) return null;
    const stamp = new Date(time);
    const daily = group(utc, stamp.toISOString().slice(0, 10), "utc", time, id);
    const regional = group(local, localDayKey(stamp), "local", time, id);
    if (!daily || !regional) return null;
    const event = { total: { total, input, cached, output, reasoning }, detailMask, reconciliationGap };
    add(daily, event, session, model, key, cwd, path, kind);
    add(regional, event, session, model, key, cwd, path, kind);
    if (remaining < 0) return null;
  }
  for (const day of localUsageRollupDaysForUtcDays([...utc.keys()])) {
    if (!local.has(day)) local.set(day, { ...dayBounds(day, "local"), homes: new Map() });
  }
  return { utc, local };
}

function writeInitialRollups(db, { utc, local }) {
  const sorted = (map) => [...map.keys()].sort(compareSqliteText);
  const insert = (table) => {
    const columns = CORE_TABLE_COLUMNS.get(table);
    return db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`);
  };
  const mark = insert(DAY_TABLE),
    dailyRow = insert(TABLE),
    modelRow = insert(MODEL_TABLE),
    repositoryRow = insert(REPOSITORY_TABLE),
    sessionRow = insert(SESSION_TABLE);
  const totals = (metrics) => MODEL_VALUE_FIELDS.map((field) => metrics[field]);
  for (const [zone, days] of Object.entries({ utc, local })) {
    for (const day of sorted(days)) {
      const { start, end, homes } = days.get(day);
      for (const id of sorted(homes)) {
        const { events, raw, known, metrics: m, gaps, models, repositories, sessions } = homes.get(id);
        dailyRow.run(
          zone,
          day,
          id,
          events,
          m.total,
          raw.input,
          raw.cached,
          raw.output,
          raw.reasoning,
          m.input,
          m.inputUnavailableTokens,
          m.output,
          m.outputUnavailableTokens,
          m.cached,
          m.cachedUnavailableTokens,
          m.reasoning,
          m.reasoningUnavailableTokens,
          m.uncachedInput,
          m.uncachedInputUnavailableTokens,
          m.cacheRateInput,
          m.cacheRateCached,
          m.unattributedDetailTokens,
          m.inconsistentTokens,
          m.reconciliationGap,
          known.input,
          known.cached,
          known.output,
          known.reasoning,
          gaps,
        );
        for (const model of sorted(models)) modelRow.run(zone, day, id, model, ...totals(models.get(model)));
        for (const key of sorted(repositories)) {
          const paths = repositories.get(key);
          for (const cwd of sorted(paths)) {
            const repo = paths.get(cwd);
            repositoryRow.run(zone, day, id, key, cwd, repo.path, repo.kind, ...totals(repo.metrics));
          }
        }
        for (const session of sorted(sessions)) sessionRow.run(zone, day, id, session);
      }
      mark.run(zone, day, start, end);
    }
  }
}

/** Build both derived calendars in the same transaction as their certification. */
export function tryInitializeUsageRollups(db, { zoneIdentity }) {
  if (typeof zoneIdentity !== "string" || zoneIdentity === "") {
    throw new TypeError("zoneIdentity must be a non-empty string");
  }
  return withWriteTransaction(db, () => {
    if (!ensureUsageRollupProgressSchema(db) || !hasCurrentRollupFormat(db) || !eventHasId(db))
      return fallbackResult("ROLLUP_FORMAT");
    for (const table of [TABLE, MODEL_TABLE, REPOSITORY_TABLE, SESSION_TABLE, DAY_TABLE, PROGRESS_DAY_TABLE]) {
      if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) return fallbackResult("ROLLUP_ALREADY_BUILT");
    }
    const bounds = db.prepare(`SELECT MIN(id) first_id, MAX(id) last_id, COUNT(*) count FROM ${EVENT_TABLE}`).get();
    if (!Number(bounds.count)) return fallbackResult("ROLLUP_NO_EVENTS");
    const lastId = Number(bounds.first_id) - 1,
      targetId = Number(bounds.last_id);
    if (!Number.isSafeInteger(lastId) || !Number.isSafeInteger(targetId)) return fallbackResult("ROLLUP_EVENT_ID");
    let groups;
    try {
      groups = initialRollupGroups(db, lastId, targetId);
    } catch (error) {
      // SQLite integers outside JS's exact range can still be aggregated by SQL.
      if (!(error instanceof RangeError)) throw error;
    }
    if (groups) writeInitialRollups(db, groups);
    else {
      const calendars = ["utc", "local"].map((zone) => ({ zone, days: eventDaysInBatch(db, zone, lastId, targetId) }));
      if (calendars.some(({ days }) => !days)) return fallbackResult("ROLLUP_EVENT_DAY");
      const localDays = new Set(calendars[1].days.map(({ day }) => day));
      for (const day of localUsageRollupDaysForUtcDays(calendars[0].days.map(({ day }) => day))) {
        if (!localDays.has(day)) calendars[1].days.push({ day, ...dayBounds(day, "local"), eventCount: 0 });
      }
      for (const { zone, days } of calendars) applyAppendForZone(db, { zone, lastId, targetId, days });
    }
    db.exec(`DELETE FROM ${DIRTY_TABLE}`);
    const checkpoint = checkpointUsageRollups(db, { zoneIdentity });
    if (!checkpoint.applied) throw new Error("Initial rollup certification failed");
    return { applied: true, initialized: true, readEvents: Number(bounds.count), checkpoint };
  });
}

/**
 * Consume one contiguous committed append batch. A false result means the
 * caller must use the existing full-day repair path before checkpointing.
 */
export function tryAppendUsageRollups(db, { zoneIdentity }) {
  if (typeof zoneIdentity !== "string" || zoneIdentity === "") {
    throw new TypeError("zoneIdentity must be a non-empty string");
  }
  try {
    return withWriteTransaction(db, () => {
      if (!ensureUsageRollupProgressSchema(db)) return fallbackResult("ROLLUP_PROGRESS_SCHEMA");
      if (!hasCurrentRollupFormat(db)) return fallbackResult("ROLLUP_FORMAT");
      const state = progressState(db, zoneIdentity);
      if (!state) return fallbackResult("ROLLUP_PROGRESS_NOT_CERTIFIED");
      const batch = eventBatch(db, state.lastId);
      const dirtyDays = dirtyDaySet(db);
      if (batch.readEvents === 0) {
        return dirtyDays.size === 0
          ? { applied: true, readEvents: 0, lastId: state.lastId }
          : fallbackResult("ROLLUP_DIRTY_DAYS", 0);
      }
      if (!Number.isSafeInteger(batch.lastId) || !Number.isSafeInteger(batch.firstId)) {
        return fallbackResult("ROLLUP_EVENT_ID", batch.readEvents);
      }

      const utcDays = eventDaysInBatch(db, "utc", state.lastId, batch.lastId);
      const localDays = eventDaysInBatch(db, "local", state.lastId, batch.lastId);
      if (!utcDays || !localDays) return fallbackResult("ROLLUP_EVENT_DAY", batch.readEvents);
      const batchUtcDays = new Set(utcDays.map((day) => day.day));
      if (!sameStringSet(dirtyDays, batchUtcDays)) return fallbackResult("ROLLUP_DIRTY_DAYS", batch.readEvents);

      const appendDays = [
        { zone: "utc", days: utcDays },
        { zone: "local", days: localDays },
      ];
      for (const { zone, days } of appendDays) {
        for (const day of days) {
          if (!dayNeedsAppendProof(db, zone, day.day, day, state.lastId)) {
            return fallbackResult("ROLLUP_DAY_INCOMPLETE", batch.readEvents);
          }
        }
      }
      for (const { zone, days } of appendDays) {
        applyAppendForZone(db, { zone, lastId: state.lastId, targetId: batch.lastId, days });
      }
      const clearDirty = db.prepare(`DELETE FROM ${DIRTY_TABLE} WHERE day_key = ?`);
      for (const day of batchUtcDays) clearDirty.run(day);
      db.prepare(`UPDATE ${PROGRESS_TABLE} SET last_id = ? WHERE singleton = 1`).run(batch.lastId);
      return { applied: true, readEvents: batch.readEvents, lastId: batch.lastId };
    });
  } catch (error) {
    if (isSqliteBusy(error)) return fallbackResult("ROLLUP_BUSY");
    throw error;
  }
}

function factDays(db, zone, minimum) {
  const expression = usageEventDayKeySql(db, zone);
  // Jump from the first fact of one occupied day to the next via the
  // timestamp index. Legacy databases without a range index still use a
  // single DISTINCT scan, never a full scan per day.
  const seek = `SELECT timestamp_ms, ${expression} AS day_key FROM ${EVENT_TABLE}
    WHERE timestamp_ms >= ? ORDER BY timestamp_ms LIMIT 1`;
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${seek}`).all(minimum);
  if (plan.length === 1 && /^SEARCH events USING .*INDEX .*\(timestamp_ms>/.test(plan[0].detail)) {
    const next = db.prepare(seek);
    const days = new Set();
    let cursor = minimum;
    for (;;) {
      const row = next.get(cursor);
      if (!row) return [...days].sort();
      const day = String(row.day_key);
      const { start, end } = dayBounds(day, zone);
      if (row.timestamp_ms < start || row.timestamp_ms >= end || end <= cursor) break;
      days.add(day);
      // A backward transition around local midnight can briefly revisit
      // yesterday. Check the changing-offset interval with the same day key.
      if (zone === "local" && end - start !== DAY_MS) {
        for (const item of db
          .prepare(`SELECT DISTINCT ${expression} AS day_key FROM ${EVENT_TABLE}
          WHERE timestamp_ms>=? AND timestamp_ms<?`)
          .iterate(cursor, end))
          days.add(String(item.day_key));
      }
      cursor = end;
    }
  }
  return db
    .prepare(`
      SELECT DISTINCT ${expression} AS day_key
      FROM ${EVENT_TABLE}
      WHERE timestamp_ms IS NOT NULL
      ORDER BY day_key
    `)
    .all()
    .map((row) => String(row.day_key));
}

function factBounds(db) {
  const row = db
    .prepare(`SELECT (SELECT MIN(timestamp_ms) FROM ${EVENT_TABLE}) AS minimum,
    (SELECT MAX(timestamp_ms) FROM ${EVENT_TABLE}) AS maximum`)
    .get();
  return {
    minimum: row.minimum === null ? null : Number(row.minimum),
    maximum: row.maximum === null ? null : Number(row.maximum),
  };
}

function validRollupDayMarkers(db) {
  const markers = new Map();
  for (const row of db.prepare(`SELECT calendar_zone, day_key, start_ms, end_ms FROM ${DAY_TABLE}`).all()) {
    const zone = String(row.calendar_zone);
    const day = String(row.day_key);
    if (zone !== "utc" && zone !== "local") continue;
    try {
      const bounds = dayBounds(day, zone);
      if (Number(row.start_ms) === bounds.start && Number(row.end_ms) === bounds.end) {
        markers.set(`${zone}\u0000${day}`, { zone, day, ...bounds });
      }
    } catch {
      // Invalid markers are repaired below.
    }
  }
  return markers;
}

function invalidRollupDayMarkers(db) {
  const invalid = new Set();
  for (const row of db.prepare(`SELECT calendar_zone, day_key, start_ms, end_ms FROM ${DAY_TABLE}`).all()) {
    const zone = String(row.calendar_zone);
    const day = String(row.day_key);
    try {
      const bounds = dayBounds(day, zone);
      if (Number(row.start_ms) !== bounds.start || Number(row.end_ms) !== bounds.end) {
        invalid.add(`${zone}\u0000${day}`);
      }
    } catch {
      invalid.add(`${zone}\u0000${day}`);
    }
  }
  return invalid;
}

function seedProgressDays(db, markers) {
  db.exec(`DELETE FROM ${PROGRESS_DAY_TABLE}`);
  const insert = db.prepare(`
    INSERT INTO ${PROGRESS_DAY_TABLE} (calendar_zone, day_key, start_ms, end_ms)
    VALUES (?, ?, ?, ?)
  `);
  for (const marker of markers.values()) insert.run(marker.zone, marker.day, marker.start, marker.end);
}

/**
 * Certify the committed fact high-water only after both calendars have a
 * complete marker for every represented day. Missing event days are repaired;
 * empty calendar gaps receive an empty marker so later windows remain fused.
 */
export function checkpointUsageRollups(db, { zoneIdentity }) {
  if (typeof zoneIdentity !== "string" || zoneIdentity === "") {
    throw new TypeError("zoneIdentity must be a non-empty string");
  }
  return withWriteTransaction(db, () => {
    if (!ensureUsageRollupProgressSchema(db)) return checkpointFallback(db, "ROLLUP_PROGRESS_SCHEMA");
    if (!hasCurrentRollupFormat(db) || !eventHasId(db)) return checkpointFallback(db, "ROLLUP_FORMAT");
    if (dirtyDaySet(db).size > 0) return checkpointFallback(db, "ROLLUP_DIRTY_DAYS");
    const bounds = factBounds(db);
    const repairedDays = new Set();
    const emptyDays = new Set();
    if (bounds.minimum !== null && bounds.maximum !== null) {
      for (const zone of ["utc", "local"]) {
        const days = new Set(factDays(db, zone, bounds.minimum));
        const minimum = new Date(bounds.minimum);
        const maximum = new Date(bounds.maximum);
        const firstDay = zone === "utc" ? minimum.toISOString().slice(0, 10) : localDayKey(minimum);
        const lastDay = zone === "utc" ? maximum.toISOString().slice(0, 10) : localDayKey(maximum);
        const rangeDays = calendarDays(firstDay, lastDay, zone);
        let markers = validRollupDayMarkers(db);
        for (const day of days) {
          const marker = markers.get(`${zone}\u0000${day}`);
          if (!marker || dayRollupShape(db, zone, day) !== "complete") repairedDays.add(`${zone}\u0000${day}`);
        }
        for (const key of invalidRollupDayMarkers(db)) {
          if (key.startsWith(`${zone}\u0000`)) repairedDays.add(key);
        }
        const repairsByZone = [...repairedDays]
          .filter((key) => key.startsWith(`${zone}\u0000`))
          .map((key) => key.slice(zone.length + 1));
        if (repairsByZone.length > 0) rebuildUsageRollups(db, { days: repairsByZone, calendarZone: zone });
        markers = validRollupDayMarkers(db);
        const clearZone = [TABLE, MODEL_TABLE, REPOSITORY_TABLE, SESSION_TABLE].map((table) =>
          db.prepare(`DELETE FROM ${table} WHERE calendar_zone = ? AND day_key = ?`),
        );
        const markDay = db.prepare(`
          INSERT OR REPLACE INTO ${DAY_TABLE} (calendar_zone, day_key, start_ms, end_ms)
          VALUES (?, ?, ?, ?)
        `);
        for (const day of rangeDays) {
          if (markers.has(`${zone}\u0000${day}`)) continue;
          const dayBound = dayBounds(day, zone);
          for (const clear of clearZone) clear.run(zone, day);
          markDay.run(zone, day, dayBound.start, dayBound.end);
          emptyDays.add(`${zone}\u0000${day}`);
        }
      }
    }
    const markers = validRollupDayMarkers(db);
    seedProgressDays(db, markers);
    const maxId = Number(db.prepare(`SELECT COALESCE(MAX(id), 0) AS last_id FROM ${EVENT_TABLE}`).get().last_id);
    db.prepare(`
      UPDATE ${PROGRESS_TABLE}
      SET format_version = ?, rollup_format_version = ?, last_id = ?, certified = 1, local_zone_identity = ?
      WHERE singleton = 1
    `).run(PROGRESS_FORMAT_VERSION, FORMAT_VERSION, maxId, zoneIdentity);
    return {
      applied: true,
      certified: true,
      lastId: maxId,
      repairedDays: [...repairedDays].sort(),
      emptyDays: [...emptyDays].sort(),
    };
  });
}

export function listDirtyUsageRollupDays(db) {
  return withReadSnapshot(db, () => {
    if (!hasCurrentRollupFormat(db)) throw missingRollupCacheError();
    return db
      .prepare(`SELECT day_key FROM ${DIRTY_TABLE} ORDER BY day_key`)
      .all()
      .map((row) => row.day_key);
  });
}

export function localUsageRollupDaysForUtcDays(days) {
  if (!Array.isArray(days)) {
    throw new TypeError("days must be an array of YYYY-MM-DD strings");
  }
  const localDays = new Set();
  for (const day of new Set(days)) {
    const { start, end } = dayBounds(day, "utc");
    const firstLocalDay = localDayKey(new Date(start));
    const lastLocalDay = localDayKey(new Date(end - 1));
    for (const localDay of calendarDays(firstLocalDay, lastLocalDay, "local")) {
      localDays.add(localDay);
    }
  }
  return [...localDays].sort();
}

/** Read only day totals and the shorter side of each cutoff, in the caller's published fact view. */
export function queryUsageTrendTotals(db, windows, zone, scope, useRollups) {
  return withReadSnapshot(db, () => {
    const homeFilter = scope.sql ? `AND ${scope.sql}` : "";
    const rollups = new Map();
    if (
      useRollups &&
      hasCurrentRollupFormat(db) &&
      db
        .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN (?,?,?)")
        .get(DAY_TABLE, TABLE, DIRTY_TABLE).n === 3
    ) {
      const rows = db
        .prepare(`
          WITH windows(day, start_ms, end_ms) AS (VALUES ${windows.map(() => "(?,?,?)").join(",")})
          SELECT w.day, COALESCE(SUM(r.event_count), 0) AS event_count, COALESCE(SUM(r.total), 0) AS total
          FROM windows w JOIN ${DAY_TABLE} d
            ON d.calendar_zone = ? AND d.day_key = w.day AND d.start_ms = w.start_ms AND d.end_ms = w.end_ms
          LEFT JOIN ${TABLE} r ON r.calendar_zone = d.calendar_zone AND r.day_key = d.day_key ${homeFilter}
          WHERE NOT EXISTS (
            SELECT 1 FROM ${DIRTY_TABLE}
            WHERE day_key BETWEEN ${utcDirtyDaySql("w.start_ms")} AND ${utcDirtyDaySql("(w.end_ms - 1)")}
          )
          GROUP BY w.day
        `)
        .all(...windows.flatMap(({ day, start, end }) => [day, start, end]), zone, ...scope.params);
      for (const row of rows) rollups.set(row.day, row);
    }

    const tails = new Set();
    const scans = [];
    for (const { day, start, end, cutoff } of windows) {
      const daily = rollups.get(day);
      if (!daily) scans.push([day, start, end, cutoff]);
      else if (daily.event_count && cutoff !== null) {
        if (cutoff - start <= end - cutoff) scans.push([day, start, cutoff, cutoff]);
        else {
          tails.add(day);
          if (cutoff < end) scans.push([day, cutoff, end, cutoff]);
        }
      }
    }
    const facts = new Map();
    if (scans.length) {
      const allRollupsValid = rollups.size === windows.length;
      const ranges = `WITH scans(day, start_ms, end_ms, cutoff_ms) AS (VALUES ${scans.map(() => "(?,?,?,?)").join(",")})`;
      const sql = allRollupsValid
        ? `${ranges}
          SELECT w.day, COALESCE((
            SELECT SUM(e.total) FROM events e
            WHERE e.timestamp_ms >= w.start_ms AND e.timestamp_ms < w.end_ms ${homeFilter}
          ), 0) AS total FROM scans w`
        : `${ranges}
          SELECT w.day, COUNT(e.timestamp_ms) AS event_count, COALESCE(SUM(e.total), 0) AS total,
            COALESCE(SUM(CASE WHEN e.timestamp_ms < w.cutoff_ms THEN e.total END), 0) AS at_cutoff
          FROM scans w LEFT JOIN events e ON e.timestamp_ms >= w.start_ms AND e.timestamp_ms < w.end_ms ${homeFilter}
          GROUP BY w.day`;
      const rows = db.prepare(sql).all(...scans.flat(), ...scope.params);
      // A leading scan ends at the cutoff. A trailing scan only needs the total to subtract.
      for (const row of rows) facts.set(row.day, allRollupsValid ? { total: row.total, at_cutoff: row.total } : row);
    }

    return windows.map(({ day, cutoff }) => {
      const daily = rollups.get(day);
      const scanned = facts.get(day);
      const { total, event_count: eventCount } = daily ?? scanned;
      const atCutoff =
        cutoff === null ? null : tails.has(day) ? total - (scanned?.total ?? 0) : (scanned?.at_cutoff ?? 0);
      if (!Number.isSafeInteger(total) || (atCutoff !== null && !Number.isSafeInteger(atCutoff)))
        throw new RangeError("Trend history totals exceed safe integer precision");
      return { day, eventCount, dayTotal: Number(total), atCutoff };
    });
  });
}

const ROLLUP_TOTAL_COLUMNS = `day_key, event_count, total, input, cached, output, reasoning,
  input_known_tokens, input_unavailable_tokens, output_known_tokens, output_unavailable_tokens,
  cached_known_tokens, cached_unavailable_tokens, reasoning_known_tokens, reasoning_unavailable_tokens,
  uncached_input_tokens, uncached_input_unavailable_tokens,
  cache_rate_input_tokens, cache_rate_cached_tokens,
  unattributed_detail_tokens, inconsistent_tokens, reconciliation_gap_tokens,
  input_known_count, cached_known_count, output_known_count, reasoning_known_count,
  reconciliation_gap_count`;

export function queryUsageRollups(db, { day, calendarZone: zone = "utc" }) {
  zone = calendarZone(zone);
  const bounds = dayBounds(day, zone);
  return withReadSnapshot(db, () => {
    if (!hasCurrentRollupFormat(db)) return null;
    const built = db
      .prepare(`SELECT start_ms, end_ms FROM ${DAY_TABLE} WHERE calendar_zone = ? AND day_key = ?`)
      .get(zone, day);
    if (!built || Number(built.start_ms) !== bounds.start || Number(built.end_ms) !== bounds.end) return null;
    const rows = db
      .prepare(`
        SELECT ${ROLLUP_TOTAL_COLUMNS}
        FROM ${TABLE}
        WHERE calendar_zone = ? AND day_key = ?
      `)
      .all(zone, day);
    const { session_count: sessionCount } = db
      .prepare(`
        SELECT COUNT(DISTINCT json_array(home_id,session_id)) AS session_count
        FROM ${SESSION_TABLE}
        WHERE calendar_zone = ? AND day_key = ?
      `)
      .get(zone, day);
    const { home_count: homeCount } = db
      .prepare(`
        SELECT COUNT(DISTINCT home_id) AS home_count
        FROM ${TABLE}
        WHERE calendar_zone = ? AND day_key = ? AND event_count > 0
      `)
      .get(zone, day);
    return sumRollupRows({ day }, rows, sessionCount, homeCount);
  });
}

export function queryUsageRollupModels(
  db,
  { day, excludeHomes = [], calendarZone: zone = "utc", canonicalModels = false },
) {
  if (!Array.isArray(excludeHomes)) {
    throw new TypeError("excludeHomes must be an array of home ids");
  }
  zone = calendarZone(zone);
  const bounds = dayBounds(day, zone);
  return withReadSnapshot(db, () => {
    if (!hasCurrentRollupFormat(db)) return null;
    const hasModelTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(MODEL_TABLE);
    if (!hasModelTable) return null;
    const built = db
      .prepare(`SELECT start_ms, end_ms FROM ${DAY_TABLE} WHERE calendar_zone = ? AND day_key = ?`)
      .get(zone, day);
    if (!built || Number(built.start_ms) !== bounds.start || Number(built.end_ms) !== bounds.end) return null;
    const homeFilter = excludeHomes.length > 0 ? `AND home_id NOT IN (${excludeHomes.map(() => "?").join(", ")})` : "";
    const groupSql = modelGroupSql(canonicalModels);
    const rows = db
      .prepare(`
        SELECT ${groupSql} AS model, ${MODEL_TOTAL_SELECT}
        FROM ${MODEL_TABLE}
        WHERE calendar_zone = ? AND day_key = ? ${homeFilter}
        GROUP BY ${groupSql}
        ORDER BY model ASC
      `)
      .all(zone, day, ...excludeHomes);
    return rows.map(modelRollupRow);
  });
}

export function queryUsageRollupModelsRange(
  db,
  { startDay, endDay, excludeHomes = [], calendarZone: zone = "utc", canonicalModels = false },
) {
  zone = calendarZone(zone);
  const days = calendarDays(startDay, endDay, zone);
  if (!Array.isArray(excludeHomes)) {
    throw new TypeError("excludeHomes must be an array of home ids");
  }
  return withReadSnapshot(db, () =>
    queryUsageRollupModelsRangeWithinSnapshot(db, {
      startDay,
      endDay,
      days,
      excludeHomes,
      calendarZone: zone,
      canonicalModels,
    }),
  );
}

function queryUsageRollupModelsRangeWithinSnapshot(
  db,
  { startDay, endDay, days, excludeHomes, calendarZone: zone = "utc", canonicalModels = false },
) {
  if (!hasCurrentRollupFormat(db)) throw missingRollupDaysError(days);
  const hasDayTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(DAY_TABLE);
  const hasModelTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(MODEL_TABLE);
  if (!hasDayTable || !hasModelTable) throw missingRollupDaysError(days);
  const builtDays = new Set(
    db
      .prepare(`
        SELECT day_key, start_ms, end_ms FROM ${DAY_TABLE}
        WHERE calendar_zone = ? AND day_key >= ? AND day_key <= ?
      `)
      .all(zone, startDay, endDay)
      .filter((row) => {
        const bounds = dayBounds(row.day_key, zone);
        return Number(row.start_ms) === bounds.start && Number(row.end_ms) === bounds.end;
      })
      .map((row) => row.day_key),
  );
  const missingDays = days.filter((day) => !builtDays.has(day));
  if (missingDays.length > 0) throw missingRollupDaysError(missingDays);

  const homeFilter = excludeHomes.length > 0 ? `AND home_id NOT IN (${excludeHomes.map(() => "?").join(", ")})` : "";
  const groupSql = modelGroupSql(canonicalModels);
  const rows = db
    .prepare(`
      SELECT ${groupSql} AS model, ${MODEL_TOTAL_SELECT}
      FROM ${MODEL_TABLE}
      WHERE calendar_zone = ? AND day_key >= ? AND day_key <= ? ${homeFilter}
      GROUP BY ${groupSql}
      ORDER BY model ASC
    `)
    .all(zone, startDay, endDay, ...excludeHomes);
  return rows.map(modelRollupRow);
}

export function queryUsageRollupModelsWindow(db, { startMs, endMs, excludeHomes = [], canonicalModels = false }) {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) {
    throw new TypeError("startMs and endMs must be safe integers");
  }
  if (startMs > endMs) {
    throw new RangeError("startMs must not be after endMs");
  }
  if (!Array.isArray(excludeHomes)) {
    throw new TypeError("excludeHomes must be an array of home ids");
  }

  return withReadSnapshot(db, () => {
    if (startMs === endMs) return [];
    const runs = usageRollupDayRuns(db, startMs, endMs);
    const rows = [];
    for (const run of runs) {
      rows.push(
        ...queryUsageRollupModelsRangeWithinSnapshot(db, {
          startDay: run.startDay,
          endDay: run.endDay,
          days: calendarDays(run.startDay, run.endDay, run.zone),
          excludeHomes,
          calendarZone: run.zone,
          canonicalModels,
        }),
      );
    }
    for (const [start, end] of rawWindowIntervals(startMs, endMs, runs)) {
      rows.push(...queryRawModelRollupRows(db, start, end, excludeHomes, canonicalModels));
    }
    return mergeModelRollupRows(rows);
  });
}

function usageRollupDayRuns(db, startMs, endMs) {
  if (!hasCurrentRollupFormat(db) || !tableExists(db, DAY_TABLE)) return [];
  const rows = db
    .prepare(`
      SELECT calendar_zone, day_key, start_ms, end_ms
      FROM ${DAY_TABLE}
      WHERE start_ms >= ? AND end_ms <= ?
      ORDER BY start_ms
    `)
    .all(startMs, endMs);
  const runsByZone = new Map([
    ["utc", []],
    ["local", []],
  ]);
  for (const row of rows) {
    const zone = String(row.calendar_zone);
    if (zone !== "utc" && zone !== "local") continue;
    const day = String(row.day_key);
    const bounds = dayBounds(day, zone);
    if (Number(row.start_ms) !== bounds.start || Number(row.end_ms) !== bounds.end) continue;
    const runs = runsByZone.get(zone);
    const current = runs.at(-1);
    if (current && current.endMs === bounds.start) {
      current.endMs = bounds.end;
      current.endDay = day;
    } else {
      const next = { zone, startMs: bounds.start, endMs: bounds.end, startDay: day, endDay: day };
      runs.push(next);
    }
  }
  let best = [],
    covered = 0;
  for (const runs of runsByZone.values()) {
    const duration = runs.reduce((sum, run) => sum + run.endMs - run.startMs, 0);
    if (duration > covered) {
      best = runs;
      covered = duration;
    }
  }
  return best;
}

function rawWindowIntervals(startMs, endMs, runs) {
  const intervals = [];
  let cursor = startMs;
  for (const run of runs) {
    if (cursor < run.startMs) intervals.push([cursor, run.startMs]);
    cursor = run.endMs;
  }
  if (cursor < endMs) intervals.push([cursor, endMs]);
  return intervals;
}

function queryRepositoryWindowRows(db, { startMs, endMs, excludeHomes, aliases }) {
  const runs = usageRollupDayRuns(db, startMs, endMs);
  if (runs.length > 0) {
    if (!hasCurrentRollupFormat(db)) {
      throw missingRollupDaysError(runs.flatMap((run) => calendarDays(run.startDay, run.endDay, run.zone)));
    }
    const hasRepositoryTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(REPOSITORY_TABLE);
    if (!hasRepositoryTable) {
      throw missingRollupDaysError(runs.flatMap((run) => calendarDays(run.startDay, run.endDay, run.zone)));
    }
  }

  const parts = [];
  const params = [];
  const homeFilter = excludeHomes.length > 0 ? `AND home_id NOT IN (${excludeHomes.map(() => "?").join(", ")})` : "";
  for (const run of runs) {
    parts.push(`
      SELECT repository_key, repository_path, repository_kind, cwd, ${MODEL_DETAIL_COLUMNS}
      FROM ${REPOSITORY_TABLE}
      WHERE calendar_zone = ? AND day_key >= ? AND day_key <= ? ${homeFilter}
    `);
    params.push(run.zone, run.startDay, run.endDay, ...excludeHomes);
  }

  const intervals = rawWindowIntervals(startMs, endMs, runs);
  if (intervals.length > 0) {
    const predicates = intervals.map(() => "(timestamp_ms >= ? AND timestamp_ms < ?)").join(" OR ");
    parts.push(`
      SELECT
        repository_key,
        MIN(repository_path) AS repository_path,
        MIN(repository_kind) AS repository_kind,
        cwd,
        ${MODEL_DETAIL_ALIASED_SELECT}
      FROM ${EVENT_TABLE}
      WHERE (${predicates}) ${homeFilter}
      GROUP BY repository_key, cwd
    `);
    for (const [start, end] of intervals) params.push(start, end);
    params.push(...excludeHomes);
  }

  const sums = MODEL_DETAIL_FIELDS.map(([column]) => `COALESCE(SUM(${column}), 0) AS ${column}`).join(", ");
  const repo = aliases?.sql("parts.repository_key", "parts.repository_path", "parts.repository_kind");
  return db
    .prepare(`
      WITH parts AS (
        ${parts.join("\nUNION ALL\n")}
      )
      SELECT
        ${repo?.key ?? "parts.repository_key"} AS key,
        MIN(${repo?.path ?? "parts.repository_path"}) AS name,
        MIN(${repo?.kind ?? "parts.repository_kind"}) AS kind,
        COUNT(DISTINCT NULLIF(cwd, '')) AS path_count,
        ${sums}
      FROM parts
      GROUP BY key
      ORDER BY total DESC, name ASC
    `)
    .all(...params)
    .map(repositoryRollupRow);
}

export function queryUsageRollupRepositoriesWindow(db, { startMs, endMs, excludeHomes = [], aliases = null }) {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) {
    throw new TypeError("startMs and endMs must be safe integers");
  }
  if (startMs > endMs) {
    throw new RangeError("startMs must not be after endMs");
  }
  if (!Array.isArray(excludeHomes)) {
    throw new TypeError("excludeHomes must be an array of home ids");
  }
  return withReadSnapshot(db, () => {
    if (startMs === endMs) return [];
    return queryRepositoryWindowRows(db, { startMs, endMs, excludeHomes, aliases });
  });
}

function withRollupRange(db, { startDay, endDay, excludeHomes = [], calendarZone: zone = "utc" }, read) {
  zone = calendarZone(zone);
  const days = calendarDays(startDay, endDay, zone);
  if (!Array.isArray(excludeHomes)) {
    throw new TypeError("excludeHomes must be an array of home ids");
  }
  return withReadSnapshot(db, () => {
    if (!hasCurrentRollupFormat(db)) throw missingRollupDaysError(days);
    const hasDayTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(DAY_TABLE);
    if (!hasDayTable) throw missingRollupDaysError(days);
    const builtDays = new Set(
      db
        .prepare(`
        SELECT day_key, start_ms, end_ms FROM ${DAY_TABLE}
        WHERE calendar_zone = ? AND day_key >= ? AND day_key <= ?
      `)
        .all(zone, startDay, endDay)
        .filter((row) => {
          const bounds = dayBounds(row.day_key, zone);
          return Number(row.start_ms) === bounds.start && Number(row.end_ms) === bounds.end;
        })
        .map((row) => row.day_key),
    );
    const missingDays = days.filter((day) => !builtDays.has(day));
    if (missingDays.length > 0) throw missingRollupDaysError(missingDays);

    const homeFilter = excludeHomes.length > 0 ? `AND home_id NOT IN (${excludeHomes.map(() => "?").join(", ")})` : "";
    const where = `calendar_zone = ? AND day_key >= ? AND day_key <= ? ${homeFilter}`;
    return read(where, [zone, startDay, endDay, ...excludeHomes]);
  });
}

function readRollupHomeCounts(db, where, params, includeTokens = false) {
  const sessions = db
    .prepare(`SELECT home_id, COUNT(DISTINCT session_id) AS session_count
      FROM ${SESSION_TABLE} WHERE ${where} GROUP BY home_id`)
    .all(...params);
  const sessionByHome = new Map(sessions.map((row) => [row.home_id, Number(row.session_count)]));
  return db
    .prepare(`SELECT home_id, SUM(event_count) AS event_count${includeTokens ? ", SUM(total) AS total_tokens" : ""}
      FROM ${TABLE} WHERE ${where} GROUP BY home_id`)
    .all(...params)
    .map((row) => ({
      homeId: row.home_id,
      eventCount: Number(row.event_count),
      sessionCount: sessionByHome.get(row.home_id) || 0,
      ...(includeTokens ? { totalTokens: Number(row.total_tokens) } : {}),
    }));
}

// Rank Lite sources in the existing per-home query, without fetching individual
// home/day rows or their detail columns.
export function queryUsageRollupHomeCounts(db, range) {
  return withRollupRange(db, range, (where, params) => readRollupHomeCounts(db, where, params, range.includeTokens));
}

export function queryUsageRollupsRange(db, range) {
  const { startDay, endDay, includeHomeCounts = false } = range;
  return withRollupRange(db, range, (where, params) => {
    const rows = db.prepare(`SELECT ${ROLLUP_TOTAL_COLUMNS} FROM ${TABLE} WHERE ${where}`).all(...params);
    const { session_count: sessionCount } = db
      .prepare(
        `SELECT COUNT(DISTINCT json_array(home_id,session_id)) AS session_count FROM ${SESSION_TABLE} WHERE ${where}`,
      )
      .get(...params);
    const { home_count: homeCount } = db
      .prepare(`SELECT COUNT(DISTINCT home_id) AS home_count FROM ${TABLE} WHERE ${where} AND event_count > 0`)
      .get(...params);
    const totals = sumRollupRows({ startDay, endDay }, rows, sessionCount, homeCount);
    if (includeHomeCounts) totals.homeCounts = readRollupHomeCounts(db, where, params);
    return totals;
  });
}

function sumRollupRows(period, rows, sessionCount, homeCount) {
  const totals = {
    ...period,
    eventCount: 0,
    sessionCount: Number(sessionCount),
    homeCount: Number(homeCount),
    total: 0,
    input: 0,
    cached: 0,
    output: 0,
    reasoning: 0,
    inputKnownTokens: 0,
    inputUnavailableTokens: 0,
    outputKnownTokens: 0,
    outputUnavailableTokens: 0,
    cachedKnownTokens: 0,
    cachedUnavailableTokens: 0,
    reasoningKnownTokens: 0,
    reasoningUnavailableTokens: 0,
    uncachedInput: 0,
    uncachedInputUnavailableTokens: 0,
    cacheRateInput: 0,
    cacheRateCached: 0,
    unattributedDetailTokens: 0,
    inconsistentTokens: 0,
    reconciliationGap: 0,
    inputKnownCount: 0,
    cachedKnownCount: 0,
    outputKnownCount: 0,
    reasoningKnownCount: 0,
    reconciliationGapCount: 0,
  };
  for (const row of rows) {
    totals.eventCount += Number(row.event_count);
    totals.total += Number(row.total);
    totals.input += Number(row.input);
    totals.cached += Number(row.cached);
    totals.output += Number(row.output);
    totals.reasoning += Number(row.reasoning);
    totals.inputKnownTokens += Number(row.input_known_tokens);
    totals.inputUnavailableTokens += Number(row.input_unavailable_tokens);
    totals.outputKnownTokens += Number(row.output_known_tokens);
    totals.outputUnavailableTokens += Number(row.output_unavailable_tokens);
    totals.cachedKnownTokens += Number(row.cached_known_tokens);
    totals.cachedUnavailableTokens += Number(row.cached_unavailable_tokens);
    totals.reasoningKnownTokens += Number(row.reasoning_known_tokens);
    totals.reasoningUnavailableTokens += Number(row.reasoning_unavailable_tokens);
    totals.uncachedInput += Number(row.uncached_input_tokens);
    totals.uncachedInputUnavailableTokens += Number(row.uncached_input_unavailable_tokens);
    totals.cacheRateInput += Number(row.cache_rate_input_tokens);
    totals.cacheRateCached += Number(row.cache_rate_cached_tokens);
    totals.unattributedDetailTokens += Number(row.unattributed_detail_tokens);
    totals.inconsistentTokens += Number(row.inconsistent_tokens);
    totals.reconciliationGap += Number(row.reconciliation_gap_tokens);
    totals.inputKnownCount += Number(row.input_known_count);
    totals.cachedKnownCount += Number(row.cached_known_count);
    totals.outputKnownCount += Number(row.output_known_count);
    totals.reasoningKnownCount += Number(row.reasoning_known_count);
    totals.reconciliationGapCount += Number(row.reconciliation_gap_count);
  }
  return totals;
}
