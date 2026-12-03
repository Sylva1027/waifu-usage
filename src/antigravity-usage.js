/// <reference lib="esnext.disposable" />

import { createHash } from "node:crypto";
import { opendir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { USAGE_DETAIL_MASK as MASK, validateUsageDetails } from "../public/usage-fields.js";
import { readAntigravityLedger, readAntigravitySummaries } from "./antigravity-ledger.js";
import { createRepositoryResolver } from "./repository-identity.js";
import { sqliteSourceStat } from "./sqlite-source-stat.js";
import { requestInputFacts } from "./usage-event-inputs.js";
import { UsageSourceRows } from "./usage-source-rows.js";

const CONVERSATION_DB = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.db$/i;
// These CCPA provider values are present in the verified Google and Anthropic Vertex ledgers.
const VERTEX_PROVIDERS = new Set([24, 26]);
const TOKEN_FIELDS = ["input", "cacheRead", "output", "thinkingOutput", "responseOutput", "cacheWrite"];

function changed() {
  return Object.assign(new Error("Antigravity source changed while indexing"), {
    code: "LIVE_SOURCE_CHANGED",
    retryable: true,
  });
}

async function observe(filePath) {
  try {
    return await sqliteSourceStat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function visitFiles(filePath, visit) {
  const directory = path.join(path.dirname(filePath), "conversations");
  const dir = await opendir(directory);
  for await (const entry of dir) {
    const match = CONVERSATION_DB.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const dbPath = path.join(directory, entry.name);
    const info = await observe(dbPath);
    if (!info) throw changed();
    visit({ id: match[1], dbPath, stamp: info.sqliteObservation }, info);
  }
}

function hashRow(hash, row) {
  hash.update(JSON.stringify(row)).update("\n");
}

async function captureDependencies(filePath, files) {
  const summary = await observe(filePath);
  let size = summary?.size ?? 0;
  let mtimeMs = summary?.mtimeMs ?? 0;
  await visitFiles(filePath, (file, info) => {
    if (files.has(file.id)) throw new Error("Duplicate Antigravity conversation database");
    files.set(file.id, file);
    size += info.size;
    mtimeMs = Math.max(mtimeMs, info.mtimeMs);
  });
  return { summaryStamp: summary?.sqliteObservation ?? null, conversationCount: files.size, size, mtimeMs };
}

function orderedFiles(files) {
  return files.ordered(
    (a, b) => a.localeCompare(b),
    (file) => file.id,
  );
}

function dependencyHash(filePath, summaryStamp) {
  const hash = createHash("sha256");
  hashRow(hash, [filePath, summaryStamp]);
  return hash;
}

async function assertDependencies(filePath, summaryStamp, files) {
  try {
    let count = 0;
    await visitFiles(filePath, ({ id, dbPath, stamp }) => {
      const before = files.get(id);
      if (before?.dbPath !== dbPath || before.stamp !== stamp) throw changed();
      count++;
    });
    if (count !== files.size || summaryStamp !== ((await observe(filePath))?.sqliteObservation ?? null)) {
      throw changed();
    }
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw changed();
    throw error;
  }
}

/** Observe the summary and active conversation files without decoding their facts. */
export async function observeAntigravityHome(filePath, options = {}) {
  const files = new UsageSourceRows(options.maxBytes);
  try {
    const dependencies = await captureDependencies(filePath, files);
    const hash = dependencyHash(filePath, dependencies.summaryStamp);
    for (const { id, dbPath, stamp } of orderedFiles(files)) hashRow(hash, [id, dbPath, stamp]);
    return { ...dependencies, observation: hash.digest("hex") };
  } finally {
    files.close();
  }
}

function tokenPresent(usage) {
  return usage && TOKEN_FIELDS.some((k) => usage[k] != null);
}

function positive(usage) {
  return usage && TOKEN_FIELDS.some((k) => usage[k] > 0);
}

function sameTokens(a, b) {
  return TOKEN_FIELDS.every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));
}

function projectGeneration({ gen, usageSteps }, source, onWarning) {
  const usage = gen.usage;
  const attempts = gen.retries;
  if (attempts.slice(0, -1).some((attempt) => positive(attempt.usage))) {
    throw new Error("Unsupported Antigravity retry with independent earlier usage");
  }
  if (attempts.length && !sameTokens(attempts.at(-1).usage, usage)) {
    throw new Error("Conflicting Antigravity final attempt usage");
  }
  if (usageSteps.some((step) => !sameTokens(step.usage, usage))) {
    throw new Error("Conflicting Antigravity generation and step usage");
  }
  if (!tokenPresent(usage)) {
    if (gen.error || attempts.some((attempt) => attempt.error)) onWarning?.("ANTIGRAVITY_ERROR_WITHOUT_USAGE");
    return null;
  }
  // A cache-write value from an unverified channel cannot be added to or subtracted from input.
  if (usage.cacheWrite > 0) throw new Error("Unsupported Antigravity cache-write layout");
  const origin = usageSteps[0]?.origin;
  if (
    !origin?.conversation ||
    !origin.trajectory ||
    usageSteps.some(
      (s) =>
        s.origin?.conversation !== origin.conversation ||
        s.origin?.trajectory !== origin.trajectory ||
        s.origin?.generation !== origin.generation,
    )
  ) {
    throw new Error("Antigravity usage has no consistent original generation");
  }
  const cached = usage.cacheRead ?? 0;
  const input = (usage.input ?? 0) + cached;
  const output = usage.output ?? 0;
  const total = input + output;
  if (!Number.isSafeInteger(total)) throw new Error("Antigravity Token sum exceeds safe integer range");
  const reading = { input, cached, output, reasoning: usage.thinkingOutput ?? 0, total };
  const readKnown = usage.cacheRead != null || (usage.input != null && VERTEX_PROVIDERS.has(usage.apiProvider));
  const inputKnown = usage.input != null && readKnown;
  const mask =
    (inputKnown ? MASK.input : 0) |
    (readKnown ? MASK.cached : 0) |
    (usage.output != null ? MASK.output : 0) |
    (usage.thinkingOutput != null ? MASK.reasoning : 0) |
    (usage.cacheWrite != null ? MASK.cacheWrite : 0);
  let timestampMs = null;
  for (const step of usageSteps) {
    if (step.createdAtMs != null && (timestampMs === null || step.createdAtMs < timestampMs))
      timestampMs = step.createdAtMs;
  }
  timestampMs ??= gen.createdAtMs;
  if (!Number.isSafeInteger(timestampMs) || !Number.isFinite(new Date(timestampMs).getTime())) {
    throw new Error("Antigravity usage has no valid timestamp");
  }
  const sourceEventId =
    "antigravity:gen:v1:" +
    createHash("sha256")
      .update(JSON.stringify([source.id, origin.conversation, origin.trajectory, origin.generation]))
      .digest("hex");
  const tier = usage.serviceTier;
  return {
    sourceEventId,
    sessionId: origin.conversation,
    timestampMs,
    model: gen.responseModel || gen.responseModelFull || "Unknown model",
    serviceTier:
      tier === "priority" || tier === "fast"
        ? "fast"
        : tier === "standard" || tier === "default"
          ? "standard"
          : "unknown",
    usage: reading,
    ...validateUsageDetails(reading, mask),
    cacheWriteTokens: usage.cacheWrite ?? 0,
    cacheWriteKnown: usage.cacheWrite != null,
    ...requestInputFacts(inputKnown, input),
  };
}

function mergeGeneration(rows, event, authoritative) {
  const key = event.sourceEventId;
  const old = rows.get(key);
  if (!old || (authoritative && !old.authoritative)) {
    rows.set(key, { event, authoritative, conflict: false });
  } else if (old.authoritative === authoritative && !isDeepStrictEqual(old.event, event)) {
    // Two conflicting copies can be resolved by the original, even when it is scanned last.
    rows.set(key, { ...old, conflict: true });
  }
}

function sessionMetadata(summary, ledger) {
  if (
    ledger &&
    summary &&
    ((ledger.depth != null && summary.depth != null && ledger.depth !== summary.depth) ||
      (ledger.parent && summary.parent && ledger.parent !== summary.parent))
  ) {
    throw new Error("Conflicting Antigravity session ancestry");
  }
  const parent = ledger?.parent || summary?.parent;
  const depth = ledger?.depth ?? summary?.depth;
  if ((depth === 0 && parent) || (depth > 0 && !parent)) throw new Error("Incomplete Antigravity session ancestry");
  return {
    parent: parent ?? null,
    depth: depth ?? null,
    channel: parent ? "Antigravity Subagent" : "Antigravity",
    workspaceUris: summary?.workspaceUris ?? [],
  };
}

async function sessionRepository(uris, resolve) {
  let chosen = null;
  for (const value of uris) {
    let cwd;
    try {
      const url = new URL(value);
      cwd = fileURLToPath(url, { windows: Boolean(url.hostname) || /^\/[a-z]:\//i.test(url.pathname) });
    } catch {
      return resolve("");
    }
    const repository = await resolve(cwd);
    if (chosen && chosen.key !== repository.key) return resolve("");
    chosen = repository;
  }
  return chosen ?? resolve("");
}

/**
 * Stage one coherent home and close all source SQLite connections before returning.
 * pendingTail marks ledgers with no generation rows and evidence of unfinished steps.
 * Finish iteration and validate before publishing, then release in a finally block.
 */
export async function prepareAntigravityHomeSnapshot(filePath, source, options = {}) {
  using scratch = new DisposableStack();
  using retained = new DisposableStack();
  const container = (scope) => scope.adopt(new UsageSourceRows(options.maxBytes), (rows) => rows.close());
  const files = container(scratch);
  const sessions = container(scratch);
  const rows = container(scratch);
  const summaries = container(scratch);
  const repositories = container(scratch);
  const conversations = container(retained);
  const holdings = container(retained);
  const events = container(retained);
  const dependencies = await captureDependencies(filePath, files);
  const observation = dependencyHash(filePath, dependencies.summaryStamp);
  const digest = createHash("sha256");
  try {
    await readAntigravitySummaries(filePath, (summary) => summaries.set(summary.conversation, summary), options);
    for (const file of orderedFiles(files)) {
      const { id, dbPath, stamp } = file;
      hashRow(observation, [id, dbPath, stamp]);
      const ledger = await readAntigravityLedger(
        dbPath,
        id,
        (generation, metadata) => {
          const event = projectGeneration(generation, source, options.onWarning);
          if (event) {
            const origin = generation.usageSteps[0].origin;
            mergeGeneration(rows, event, id === origin.conversation && metadata.trajectory === origin.trajectory);
            const key = `${id}:${event.sourceEventId}`;
            holdings.set(key, { id, sourceEventId: event.sourceEventId });
          }
        },
        options,
      );
      const meta = sessionMetadata(summaries.get(id), ledger);
      sessions.set(id, meta);
      conversations.set(id, { ...file, pendingTail: ledger.pendingTail });
      hashRow(digest, ["conversation", id, ledger, meta]);
    }
  } catch (error) {
    if (error.code !== "LIVE_SOURCE_CHANGED") await assertDependencies(filePath, dependencies.summaryStamp, files);
    throw error;
  }
  for (const holding of holdings.ordered(
    (a, b) => a.localeCompare(b),
    (holding) => `${holding.id}:${holding.sourceEventId}`,
  )) {
    hashRow(digest, ["holding", holding.id, holding.sourceEventId]);
  }
  const resolveRepository = options.repositoryResolver ?? createRepositoryResolver();
  const resolve = async (cwd) => {
    let repo = repositories.get(cwd);
    if (!repo) {
      repo = await resolveRepository(cwd);
      repositories.set(cwd, repo);
    }
    return repo;
  };
  for (const { event, conflict } of rows.ordered(
    (a, b) => a[0] - b[0] || a[1].localeCompare(b[1]),
    ({ event }) => [event.timestampMs, event.sourceEventId],
  )) {
    if (conflict) {
      await assertDependencies(filePath, dependencies.summaryStamp, conversations);
      throw new Error("Conflicting Antigravity copies of an original generation");
    }
    const meta = sessions.get(event.sessionId) ?? sessionMetadata(summaries.get(event.sessionId), null);
    if (!meta.repository) {
      hashRow(digest, ["session", event.sessionId, meta]);
      meta.repository = await sessionRepository(meta.workspaceUris, resolve);
      sessions.set(event.sessionId, meta);
    }
    const fact = {
      ...event,
      eventId: event.sourceEventId,
      timestamp: new Date(event.timestampMs).toISOString(),
      sourceKind: "antigravity",
      source: "antigravity",
      sourcePath: filePath,
      homeId: source.id,
      homePath: source.path,
      homeLabel: source.label,
      channel: meta.channel,
      priceVersion: "",
      project: meta.repository.kind === "unknown" ? "" : meta.repository.path,
      repositoryKey: meta.repository.key,
      repositoryPath: meta.repository.path,
      repositoryKind: meta.repository.kind,
    };
    events.set(event.sourceEventId, fact);
    hashRow(digest, ["event", fact]);
  }
  const check = () => assertDependencies(filePath, dependencies.summaryStamp, conversations);
  const eventCount = events.size;
  const dependencyObservation = observation.digest("hex");
  const contentDigest = digest.digest("hex");
  scratch.dispose();
  await check();
  const resources = retained.move();
  const assertOpen = () => {
    if (resources.disposed) throw new Error("Antigravity snapshot was released");
  };
  return {
    ...dependencies,
    observation: dependencyObservation,
    digest: contentDigest,
    eventCount,
    *conversations() {
      assertOpen();
      for (const file of conversations.values()) yield { ...file };
    },
    *holdings() {
      assertOpen();
      for (const holding of holdings.values()) yield { ...holding };
    },
    *events() {
      assertOpen();
      for (const event of events.values()) yield { ...event, usage: { ...event.usage } };
    },
    async validate() {
      assertOpen();
      await check();
    },
    release() {
      resources.dispose();
    },
  };
}

/** Read one home as a single independently replaceable source. */
export async function streamAntigravityHomeEvents(filePath, source, onEvent, options = {}) {
  const snapshot = await prepareAntigravityHomeSnapshot(filePath, source, options);
  try {
    for (const event of snapshot.events()) await onEvent(event);
  } finally {
    snapshot.release();
  }
}
