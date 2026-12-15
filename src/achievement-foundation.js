import { createHash } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ACHIEVEMENT_CATALOG, ACHIEVEMENT_RULES_VERSION } from "./achievement-catalog.js";
import { supportsAchievementRuleDirectory } from "./achievement-format-descriptor.js";
import { closedAchievementPeriods, validateAchievementTimeZone } from "./achievement-calendar.js";
import { AchievementFactSpool, achievementFactBatches, readAchievementFacts } from "./achievement-facts.js";
import { createAchievementFreeClassifier, validateAchievementFreePolicies } from "./achievement-free-policy.js";
import { ACHIEVEMENT_IDENTITY_VERSION, createAchievementIdentity } from "./achievement-identity.js";
import { AchievementStore } from "./achievement-store.js";
import { streamAchievementHermesEvents as streamHermesDbEvents } from "./achievement-hermes-source.js";
import { createCommonRepositoryResolver } from "./repository-identity.js";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const catalogHash = digest(ACHIEVEMENT_CATALOG);
export const ACHIEVEMENT_USAGE_START = 0;
// Only the runtime can opt out of the ordered fact stream and its canonical digest.
export const RUNTIME_AGGREGATES = Symbol("achievement runtime aggregates");

export function achievementDatabaseFile(usageDatabaseFile) {
  if (!usageDatabaseFile || usageDatabaseFile === ":memory:")
    throw new TypeError("An isolated achievement database must be provided for in-memory usage");
  const absolute = path.resolve(usageDatabaseFile);
  return path.join(
    path.dirname(absolute),
    path.basename(absolute) === "usage-index.sqlite"
      ? "achievements.sqlite"
      : `${path.basename(absolute)}.achievements.sqlite`,
  );
}

/** Explicit Waifu preparation only. Constructing a reader or opening a dialog never calls this. */
export class AchievementFoundation {
  constructor({ usageStore, databaseFile, clock = Date.now, readOnlyContext = false }) {
    this.usageStore = usageStore;
    this.clock = clock;
    this.databaseFile = databaseFile;
    this.readOnlyContext = readOnlyContext;
    this.archive = null;
    this.tail = Promise.resolve();
  }

  open({ enabledAt = this.clock(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
    if (this.readOnlyContext)
      throw Object.assign(new Error("Frozen or imported readers cannot initialize achievements"), {
        code: "ACHIEVEMENT_READ_ONLY_CONTEXT",
      });
    if (this.archive) return this.archive.readProfile();
    validateAchievementTimeZone(timeZone);
    const archive = new AchievementStore({
      databaseFile: this.databaseFile || achievementDatabaseFile(this.usageStore.databaseFile),
      catalog: ACHIEVEMENT_CATALOG,
      clock: this.clock,
    });
    try {
      const profile = archive.open({ enabledAt, timeZone, rulesVersion: ACHIEVEMENT_RULES_VERSION, catalogHash });
      if (!supportsAchievementRuleDirectory(profile)) throw new Error("Unsupported achievement rule directory");
      this.archive = archive;
      return profile;
    } catch (error) {
      archive.close();
      throw error;
    }
  }

  /** @param {Parameters<AchievementFoundation["prepareInput"]>[0] & {consumeFact?: (fact: any) => void, [RUNTIME_AGGREGATES]?: import("./achievement-incremental.js").AchievementAggregates}} settings */
  prepare({ consumeFact = undefined, ...options } = {}) {
    const { [RUNTIME_AGGREGATES]: rollup = null, ...settings } = options;
    const work = this.tail.then(async () => {
      if (consumeFact && rollup) throw new TypeError("Choose either a fact consumer or runtime aggregates");
      const spool = consumeFact || rollup ? new AchievementFactSpool() : null;
      try {
        return await this.prepareInput(settings, spool, consumeFact, rollup);
      } finally {
        spool?.close();
      }
    });
    this.tail = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  async prepareInput(
    {
      cutoff = this.clock(),
      policies = [],
      pricingModels = {},
      since = undefined,
      checkpoint = undefined,
      ...initialization
    } = {},
    spool = null,
    consumeFact = undefined,
    rollup = null,
  ) {
    if (!Number.isSafeInteger(cutoff)) throw new TypeError("Invalid achievement cutoff");
    const profile = this.open(initialization);
    const archive = this.archive;
    const existingPolicies = archive.readEvidence("free-policy");
    const normalizedPolicies = validateAchievementFreePolicies([
      ...existingPolicies.map(({ value }) => value),
      ...policies,
    ]);
    const policyMap = new Map(
      normalizedPolicies.map((policy) => [JSON.stringify([policy.evidenceKey, policy.version]), policy]),
    );
    const configuredPolicies = [...policyMap.values()].filter(
      (policy) => !policy.evidenceKey.startsWith("explicit-free:"),
    );
    const configuredClassifier = createAchievementFreeClassifier({ policies: configuredPolicies });
    const explicitByIdentity = new Map();
    for (const policy of policyMap.values()) {
      if (!policy.evidenceKey.startsWith("explicit-free:")) continue;
      const key = JSON.stringify([policy.sourceKind, policy.model, policy.route]);
      if (!explicitByIdentity.has(key)) explicitByIdentity.set(key, []);
      explicitByIdentity.get(key).push(policy);
    }
    for (const list of explicitByIdentity.values())
      list.sort((a, b) => a.validFrom - b.validFrom || b.validUntil - a.validUntil);
    const explicitPolicies = new Map();
    const pendingPolicies = new Map();
    const evidenceKey = (policy) => JSON.stringify([JSON.stringify([policy.evidenceKey, policy.version])]);
    const classifyFree = (event) => {
      const classified = configuredClassifier(event);
      if (classified.freeClass === "review" || classified.freeClass === "free") return classified;
      const raw = String(event.rawModel).trim();
      const model = raw.slice(raw.lastIndexOf("/") + 1).toLowerCase();
      if (model !== "hy4free" && !/^[a-z0-9][a-z0-9._-]*-free$/.test(model)) return classified;
      const route = raw.includes("/") ? raw.slice(0, raw.lastIndexOf("/")) : "";
      const groupKey = JSON.stringify([event.sourceKind, model, route]);
      const previous = explicitByIdentity.get(groupKey) || [];
      let low = 0,
        high = previous.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (previous[middle].validFrom <= event.coverage.start) low = middle + 1;
        else high = middle;
      }
      let policy;
      for (let i = low - 1; i >= 0; i--) {
        if (previous[i].validUntil > event.coverage.end) {
          policy = previous[i];
          break;
        }
      }
      /** @type {import("./achievement-free-policy.js").AchievementFreePolicy} */
      const value = {
        evidenceKey: `explicit-free:${digest([event.sourceKind, raw, event.coverage])}`,
        version: "1",
        validFrom: event.coverage.start,
        validUntil: event.coverage.end + 1,
        sourceKind: event.sourceKind,
        model: raw,
        route,
        freeClass: "free",
        type: "explicit-free-identity",
      };
      const reused = Boolean(policy);
      if (!policy) [policy] = validateAchievementFreePolicies([value]);
      if (
        configuredPolicies.length &&
        createAchievementFreeClassifier({ policies: [...configuredPolicies, policy] })(event).freeClass !== "free"
      )
        return { freeClass: "unknown", freeEvidenceKey: null };
      if (reused) return { freeClass: "free", freeEvidenceKey: evidenceKey(policy) };
      const pendingKey = `pending-explicit:${groupKey}`;
      const pending = pendingPolicies.get(pendingKey);
      pendingPolicies.set(pendingKey, {
        ...policy,
        validFrom: Math.min(pending?.validFrom ?? policy.validFrom, policy.validFrom),
        validUntil: Math.max(pending?.validUntil ?? policy.validUntil, policy.validUntil),
      });
      return { freeClass: "free", freeEvidenceKey: pendingKey };
    };
    for (const value of validateAchievementFreePolicies(policies))
      archive.putEvidence({ kind: "free-policy", key: JSON.stringify([value.evidenceKey, value.version]), value });
    const aliases = Object.fromEntries(
      archive.readEvidence("repository").map(({ key, value }) => [key, value.commonKey]),
    );
    const evidenceBySourceEvent = new Map();
    const evidenceWarnings = [];
    const sources =
      since === undefined
        ? this.usageStore.database.prepare("SELECT * FROM source_files WHERE kind='hermes' ORDER BY path").all()
        : [];
    for (const source of sources) {
      try {
        await streamHermesDbEvents(
          String(source.path),
          { id: String(source.home_id), label: String(source.home_label), path: String(source.home_path) },
          (event) => {
            evidenceBySourceEvent.set(event.sourceEventId, {
              ...event.achievementEvidence,
              sourcePath: String(source.path),
              observedAt: cutoff,
            });
          },
          {},
        );
      } catch (error) {
        // Missing archived source files do not invalidate the already verified usage snapshot.
        evidenceWarnings.push({ source: String(source.path), code: error.code || "SOURCE_EVIDENCE_UNAVAILABLE" });
      }
    }
    const checkpoints = archive.readCheckpoints();
    const identity = createAchievementIdentity({ pricingModels, repositoryAliases: aliases });
    // Capture candidates in the same (possibly sliced) pass, including future
    // and excluded rows. Preserve SQLite's path order for ambiguous keys.
    const paths = new Map();
    let pathBudget = 1024 * 1024;
    const onRepository = (key, file) => {
      if (pathBudget < 0 || aliases[key]) return;
      if (paths.has(key)) {
        if (paths.get(key).repository_path !== file) pathBudget = -1;
        return;
      }
      pathBudget -= 128 + 2 * (String(key).length + String(file).length);
      if (pathBudget >= 0) paths.set(key, { repository_key: key, repository_path: file, repository_kind: "git" });
    };
    const factOptions = (reader) => {
      const revision = reader.database.prepare("SELECT revision FROM usage_business_revision WHERE singleton=1").get();
      const stamp = reader.historyProjectionInput || { facts: Number(revision?.revision || 0) };
      return {
        spool,
        rollup,
        builtinAdapters: true,
        onRepository,
        enabledAt: Date.parse(profile.enabledAt),
        usageStart: ACHIEVEMENT_USAGE_START,
        cutoff,
        stamp,
        identity,
        classifyFree,
        evidenceBySourceEvent,
        checkpoints,
        since,
      };
    };
    const finishCapture = (reader, input) => {
      const repositories =
        pathBudget >= 0
          ? paths.values()
          : reader.database
              .prepare(`SELECT DISTINCT repository_key, repository_path, repository_kind FROM events
          WHERE repository_kind='git' ${since === undefined ? "" : "AND timestamp_ms >= ?"} ORDER BY repository_key`)
              .all(...(since === undefined ? [] : [since]));
      const nextTimestamp = reader.database
        .prepare("SELECT MIN(timestamp_ms) n FROM events WHERE timestamp_ms>=?")
        .get(cutoff).n;
      const visibleThrough = reader.database
        .prepare("SELECT MAX(timestamp_ms) n FROM events WHERE timestamp_ms<?")
        .get(cutoff).n;
      return {
        input,
        repositories,
        nextTimestamp: nextTimestamp === null ? null : Number(nextTimestamp),
        visibleThrough: visibleThrough === null ? null : Number(visibleThrough),
      };
    };
    // A proven tail outside every cold interval is already canonical in the hot store.
    const hasCold = Boolean(this.usageStore.database.prepare("SELECT 1 FROM archive_segments LIMIT 1").get());
    const tailHasNativeIds =
      since !== undefined &&
      hasCold &&
      Boolean(
        this.usageStore.database
          .prepare("SELECT 1 FROM events WHERE timestamp_ms>=? AND source_event_id<>'' LIMIT 1")
          .get(since),
      );
    const hotTail =
      since !== undefined &&
      !tailHasNativeIds &&
      !this.usageStore.database.prepare("SELECT 1 FROM archive_segments WHERE end_ms>? LIMIT 1").get(since);
    const capture = (reader) => finishCapture(reader, readAchievementFacts(reader.database, factOptions(reader)));
    const captureInBatches = async (reader, projectFromCwd = false) => {
      const batches = achievementFactBatches(reader.database, { ...factOptions(reader), projectFromCwd }, true);
      try {
        let batch = batches.next();
        while (!batch.done) {
          await checkpoint();
          batch = batches.next();
        }
        return finishCapture(reader, batch.value);
      } finally {
        batches.return(undefined);
      }
    };
    let captured;
    let pinnedHot = false;
    let pinnedCold = false;
    if (checkpoint && spool && hasCold && !hotTail) {
      const scope = await this.usageStore.createHistoryVerificationScope();
      if (scope) {
        let reader;
        try {
          reader = await scope.run(() => this.usageStore.acquirePublishedHistoryReader());
          if (reader) {
            await scope.run(() => reader.withVerifiedRead(() => null));
            // Yield with only the private projection open and outside the verification context.
            captured = await captureInBatches(reader);
            await scope.check();
            pinnedCold = true;
          }
        } finally {
          try {
            reader?.close();
          } finally {
            await scope.close();
          }
        }
      }
    }
    if (
      (checkpoint || (!hotTail && !this.usageStore.database.isTransaction)) &&
      spool &&
      !hasCold &&
      this.usageStore.openedUsageProjectionIdentity &&
      this.usageStore.usageProjectionDatabaseIdentity() === this.usageStore.openedUsageProjectionIdentity &&
      this.usageStore.databaseFile &&
      this.usageStore.databaseFile !== ":memory:"
    ) {
      const database = new DatabaseSync(path.toNamespacedPath(this.usageStore.databaseFile), { readOnly: true });
      try {
        database.exec("BEGIN");
        // A concurrent writer may have registered an archive since the first check.
        if (
          database.prepare("PRAGMA journal_mode").get()?.journal_mode === "wal" &&
          !database.prepare("SELECT 1 FROM archive_segments LIMIT 1").get() &&
          !database
            .prepare(
              "SELECT 1 FROM store_meta WHERE key IN ('history_archive_event_authority','history_archive_event_revisions') LIMIT 1",
            )
            .get()
        ) {
          const reader = { database };
          captured = checkpoint
            ? await captureInBatches(reader, !hotTail)
            : finishCapture(reader, readAchievementFacts(database, { ...factOptions(reader), projectFromCwd: true }));
          pinnedHot = true;
        }
      } finally {
        database.close();
      }
    }
    if (!captured) captured = hotTail ? capture(this.usageStore) : await this.usageStore.withSqlHistoryReader(capture);
    const pendingKeys = new Map();
    for (const [pendingKey, pending] of pendingPolicies) {
      const policy = {
        ...pending,
        evidenceKey: `explicit-free:${digest([
          pending.sourceKind,
          pending.model,
          pending.route,
          pending.validFrom,
          pending.validUntil,
        ])}`,
      };
      explicitPolicies.set(JSON.stringify([policy.evidenceKey, policy.version]), policy);
      pendingKeys.set(pendingKey, evidenceKey(policy));
    }
    for (const [key, value] of explicitPolicies) {
      archive.putEvidence({ kind: "free-policy", key, value });
      policyMap.set(key, value);
    }
    // Repository resolution starts after every capture reader has been released.
    const resolveRepository = createCommonRepositoryResolver();
    for (const repository of captured.repositories) {
      const key = String(repository.repository_key);
      if (aliases[key] || repository.repository_kind !== "git") continue;
      const resolved = await resolveRepository(String(repository.repository_path));
      if (resolved.commonKey) {
        aliases[key] = resolved.commonKey;
        archive.putEvidence({
          kind: "repository",
          key,
          value: { commonKey: resolved.commonKey, ...resolved.evidence },
        });
      }
    }
    const facts = [];
    let factCount = 0;
    // Preserve the canonical JSON digest without building a second full history or a history-sized string.
    const inputHash = createHash("sha256").update('{"facts":[');
    for (const { revision: _revision, ...fact } of rollup ? [] : spool ? spool.sortedFacts() : captured.input.facts) {
      fact.repositoryKey = aliases[fact.repositoryKey] || fact.repositoryKey;
      fact.freeEvidenceKey = pendingKeys.get(fact.freeEvidenceKey) || fact.freeEvidenceKey;
      fact.revision = digest(fact);
      if (factCount++) inputHash.update(",");
      inputHash.update(JSON.stringify(fact));
      if (consumeFact) consumeFact(fact);
      else facts.push(fact);
      if (checkpoint && factCount % 256 === 0) await checkpoint();
    }
    archive.saveCheckpoints(
      captured.input.sourceCheckpoints.map((value) => ({ kind: "hermes-cumulative", key: value.key, value })),
      { expected: checkpoints },
    );
    const operations = archive.readOperations();
    const context = {
      usageStart: ACHIEVEMENT_USAGE_START,
      identity: ACHIEVEMENT_IDENTITY_VERSION,
      aliases: Object.entries(aliases).sort(([a], [b]) => a.localeCompare(b)),
      policies: [...policyMap.keys()].sort(),
      rules: ACHIEVEMENT_RULES_VERSION,
      calendar: closedAchievementPeriods(cutoff, profile.timeZone),
      operations,
    };
    const inputKey = rollup ? null : inputHash.update("],").update(JSON.stringify(context).slice(1)).digest("hex");
    return {
      ...captured.input,
      facts,
      factCount: rollup ? Number(rollup.records) : factCount,
      ...(rollup ? { aliases } : {}),
      inputKey,
      profile: { ...profile, rulesVersion: ACHIEVEMENT_RULES_VERSION, catalogHash },
      usageStart: ACHIEVEMENT_USAGE_START,
      cutoff,
      operations,
      evidenceWarnings,
      nextTimestamp: captured.nextTimestamp,
      visibleThrough: captured.visibleThrough,
      readMode: pinnedCold ? "pinned-cold" : pinnedHot ? "pinned-hot" : hotTail ? "hot-tail" : "canonical-history",
    };
  }

  close() {
    this.archive?.close();
    this.archive = null;
  }
}
