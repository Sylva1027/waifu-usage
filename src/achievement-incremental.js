import { achievementDayIdentity } from "./achievement-calendar.js";
import { ACHIEVEMENT_CATALOG } from "./achievement-catalog.js";
import { evaluateCalendarAchievements } from "./achievement-evaluate-calendar.js";
import { evaluateCumulativeAchievements } from "./achievement-evaluate-cumulative.js";
import { evaluateMetaAchievements, evaluateOperationAchievements } from "./achievement-evaluate-operations.js";

function cumulativeKey(fact) {
  return JSON.stringify([
    fact.modelId,
    fact.providerId,
    fact.harnessId,
    fact.sessionKey,
    fact.repositoryKey,
    fact.freeClass,
  ]);
}

function calendarKey(fact, timeZone) {
  const first = achievementDayIdentity(fact.coverage.start, timeZone);
  const last = fact.coverage.start === fact.coverage.end ? first : achievementDayIdentity(fact.coverage.end, timeZone);
  return JSON.stringify([first, last, fact.modelId, fact.harnessId, fact.repositoryKey]);
}

function accumulate(buckets, key, fact) {
  const previous = buckets.get(key);
  if (previous) {
    previous.totalTokens = (BigInt(previous.totalTokens) + BigInt(fact.totalTokens)).toString();
    previous.coverage.start = Math.min(previous.coverage.start, fact.coverage.start);
    previous.coverage.end = Math.max(previous.coverage.end, fact.coverage.end);
    return;
  }
  buckets.set(key, {
    modelId: fact.modelId,
    providerId: fact.providerId,
    harnessId: fact.harnessId,
    sessionKey: fact.sessionKey,
    repositoryKey: fact.repositoryKey,
    freeClass: fact.freeClass,
    totalTokens: fact.totalTokens,
    coverage: { start: fact.coverage.start, end: fact.coverage.end },
  });
}

/** Derived in-memory buckets only; canonical events remain exclusively in UsageStore. */
export class AchievementAggregates {
  constructor(timeZone) {
    this.timeZone = timeZone;
    this.cumulative = new Map();
    this.calendar = new Map();
    this.records = 0n;
  }

  append(facts) {
    for (const fact of facts) this.appendFact(fact);
  }

  appendFact(fact) {
    this.records++;
    accumulate(this.cumulative, cumulativeKey(fact), fact);
    accumulate(this.calendar, calendarKey(fact, this.timeZone), fact);
  }

  // Alias resolution happens after releasing the pinned reader. Both bucket
  // keys include repository identity, so merging here is exactly equivalent to
  // resolving every fact before append. Never count a merged bucket as a fact.
  merge(delta, aliases) {
    this.records += delta.records;
    for (const dimension of ["cumulative", "calendar"]) {
      const target = this[dimension];
      for (const [key, fact] of delta[dimension]) {
        const alias = aliases[fact.repositoryKey];
        let nextKey = key;
        if (alias && alias !== fact.repositoryKey) {
          fact.repositoryKey = alias;
          nextKey = dimension === "cumulative" ? cumulativeKey(fact) : calendarKey(fact, this.timeZone);
        }
        if (target.has(nextKey)) accumulate(target, nextKey, fact);
        else target.set(nextKey, fact);
      }
      delta[dimension].clear();
    }
  }

  evaluate({ profile, cutoff, operations, inputKey, usageStart = Date.parse(profile.enabledAt) }, existingAwards) {
    const enabledAt = Date.parse(profile.enabledAt);
    const context = { enabledAt: usageStart, cutoff, timeZone: this.timeZone };
    /** @type {Record<string, bigint>} */
    const values = {
      ...evaluateCumulativeAchievements({ facts: [...this.cumulative.values()] }),
      A31: this.records,
      ...evaluateCalendarAchievements({ ...context, facts: [...this.calendar.values()] }),
      ...evaluateOperationAchievements({
        operations: operations.filter(({ occurredAt }) => {
          const at = typeof occurredAt === "number" ? occurredAt : Date.parse(occurredAt);
          return at >= enabledAt && at < cutoff;
        }),
      }),
    };
    const earned = new Map(ACHIEVEMENT_CATALOG.map(({ id }) => [id, new Set()]));
    for (const { id, tier } of existingAwards) {
      const row = ACHIEVEMENT_CATALOG.find((row) => row.id === id);
      for (const lower of row.tiers.slice(0, row.tiers.indexOf(tier) + 1)) earned.get(id).add(lower);
    }
    const awards = [];
    const accept = (id) => {
      const row = ACHIEVEMENT_CATALOG.find((row) => row.id === id);
      row.tiers.forEach((tier, index) => {
        if (values[id] >= BigInt(row.thresholds[index]) && !earned.get(id).has(tier)) {
          earned.get(id).add(tier);
          awards.push({ id, tier });
        }
      });
    };
    for (const id of Object.keys(values)) accept(id);
    Object.assign(values, evaluateMetaAchievements(earned));
    for (const id of ["A73", "A74", "A75"]) accept(id);
    values.A76 = evaluateMetaAchievements(earned).A76;
    accept("A76");
    return {
      inputKey,
      evaluatedThrough: cutoff,
      awards,
      rows: ACHIEVEMENT_CATALOG.map(({ id, tiers, thresholds }) => ({
        id,
        observedValue: values[id].toString(),
        nextTarget: thresholds[tiers.findIndex((tier) => !earned.get(id).has(tier))] ?? null,
      })),
    };
  }
}
