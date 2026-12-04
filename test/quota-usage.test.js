import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createQuotaSourceTracker, isQuotaUsage } from "../public/quota-usage.js";
import { estimateEventCost } from "../src/pricing.js";
import { quotaSourceResolver } from "../src/quota-usage-source.js";
import { buildUsageReport, buildUsageIndex } from "../src/usage-sources.js";
import { eventRangeFilter } from "../src/usage-sql.js";
import { UsageStore } from "../src/usage-store.js";
import { createCodexGuardianFixture } from "../test-support/codex-guardian-fixture.mjs";

test("quota candidates retain namespaces and reject explicit non-plan sources", () => {
  for (const model of ["gpt-9", "GPT-10-codex", "codex/gpt-6-sol", "openai/gpt-5.1", "o3", "codex-mini-latest"]) {
    assert.equal(isQuotaUsage({ model }), true, model);
    for (const quotaSource of ["api", "external", "credits"]) assert.equal(isQuotaUsage({ model, quotaSource }), false);
  }
  for (const model of [
    "gpt-oss-120b",
    "gpt-anything",
    "deepseek-flash",
    "step-5-preview",
    "provider/gpt-6-sol",
    "provider/codex-auto-review",
    "codex-auto-review-other",
  ]) {
    assert.equal(isQuotaUsage({ model }), false, model);
  }
});

test("free reviews retain usage during inferred credits but not explicit external or API calls", () => {
  for (const model of [
    "codex-auto-review",
    " CODEX-AUTO-REVIEW ",
    "codex/codex-auto-review",
    "openai/codex-auto-review",
  ]) {
    for (const quotaSource of [undefined, "plan", "unknown", "credits"])
      assert.equal(isQuotaUsage({ model, quotaSource }), true);
    for (const quotaSource of ["api", "external"]) assert.equal(isQuotaUsage({ model, quotaSource }), false);
  }
});

test("Guardian quota eligibility and free-review pricing agree across direct and stored facts", async (t) => {
  for (const [model, provider, quotaAllowed] of [
    ["codex-auto-review", "openai", true],
    ["codex-auto-review", "external-provider", false],
    ["gpt-5.6-luna", "openai", false],
  ]) {
    const root = await mkdtemp(path.join(tmpdir(), "guardian-quota-"));
    const options = { homeDir: root, env: {}, importDirs: [], databaseFile: path.join(root, "index.sqlite") };
    const store = new UsageStore(options);
    t.after(async () => {
      store.close();
      await rm(root, { recursive: true, force: true });
    });
    const [file] = createCodexGuardianFixture().parentOnly.files;
    const directory = path.join(root, ".codex", "sessions");
    await mkdir(directory, { recursive: true });
    file.rows[0].payload.model_provider = provider;
    file.rows.at(-1).payload.guardian.model = model;
    await writeFile(path.join(directory, file.name), file.rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const report = await buildUsageReport(options);
    const index = await buildUsageIndex(options);
    const reported = report.events.find((event) => event.guardianAuxiliary);
    const indexed = index.events.find((event) => event.guardianAuxiliary);
    assert.equal(reported.total.total, 7);
    assert.equal(indexed.total, 7);
    assert.equal(isQuotaUsage(reported), quotaAllowed, model + ":" + provider);
    assert.equal(isQuotaUsage({ ...indexed, model: index.strings[indexed.m] }), quotaAllowed, model + ":" + provider);
    await store.sync();
    const stored = (await store.publishedHistoryUsageEvents()).find((event) => event.guardianAuxiliary);
    assert.equal(isQuotaUsage(stored), quotaAllowed, model + ":" + provider);
    store.registerReadFunctions();
    const filter = eventRangeFilter({ quotaWindow: true });
    assert.equal(
      store.database
        .prepare(`SELECT COUNT(*) n FROM events WHERE model=? AND ${filter.sql}`)
        .get(model, ...filter.params).n,
      Number(quotaAllowed),
    );
    if (model === "codex-auto-review") assert.equal(estimateEventCost(stored).totalUsd, 0);
  }
});

test("credits require local availability and exhausted-window evidence, then end at reset or recovery", () => {
  const track = createQuotaSourceTracker();
  const snapshot = (time, used, credits = false) => ({
    timestamp: new Date(time).toISOString(),
    type: "event_msg",
    payload: {
      type: "token_count",
      rate_limits: {
        limit_id: "codex",
        credits: { has_credits: credits },
        primary: { used_percent: used, window_minutes: 300, resets_at: 1000 },
      },
    },
  });
  assert.equal(track(snapshot(100, 100)).quotaSource, "unknown");
  assert.equal(track(snapshot(200, 100, true)).quotaSource, "credits");
  assert.equal(track({ timestamp: new Date(1000000).toISOString() }).quotaSource, "unknown");
  assert.equal(track(snapshot(300, 100, true)).quotaSource, "credits");
  assert.equal(track(snapshot(400, 1, true)).quotaSource, "plan");
});

test("bounded local credits evidence applies across threads without leaking across homes", () => {
  const resolve = quotaSourceResolver([
    { homeId: "h", sessionId: "a", timestampMs: 10, quotaSource: "credits", quotaSourceUntil: 30 },
    { homeId: "h", sessionId: "a", timestampMs: 25, quotaSource: "plan" },
  ]);
  assert.equal(resolve("h", "b", 15), "credits");
  assert.equal(resolve("other", "b", 15), "unknown");
  assert.equal(resolve("h", "b", 25), "unknown");
  assert.equal(resolve("h", "a", 35), "plan");
  assert.equal(resolve("h", "b", 15, "api"), "api");
});
