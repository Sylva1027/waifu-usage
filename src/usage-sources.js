import { cursorDigest, cannotResume } from "./codex-receipt-index.js";
import { codexReceiptLedger, compactReceiptEvent } from "./codex-receipts.js";
import { createHash } from "node:crypto";
import { opendir, readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createRepositoryResolver } from "./repository-identity.js";
import { createSourceRepositoryResolver } from "./repository-aliases.js";
import { readRolloutLines, plainRolloutPath } from "./codex-rollout.js";
import {
  codexGuardianBookedChild,
  codexGuardianChildSourceEventId,
  codexGuardianParentEvent,
  parseCodexGuardianParent,
  parseCodexGuardianReviewer,
  parseCodexGuardianReviewTurn,
  reconcileCodexGuardianEvidence,
} from "./codex-guardian.js";
import {
  assertCodexJsonlCheckpoint,
  CODEX_JSONL_PROGRESS_ADAPTER,
  CODEX_JSONL_PROGRESS_FORMAT,
  CODEX_RESPONSE_ID_LIMIT,
  isCodexFactRow,
  isJsonlRecord,
  readCodexJsonlProgressRows,
  SourceProgressUnsupportedError,
} from "./usage-jsonl-progress.js";
import { requestInputFacts } from "./usage-event-inputs.js";
import { loadQuotaSourceEvidence } from "./quota-source-evidence.js";
import { quotaSourceResolver } from "./quota-usage-source.js";
import { readCodexQuotaObservations } from "./codex-quota-cache.js";
import { createQuotaSourceTracker } from "../public/quota-usage.js";
import {
  USAGE_DETAIL_MASK,
  USAGE_FIELDS,
  emptyUsage,
  isZeroUsage,
  knownToken,
  validateUsageDetails,
} from "../public/usage-fields.js";
import { streamZcodeDbEvents, parseSqliteUsageDb, zcodeDatabaseFile, zcodeSourceStat } from "./zcode-usage.js";
import { observeAntigravityHome, streamAntigravityHomeEvents } from "./antigravity-usage.js";
import { hermesDatabaseFile, hermesHomeLooksUsable, hermesSourceStat, streamHermesDbEvents } from "./hermes-usage.js";
import { dshSessionFiles, dshHomeLooksUsable, parseDshSessions, streamDshSessionEvents } from "./dsh-usage.js";
import {
  claudeHomeLooksUsable,
  claudeSessionFiles,
  parseClaudeSessions,
  streamClaudeHomeEvents,
  streamClaudeSessionEvents,
} from "./claude-code-usage.js";
import {
  parseWorkbuddySessions,
  streamWorkbuddySessionEvents,
  workbuddyHomeLooksUsable,
  workbuddySessionFiles,
} from "./workbuddy-usage.js";
import {
  opencodeDatabaseFiles,
  opencodeHomeLooksUsable,
  opencodeSourceStat,
  parseOpencodeDb,
  streamOpencodeDbEvents,
} from "./opencode-usage.js";
import { homeSourceKinds } from "../public/timeline-utils.js";
import { COMPARISON_PERIOD_KEYS, summarizePeriodComparison } from "../public/period-comparison.js";
import { addUsage } from "./usage-query.js";
import { addOmpHome, classifyOmpDirectory, discoverOmpHomes, ompScanRoots, ompSessionFiles } from "./omp-source.js";
import { readOmpSnapshot } from "./omp-usage.js";
import { chooseOmpOccurrence, groupOmpOccurrences } from "./omp-usage-identity.js";

export { COMPARISON_PERIOD_KEYS, summarizePeriodComparison };

const SESSION_DIRS = ["sessions", "archived_sessions"];
const PROJECT_USAGE_DIR = ".codex-usage";
const PROJECT_USAGE_FILE = "usage.jsonl";
const PROJECT_LOG_SCHEMA_VERSION = "codex-usage.project-log.v1";
const USAGE_DETAIL_KEYS = ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens"];

export { emptyUsage, USAGE_DETAIL_MASK };

function usageFromRaw(raw = {}) {
  return {
    total: Number(raw.total_tokens || 0),
    input: Number(raw.input_tokens || 0),
    cached: Number(raw.cached_input_tokens || 0),
    output: Number(raw.output_tokens || 0),
    reasoning: Number(raw.reasoning_output_tokens || 0),
  };
}

function readCacheWrite(raw = {}) {
  if (!isJsonlRecord(raw)) return { tokens: 0, known: false };
  const value = raw.cache_write_input_tokens;
  const known =
    Object.hasOwn(raw, "cache_write_input_tokens") &&
    value !== null &&
    value !== "" &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0;
  return { tokens: known ? Number(value) : 0, known };
}

function readServiceTier(row = {}, payload = {}) {
  const values = [
    payload.info?.response?.service_tier,
    payload.response?.service_tier,
    row.response?.service_tier,
    payload.info?.service_tier,
    payload.service_tier,
    row.service_tier,
  ];
  const value = values.find((candidate) => typeof candidate === "string" && candidate.trim());
  return value ? value.trim().toLowerCase() : "unknown";
}

function lastUsageMatchesDelta(last, lastMask, delta, deltaMask) {
  const required = USAGE_DETAIL_MASK.input | USAGE_DETAIL_MASK.output;
  if ((lastMask & required) !== required || (deltaMask & required) !== required) return false;
  /** @type {Array<[keyof import("./usage-types.js").UsageTotals, number]>} */
  const detailFields = [
    ["input", USAGE_DETAIL_MASK.input],
    ["cached", USAGE_DETAIL_MASK.cached],
    ["output", USAGE_DETAIL_MASK.output],
    ["reasoning", USAGE_DETAIL_MASK.reasoning],
  ];
  for (const [field, bit] of detailFields) {
    if (lastMask & bit && (!(deltaMask & bit) || last[field] !== delta[field])) return false;
  }
  return true;
}

function cacheWriteForEvent({ cumulative, previous, last, lastMatches }) {
  if (!cumulative) return last || { tokens: 0, known: false };
  const hasDelta = cumulative.known && previous.known;
  const deltaTokens = hasDelta ? Math.max(0, cumulative.tokens - previous.tokens) : 0;
  if (lastMatches && last?.known) {
    if (hasDelta && deltaTokens !== last.tokens) return { tokens: 0, known: false };
    return last;
  }
  return hasDelta ? { tokens: deltaTokens, known: true } : { tokens: 0, known: false };
}

function contextForEvent(matches, usage, mask) {
  return requestInputFacts(matches && Boolean(mask & USAGE_DETAIL_MASK.input), usage.input);
}

function usageDetailMask(raw = {}, keys = USAGE_DETAIL_KEYS) {
  return keys.reduce((mask, key, index) => {
    const value = raw[key];
    const known =
      Object.hasOwn(raw, key) && value !== null && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
    return known ? mask | (1 << index) : mask;
  }, 0);
}

function projectLogDetailMask(raw = {}) {
  const has = (...keys) =>
    keys.some((key) => {
      const value = raw[key];
      return (
        Object.hasOwn(raw, key) &&
        value !== null &&
        value !== "" &&
        Number.isFinite(Number(value)) &&
        Number(value) >= 0
      );
    });
  return (
    (has("input", "input_tokens") ? USAGE_DETAIL_MASK.input : 0) |
    (has("cached", "cached_input_tokens") ? USAGE_DETAIL_MASK.cached : 0) |
    (has("output", "output_tokens") ? USAGE_DETAIL_MASK.output : 0) |
    (has("reasoning", "reasoning_output_tokens") ? USAGE_DETAIL_MASK.reasoning : 0)
  );
}

/** @param {number} currentMask @param {number} previousMask */
function diffUsage(
  current,
  previous,
  currentMask = USAGE_DETAIL_MASK.complete,
  previousMask = USAGE_DETAIL_MASK.complete,
) {
  const diff = emptyUsage();
  diff.total = Math.max(0, (current.total || 0) - (previous.total || 0));
  let detailMask = 0;
  /** @type {Array<[keyof import("./usage-types.js").UsageTotals, number]>} */
  const detailFields = [
    ["input", USAGE_DETAIL_MASK.input],
    ["cached", USAGE_DETAIL_MASK.cached],
    ["output", USAGE_DETAIL_MASK.output],
    ["reasoning", USAGE_DETAIL_MASK.reasoning],
  ];
  for (const [field, bit] of detailFields) {
    if (currentMask & bit && previousMask & bit) {
      diff[field] = Math.max(0, (current[field] || 0) - (previous[field] || 0));
      detailMask |= bit;
    }
  }
  return { usage: diff, detailMask };
}

function initialRequestUsage(cumulative, cumulativeMask, last, lastMask, diff, hasUsageInFile) {
  if (hasUsageInFile || !last || diff.total <= last.total || !last.total) return null;
  const required = USAGE_DETAIL_MASK.input | USAGE_DETAIL_MASK.output;
  if ((lastMask & required) !== required || (cumulativeMask & required) !== required) return null;
  for (const field of USAGE_FIELDS) {
    if (last[field] > cumulative[field]) return null;
  }
  // A new rollout can inherit a counter from its parent conversation. Only the
  // last request is attributable to this file when the first delta is larger.
  return { usage: last, detailMask: lastMask };
}

function pendingCodexUsage(saved = null) {
  return saved
    ? { usage: { ...saved.usage }, detailMask: saved.detailMask, cacheWrite: { ...saved.cacheWrite } }
    : { usage: emptyUsage(), detailMask: USAGE_DETAIL_MASK.complete, cacheWrite: { tokens: 0, known: true } };
}

function addPendingCodexUsage(pending, usage, mask, cacheWrite) {
  addUsage(pending.usage, usage);
  pending.detailMask &= mask;
  pending.cacheWrite.tokens += cacheWrite.tokens;
  pending.cacheWrite.known &&= cacheWrite.known;
}

function remainingCodexUsage(booked, cumulative, inTurn) {
  const remaining = diffUsage(booked.usage, cumulative.usage, booked.detailMask, cumulative.detailMask);
  const cacheWrite = {
    tokens: Math.max(0, booked.cacheWrite.tokens - cumulative.cacheWrite.tokens),
    known: booked.cacheWrite.known && cumulative.cacheWrite.known,
  };
  const pending = { ...remaining, cacheWrite };
  const pendingInTurn = pendingCodexUsage(inTurn);
  for (const field of USAGE_FIELDS) {
    pendingInTurn.usage[field] = Math.min(pendingInTurn.usage[field], pending.usage[field]);
  }
  pendingInTurn.detailMask &= pending.detailMask;
  pendingInTurn.cacheWrite.tokens = Math.min(inTurn.cacheWrite.tokens, cacheWrite.tokens);
  pendingInTurn.cacheWrite.known &&= cacheWrite.known;
  return { pending, pendingInTurn };
}

function codexCounterState(saved) {
  return {
    previousCumulative: saved?.previousCumulative || emptyUsage(),
    previousCumulativeAt: saved?.previousCumulativeAt ?? null,
    previousCumulativeMask: saved?.previousCumulativeMask ?? USAGE_DETAIL_MASK.complete,
    previousCumulativeCacheWrite: saved?.previousCumulativeCacheWrite || { tokens: 0, known: false },
    pending: pendingCodexUsage(saved?.pending),
    pendingInTurn: pendingCodexUsage(saved?.pendingInTurn),
    turnId: saved?.turnId || "",
    previousCumulativeTurn: saved?.previousCumulativeTurn || "",
    hasUsageInFile: saved?.hasUsageInFile || false,
  };
}

function readCodexTurn(state, payload) {
  if (typeof payload?.turn_id !== "string" || !payload.turn_id || payload.turn_id === state.turnId) return;
  state.turnId = payload.turn_id;
  state.pendingInTurn = pendingCodexUsage();
}

function applyCodexBaseline(state, baseline) {
  if (!baseline) return;
  state.previousCumulative = baseline.usage;
  state.previousCumulativeMask = baseline.detailMask;
  state.previousCumulativeCacheWrite = baseline.cacheWrite;
}

function reconcileCodexTokenUsage(state, row) {
  const { cumulative, cumulativeMask, cumulativeCacheWrite, last, lastMask, lastCacheWrite, serviceTier } =
    readTokenUsage(row.payload, row);
  const timestamp = Date.parse(row.timestamp);
  if (
    cumulative &&
    cumulative.total <= state.previousCumulative.total &&
    state.previousCumulativeAt !== null &&
    timestamp < state.previousCumulativeAt
  ) {
    return {
      increment: emptyUsage(),
      detailMask: 0,
      cacheWrite: { tokens: 0, known: false },
      context: requestInputFacts(false, 0),
      serviceTier,
    };
  }
  let increment = last || emptyUsage();
  let detailMask = lastMask;
  let cacheWrite = lastCacheWrite;
  let requestUsage = last;
  if (cumulative) {
    const previous = state.previousCumulative;
    const reset =
      state.turnId &&
      state.turnId !== state.previousCumulativeTurn &&
      state.hasUsageInFile &&
      cumulative.total < previous.total &&
      last?.total > 0 &&
      USAGE_FIELDS.every((field) => last[field] <= cumulative[field]);
    const pending = reset ? state.pendingInTurn : state.pending;
    let remaining = null;
    if (!reset || !isZeroUsage(pending.usage)) {
      const booked = reset ? pending.usage : { ...previous };
      if (!reset) addUsage(booked, pending.usage);
      const bookedMask = (reset ? USAGE_DETAIL_MASK.complete : state.previousCumulativeMask) & pending.detailMask;
      const bookedCacheWrite = reset
        ? pending.cacheWrite
        : {
            tokens: state.previousCumulativeCacheWrite.tokens + pending.cacheWrite.tokens,
            known: state.previousCumulativeCacheWrite.known && pending.cacheWrite.known,
          };
      const diff = diffUsage(cumulative, booked, cumulativeMask, bookedMask);
      const selected =
        initialRequestUsage(cumulative, cumulativeMask, last, lastMask, diff.usage, state.hasUsageInFile) || diff;
      increment = selected.usage;
      detailMask = selected.detailMask;
      const lastMatches = Boolean(
        last && last.total === increment.total && lastUsageMatchesDelta(last, lastMask, increment, detailMask),
      );
      cacheWrite = cacheWriteForEvent({
        cumulative: cumulativeCacheWrite,
        previous: bookedCacheWrite,
        last: lastCacheWrite,
        lastMatches,
      });
      requestUsage = lastMatches ? last : null;
      if (pending.usage.total > 0 && cumulative.total <= booked.total) increment = emptyUsage();
      // Repeated or partially caught-up snapshots can still omit some last-only usage.
      if ((reset || cumulative.total >= previous.total) && cumulative.total < booked.total) {
        remaining = remainingCodexUsage(
          { usage: booked, detailMask: bookedMask, cacheWrite: bookedCacheWrite },
          { usage: cumulative, detailMask: cumulativeMask, cacheWrite: cumulativeCacheWrite },
          state.pendingInTurn,
        );
      }
    }
    // A duplicate observation at a new turn is not evidence that the counter belongs to that turn.
    if (reset || cumulative.total !== previous.total) state.previousCumulativeTurn = state.turnId;
    state.previousCumulative = cumulative;
    if (Number.isFinite(timestamp)) {
      state.previousCumulativeAt = Math.max(state.previousCumulativeAt ?? timestamp, timestamp);
    }
    state.previousCumulativeMask = cumulativeMask;
    state.previousCumulativeCacheWrite = cumulativeCacheWrite;
    state.pending = remaining?.pending || pendingCodexUsage();
    state.pendingInTurn = remaining?.pendingInTurn || pendingCodexUsage();
  } else if (last && !isZeroUsage(last)) {
    addPendingCodexUsage(state.pending, last, lastMask, lastCacheWrite);
    addPendingCodexUsage(state.pendingInTurn, last, lastMask, lastCacheWrite);
  }

  if (!isZeroUsage(increment)) state.hasUsageInFile = true;
  const context = contextForEvent(
    Boolean(requestUsage),
    requestUsage || increment,
    requestUsage ? lastMask : detailMask,
  );
  return { increment, detailMask, cacheWrite, context, serviceTier };
}

function rememberSessionUsage(baselines, sessionId, usage, detailMask, cacheWriteTokens, cacheWriteKnown) {
  const baseline = baselines.get(sessionId) || {
    usage: emptyUsage(),
    detailMask: USAGE_DETAIL_MASK.complete,
    cacheWrite: { tokens: 0, known: true },
  };
  addUsage(baseline.usage, usage);
  baseline.detailMask &= detailMask & USAGE_DETAIL_MASK.complete;
  baseline.cacheWrite.tokens += cacheWriteTokens || 0;
  baseline.cacheWrite.known &&= Boolean(cacheWriteKnown);
  baselines.set(sessionId, baseline);
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export function sourceId(kind, sourcePath) {
  const normalizedPath = path.resolve(sourcePath).replace(/\\/g, "/");
  const identity = process.platform === "win32" ? normalizedPath.toLowerCase() : normalizedPath;
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 16);
  return `${kind}-${digest}`;
}

export async function importPathIdentity(directory) {
  let resolved = path.resolve(directory);
  try {
    resolved = await realpath(resolved);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function codexHomeLooksUsable(homePath) {
  const checks = await Promise.all([
    exists(path.join(homePath, "sessions")),
    exists(path.join(homePath, "archived_sessions")),
    exists(path.join(homePath, "state_5.sqlite")),
  ]);
  return checks.some(Boolean);
}

function uniquePaths(paths) {
  const seen = new Set();
  const unique = [];
  for (const candidate of paths.filter(Boolean)) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    unique.push(resolved);
  }
  return unique;
}

function optionImportDirs(options = {}) {
  const env = options.env || process.env;
  const configured = [];
  if (Array.isArray(options.importDirs)) {
    configured.push(...options.importDirs);
  } else if (typeof options.importDirs === "string") {
    configured.push(...options.importDirs.split(path.delimiter));
  }
  if (env.CODEX_USAGE_IMPORT_DIRS) {
    configured.push(...env.CODEX_USAGE_IMPORT_DIRS.split(path.delimiter));
  }
  return uniquePaths(configured);
}

const ANTIGRAVITY_SUMMARY = "conversation_summaries.db";
const ANTIGRAVITY_CONVERSATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.db$/i;

export function antigravityAnchor(homePath) {
  return path.join(homePath, ANTIGRAVITY_SUMMARY);
}

export async function antigravitySourceStat(filePath) {
  const { size, mtimeMs, observation } = await observeAntigravityHome(filePath);
  return { size, mtimeMs, sqliteObservation: observation };
}

function hasAntigravitySchema(filePath, tables) {
  let db;
  try {
    db = new DatabaseSync(filePath, { readOnly: true });
    db.exec("PRAGMA trusted_schema=OFF");
    const table = db.prepare("SELECT 1 FROM pragma_table_list WHERE schema='main' AND type='table' AND name=?");
    const column = db.prepare("SELECT 1 FROM pragma_table_info(?, 'main') WHERE name=?");
    return tables.every(([name, ...columns]) => table.get(name) && columns.every((field) => column.get(name, field)));
  } catch (error) {
    if (error.code !== "ERR_SQLITE_ERROR") throw error;
    return false;
  } finally {
    db?.close();
  }
}

async function antigravityImportHome(directory) {
  try {
    const resolved = await realpath(directory);
    const files = await opendir(path.join(resolved, "conversations"));
    let hasConversation = false;
    for await (const entry of files) {
      if (!entry.isFile() || !ANTIGRAVITY_CONVERSATION.test(entry.name)) continue;
      hasConversation = true;
      if (
        hasAntigravitySchema(path.join(files.path, entry.name), [
          ["trajectory_meta", "cascade_id", "trajectory_id", "source"],
          ["gen_metadata", "idx", "data"],
          ["steps", "idx", "step_type", "status", "metadata"],
        ])
      )
        return resolved;
    }
    if (
      !hasConversation &&
      hasAntigravitySchema(antigravityAnchor(resolved), [["conversation_summaries", "conversation_id"]])
    )
      return resolved;
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  return null;
}

function antigravityHome(homePath) {
  return {
    id: sourceId("antigravity", homePath),
    label: `Antigravity ${path.basename(homePath)}`,
    kind: "antigravity",
    path: homePath,
    usageLogPath: antigravityAnchor(homePath),
  };
}

export async function discoverAntigravityHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const configured = options.extraAntigravityHomes || env.CODEX_USAGE_ANTIGRAVITY_HOMES || "";
  const defaults =
    !options.onlyConfiguredSources && env.CODEX_USAGE_ANTIGRAVITY !== "0"
      ? ["antigravity", "antigravity-ide", "antigravity-cli"].map((name) => path.join(homeDir, ".gemini", name))
      : [];
  const homes = new Map();
  for (const candidate of uniquePaths([...defaults, ...configured.split(path.delimiter)])) {
    options.sourceCandidates?.push(candidate);
    const resolved = await antigravityImportHome(candidate);
    if (resolved) homes.set(sourceId("antigravity", resolved), antigravityHome(resolved));
  }
  return [...homes.values()];
}

/**
 * @returns {Promise<{type: string, path: string, id?: string, kind?: string, label?: string,
 * approvedScanRoots?: string[], excludedScanRoots?: string[], agentPath?: string,
 * usageLogPath?: string, dbFile?: string, reason?: string}>}
 */
export async function classifyImportDirectory(importPath, options = {}) {
  const resolved = path.resolve(importPath);
  if (options.ompExplicit) {
    const omp = await classifyOmpDirectory(resolved, options);
    return omp ?? { type: "unsupported", path: resolved, reason: "No Oh My Pi session logs found." };
  }
  if (await hermesHomeLooksUsable(resolved)) {
    return { type: "hermes-home", path: resolved, dbFile: await hermesDatabaseFile(resolved) };
  }
  // ZCode、DSH、OpenCode 与 Claude Code 的判据更具体，必须先于 Codex 判断。
  // codexHomeLooksUsable 只看「有没有 sessions 目录」，而 ~/.dsh/sessions 与 ~/.claude/sessions
  // 恰好同名，若先判 Codex，DSH/Claude home 会被误判成 codex-home。
  const zcodeDbFile = await zcodeDatabaseFile(resolved);
  if (zcodeDbFile) {
    return {
      type: "zcode-home",
      path: resolved,
      dbFile: zcodeDbFile,
    };
  }

  if (await dshHomeLooksUsable(resolved)) {
    return {
      type: "dsh-home",
      path: resolved,
    };
  }

  if (await opencodeHomeLooksUsable(resolved)) {
    return {
      type: "opencode-home",
      path: resolved,
    };
  }

  // WorkBuddy 必须判在 Claude Code **之前**：`~/.workbuddy-ai/projects/<slug>/*.jsonl` 会被
  // `claudeHomeLooksUsable` 的纯结构判据命中，靠内容（session-meta / function_call）才能区分。
  // 但也不能挪到 Codex 之前的最前面：ZCode/DSH/OpenCode 的判据更具体，保持现有相对次序。
  if (await workbuddyHomeLooksUsable(resolved)) {
    return {
      type: "workbuddy-home",
      path: resolved,
    };
  }

  if (await claudeHomeLooksUsable(resolved)) {
    return {
      type: "claude-home",
      path: resolved,
    };
  }

  const antigravity = await antigravityImportHome(resolved);
  if (antigravity) return { type: "antigravity-home", ...antigravityHome(antigravity) };
  const omp = await classifyOmpDirectory(resolved, options);
  if (omp) return omp;
  if (await codexHomeLooksUsable(resolved)) {
    return {
      type: "codex-home",
      path: resolved,
    };
  }

  const directUsageLogPath = path.join(resolved, PROJECT_USAGE_FILE);
  if (path.basename(resolved) === PROJECT_USAGE_DIR && (await exists(directUsageLogPath))) {
    return {
      type: "project-log",
      path: path.dirname(resolved),
      usageLogPath: directUsageLogPath,
    };
  }

  const usageLogPath = path.join(resolved, PROJECT_USAGE_DIR, PROJECT_USAGE_FILE);
  if (await exists(usageLogPath)) {
    return {
      type: "project-log",
      path: resolved,
      usageLogPath,
    };
  }

  return {
    type: "unsupported",
    path: resolved,
    reason: `目录需要是 Codex home、ZCode home、DSH home、OpenCode 数据目录、Claude Code home、WorkBuddy home、Oh My Pi 会话目录，或包含 ${PROJECT_USAGE_DIR}/${PROJECT_USAGE_FILE}`,
  };
}

function jetBrainsRoots({ homeDir, platform, env }) {
  const roots = [path.join(homeDir, "Library", "Caches", "JetBrains")];

  if (platform === "win32") {
    roots.push(
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "JetBrains") : "",
      env.APPDATA ? path.join(env.APPDATA, "JetBrains") : "",
      path.join(homeDir, "AppData", "Local", "JetBrains"),
      path.join(homeDir, "AppData", "Roaming", "JetBrains"),
    );
  }

  return uniquePaths(roots);
}

export async function discoverCodexHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const platform = options.platform || os.platform();
  const envHomes = options.extraHomes || env.CODEX_USAGE_HOMES || "";
  const homes = [];
  const seen = new Set();

  async function addHome(label, homePath, kind = "codex") {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (seen.has(resolved) || !(await codexHomeLooksUsable(resolved))) {
      return;
    }
    seen.add(resolved);
    homes.push({
      id: sourceId(kind, resolved),
      label,
      path: resolved,
      kind,
    });
  }

  if (!options.onlyConfiguredSources) {
    await addHome("Main Codex", path.join(homeDir, ".codex"), "main");
    if (env.CODEX_HOME) await addHome("Codex", env.CODEX_HOME, "main");
  }

  for (const jetbrainsRoot of options.onlyConfiguredSources ? [] : jetBrainsRoots({ homeDir, platform, env })) {
    options.sourceCandidates?.push(path.resolve(jetbrainsRoot));
    if (!(await exists(jetbrainsRoot))) {
      continue;
    }
    let entries;
    try {
      entries = await readdir(jetbrainsRoot, { withFileTypes: true });
    } catch (error) {
      if (!options.discoveryErrors) throw error;
      options.discoveryErrors.push({ path: jetbrainsRoot, code: error.code || "IMPORT_SCAN_FAILED" });
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const productName = entry.name;
      await addHome(`JetBrains ${productName}`, path.join(jetbrainsRoot, productName, "aia", "codex"), "jetbrains");
    }
  }

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`Extra ${path.basename(extraHome)}`, extraHome, "extra");
  }

  return homes;
}

export async function discoverHermesHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const suffix = env.HERMES_DATA_DIR_SUFFIX || "";
  const root =
    platform === "win32"
      ? path.join(env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local"), `hermes${suffix}`)
      : path.join(homeDir, `.hermes${suffix}`);
  const homes = [];
  const seen = new Set();
  const expandHome = (candidate) =>
    candidate
      .replace(/^~(?=$|[\\/])/, homeDir)
      .replace(
        /\$\{([^}]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)|%([^%]+)%/g,
        (match, braced, plain, windows) => env[braced || plain || windows] ?? match,
      );
  const discoveryError = (error, candidate) => {
    const sourcePath = error.path || candidate;
    options.discoveryErrors?.push({ path: sourcePath, code: error.code || "IMPORT_SCAN_FAILED" });
    options.onWarning?.(`无法读取 ${sourcePath}: ${error.message}`);
  };
  async function addHome(candidate) {
    const resolved = path.resolve(expandHome(candidate));
    options.sourceCandidates?.push(resolved);
    try {
      if (!(await hermesHomeLooksUsable(resolved, { onError: (error) => discoveryError(error, resolved) }))) return;
      const identity = await importPathIdentity(resolved);
      if (seen.has(identity)) return;
      const usageLogPath = await hermesDatabaseFile(resolved);
      seen.add(identity);
      homes.push({
        id: sourceId("hermes", resolved),
        label: `Hermes ${path.basename(resolved)}`,
        path: resolved,
        kind: "hermes",
        usageLogPath,
      });
    } catch (error) {
      discoveryError(error, resolved);
    }
  }
  if (!options.onlyConfiguredSources && env.CODEX_USAGE_HERMES !== "0") {
    await addHome(root);
    if (env.HERMES_HOME) await addHome(env.HERMES_HOME);
    for (const profileRoot of new Set([root, env.HERMES_HOME].filter(Boolean))) {
      const directory = path.join(expandHome(profileRoot), "profiles");
      try {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          if (entry.isDirectory() || entry.isSymbolicLink()) await addHome(path.join(directory, entry.name));
        }
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") discoveryError(error, directory);
      }
    }
  }
  for (const candidate of (options.extraHermesHomes || env.CODEX_USAGE_HERMES_HOMES || "")
    .split(path.delimiter)
    .filter(Boolean)) {
    await addHome(candidate);
  }
  return homes;
}

export async function discoverZcodeHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const envHomes = options.extraZcodeHomes || env.CODEX_USAGE_ZCODE_HOMES || "";
  const homes = [];
  const seen = new Set();

  if (env.CODEX_USAGE_ZCODE === "0") {
    return homes;
  }

  async function addHome(label, homePath) {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (seen.has(resolved)) {
      return;
    }
    const dbFile = await zcodeDatabaseFile(resolved);
    if (!dbFile) {
      return;
    }
    seen.add(resolved);
    homes.push({
      id: sourceId("zcode", resolved),
      label,
      path: resolved,
      kind: "zcode",
      usageLogPath: dbFile,
    });
  }

  if (!options.onlyConfiguredSources) await addHome("Main ZCode", path.join(homeDir, ".zcode"));

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`ZCode ${path.basename(extraHome) || extraHome}`, extraHome);
  }

  return homes;
}

export async function discoverDshHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const envHomes = options.extraDshHomes || env.CODEX_USAGE_DSH_HOMES || "";
  const homes = [];
  const seen = new Set();

  if (env.CODEX_USAGE_DSH === "0") {
    return homes;
  }

  async function addHome(label, homePath) {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (seen.has(resolved) || !(await dshHomeLooksUsable(resolved))) {
      return;
    }
    seen.add(resolved);
    // DSH 的用量分散在 sessions/**/session.v*.jsonl.zstd 多个文件里，
    // 不像 ZCode 那样有单一数据库，所以这里不设 usageLogPath。
    homes.push({
      id: sourceId("dsh", resolved),
      label,
      path: resolved,
      kind: "dsh",
    });
  }

  if (!options.onlyConfiguredSources) await addHome("Main DSH", path.join(homeDir, ".dsh"));

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`DSH ${path.basename(extraHome) || extraHome}`, extraHome);
  }

  return homes;
}

function opencodeDataDirs({ homeDir, env }) {
  // OpenCode 数据目录因平台而异（Windows 本机实测为 XDG 风格路径），逐个探测。
  const dirs = [path.join(homeDir, ".local", "share", "opencode")];
  if (env.XDG_DATA_HOME) dirs.push(path.join(env.XDG_DATA_HOME, "opencode"));
  if (env.APPDATA) {
    dirs.push(path.join(env.APPDATA, "opencode"));
  }
  if (env.LOCALAPPDATA) {
    dirs.push(path.join(env.LOCALAPPDATA, "opencode"));
  }
  dirs.push(path.join(homeDir, "Library", "Application Support", "opencode"));
  return uniquePaths(dirs.filter(Boolean));
}

export async function discoverOpencodeHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const envHomes = options.extraOpencodeHomes || env.CODEX_USAGE_OPENCODE_HOMES || "";
  const homes = [];
  const seen = new Set();

  if (env.CODEX_USAGE_OPENCODE === "0") {
    return homes;
  }

  async function addHome(label, homePath) {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (seen.has(resolved) || !(await opencodeHomeLooksUsable(resolved))) {
      return;
    }
    seen.add(resolved);
    // 单个数据目录下可能有多个数据库（opencode.db、opencode-<channel>.db），
    // 用量在消费时按目录展开，所以这里不设 usageLogPath。
    homes.push({
      id: sourceId("opencode", resolved),
      label,
      path: resolved,
      kind: "opencode",
    });
  }

  for (const dataDir of options.onlyConfiguredSources ? [] : opencodeDataDirs({ homeDir, env })) {
    await addHome("Main OpenCode", dataDir);
  }

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`OpenCode ${path.basename(extraHome) || extraHome}`, extraHome);
  }

  return homes;
}

export async function discoverClaudeHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const envHomes = options.extraClaudeHomes || env.CODEX_USAGE_CLAUDE_HOMES || "";
  const homes = [];
  const seen = new Set();

  if (env.CODEX_USAGE_CLAUDE === "0") {
    return homes;
  }

  async function addHome(label, homePath) {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (!(await claudeHomeLooksUsable(resolved))) return;
    const identity = await importPathIdentity(resolved);
    if (seen.has(identity)) return;
    seen.add(identity);
    // 用量分散在 projects/**/*.jsonl（含 subagents），不像 ZCode 那样有单一数据库。
    homes.push({
      id: sourceId("claude", resolved),
      label,
      path: resolved,
      kind: "claude",
    });
  }

  if (!options.onlyConfiguredSources) await addHome("Main Claude Code", path.join(homeDir, ".claude"));
  // CLAUDE_CONFIG_DIR 是 Claude Code 自己的 home 覆盖变量，与默认位置并存时都要发现。
  if (!options.onlyConfiguredSources && env.CLAUDE_CONFIG_DIR) {
    await addHome(
      `Claude Code ${path.basename(env.CLAUDE_CONFIG_DIR) || env.CLAUDE_CONFIG_DIR}`,
      env.CLAUDE_CONFIG_DIR,
    );
  }

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`Claude Code ${path.basename(extraHome) || extraHome}`, extraHome);
  }

  return homes;
}

export async function discoverWorkbuddyHomes(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const envHomes = options.extraWorkbuddyHomes || env.CODEX_USAGE_WORKBUDDY_HOMES || "";
  const homes = [];
  const seen = new Set();

  if (env.CODEX_USAGE_WORKBUDDY === "0") {
    return homes;
  }

  async function addHome(label, homePath) {
    const resolved = path.resolve(homePath);
    options.sourceCandidates?.push(resolved);
    if (seen.has(resolved) || !(await workbuddyHomeLooksUsable(resolved))) {
      return;
    }
    seen.add(resolved);
    // 用量分散在 projects/**/*.jsonl（含按会话分目录的转录），不像 ZCode 那样有单一数据库。
    homes.push({
      id: sourceId("workbuddy", resolved),
      label,
      path: resolved,
      kind: "workbuddy",
    });
  }

  if (!options.onlyConfiguredSources) await addHome("Main WorkBuddy", path.join(homeDir, ".workbuddy-ai"));

  for (const extraHome of envHomes.split(path.delimiter).filter(Boolean)) {
    await addHome(`WorkBuddy ${path.basename(extraHome) || extraHome}`, extraHome);
  }

  return homes;
}

export async function discoverUsageSources(options = {}) {
  const seenClaudePaths = new Set();
  if (Array.isArray(options.confirmedSources)) {
    const sources = [];
    for (const source of options.confirmedSources) {
      if (source.kind === "omp") {
        options.sourceCandidates?.push(...ompScanRoots(source));
        sources.push(source);
        continue;
      }
      options.sourceCandidates?.push(source.path);
      // Keep the persisted identity, including unavailable homes and historical aliases.
      // A known Codex home needs only its own probe, not every other parser's directory walk.
      if (source.kind === "antigravity") {
        sources.push({ ...source, usageLogPath: antigravityAnchor(source.path) });
        continue;
      }
      if (source.kind === "hermes") {
        sources.push({ ...source, usageLogPath: path.join(source.path, "state.db") });
        continue;
      }
      if (source.kind === "zcode") {
        const usageLogPath = await zcodeDatabaseFile(source.path);
        if (usageLogPath) sources.push({ ...source, usageLogPath });
        continue;
      }
      if (source.kind === "project-log") {
        const usageLogPath = path.join(source.path, PROJECT_USAGE_DIR, PROJECT_USAGE_FILE);
        if (await exists(usageLogPath)) sources.push({ ...source, usageLogPath });
        continue;
      }
      const probe = {
        main: codexHomeLooksUsable,
        codex: codexHomeLooksUsable,
        extra: codexHomeLooksUsable,
        jetbrains: codexHomeLooksUsable,
        dsh: dshHomeLooksUsable,
        opencode: opencodeHomeLooksUsable,
        workbuddy: workbuddyHomeLooksUsable,
        claude: claudeHomeLooksUsable,
      }[source.kind];
      if (!probe || !(await probe(source.path))) continue;
      if (source.kind === "claude") {
        const identity = await importPathIdentity(source.path);
        if (seenClaudePaths.has(identity)) continue;
        seenClaudePaths.add(identity);
      }
      sources.push({ ...source });
    }
    return sources;
  }
  const ompHomes = await discoverOmpHomes(options);
  const antigravityHomes = await discoverAntigravityHomes(options);
  const occupied = new Set([...ompHomes, ...antigravityHomes].map(({ path }) => path));
  const sources = [
    ...ompHomes,
    ...antigravityHomes,
    ...(await discoverCodexHomes(options)).filter((home) => !occupied.has(home.path)),
  ];
  const seenPaths = new Set(sources.map((source) => source.path));
  const seenHermesPaths = new Set();
  const seenProjectLogs = new Set();

  for (const home of await discoverHermesHomes(options)) {
    if (seenPaths.has(home.path)) continue;
    seenPaths.add(home.path);
    seenHermesPaths.add(await importPathIdentity(home.path));
    sources.push(home);
  }

  for (const zcodeHome of await discoverZcodeHomes(options)) {
    if (seenPaths.has(zcodeHome.path)) {
      continue;
    }
    seenPaths.add(zcodeHome.path);
    sources.push(zcodeHome);
  }

  for (const dshHome of await discoverDshHomes(options)) {
    if (seenPaths.has(dshHome.path)) {
      continue;
    }
    seenPaths.add(dshHome.path);
    sources.push(dshHome);
  }

  for (const opencodeHome of await discoverOpencodeHomes(options)) {
    if (seenPaths.has(opencodeHome.path)) {
      continue;
    }
    seenPaths.add(opencodeHome.path);
    sources.push(opencodeHome);
  }

  for (const claudeHome of await discoverClaudeHomes(options)) {
    if (seenPaths.has(claudeHome.path)) {
      continue;
    }
    seenPaths.add(claudeHome.path);
    seenClaudePaths.add(await importPathIdentity(claudeHome.path));
    sources.push(claudeHome);
  }

  for (const workbuddyHome of await discoverWorkbuddyHomes(options)) {
    if (seenPaths.has(workbuddyHome.path)) {
      continue;
    }
    seenPaths.add(workbuddyHome.path);
    sources.push(workbuddyHome);
  }

  for (const importDir of optionImportDirs(options)) {
    options.sourceCandidates?.push(path.resolve(importDir));
    let classified;
    try {
      classified = await classifyImportDirectory(importDir, options);
    } catch (error) {
      if (error.code !== "OMP_SOURCE_AMBIGUOUS") throw error;
      options.discoveryErrors?.push({ code: error.code, path: error.path });
      continue;
    }
    if (classified.type === "omp-home") {
      const { type: _type, ...home } = classified;
      addOmpHome(sources, { ...home, imported: true });
      continue;
    }
    if (classified.type === "antigravity-home") {
      const home = antigravityHome(classified.path);
      if (sources.some((source) => source.id === home.id)) continue;
      const earlier = sources.findIndex((source) => source.path === home.path);
      if (earlier >= 0) sources.splice(earlier, 1);
      seenPaths.add(home.path);
      sources.push({ ...home, imported: true });
      continue;
    }
    if (classified.type === "codex-home") {
      if (seenPaths.has(classified.path)) {
        continue;
      }
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("extra", classified.path),
        label: `Imported ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "extra",
        imported: true,
      });
      continue;
    }

    if (classified.type === "hermes-home") {
      if (seenPaths.has(classified.path)) continue;
      const identity = await importPathIdentity(classified.path);
      if (seenHermesPaths.has(identity)) continue;
      seenPaths.add(classified.path);
      seenHermesPaths.add(identity);
      sources.push({
        id: sourceId("hermes", classified.path),
        label: `Hermes ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "hermes",
        usageLogPath: classified.dbFile,
        imported: true,
      });
      continue;
    }

    if (classified.type === "zcode-home") {
      if (seenPaths.has(classified.path)) {
        continue;
      }
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("zcode", classified.path),
        label: `ZCode ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "zcode",
        usageLogPath: classified.dbFile,
        imported: true,
      });
      continue;
    }

    if (classified.type === "dsh-home") {
      if (seenPaths.has(classified.path)) {
        continue;
      }
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("dsh", classified.path),
        label: `DSH ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "dsh",
        imported: true,
      });
      continue;
    }

    if (classified.type === "opencode-home") {
      if (seenPaths.has(classified.path)) {
        continue;
      }
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("opencode", classified.path),
        label: `OpenCode ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "opencode",
        imported: true,
      });
      continue;
    }

    if (classified.type === "claude-home") {
      if (seenPaths.has(classified.path)) continue;
      const identity = await importPathIdentity(classified.path);
      if (seenClaudePaths.has(identity)) continue;
      seenClaudePaths.add(identity);
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("claude", classified.path),
        label: `Claude Code ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "claude",
        imported: true,
      });
      continue;
    }

    if (classified.type === "workbuddy-home") {
      if (seenPaths.has(classified.path)) {
        continue;
      }
      seenPaths.add(classified.path);
      sources.push({
        id: sourceId("workbuddy", classified.path),
        label: `WorkBuddy ${path.basename(classified.path) || classified.path}`,
        path: classified.path,
        kind: "workbuddy",
        imported: true,
      });
      continue;
    }

    if (classified.type !== "project-log") {
      continue;
    }

    if (seenProjectLogs.has(classified.usageLogPath)) {
      continue;
    }
    seenProjectLogs.add(classified.usageLogPath);
    sources.push({
      id: sourceId("project-log", classified.usageLogPath),
      label: `Project ${path.basename(classified.path) || classified.path}`,
      path: classified.path,
      kind: "project-log",
      usageLogPath: classified.usageLogPath,
      imported: true,
    });
  }

  return sources;
}

async function walkJsonlFiles(root) {
  const files = [];
  const directories = [root];
  const read = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name !== ".tmp" && entry.name !== "node_modules") directories.push(path.join(directory, entry.name));
      } else if (entry.isFile() && (entry.name.endsWith(".jsonl") || entry.name.endsWith(".jsonl.zst"))) {
        files.push(path.join(directory, entry.name));
      }
    }
  };
  while (directories.length) {
    await Promise.all(directories.splice(-8).map(read));
  }
  return files;
}

function rolloutCopyText(line) {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/**
 * Compare two rollout representations record by record without materializing either file.
 * Returns "equal" (same records), "left-prefix" (left is a strict prefix of right),
 * "right-prefix" (right is a strict prefix of left), or "diverged".
 */
async function rolloutCopyRelation(leftPath, rightPath) {
  const left = readRolloutLines(leftPath)[Symbol.asyncIterator]();
  const right = readRolloutLines(rightPath)[Symbol.asyncIterator]();
  try {
    while (true) {
      const [fromLeft, fromRight] = await Promise.all([left.next(), right.next()]);
      if (fromLeft.done || fromRight.done) {
        if (fromLeft.done && fromRight.done) return "equal";
        return fromLeft.done ? "left-prefix" : "right-prefix";
      }
      if (rolloutCopyText(fromLeft.value) !== rolloutCopyText(fromRight.value)) return "diverged";
    }
  } catch {
    // An unreadable or truncated copy is not proof that the records are identical.
    return "unreadable";
  } finally {
    await left.return?.(undefined);
    await right.return?.(undefined);
  }
}

function rolloutCopyRank(homePath, filePath) {
  const relative = path.relative(homePath, plainRolloutPath(filePath));
  const normalized = process.platform === "win32" ? relative.toLowerCase() : relative;
  const root = normalized.split(path.sep)[0];
  return [root === "sessions" ? 0 : 1, plainRolloutPath(filePath) === filePath ? 0 : 1, normalized];
}

function compareRolloutCopyRank(left, right) {
  for (let index = 0; index < left.length; index++) {
    if (left[index] === right[index]) continue;
    return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

/**
 * Decide which paths are copies of one Codex rollout. The name only narrows candidates;
 * identity requires the decompressed record streams to be equal, or one to be a prefix
 * of the other (a legal copy/append relationship). Divergent streams are different rollouts.
 */
export async function resolveRolloutCopies(homePath, paths) {
  const ranked = [...new Set(paths)]
    .sort()
    .sort((left, right) => compareRolloutCopyRank(rolloutCopyRank(homePath, left), rolloutCopyRank(homePath, right)));
  const coveredBy = ranked.map(() => []);
  for (let left = 0; left < ranked.length; left += 1) {
    for (let right = left + 1; right < ranked.length; right += 1) {
      const relation = await rolloutCopyRelation(ranked[left], ranked[right]);
      if (relation === "equal" || relation === "right-prefix") coveredBy[right].push(left);
      if (relation === "left-prefix") coveredBy[left].push(right);
    }
  }
  const duplicates = new Map();
  for (const [index, candidates] of coveredBy.entries()) {
    // Keep each divergent stream. Only retire a copy when a retained file directly covers it.
    const keeper = candidates.find((candidate) => coveredBy[candidate].length === 0);
    if (keeper === undefined) continue;
    const key = ranked[keeper];
    const retired = duplicates.get(key) ?? [];
    retired.push(ranked[index]);
    duplicates.set(key, retired);
  }
  return duplicates;
}

/**
 * Discover rollout files, collapsing copies of one rollout that Codex left in both
 * `sessions` and `archived_sessions` (or as a compressed/plain pair in one root).
 */
export async function discoverSessionFiles(homePath) {
  const groups = await Promise.all(SESSION_DIRS.map((dir) => walkJsonlFiles(path.join(homePath, dir))));
  const files = groups.flat().sort();
  const key = (file) => (process.platform === "win32" ? file.toLowerCase() : file);
  const paths = new Set(files.map(key));
  const physical = files.filter((file) => file === plainRolloutPath(file) || !paths.has(key(plainRolloutPath(file))));
  const byName = new Map();
  for (const file of physical) {
    const name = key(path.basename(plainRolloutPath(file)));
    const candidates = byName.get(name) || [];
    candidates.push(file);
    byName.set(name, candidates);
  }
  const duplicates = new Set();
  for (const candidates of byName.values()) {
    if (candidates.length < 2) continue;
    for (const copies of (await resolveRolloutCopies(homePath, candidates)).values()) {
      for (const copy of copies) duplicates.add(copy);
    }
  }
  return physical.filter((file) => !duplicates.has(file));
}

export async function buildUsageFingerprint(options = {}) {
  const homes = options.homes || (await discoverUsageSources(options));
  const hash = createHash("sha256");
  let fileCount = 0;
  const scannedByHome = new Map();
  for (const entry of options.scannedFiles || []) {
    const files = scannedByHome.get(entry.source.id) || [];
    files.push(entry);
    scannedByHome.set(entry.source.id, files);
  }
  const failedHomeIds = new Set((options.failedHomes || []).map((home) => home.id));

  function addFile(filePath, details) {
    try {
      fileCount += 1;
      hash.update(`${filePath}\t${details.size}\t${details.mtimeMs}\n`);
      hash.update(
        `${details.dev ?? ""}\t${details.ino ?? ""}\t${details.birthtimeMs ?? ""}\t${details.ctimeMs ?? ""}\n`,
      );
      if (details.sqliteObservation) hash.update(`${details.sqliteObservation}\n`);
      if (details.contentDigest) hash.update(`${details.contentDigest}\n`);
    } catch (error) {
      hash.update(`${filePath}\t!${error.code || "unreadable"}\n`);
    }
  }

  // Stat independent files concurrently, but hash in discovery order. Keep
  // failures in the stream at the same position as a successful observation.
  async function addFiles(files) {
    for (let start = 0; start < files.length; start += 32) {
      const batch = files.slice(start, start + 32);
      const results = await Promise.allSettled(batch.map((file) => stat(file)));
      for (const [i, result] of results.entries()) {
        if (result.status === "fulfilled") addFile(batch[i], result.value);
        else hash.update(`${batch[i]}\t!${result.reason.code || "unreadable"}\n`);
      }
    }
  }

  for (const home of homes) {
    hash.update(`${home.id}\t${home.label}\t${home.path}\t${home.kind || ""}\t${home.usageLogPath || ""}\n`);
    if (home.kind === "omp") {
      hash.update(JSON.stringify([ompScanRoots(home), home.excludedScanRoots || [], home.agentPath || ""]));
    }
    if (Array.isArray(options.scannedFiles)) {
      for (const entry of scannedByHome.get(home.id) || []) {
        if (entry.info) addFile(entry.filePath, entry.info);
        else await addFiles([entry.filePath]);
      }
      if (failedHomeIds.has(home.id)) hash.update("!scan-failed\n");
      continue;
    }
    if (home.kind === "project-log" && home.usageLogPath) {
      await addFiles([home.usageLogPath]);
      continue;
    }
    if (home.kind === "antigravity") {
      const filePath = antigravityAnchor(home.path);
      try {
        addFile(filePath, await antigravitySourceStat(filePath));
      } catch {
        hash.update("!scan-failed\n");
      }
      continue;
    }
    if (["zcode", "hermes"].includes(home.kind) && home.usageLogPath) {
      try {
        addFile(
          home.usageLogPath,
          await (home.kind === "hermes" ? hermesSourceStat : zcodeSourceStat)(home.usageLogPath),
        );
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
      }
      continue;
    }
    if (home.kind === "dsh") {
      let sessionFiles;
      try {
        sessionFiles = await dshSessionFiles(home.path);
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
        continue;
      }
      await addFiles(sessionFiles);
      continue;
    }
    if (home.kind === "opencode") {
      // 单个数据目录下可能有多个数据库，逐个纳入指纹（含 -wal）。
      let dbFiles;
      try {
        dbFiles = await opencodeDatabaseFiles(home.path);
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
        continue;
      }
      for (const dbFile of dbFiles) {
        try {
          addFile(dbFile, await opencodeSourceStat(dbFile));
        } catch (error) {
          hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
        }
      }
      continue;
    }
    if (home.kind === "claude") {
      let sessionFiles;
      try {
        sessionFiles = await claudeSessionFiles(home.path);
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
        continue;
      }
      await addFiles(sessionFiles);
      continue;
    }
    if (home.kind === "workbuddy") {
      let sessionFiles;
      try {
        sessionFiles = await workbuddySessionFiles(home.path);
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
        continue;
      }
      await addFiles(sessionFiles);
      continue;
    }
    if (home.kind === "omp") {
      try {
        await addFiles(await ompSessionFiles(home));
      } catch (error) {
        hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
      }
      continue;
    }
    let files;
    try {
      files = await discoverSessionFiles(home.path);
    } catch (error) {
      hash.update(`!discover-failed:${error.code || "unreadable"}\n`);
      continue;
    }
    await addFiles(files);
  }
  return {
    fingerprint: hash.digest("hex"),
    fileCount,
    homeCount: homes.length,
    checkedAt: new Date().toISOString(),
  };
}

export function classifyChannel({ originator, source, homeLabel }) {
  const normalize = (value) =>
    String(value || "")
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const normalizedSource = normalize(source);
  const text = `${normalize(originator)} ${normalizedSource} ${normalize(homeLabel)}`;
  if (text.includes("jetbrains")) {
    return "JetBrains PyCharm";
  }
  if (text.includes("codex desktop")) {
    return "Codex Desktop";
  }
  if (normalizedSource === "cli" || text.includes("codex tui") || text.includes("codex cli")) {
    return "CLI";
  }
  if (normalizedSource === "exec" || text.includes("codex exec")) {
    return "Codex Exec";
  }
  if (normalizedSource === "vscode" || /(^|\s)(vscode|vs code)(\s|$)/.test(text) || text.includes("chrome extension")) {
    return "Editor Integration";
  }
  return originator || source || homeLabel || "Unknown";
}

function fallbackSessionId(filePath) {
  const base = path.basename(plainRolloutPath(filePath), ".jsonl");
  return base.replace(/^rollout-/, "") || filePath;
}

function readTokenUsage(payload, row = {}) {
  const info = payload?.info || {};
  const cumulativeRaw = info.total_token_usage;
  const lastRaw = info.last_token_usage;
  const cumulative =
    isJsonlRecord(cumulativeRaw) && knownToken(cumulativeRaw.total_tokens).known ? usageFromRaw(cumulativeRaw) : null;
  const last = isJsonlRecord(lastRaw) && knownToken(lastRaw.total_tokens).known ? usageFromRaw(lastRaw) : null;
  return {
    cumulative,
    cumulativeMask: cumulative ? usageDetailMask(cumulativeRaw) : 0,
    cumulativeCacheWrite: readCacheWrite(cumulativeRaw),
    last,
    lastMask: last ? usageDetailMask(lastRaw) : 0,
    lastCacheWrite: readCacheWrite(lastRaw),
    serviceTier: readServiceTier(row, payload),
  };
}

const RESPONSE_USAGE_KEYS = ["total_tokens", ...USAGE_DETAIL_KEYS, "cache_write_input_tokens"];

function responseUsageVector(raw) {
  if (!isJsonlRecord(raw)) return null;
  const values = RESPONSE_USAGE_KEYS.map((key, index) => (index === 5 ? (raw[key] ?? null) : raw[key]));
  return values.every((value, index) => (index === 5 && value === null) || (Number.isSafeInteger(value) && value >= 0))
    ? values
    : null;
}

// A spawned worker's source object can contain arbitrary upstream metadata.
// The streaming reader only needs its string coercion for classifyChannel.
// Require an originator so that the raw object cannot be the channel fallback.
// Reviewer identity comes from the original header, never this projection.
function codexProgressSource(meta, guardian) {
  const source = meta.source;
  if (
    !isJsonlRecord(source) ||
    guardian.reviewer ||
    typeof meta.originator !== "string" ||
    !meta.originator.trim() ||
    Object.keys(source).length !== 1 ||
    !isJsonlRecord(source.subagent) ||
    Object.keys(source.subagent).length !== 1
  )
    return source;
  const spawn = source.subagent.thread_spawn;
  if (
    !isJsonlRecord(spawn) ||
    !Number.isSafeInteger(spawn.depth) ||
    spawn.depth < 1 ||
    typeof spawn.parent_thread_id !== "string" ||
    !spawn.parent_thread_id.trim() ||
    spawn.parent_thread_id.length > 1024 ||
    spawn.parent_thread_id === meta.id
  )
    return source;
  return String(source);
}

function finishCodexReceipts(ledger, options) {
  return ledger.finish(options.onCodexReconciliation, (reason, previous) => {
    const message = "Codex receipt reconciliation reached its resource limit (" + reason + ")";
    if (options.protectReceipts || (options.resume && previous)) {
      // Roll back the entire file transaction. Booking a later ordinary
      // counter without matching it could duplicate an earlier correction.
      throw Object.assign(new Error(message + ". Previous facts retained, update pending."), {
        code: "CODEX_RECEIPT_CAPACITY",
      });
    }
    options.onWarning?.(message + ". Only ordinary counter usage is available.");
  });
}

function codexResponseModelState(saved = null) {
  return {
    seen: [...(saved?.seen || [])],
    ambiguous: saved?.ambiguous || false,
    candidate: saved?.candidate || null,
    exhausted: saved?.exhausted === true,
  };
}

function readCodexResponseModel(state, payload, threadId, turnId) {
  if (!threadId || !turnId || payload?.thread_id !== threadId || payload.turn_id !== turnId) return;
  const { response_id: id, model } = payload;
  const validId = typeof id === "string" && id.length > 0 && id.length <= 1024;
  const freshId =
    validId && !state.exhausted && state.seen.length < CODEX_RESPONSE_ID_LIMIT && !state.seen.includes(id);
  const single = responseUsageVector(payload.usage);
  const watermark = responseUsageVector(payload.thread_token_usage);
  if (
    state.candidate ||
    state.ambiguous ||
    !freshId ||
    typeof model !== "string" ||
    !model.trim() ||
    model.length > 1024 ||
    !single ||
    single[0] <= 0 ||
    !watermark
  ) {
    state.ambiguous = true;
  } else {
    state.candidate = { id, model, single, watermark };
  }
  if (freshId) state.seen.push(id);
}

function matchCodexResponse(state, row, facts) {
  const { candidate, ambiguous } = state;
  if (!candidate && !ambiguous) return null;
  const { increment, detailMask, cacheWrite } = facts;
  const watermark = responseUsageVector(row.payload?.info?.total_token_usage);
  if (isZeroUsage(increment)) {
    // A quota-only snapshot can be emitted between the response and the count that books it.
    if (!candidate || !watermark || watermark[0] < candidate.watermark[0]) return null;
  }
  state.candidate = null;
  state.ambiguous = false;
  if (!candidate || ambiguous || isZeroUsage(increment) || detailMask !== USAGE_DETAIL_MASK.complete) return null;
  const single = responseUsageVector(row.payload?.info?.last_token_usage);
  const booked = [...USAGE_FIELDS.map((field) => increment[field]), cacheWrite.known ? cacheWrite.tokens : null];
  return watermark &&
    single &&
    candidate.watermark.every((value, index) => value === watermark[index]) &&
    candidate.single.every((value, index) => value === single[index] && value === booked[index])
    ? candidate
    : null;
}

function codexGuardianState(saved = null) {
  return {
    threadId: saved?.threadId || "",
    reviewer: saved?.reviewer || null,
    reviewTurn: saved?.reviewTurn || null,
  };
}

function inheritedCodexHeader(meta, row, filePath, started) {
  const id = row.payload?.id;
  const parent = row.payload?.forked_from_id;
  const next = typeof parent === "string" && parent.length <= 1024 && parent && parent !== id ? parent : "";
  if (!started && id && meta.expectedAncestor === id && meta.id !== id) {
    meta.expectedAncestor = next;
    return true;
  }
  const fileId = fallbackSessionId(filePath);
  meta.expectedAncestor =
    !started && typeof id === "string" && id && (fileId === id || fileId.endsWith("-" + id)) ? next : "";
  return false;
}

function readCodexGuardianMetadata(state, row) {
  const threadId = row.payload?.id;
  state.threadId = typeof threadId === "string" && threadId.length <= 1024 && threadId.trim() ? threadId : "";
  state.reviewer = parseCodexGuardianReviewer(row);
  state.reviewTurn = null;
}

function readCodexGuardianTurnContext(state, turnId, payload) {
  if (state.reviewTurn?.turnId !== turnId) state.reviewTurn = null;
  if (state.reviewTurn) {
    // No previous-turn fallback, including after a progress checkpoint.
    const model = payload?.turn_id === turnId ? payload.model : null;
    state.reviewTurn.contextModel = typeof model === "string" && model.trim() && model.length <= 1024 ? model : "";
  }
}

async function emitCodexGuardianParent(row, guardian, home, meta, quotaSource, resolveRepository, onGuardian) {
  const homeId = home.homeId || home.id;
  const parent = parseCodexGuardianParent(row, homeId, guardian.threadId);
  if (!parent) return false;
  const homeLabel = home.homeLabel || home.label;
  const repository = await resolveRepository(meta.cwd);
  await onGuardian(parent, {
    ...codexGuardianParentEvent(parent, {
      homeLabel,
      channel: classifyChannel({ originator: meta.originator, source: meta.source, homeLabel }),
      sourceKind: home.kind,
      project: meta.cwd,
      repositoryKey: repository.key,
      repositoryPath: repository.path,
      repositoryKind: repository.kind,
    }),
    quotaSource: guardianParentQuotaSource(quotaSource),
  });
  return true;
}

function guardianParentQuotaSource(source) {
  return ["api", "external"].includes(source) ? source : "unknown";
}

function guardianChildForOrdinaryEvent(guardian, turnId, candidate, event) {
  if (!guardian.reviewer || !guardian.reviewTurn || !candidate) return null;
  const response = { id: candidate.id, model: candidate.model, threadId: guardian.threadId, turnId };
  const factId = codexGuardianChildSourceEventId(event.homeId, response);
  return codexGuardianBookedChild(guardian.reviewer, guardian.reviewTurn, response, event, factId);
}

function invalidRateLimitWarning(sourcePath, lineNumber, role, reason) {
  return `无法索引 Codex 限额观察值 ${sourcePath}:${lineNumber} (${role})：${reason}`;
}

/** @param {any} row @param {{ sourcePath?: string, lineNumber?: number, onWarning?: (warning: string) => void }} [options] */
export function parseRateLimitObservations(row, { sourcePath = "", lineNumber = 0, onWarning } = {}) {
  if (row?.type !== "event_msg" || row?.payload?.type !== "token_count" || !Object.hasOwn(row.payload, "rate_limits")) {
    return [];
  }
  const rateLimits = row.payload.rate_limits;
  if (rateLimits === null || rateLimits === undefined) return [];
  if (typeof rateLimits !== "object" || Array.isArray(rateLimits)) {
    onWarning?.(invalidRateLimitWarning(sourcePath, lineNumber, "primary/secondary", "rate_limits 格式无效"));
    return [];
  }
  const observedAtMs = Date.parse(row.timestamp || "");
  const observations = [];
  for (const role of ["primary", "secondary"]) {
    if (!Object.hasOwn(rateLimits, role) || rateLimits[role] === null || rateLimits[role] === undefined) continue;
    const raw = rateLimits[role];
    let reason = "";
    const rootLimitId = typeof rateLimits.limit_id === "string" ? rateLimits.limit_id.trim() : "";
    const windowLimitId = typeof raw?.limit_id === "string" ? raw.limit_id.trim() : "";
    const limitId = rootLimitId || windowLimitId;
    const windowMinutes =
      raw?.window_minutes === "" || raw?.window_minutes === null ? NaN : Number(raw?.window_minutes);
    const resetSeconds = raw?.resets_at === "" || raw?.resets_at === null ? NaN : Number(raw?.resets_at);
    const resetsAtMs = resetSeconds * 1000;
    const hasPercent =
      raw && Object.hasOwn(raw, "used_percent") && raw.used_percent !== null && raw.used_percent !== "";
    const usedPercent = hasPercent ? Number(raw.used_percent) : null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) reason = "窗口数据格式无效";
    else if (!Number.isFinite(observedAtMs)) reason = "观察时间无效";
    else if (rootLimitId && windowLimitId && rootLimitId !== windowLimitId) reason = "顶层与窗口 limit_id 冲突";
    else if (!limitId) reason = "limit_id 为空";
    else if (!Number.isFinite(windowMinutes) || windowMinutes <= 0) reason = "window_minutes 必须是正数";
    else if (
      !Number.isFinite(resetSeconds) ||
      resetSeconds <= 0 ||
      !Number.isFinite(resetsAtMs) ||
      Number.isNaN(new Date(resetsAtMs).getTime())
    )
      reason = "resets_at 无效";
    else if (hasPercent && (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100))
      reason = "used_percent 必须在 0 到 100 之间";
    if (reason) {
      onWarning?.(invalidRateLimitWarning(sourcePath, lineNumber, role, reason));
      continue;
    }
    observations.push({
      sourcePath,
      lineNumber,
      role,
      observedAtMs,
      limitId,
      limitName:
        typeof rateLimits.limit_name === "string"
          ? rateLimits.limit_name
          : typeof raw.limit_name === "string"
            ? raw.limit_name
            : null,
      planType:
        typeof rateLimits.plan_type === "string"
          ? rateLimits.plan_type
          : typeof raw.plan_type === "string"
            ? raw.plan_type
            : null,
      windowMinutes,
      resetsAtMs,
      usedPercent,
    });
  }
  return observations;
}

export async function parseSessionFile(filePath, home, options = {}) {
  const resolveRepository = options.repositoryResolver || createRepositoryResolver();
  const threadNames = options.threadNames || new Map();
  const meta = {
    id: fallbackSessionId(filePath),
    source: "",
    originator: "",
    cwd: "",
    cliVersion: "",
    modelProvider: "",
  };
  let model = "";
  let firstAt = "";
  let lastAt = "";
  const ledger = codexReceiptLedger(fallbackSessionId(filePath));
  const counter = codexCounterState(null);
  let responseModel = codexResponseModelState();
  const guardian = codexGuardianState();
  let hasGuardianParent = false;
  let baselineLoaded = false;
  const finalUsage = emptyUsage();
  let tokenEventCount = 0;
  const events = [];
  const rateLimitObservations = [];

  // Stream JSONL rows so full-detail reports do not read large session files at once.
  const quotaSourceForRow = createQuotaSourceTracker();
  const rows =
    options.decodedRows ??
    readJsonlRows(filePath, {
      withLineNumbers: true,
      projectCodexHistory: true,
      onMalformedLine: () => ledger.reject("malformed"),
    });
  for await (const { row, lineNumber } of rows) {
    if (row.timestamp) {
      firstAt ||= row.timestamp;
      lastAt = row.timestamp;
    }
    if (!isCodexFactRow(row)) continue;
    if (row.type === "session_meta" && inheritedCodexHeader(meta, row, filePath, baselineLoaded)) continue;
    ledger.observe(row);
    const { quotaSource, quotaSourceUntil } = quotaSourceForRow(row);

    if (row.type === "session_meta") {
      readCodexGuardianMetadata(guardian, row);
      if (row.payload?.id && row.payload.id !== meta.id) responseModel = codexResponseModelState();
      meta.id = row.payload?.id || meta.id;
      meta.source = row.payload?.source || meta.source;
      meta.originator = row.payload?.originator || meta.originator;
      meta.cwd = row.payload?.cwd || meta.cwd;
      meta.cliVersion = row.payload?.cli_version || meta.cliVersion;
      meta.modelProvider = row.payload?.model_provider || meta.modelProvider;
      continue;
    }

    if (row.type === "turn_context") {
      const previousTurn = counter.turnId;
      model = row.payload?.model || model;
      readCodexTurn(counter, row.payload);
      readCodexGuardianTurnContext(guardian, counter.turnId, row.payload);
      if (counter.turnId !== previousTurn) responseModel = codexResponseModelState();
      continue;
    }

    if (row.type === "event_msg" && row.payload?.type === "task_started") {
      if (guardian.reviewer) guardian.reviewTurn = parseCodexGuardianReviewTurn(row);
      continue;
    }

    if (row.type === "event_msg" && row.payload?.type === "raw_response_completed") {
      if (options.onGuardian) {
        hasGuardianParent =
          (await emitCodexGuardianParent(
            row,
            guardian,
            home,
            meta,
            quotaSource,
            resolveRepository,
            options.onGuardian,
          )) || hasGuardianParent;
      }
      continue;
    }

    if (row.type === "token_usage_record") {
      const turn = guardian.reviewer && guardian.reviewTurn;
      const payload = row.payload;
      // For a reviewer only, the same turn's context may supply an absent
      // model. The usual response ID, watermark, booking, and parent checks
      // still apply. Never replace an explicitly conflicting model.
      const candidate =
        turn?.contextModel && turn.turnId === payload?.turn_id && payload.model == null
          ? { ...payload, model: turn.contextModel }
          : payload;
      readCodexResponseModel(responseModel, candidate, meta.id, counter.turnId);
      continue;
    }

    if (row.type !== "event_msg" || row.payload?.type !== "token_count") {
      continue;
    }

    if (["plan", "credits"].includes(quotaSource))
      await options.onQuotaSource?.({
        homeId: home.homeId || home.id,
        sessionId: meta.id,
        timestampMs: Date.parse(row.timestamp),
        quotaSource,
        quotaSourceUntil,
      });
    const observations = parseRateLimitObservations(row, {
      sourcePath: filePath,
      lineNumber,
      onWarning: options.onWarning,
    });
    rateLimitObservations.push(...observations);
    for (const observation of observations) {
      await options.onRateLimit?.(observation);
    }

    if (!baselineLoaded && options.previousCumulativeForSession) {
      applyCodexBaseline(counter, await options.previousCumulativeForSession(meta.id, row.timestamp || lastAt));
      baselineLoaded = true;
    }
    const facts = reconcileCodexTokenUsage(counter, row);
    ledger.post(row, facts);
    const { increment, detailMask, cacheWrite, context, serviceTier } = facts;
    const response = matchCodexResponse(responseModel, row, facts);
    const eventModel = response?.model || model;
    addUsage(finalUsage, increment);

    if (isZeroUsage(increment)) {
      continue;
    }

    const timestamp = row.timestamp || lastAt || firstAt;
    if (!Number.isFinite(Date.parse(timestamp))) {
      continue;
    }

    tokenEventCount += 1;
    const channel = classifyChannel({
      originator: meta.originator,
      source: meta.source,
      homeLabel: home.homeLabel || home.label,
    });
    const repository = await resolveRepository(meta.cwd);
    const detailValidation = validateUsageDetails(increment, detailMask);
    const event = {
      id: `${meta.id}:${tokenEventCount}`,
      sessionId: meta.id,
      timestamp,
      homeId: home.homeId || home.id,
      homeLabel: home.homeLabel || home.label,
      homePath: home.homePath || home.path,
      channel,
      sourceKind: home.kind,
      source: meta.source,
      originator: meta.originator,
      cwd: meta.cwd,
      repositoryKey: repository.key,
      repositoryPath: repository.path,
      repositoryKind: repository.kind,
      conversationName: threadNames.get(meta.id) || "",
      model: eventModel,
      total: increment,
      quotaSource,
      quotaSourceUntil,
      detailMask: detailValidation.detailMask,
      reconciliationGap: detailValidation.reconciliationGap,
      cacheWriteTokens: cacheWrite.tokens,
      cacheWriteKnown: cacheWrite.known,
      requestInputTokens: context.requestInputTokens,
      contextLevel: context.contextLevel,
      serviceTier,
      priceVersion: "",
    };
    const child =
      guardian.reviewer && response
        ? guardianChildForOrdinaryEvent(guardian, counter.turnId, response, {
            ...event,
            timestampMs: Date.parse(timestamp),
            usage: increment,
          })
        : null;
    events.push(child ? { ...event, guardianAuxiliary: true } : event);
    if (child) await options.onGuardian?.(child);
  }

  for (const receipt of finishCodexReceipts(ledger, options)) {
    const channel = classifyChannel({
      originator: meta.originator,
      source: meta.source,
      homeLabel: home.homeLabel || home.label,
    });
    const { timestampMs, usage, project, ...extra } = compactReceiptEvent(
      receipt,
      home,
      meta,
      channel,
      await resolveRepository(meta.cwd),
    );
    events.push({
      ...extra,
      timestamp: new Date(timestampMs).toISOString(),
      total: usage,
      id: extra.sourceEventId,
      cwd: project,
      source: meta.source,
      originator: meta.originator,
      homePath: home.homePath || home.path,
      conversationName: threadNames.get(meta.id) || "",
    });
    addUsage(finalUsage, usage);
  }
  if (ledger.hasMarker()) events.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  if (!events.length && !rateLimitObservations.length && !hasGuardianParent) {
    return null;
  }

  const channel = classifyChannel({
    originator: meta.originator,
    source: meta.source,
    homeLabel: home.homeLabel || home.label,
  });

  return {
    session:
      events.length || hasGuardianParent
        ? {
            id: meta.id,
            filePath,
            firstAt,
            lastAt,
            homeId: home.homeId || home.id,
            homeLabel: home.homeLabel || home.label,
            homePath: home.homePath || home.path,
            channel,
            source: meta.source,
            originator: meta.originator,
            cwd: meta.cwd,
            conversationName: threadNames.get(meta.id) || "",
            model,
            cliVersion: meta.cliVersion,
            modelProvider: meta.modelProvider,
            eventCount: events.length,
            total: finalUsage,
          }
        : null,
    events,
    rateLimitObservations,
  };
}

/**
 * @param {string} filePath
 * @param {{ withLineNumbers?: boolean, onMalformedLine?: (lineNumber: number) => void, projectCodexHistory?: boolean }} [options]
 */
async function* readJsonlRows(
  filePath,
  { withLineNumbers = false, onMalformedLine, projectCodexHistory = false } = {},
) {
  let lineNumber = 0;
  let unterminated = false;
  for await (const line of readRolloutLines(filePath, {
    projectCodexHistory,
    onUnterminated: () => {
      unterminated = true;
    },
  })) {
    lineNumber += 1;
    if (!line.trim()) {
      continue;
    }
    try {
      const row = JSON.parse(line);
      if (isJsonlRecord(row)) yield withLineNumbers ? { row, lineNumber } : row;
    } catch {
      if (filePath.endsWith(".jsonl.zst")) throw new Error(`Invalid compressed rollout JSON at line ${lineNumber}`);
      // Other JSONL readers keep their existing silent-skip behavior.
      // On a growing Codex source a fragment can end in the middle of a
      // UTF-8 sequence. Re-evaluate it when the writer finishes the line.
      if (!projectCodexHistory || !unterminated) onMalformedLine?.(lineNumber);
    }
  }
}

export async function readSessionThreadNames(homePath) {
  const threadNames = new Map();
  const indexPath = path.join(homePath, "session_index.jsonl");
  if (!(await exists(indexPath))) {
    return threadNames;
  }
  try {
    for await (const row of readJsonlRows(indexPath)) {
      const id = String(row.id || "").trim();
      const name = String(row.thread_name || "").trim();
      if (id && name) {
        threadNames.set(id, name);
      }
    }
  } catch {
    // Thread names are optional metadata; usage aggregation must still work if the index is unreadable.
  }
  return threadNames;
}

function usageFromProjectLog(raw = {}) {
  const usage = raw || {};
  const input = Number(usage.input ?? usage.input_tokens ?? 0);
  const cached = Number(usage.cached ?? usage.cached_input_tokens ?? 0);
  const output = Number(usage.output ?? usage.output_tokens ?? 0);
  const reasoning = Number(usage.reasoning ?? usage.reasoning_output_tokens ?? 0);
  const total = Number(usage.total ?? usage.total_tokens ?? input + output);
  return { total, input, cached, output, reasoning };
}

function projectLogTimestamp(row) {
  return row.timestamp || row.created_at || row.createdAt || "";
}

function projectLogSource(row) {
  return row.source || "project-log";
}

function projectLogChannel(row) {
  if (row.channel) {
    return row.channel;
  }
  return projectLogSource(row) === "codex-oauth" ? "Codex OAuth" : "Project Log";
}

function projectLogRawUsage(row) {
  return row.usage || row.token_usage || row.total_token_usage || {};
}

function projectLogSessionId(row, source, rowNumber) {
  return row.session_id || row.sessionId || row.request_id || row.requestId || `${source.id}:${rowNumber}`;
}

function isSupportedProjectLogRow(row) {
  return !row.schema_version || row.schema_version === PROJECT_LOG_SCHEMA_VERSION;
}

async function parseProjectUsageLogFile(filePath, source, options = {}) {
  const resolveRepository = options.repositoryResolver || createRepositoryResolver();
  const sessions = new Map();
  const events = [];
  let rowNumber = 0;

  for await (const row of readJsonlRows(filePath)) {
    rowNumber += 1;
    if (!isSupportedProjectLogRow(row)) {
      continue;
    }
    const timestamp = projectLogTimestamp(row);
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time)) {
      continue;
    }
    const rawUsage = projectLogRawUsage(row);
    const usage = usageFromProjectLog(rawUsage);
    const cacheWrite = readCacheWrite(rawUsage);
    const detailMask = projectLogDetailMask(rawUsage);
    const requestLinked = Boolean(row.request_id || row.requestId || row.response_id || row.responseId);
    const context = contextForEvent(requestLinked, usage, detailMask);
    if (isZeroUsage(usage)) {
      continue;
    }

    const sessionId = projectLogSessionId(row, source, rowNumber);
    const sourceName = projectLogSource(row);
    const channel = projectLogChannel(row);
    const cwd = row.cwd || row.project_root || row.projectRoot || source.path;
    const repository = await resolveRepository(cwd);
    const model = row.model || "Unknown model";
    const detailValidation = validateUsageDetails(usage, detailMask);
    const event = {
      id: row.event_id || row.eventId || row.request_id || row.requestId || `${sessionId}:${events.length + 1}`,
      sessionId,
      timestamp,
      homeId: source.id,
      homeLabel: source.label,
      homePath: source.path,
      channel,
      source: sourceName,
      originator: "",
      cwd,
      repositoryKey: repository.key,
      repositoryPath: repository.path,
      repositoryKind: repository.kind,
      model,
      total: usage,
      detailMask: detailValidation.detailMask,
      reconciliationGap: detailValidation.reconciliationGap,
      cacheWriteTokens: cacheWrite.tokens,
      cacheWriteKnown: cacheWrite.known,
      requestInputTokens: context.requestInputTokens,
      contextLevel: context.contextLevel,
      serviceTier: readServiceTier(row, rawUsage),
      priceVersion: "",
    };
    events.push(event);

    const session = sessions.get(sessionId) || {
      id: sessionId,
      filePath,
      firstAt: timestamp,
      lastAt: timestamp,
      homeId: source.id,
      homeLabel: source.label,
      homePath: source.path,
      channel,
      source: sourceName,
      originator: "",
      cwd,
      model,
      cliVersion: "",
      modelProvider: "",
      eventCount: 0,
      total: emptyUsage(),
    };
    if (time < Date.parse(session.firstAt)) {
      session.firstAt = timestamp;
    }
    if (time > Date.parse(session.lastAt)) {
      session.lastAt = timestamp;
    }
    session.eventCount += 1;
    session.model = model;
    addUsage(session.total, usage);
    sessions.set(sessionId, session);
  }

  return {
    sessions: [...sessions.values()],
    events,
  };
}

function createStringInterner() {
  const values = [];
  const ids = new Map();
  return {
    values,
    intern(value) {
      const text = value || "";
      const existing = ids.get(text);
      if (existing !== undefined) {
        return existing;
      }
      const id = values.length;
      ids.set(text, id);
      values.push(text);
      return id;
    },
  };
}

async function streamSessionUsageFileEvents(filePath, home, onEvent, options = {}) {
  const resolveRepository = options.repositoryResolver || createRepositoryResolver();
  const compressed = filePath.endsWith(".jsonl.zst");
  const hasResume = Object.hasOwn(options, "resume");
  if (compressed && (hasResume || options.endOffset !== undefined)) {
    throw new SourceProgressUnsupportedError("Compressed Codex JSONL sources do not support byte progress.");
  }
  const resume = hasResume ? assertCodexJsonlCheckpoint(options.resume) : null;
  if (
    options.endOffset !== undefined &&
    (!Number.isSafeInteger(options.endOffset) || options.endOffset < (resume?.offset || 0))
  ) {
    throw new SourceProgressUnsupportedError("Codex JSONL progress endOffset is invalid.");
  }

  const saved = resume?.state;
  const meta = {
    id: saved?.meta.id || fallbackSessionId(filePath),
    source: saved?.meta.source || "",
    originator: saved?.meta.originator || "",
    cwd: saved?.meta.cwd || "",
    expectedAncestor: saved?.meta.expectedAncestor || "",
  };
  let model = saved?.model || "";
  let firstAt = saved?.firstAt || "";
  let lastAt = saved?.lastAt || "";
  if (resume && (!saved.receipts || resume.receiptDigest !== cursorDigest(resume))) cannotResume();
  const ledger = codexReceiptLedger(fallbackSessionId(filePath), saved?.receipts, options.receiptCache);
  const counter = codexCounterState(saved);
  let responseModel = codexResponseModelState(saved?.responseModel);
  const guardian = codexGuardianState(saved?.guardian);
  let baselineLoaded = saved?.baselineLoaded || false;
  let checkpointOffset = resume?.offset || 0;
  let checkpointLineNumber = resume?.lineNumber || 0;
  // Only the store can certify bytes through a final complete JSON object
  // without LF. Its next append must prove an immediate LF/CRLF boundary.
  let consumedUnterminatedRow = saved?.awaitingNewline === true;
  if (consumedUnterminatedRow && (!options.allowPendingNewline || !checkpointLineNumber)) cannotResume();

  const quotaSourceForRow = createQuotaSourceTracker(saved?.quota);
  const useProgressReader = !compressed && (hasResume || options.endOffset !== undefined || options.onProgress);
  const rows = useProgressReader
    ? readCodexJsonlProgressRows(filePath, {
        offset: resume?.offset || 0,
        lineNumber: checkpointLineNumber - (consumedUnterminatedRow ? 1 : 0),
        endOffset: options.endOffset,
        onSourceBytes: options.onSourceBytes,
      })
    : (options.decodedRows ??
      readJsonlRows(filePath, {
        withLineNumbers: true,
        projectCodexHistory: true,
        onMalformedLine: () => ledger.reject("malformed"),
      }));

  for await (const entry of /** @type {AsyncIterable<{ row: any, lineNumber: number, parsed?: boolean, unreadable?: boolean, complete?: boolean, separator?: boolean, offset?: number }>} */ (
    rows
  )) {
    const { row, lineNumber } = entry;
    if (useProgressReader) {
      if (consumedUnterminatedRow && (!entry.complete || !entry.separator)) cannotResume();
      if (entry.complete) {
        consumedUnterminatedRow = false;
        checkpointOffset = entry.offset;
        checkpointLineNumber = lineNumber;
      } else if (entry.parsed) {
        consumedUnterminatedRow = true;
        checkpointOffset = entry.offset;
        checkpointLineNumber = lineNumber;
      }
    }
    if (entry.parsed === false) {
      // An incomplete byte fragment is outside checkpointOffset. It will
      // be read again. A bad complete frame invalidates the proof.
      if (entry.unreadable && entry.complete !== false) ledger.reject("malformed");
      continue;
    }
    if (row.timestamp) {
      firstAt ||= row.timestamp;
      lastAt = row.timestamp;
    }
    if (!isCodexFactRow(row)) continue;
    if (row.type === "session_meta") {
      const inherited = inheritedCodexHeader(meta, row, filePath, baselineLoaded);
      options.onRelocationHeader?.(row.payload?.id, inherited);
      if (inherited) continue;
    }
    ledger.observe(row);
    const { quotaSource, quotaSourceUntil } = quotaSourceForRow(row);

    if (row.type === "session_meta") {
      readCodexGuardianMetadata(guardian, row);
      if (row.payload?.id && row.payload.id !== meta.id) responseModel = codexResponseModelState();
      meta.id = row.payload?.id || meta.id;
      meta.source = row.payload?.source || meta.source;
      meta.originator = row.payload?.originator || meta.originator;
      meta.cwd = row.payload?.cwd || meta.cwd;
      continue;
    }

    if (row.type === "turn_context") {
      const previousTurn = counter.turnId;
      model = row.payload?.model || model;
      readCodexTurn(counter, row.payload);
      readCodexGuardianTurnContext(guardian, counter.turnId, row.payload);
      if (counter.turnId !== previousTurn) responseModel = codexResponseModelState();
      continue;
    }

    if (row.type === "event_msg" && row.payload?.type === "task_started") {
      if (guardian.reviewer) guardian.reviewTurn = parseCodexGuardianReviewTurn(row);
      continue;
    }

    if (row.type === "event_msg" && row.payload?.type === "raw_response_completed") {
      if (options.onGuardian) {
        await emitCodexGuardianParent(row, guardian, home, meta, quotaSource, resolveRepository, options.onGuardian);
      }
      continue;
    }

    if (row.type === "token_usage_record") {
      const turn = guardian.reviewer && guardian.reviewTurn;
      const payload = row.payload;
      // For a reviewer only, the same turn's context may supply an absent
      // model. The usual response ID, watermark, booking, and parent checks
      // still apply. Never replace an explicitly conflicting model.
      const candidate =
        turn?.contextModel && turn.turnId === payload?.turn_id && payload.model == null
          ? { ...payload, model: turn.contextModel }
          : payload;
      readCodexResponseModel(responseModel, candidate, meta.id, counter.turnId);
      continue;
    }

    if (row.type !== "event_msg" || row.payload?.type !== "token_count") {
      continue;
    }

    if (["plan", "credits"].includes(quotaSource))
      await options.onQuotaSource?.({
        homeId: home.homeId || home.id,
        sessionId: meta.id,
        timestampMs: Date.parse(row.timestamp),
        quotaSource,
        quotaSourceUntil,
      });
    for (const observation of parseRateLimitObservations(row, {
      sourcePath: filePath,
      lineNumber,
      onWarning: options.onWarning,
    })) {
      await options.onRateLimit?.(observation);
    }

    if (!baselineLoaded && options.previousCumulativeForSession) {
      applyCodexBaseline(counter, await options.previousCumulativeForSession(meta.id, row.timestamp || lastAt));
      baselineLoaded = true;
    }
    const facts = reconcileCodexTokenUsage(counter, row);
    ledger.post(row, facts);
    const { increment, detailMask, cacheWrite, context, serviceTier } = facts;
    const response = matchCodexResponse(responseModel, row, facts);
    const eventModel = response?.model || model;

    if (isZeroUsage(increment)) {
      continue;
    }

    const channel = classifyChannel({
      originator: meta.originator,
      source: meta.source,
      homeLabel: home.homeLabel || home.label,
    });
    const timestamp = row.timestamp || lastAt || firstAt;
    const timestampMs = Date.parse(timestamp);
    if (!Number.isFinite(timestampMs)) {
      continue;
    }
    const repository = await resolveRepository(meta.cwd);
    const detailValidation = validateUsageDetails(increment, detailMask);
    const event = {
      timestampMs,
      sessionId: meta.id,
      homeId: home.homeId || home.id,
      homeLabel: home.homeLabel || home.label,
      channel,
      sourceKind: home.kind,
      project: meta.cwd,
      repositoryKey: repository.key,
      repositoryPath: repository.path,
      repositoryKind: repository.kind,
      model: eventModel,
      usage: increment,
      quotaSource,
      quotaSourceUntil,
      detailMask: detailValidation.detailMask,
      reconciliationGap: detailValidation.reconciliationGap,
      cacheWriteTokens: cacheWrite.tokens,
      cacheWriteKnown: cacheWrite.known,
      requestInputTokens: context.requestInputTokens,
      contextLevel: context.contextLevel,
      serviceTier,
      priceVersion: "",
    };
    const child = guardianChildForOrdinaryEvent(guardian, counter.turnId, response, event);
    const accepted = await onEvent(child ? { ...event, guardianAuxiliary: true, sourceEventId: child.factId } : event);
    if (child && accepted !== false) await options.onGuardian?.(child);
  }

  for (const receipt of finishCodexReceipts(ledger, options)) {
    const channel = classifyChannel({
      originator: meta.originator,
      source: meta.source,
      homeLabel: home.homeLabel || home.label,
    });
    await onEvent(compactReceiptEvent(receipt, home, meta, channel, await resolveRepository(meta.cwd)));
  }

  if (compressed) {
    await options.onProgress?.(null);
    return;
  }
  if (typeof options.onProgress === "function") {
    let checkpoint = null;
    if (!consumedUnterminatedRow || (options.allowPendingNewline && ledger.verifiedThread())) {
      const candidate = {
        format: CODEX_JSONL_PROGRESS_FORMAT,
        adapter: CODEX_JSONL_PROGRESS_ADAPTER,
        offset: checkpointOffset,
        lineNumber: checkpointLineNumber,
        state: {
          meta: { ...meta, source: codexProgressSource(meta, guardian) },
          model,
          // A saturated model matcher cannot accept fresh IDs until the turn
          // changes. The candidate already waiting for a count still matters.
          responseModel:
            responseModel.seen.length < CODEX_RESPONSE_ID_LIMIT
              ? responseModel
              : {
                  ...responseModel,
                  exhausted: true,
                  seen: responseModel.candidate ? [responseModel.candidate.id] : [],
                },
          guardian,
          ...counter,
          baselineLoaded,
          firstAt,
          lastAt,
          quota: quotaSourceForRow.snapshot(),
          receipts: ledger.snapshot(),
          ...(consumedUnterminatedRow ? { awaitingNewline: true } : {}),
        },
      };
      try {
        checkpoint = assertCodexJsonlCheckpoint({ ...candidate, receiptDigest: cursorDigest(candidate) });
      } catch (error) {
        if (!(error instanceof SourceProgressUnsupportedError)) throw error;
      }
    }
    await options.onProgress(checkpoint);
  }
}

async function streamProjectUsageFileEvents(filePath, source, onEvent, options = {}) {
  const resolveRepository = options.repositoryResolver || createRepositoryResolver();
  let rowNumber = 0;

  for await (const row of readJsonlRows(filePath, {
    onMalformedLine: (lineNumber) => {
      options.onWarning?.(`project-log 来源存在无法解析的 JSONL 行：${filePath}（第 ${lineNumber} 行）`, {
        lineNumber,
      });
    },
  })) {
    rowNumber += 1;
    if (!isSupportedProjectLogRow(row)) {
      continue;
    }
    const timestamp = projectLogTimestamp(row);
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time)) {
      continue;
    }
    const rawUsage = projectLogRawUsage(row);
    const usage = usageFromProjectLog(rawUsage);
    const cacheWrite = readCacheWrite(rawUsage);
    const detailMask = projectLogDetailMask(rawUsage);
    const requestLinked = Boolean(row.request_id || row.requestId || row.response_id || row.responseId);
    const context = contextForEvent(requestLinked, usage, detailMask);
    if (isZeroUsage(usage)) {
      continue;
    }

    const cwd = row.cwd || row.project_root || row.projectRoot || source.path;
    const repository = await resolveRepository(cwd);
    const detailValidation = validateUsageDetails(usage, detailMask);
    await onEvent({
      timestampMs: time,
      sessionId: projectLogSessionId(row, source, rowNumber),
      homeId: source.id,
      homeLabel: source.label,
      channel: projectLogChannel(row),
      project: cwd,
      repositoryKey: repository.key,
      repositoryPath: repository.path,
      repositoryKind: repository.kind,
      model: row.model || "Unknown model",
      usage,
      detailMask: detailValidation.detailMask,
      reconciliationGap: detailValidation.reconciliationGap,
      cacheWriteTokens: cacheWrite.tokens,
      cacheWriteKnown: cacheWrite.known,
      requestInputTokens: context.requestInputTokens,
      contextLevel: context.contextLevel,
      serviceTier: readServiceTier(row, rawUsage),
      priceVersion: "",
    });
  }
}

function sqliteUsageLogPath(home) {
  if (home.kind === "antigravity") return home.usageLogPath || antigravityAnchor(home.path);
  if (home.kind === "hermes" || home.kind === "zcode") return home.usageLogPath;
}

export async function streamUsageFileEvents(filePath, source, onEvent, options = {}) {
  if (source.kind === "antigravity") return streamAntigravityHomeEvents(filePath, source, onEvent, options);
  if (source.kind === "omp") {
    return readOmpSnapshot(filePath, source, { ...options, onEvent });
  }
  if (source.kind === "hermes") {
    await streamHermesDbEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "project-log") {
    await streamProjectUsageFileEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "zcode") {
    await streamZcodeDbEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "dsh") {
    await streamDshSessionEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "opencode") {
    await streamOpencodeDbEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "claude") {
    await streamClaudeSessionEvents(filePath, source, onEvent, options);
    return;
  }
  if (source.kind === "workbuddy") {
    await streamWorkbuddySessionEvents(filePath, source, onEvent, options);
    return;
  }
  await streamSessionUsageFileEvents(filePath, source, onEvent, options);
}

async function readOmpEvents(home, repositoryResolver, warnings) {
  const occurrences = [];
  let files;
  try {
    files = await ompSessionFiles(home);
  } catch (error) {
    warnings.push(`Oh My Pi: ${error.code || "OMP_SCAN_FAILED"}`);
    return [];
  }
  for (const filePath of files) {
    const snapshot = await readOmpSnapshot(filePath, home, {
      repositoryResolver,
      onEvent: (event) => occurrences.push(event),
    });
    for (const [code, count] of Object.entries(snapshot.diagnostics)) {
      warnings.push(`Oh My Pi: ${code} (${count})`);
    }
  }
  const events = [];
  for (const group of groupOmpOccurrences(occurrences)) {
    const { winner, conflict } = chooseOmpOccurrence(group);
    if (winner) events.push(winner);
    if (conflict) warnings.push("Oh My Pi: OMP_CALL_CONFLICT");
  }
  return events;
}

async function parseSessionFileForIndex(
  filePath,
  home,
  intern,
  resolveRepository,
  previousCumulativeForSession,
  onRateLimit,
  onWarning,
  onQuotaSource,
  onGuardian,
  decodedRows,
) {
  const events = [];
  await streamSessionUsageFileEvents(filePath, home, (event) => events.push(compactCodexEvent(event, intern)), {
    repositoryResolver: resolveRepository,
    previousCumulativeForSession,
    onRateLimit,
    onWarning,
    onQuotaSource,
    onGuardian,
    decodedRows,
  });
  return events;
}

async function parseProjectUsageLogFileForIndex(filePath, source, intern, resolveRepository) {
  const events = [];
  await streamProjectUsageFileEvents(
    filePath,
    source,
    (event) => {
      events.push({
        t: event.timestampMs,
        s: intern(event.sessionId),
        h: intern(event.homeId),
        l: intern(event.homeLabel),
        c: intern(event.channel),
        p: intern(event.project),
        rk: intern(event.repositoryKey),
        rp: intern(event.repositoryPath),
        rt: intern(event.repositoryKind),
        m: intern(event.model),
        total: event.usage.total,
        input: event.usage.input,
        cached: event.usage.cached,
        output: event.usage.output,
        reasoning: event.usage.reasoning,
        detailMask: event.detailMask,
        reconciliationGap: event.reconciliationGap,
        cacheWriteTokens: event.cacheWriteTokens,
        cacheWriteKnown: event.cacheWriteKnown,
        requestInputTokens: event.requestInputTokens,
        contextLevel: intern(event.contextLevel),
        serviceTier: intern(event.serviceTier),
        priceVersion: intern(event.priceVersion),
      });
    },
    { repositoryResolver: resolveRepository },
  );
  return events;
}

async function parseClaudeForIndex(source, intern, resolveRepository, onWarning) {
  const events = [];
  await streamClaudeHomeEvents(
    source.path,
    source,
    (event) => {
      events.push({
        t: event.timestampMs,
        s: intern(event.sessionId),
        h: intern(event.homeId),
        l: intern(event.homeLabel),
        c: intern(event.channel),
        p: intern(event.project),
        rk: intern(event.repositoryKey),
        rp: intern(event.repositoryPath),
        rt: intern(event.repositoryKind),
        m: intern(event.model),
        total: event.usage.total,
        input: event.usage.input,
        cached: event.usage.cached,
        output: event.usage.output,
        reasoning: event.usage.reasoning,
        detailMask: event.detailMask,
        reconciliationGap: event.reconciliationGap,
        cacheWriteTokens: event.cacheWriteTokens,
        cacheWrite1hTokens: event.cacheWrite1hTokens,
        cacheWriteKnown: event.cacheWriteKnown,
        requestInputTokens: event.requestInputTokens,
        contextLevel: intern(event.contextLevel),
        serviceTier: intern(event.serviceTier),
        priceVersion: intern(event.priceVersion),
      });
    },
    { repositoryResolver: resolveRepository, onWarning },
  );
  return events;
}

async function parseWorkbuddyForIndex(filePath, source, intern, resolveRepository, onWarning) {
  const events = [];
  await streamWorkbuddySessionEvents(
    filePath,
    source,
    (event) => {
      events.push({
        t: event.timestampMs,
        s: intern(event.sessionId),
        h: intern(event.homeId),
        l: intern(event.homeLabel),
        c: intern(event.channel),
        p: intern(event.project),
        rk: intern(event.repositoryKey),
        rp: intern(event.repositoryPath),
        rt: intern(event.repositoryKind),
        m: intern(event.model),
        total: event.usage.total,
        input: event.usage.input,
        cached: event.usage.cached,
        output: event.usage.output,
        reasoning: event.usage.reasoning,
        detailMask: event.detailMask,
        reconciliationGap: event.reconciliationGap,
        cacheWriteTokens: event.cacheWriteTokens,
        cacheWriteKnown: event.cacheWriteKnown,
        requestInputTokens: event.requestInputTokens,
        contextLevel: intern(event.contextLevel),
        serviceTier: intern(event.serviceTier),
        priceVersion: intern(event.priceVersion),
      });
    },
    { repositoryResolver: resolveRepository, onWarning },
  );
  return events;
}

async function parseSqliteDbForIndex(dbFile, source, intern, resolveRepository, onWarning) {
  const events = [];
  await streamUsageFileEvents(dbFile, source, (event) => events.push(compactStreamEvent(event, intern)), {
    repositoryResolver: resolveRepository,
    onWarning,
  });
  return events;
}

function compactStreamEvent(event, intern) {
  return {
    t: event.timestampMs,
    s: intern(event.sessionId),
    h: intern(event.homeId),
    l: intern(event.homeLabel),
    c: intern(event.channel),
    p: intern(event.project),
    rk: intern(event.repositoryKey),
    rp: intern(event.repositoryPath),
    rt: intern(event.repositoryKind),
    m: intern(event.model),
    total: event.usage.total,
    input: event.usage.input,
    cached: event.usage.cached,
    output: event.usage.output,
    reasoning: event.usage.reasoning,
    detailMask: event.detailMask,
    reconciliationGap: event.reconciliationGap,
    cacheWriteTokens: event.cacheWriteTokens,
    cacheWriteKnown: event.cacheWriteKnown,
    requestInputTokens: event.requestInputTokens,
    contextLevel: intern(event.contextLevel),
    serviceTier: intern(event.serviceTier),
    priceVersion: intern(event.priceVersion),
  };
}

/** 把一个 DSH home 下所有会话日志摊平成索引事件。 */
async function parseDshForIndex(homePath, source, intern, resolveRepository, onWarning) {
  const events = [];
  let sessionFiles = [];
  try {
    sessionFiles = await dshSessionFiles(homePath);
  } catch (error) {
    onWarning?.(`无法读取 ${homePath}: ${error.message}`);
    return events;
  }

  for (const filePath of sessionFiles) {
    try {
      await streamDshSessionEvents(
        filePath,
        source,
        (event) => {
          events.push({
            t: event.timestampMs,
            s: intern(event.sessionId),
            h: intern(event.homeId),
            l: intern(event.homeLabel),
            c: intern(event.channel),
            p: intern(event.project),
            rk: intern(event.repositoryKey),
            rp: intern(event.repositoryPath),
            rt: intern(event.repositoryKind),
            m: intern(event.model),
            total: event.usage.total,
            input: event.usage.input,
            cached: event.usage.cached,
            output: event.usage.output,
            reasoning: event.usage.reasoning,
            detailMask: event.detailMask,
            reconciliationGap: event.reconciliationGap,
            cacheWriteTokens: event.cacheWriteTokens,
            cacheWriteKnown: event.cacheWriteKnown,
            requestInputTokens: event.requestInputTokens,
            contextLevel: intern(event.contextLevel),
            serviceTier: intern(event.serviceTier),
            priceVersion: event.priceVersion,
          });
        },
        { repositoryResolver: resolveRepository, onWarning },
      );
    } catch (error) {
      onWarning?.(`无法解析 ${filePath}: ${error.message}`);
    }
  }
  return events;
}

/** 把一个 OpenCode 数据库的用量摊平成索引事件。 */
async function parseOpencodeDbForIndex(dbFile, source, intern, resolveRepository, onWarning) {
  const events = [];
  await streamOpencodeDbEvents(
    dbFile,
    source,
    (event) => {
      events.push({
        t: event.timestampMs,
        s: intern(event.sessionId),
        h: intern(event.homeId),
        l: intern(event.homeLabel),
        c: intern(event.channel),
        p: intern(event.project),
        rk: intern(event.repositoryKey),
        rp: intern(event.repositoryPath),
        rt: intern(event.repositoryKind),
        m: intern(event.model),
        total: event.usage.total,
        input: event.usage.input,
        cached: event.usage.cached,
        output: event.usage.output,
        reasoning: event.usage.reasoning,
        detailMask: event.detailMask,
        reconciliationGap: event.reconciliationGap,
        cacheWriteTokens: event.cacheWriteTokens,
        cacheWriteKnown: event.cacheWriteKnown,
        requestInputTokens: event.requestInputTokens,
        contextLevel: intern(event.contextLevel),
        serviceTier: intern(event.serviceTier),
        priceVersion: event.priceVersion,
      });
    },
    { repositoryResolver: resolveRepository, onWarning },
  );
  return events;
}

/** Project the public usage report fields. */
export function toPublicUsageReport(report) {
  if (!report || typeof report !== "object") {
    return report;
  }
  return {
    events: report.events,
    generatedAt: report.generatedAt,
    homes: report.homes,
    rateLimitObservations: report.rateLimitObservations,
    sessions: report.sessions,
    warnings: report.warnings,
  };
}

/** @template T @param {T[]} target @param {Iterable<T>} rows */
function appendRows(target, rows) {
  for (const row of rows) target.push(row);
}

function retainedGuardianParents(evidence, warnings) {
  const parents = new Map();
  const bookedChildren = [];
  for (const [item, event, session] of evidence) {
    if (event) parents.set(item, { event, session });
    else bookedChildren.push(item);
  }
  return reconcileCodexGuardianEvidence(parents.keys(), bookedChildren)
    .filter(({ child, conflict }) => {
      if (conflict) warnings.push("Codex Guardian: conflicting response evidence");
      return !child && !conflict;
    })
    .map(({ parent }) => parents.get(parent));
}

function appendGuardianReportParents(events, sessions, evidence, warnings) {
  for (const { event, session } of retainedGuardianParents(evidence, warnings)) {
    const { timestampMs, usage, project, ...metadata } = event;
    events.push({
      ...metadata,
      id: event.sourceEventId,
      guardianParent: true,
      timestamp: new Date(timestampMs).toISOString(),
      homePath: session.homePath,
      source: session.source,
      originator: session.originator,
      cwd: project,
      conversationName: session.conversationName,
      total: usage,
    });
    if (!session.eventCount) sessions.push(session);
    session.eventCount += 1;
    addUsage(session.total, usage);
  }
}

function compactCodexEvent(event, intern) {
  return {
    ...compactStreamEvent(event, intern),
    quotaSource: event.quotaSource || "unknown",
    quotaSourceUntil: event.quotaSourceUntil || 0,
    ...(event.guardianAuxiliary ? { guardianAuxiliary: true } : {}),
    ...(event.compactionReceipt ? { compactionReceipt: true } : {}),
  };
}

/** @returns {Promise<import("./usage-types.js").UsageReport>} */
export async function buildUsageReport(
  options = {},
  { createEventDecorator = null, prefetchReportRollouts = null } = {},
) {
  const warnings = [];
  const homes =
    options.homes || (await discoverUsageSources({ ...options, onWarning: (warning) => warnings.push(warning) }));
  const repositoryResolver = createSourceRepositoryResolver(homes);
  const sessions = [];
  const events = [];
  const rateLimitObservations = [];
  const quotaSourceObservations = [];
  // When the executor supplies the verified event history, the gateway
  // needs only session metadata and parser warnings from the raw sources.
  const sessionsOnly = options.sessionMetadataOnly === true;
  const addSessions = (parsed) => {
    appendRows(sessions, parsed.sessions);
    if (!sessionsOnly) appendRows(events, parsed.events);
  };

  for (const home of homes) {
    if (home.kind === "antigravity" && options.skipAntigravityRead) continue;
    if (home.kind === "omp") {
      if (options.skipOmpRead) continue;
      const occurrences = await readOmpEvents(home, repositoryResolver, warnings);
      const parsed = await parseSqliteUsageDb(
        async (_file, _source, onEvent) => {
          for (const occurrence of occurrences) await onEvent(occurrence);
        },
        home.path,
        home,
      );
      addSessions(parsed);
      continue;
    }
    if (home.kind === "project-log" && home.usageLogPath) {
      try {
        const parsed = await parseProjectUsageLogFile(home.usageLogPath, home, { repositoryResolver });
        addSessions(parsed);
      } catch (error) {
        warnings.push(`无法解析 ${home.usageLogPath}: ${error.message}`);
      }
      continue;
    }

    const dbFile = sqliteUsageLogPath(home);
    if (dbFile) {
      try {
        const parsed = await parseSqliteUsageDb(streamUsageFileEvents, dbFile, home, {
          repositoryResolver,
          onWarning: (warning) => warnings.push(warning),
        });
        addSessions(parsed);
      } catch (error) {
        warnings.push(`无法解析 ${dbFile}: ${error.message}`);
      }
      continue;
    }

    if (home.kind === "dsh") {
      try {
        const parsed = await parseDshSessions(home.path, home, {
          repositoryResolver,
          onWarning: (warning) => warnings.push(warning),
        });
        addSessions(parsed);
      } catch (error) {
        warnings.push(`无法解析 ${home.path}: ${error.message}`);
      }
      continue;
    }

    if (home.kind === "opencode") {
      for (const dbFile of await opencodeDatabaseFiles(home.path)) {
        try {
          const parsed = await parseOpencodeDb(dbFile, home, {
            repositoryResolver,
            onWarning: (warning) => warnings.push(warning),
          });
          addSessions(parsed);
        } catch (error) {
          warnings.push(`无法解析 ${dbFile}: ${error.message}`);
        }
      }
      continue;
    }

    if (home.kind === "claude") {
      try {
        const parsed = await parseClaudeSessions(home.path, home, {
          repositoryResolver,
          onWarning: (warning) => warnings.push(warning),
        });
        addSessions(parsed);
      } catch (error) {
        warnings.push(`无法解析 ${home.path}: ${error.message}`);
      }
      continue;
    }

    if (home.kind === "workbuddy") {
      // ⚠️ 报告路径的事件形状与 store 路径**不同**：这里的 `total` 是**用量对象**（与
      // parseClaudeSessions 同形），不是标量 —— 直接把流事件塞进 `events` 会让
      // `summarizeUsage` 读不到 `event.total.total`。因此复用 `parseWorkbuddySessions` 的投影。
      try {
        const parsed = await parseWorkbuddySessions(home.path, home, {
          repositoryResolver,
          onWarning: (warning) => warnings.push(warning),
        });
        addSessions(parsed);
      } catch (error) {
        warnings.push(`无法解析 ${home.path}: ${error.message}`);
      }
      continue;
    }

    const threadNames = await readSessionThreadNames(home.path);
    const previousBySession = new Map();
    const guardianEvidence = [];
    let files = [];
    try {
      files = await discoverSessionFiles(home.path);
    } catch (error) {
      warnings.push(`无法读取 ${home.path}: ${error.message}`);
      continue;
    }

    await using prefetch = await prefetchReportRollouts?.(files);
    for (const file of files) {
      try {
        const stagedGuardian = [];
        const parsed = await parseSessionFile(file, home, {
          decodedRows: await prefetch?.take(file),
          repositoryResolver,
          threadNames,
          previousCumulativeForSession: (sessionId) => previousBySession.get(sessionId),
          onWarning: (warning) => warnings.push(warning),
          onQuotaSource: sessionsOnly ? null : (row) => quotaSourceObservations.push(row),
          onGuardian: (item, event) => stagedGuardian.push([item, event]),
        });
        if (!parsed) {
          continue;
        }
        for (const [item, event] of stagedGuardian) guardianEvidence.push([item, event, parsed.session]);
        if (parsed.session?.eventCount) sessions.push(parsed.session);
        if (!sessionsOnly) {
          appendRows(events, parsed.events);
          appendRows(rateLimitObservations, parsed.rateLimitObservations);
        }
        for (const event of parsed.events) {
          if ("compactionReceipt" in event && event.compactionReceipt) continue;
          rememberSessionUsage(
            previousBySession,
            event.sessionId,
            event.total,
            event.detailMask,
            event.cacheWriteTokens,
            event.cacheWriteKnown,
          );
        }
      } catch (error) {
        warnings.push(`无法解析 ${file}: ${error.message}`);
      }
    }
    appendGuardianReportParents(events, sessions, guardianEvidence, warnings);
  }

  sessions.sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt));
  if (sessionsOnly)
    return { generatedAt: new Date().toISOString(), homes, sessions, events: [], rateLimitObservations: [], warnings };
  appendRows(rateLimitObservations, readCodexQuotaObservations({ ...options, homes }));
  const decorateEvent = createEventDecorator?.(homes);
  const quotaEvidence = loadQuotaSourceEvidence(homes, options.quotaSourceEvidenceSnapshot);
  const resolveQuotaSource = quotaSourceResolver([...events, ...quotaSourceObservations], quotaEvidence);
  for (const event of events) {
    decorateEvent?.(event);
    if (event.sourceKind === "omp" || event.sourceKind === "antigravity") continue;
    event.quotaSource = resolveQuotaSource(
      event.homeId,
      event.sessionId,
      Date.parse(event.timestamp),
      event.quotaSource,
    );
    if (event.guardianParent) event.quotaSource = guardianParentQuotaSource(event.quotaSource);
  }
  events.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  return {
    generatedAt: new Date().toISOString(),
    homes,
    sessions,
    events,
    rateLimitObservations,
    warnings,
  };
}

export async function buildUsageIndex(
  options = {},
  { createEventDecorator = null, prefetchReportRollouts = null } = {},
) {
  const warnings = [];
  const homes =
    options.homes || (await discoverUsageSources({ ...options, onWarning: (warning) => warnings.push(warning) }));
  const repositoryResolver = createSourceRepositoryResolver(homes);
  const events = [];
  const rateLimitObservations = [];
  const quotaSourceObservations = [];
  const interner = createStringInterner();

  for (const home of homes) {
    if (home.kind === "omp") {
      for (const occurrence of await readOmpEvents(home, repositoryResolver, warnings)) {
        events.push(compactStreamEvent(occurrence, interner.intern));
      }
      continue;
    }
    if (home.kind === "project-log" && home.usageLogPath) {
      try {
        appendRows(
          events,
          await parseProjectUsageLogFileForIndex(home.usageLogPath, home, interner.intern, repositoryResolver),
        );
      } catch (error) {
        warnings.push(`无法解析 ${home.usageLogPath}: ${error.message}`);
      }
      continue;
    }

    const dbFile = sqliteUsageLogPath(home);
    if (dbFile) {
      try {
        appendRows(
          events,
          await parseSqliteDbForIndex(dbFile, home, interner.intern, repositoryResolver, (warning) =>
            warnings.push(warning),
          ),
        );
      } catch (error) {
        warnings.push(`无法解析 ${dbFile}: ${error.message}`);
      }
      continue;
    }

    if (home.kind === "dsh") {
      appendRows(
        events,
        await parseDshForIndex(home.path, home, interner.intern, repositoryResolver, (warning) =>
          warnings.push(warning),
        ),
      );
      continue;
    }

    if (home.kind === "opencode") {
      for (const dbFile of await opencodeDatabaseFiles(home.path)) {
        try {
          appendRows(
            events,
            await parseOpencodeDbForIndex(dbFile, home, interner.intern, repositoryResolver, (warning) =>
              warnings.push(warning),
            ),
          );
        } catch (error) {
          warnings.push(`无法解析 ${dbFile}: ${error.message}`);
        }
      }
      continue;
    }

    if (home.kind === "claude") {
      try {
        appendRows(
          events,
          await parseClaudeForIndex(home, interner.intern, repositoryResolver, (warning) => warnings.push(warning)),
        );
      } catch (error) {
        warnings.push(`无法解析 ${home.path}: ${error.message}`);
      }
      continue;
    }

    if (home.kind === "workbuddy") {
      for (const filePath of await workbuddySessionFiles(home.path)) {
        try {
          appendRows(
            events,
            await parseWorkbuddyForIndex(filePath, home, interner.intern, repositoryResolver, (warning) =>
              warnings.push(warning),
            ),
          );
        } catch (error) {
          warnings.push(`无法解析 ${filePath}: ${error.message}`);
        }
      }
      continue;
    }

    const previousBySession = new Map();
    const guardianEvidence = [];
    let files = [];
    try {
      files = await discoverSessionFiles(home.path);
    } catch (error) {
      warnings.push(`无法读取 ${home.path}: ${error.message}`);
      continue;
    }

    await using prefetch = await prefetchReportRollouts?.(files);
    for (const file of files) {
      try {
        const stagedGuardian = [];
        const parsed = await parseSessionFileForIndex(
          file,
          home,
          interner.intern,
          repositoryResolver,
          (sessionId) => previousBySession.get(sessionId),
          (observation) => rateLimitObservations.push(observation),
          (warning) => warnings.push(warning),
          (row) => quotaSourceObservations.push(row),
          (item, event) => stagedGuardian.push([item, event]),
          await prefetch?.take(file),
        );
        appendRows(guardianEvidence, stagedGuardian);
        appendRows(events, parsed);
        for (const event of parsed) {
          if ("compactionReceipt" in event && event.compactionReceipt) continue;
          rememberSessionUsage(
            previousBySession,
            interner.values[event.s],
            event,
            event.detailMask,
            event.cacheWriteTokens,
            event.cacheWriteKnown,
          );
        }
      } catch (error) {
        warnings.push(`无法解析 ${file}: ${error.message}`);
      }
    }
    for (const { event } of retainedGuardianParents(guardianEvidence, warnings)) {
      events.push({ ...compactCodexEvent(event, interner.intern), guardianParent: true });
    }
  }

  appendRows(rateLimitObservations, readCodexQuotaObservations({ ...options, homes }));
  const decorateEvent = createEventDecorator?.(homes);
  const quotaEvidence = loadQuotaSourceEvidence(homes, options.quotaSourceEvidenceSnapshot);
  const resolveQuotaSource = quotaSourceResolver(
    [
      ...quotaSourceObservations,
      ...events.map((event) => ({
        homeId: interner.values[event.h],
        sessionId: interner.values[event.s],
        timestampMs: event.t,
        quotaSource: event.quotaSource,
        quotaSourceUntil: event.quotaSourceUntil,
        compactionReceipt: event.compactionReceipt,
      })),
    ],
    quotaEvidence,
  );
  const kindsByHome = homeSourceKinds(homes);
  for (const event of events) {
    const sourceKind = kindsByHome.get(String(interner.values[event.h]));
    if (decorateEvent) {
      const raw = {
        sourceKind,
        sessionId: interner.values[event.s],
        timestampMs: event.t,
        serviceTier: interner.values[event.serviceTier],
      };
      decorateEvent(raw);
      event.serviceTier = interner.intern(raw.serviceTier);
    }
    if (sourceKind === "omp" || sourceKind === "antigravity") continue;
    event.quotaSource = resolveQuotaSource(
      interner.values[event.h],
      interner.values[event.s],
      event.t,
      event.quotaSource,
    );
    if (event.guardianParent) event.quotaSource = guardianParentQuotaSource(event.quotaSource);
  }
  events.sort((a, b) => a.t - b.t);

  return {
    generatedAt: new Date().toISOString(),
    homes,
    warnings,
    strings: interner.values,
    events,
    rateLimitObservations,
    sessionCount: new Set(events.map((event) => JSON.stringify([event.h, event.s]))).size,
  };
}
