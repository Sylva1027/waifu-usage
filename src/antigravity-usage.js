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
    return (await sqliteSourceStat(filePath)).sqliteObservation;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Compare the whole set, including WAL-only changes and files that appear during a read.
async function visitFiles(directory, visit) {
  const dir = await opendir(directory);
  for await (const entry of dir) {
    const match = CONVERSATION_DB.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const dbPath = path.join(directory, entry.name);
    const stamp = await observe(dbPath);
    if (stamp === null) throw changed();
    await visit(match[1], stamp, dbPath);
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
  return { channel: parent ? "Antigravity Subagent" : "Antigravity", workspaceUris: summary?.workspaceUris ?? [] };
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

/** Read one home as a single independently replaceable source. */
export async function streamAntigravityHomeEvents(filePath, source, onEvent, options = {}) {
  const dir = path.join(path.dirname(filePath), "conversations");
  const files = new UsageSourceRows(options.maxBytes);
  const sessions = new UsageSourceRows(options.maxBytes);
  const rows = new UsageSourceRows(options.maxBytes);
  const summaries = new UsageSourceRows(options.maxBytes);
  const repositories = new UsageSourceRows(options.maxBytes);
  try {
    const summaryStamp = await observe(filePath);
    await readAntigravitySummaries(filePath, (summary) => summaries.set(summary.conversation, summary), options);
    await visitFiles(dir, (id, stamp, dbPath) => files.set(id, { dbPath, stamp }));
    for (const [id, { dbPath }] of files.entries()) {
      const ledger = await readAntigravityLedger(
        dbPath,
        id,
        (generation, metadata) => {
          const event = projectGeneration(generation, source, options.onWarning);
          if (event) {
            const origin = generation.usageSteps[0].origin;
            mergeGeneration(rows, event, id === origin.conversation && metadata.trajectory === origin.trajectory);
          }
        },
        options,
      );
      sessions.set(id, sessionMetadata(summaries.get(id), ledger));
    }
    let count = 0;
    await visitFiles(dir, (id, stamp) => {
      if (files.get(id)?.stamp !== stamp) throw changed();
      count++;
    });
    if (count !== files.size || summaryStamp !== (await observe(filePath))) throw changed();
    for (const candidate of rows.values()) {
      if (candidate.conflict) throw new Error("Conflicting Antigravity copies of an original generation");
    }
    const resolve = async (cwd) => {
      let repo = repositories.get(cwd);
      if (!repo) {
        repo = await (options.repositoryResolver ?? createRepositoryResolver())(cwd);
        repositories.set(cwd, repo);
      }
      return repo;
    };
    for (const { event } of rows.ordered(
      (a, b) => a[0] - b[0] || a[1].localeCompare(b[1]),
      ({ event }) => [event.timestampMs, event.sourceEventId],
    )) {
      const meta = sessions.get(event.sessionId) ?? sessionMetadata(summaries.get(event.sessionId), null);
      if (!meta.repository) {
        meta.repository = await sessionRepository(meta.workspaceUris, resolve);
        sessions.set(event.sessionId, meta);
      }
      await onEvent({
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
      });
    }
  } finally {
    files.close();
    sessions.close();
    rows.close();
    summaries.close();
    repositories.close();
  }
}
