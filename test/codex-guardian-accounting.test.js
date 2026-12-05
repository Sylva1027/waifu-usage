import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";

import { isQuotaUsage } from "../public/quota-usage.js";
import { codexGuardianSourceEventId, parseCodexGuardianParent } from "../src/codex-guardian.js";
import { createHistoryArchiveCandidate, prepareHistoryArchiveCommit } from "../src/history-archive.js";
import * as waifu from "../src/usage-core.js";
import { UsageSourceProof } from "../src/usage-source-proof.js";
import { buildUsageIndex, buildUsageReport, streamUsageFileEvents } from "../src/usage-sources.js";
import { eventRangeFilter } from "../src/usage-sql.js";
import { UsageStore } from "../src/usage-store.js";
import { UsageStore as LiteUsageStore } from "../src/usage-store-lite.js";
import { createCodexGuardianFixture } from "../test-support/codex-guardian-fixture.mjs";

const scenarios = createCodexGuardianFixture();
const cutoff = Date.parse("2026-12-04T00:00:00.000Z");
const summaryOptions = { preset: "all", calendarZone: "utc", now: "2026-12-05T00:00:00Z" };

function jsonl(rows) {
  return rows.map((row) => `${JSON.stringify(row)}\n`).join("");
}

async function sealUsage(store, archive, startMs, endMs = cutoff) {
  await createHistoryArchiveCandidate(store.database, archive, { startMs, endMs });
  await store.commitHistoryArchiveEvents(await prepareHistoryArchiveCommit(store.database, archive));
}
async function accountingFixture(t, Store = UsageStore) {
  const root = await mkdtemp(path.join(tmpdir(), "codex-guardian-accounting-"));
  const homes = { primary: path.join(root, ".codex"), secondary: path.join(root, "secondary") };
  const options = {
    homeDir: root,
    env: {},
    importDirs: [],
    extraHomes: homes.secondary,
    databaseFile: path.join(root, "usage.sqlite"),
  };

  function open() {
    const store = new Store(options);
    store.sourceProof = new UsageSourceProof();
    store.sourceProof.provider = async () => null;
    store.repositoryResolver = (cwd) => ({ key: `directory:${cwd}`, path: cwd, kind: "directory" });
    return store;
  }

  let store = open();
  t.after(async () => {
    store.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  return {
    root,
    homes,
    options,
    get store() {
      return store;
    },
    reopen() {
      store.close();
      store = open();
    },
    async write(file) {
      const dir = path.join(homes[file.home], "sessions", "2026", "12", file.name.slice(16, 18));
      await mkdir(dir, { recursive: true });
      const filePath = path.join(dir, file.name);
      await writeFile(filePath, jsonl(file.rows));
      return filePath;
    },
  };
}

function assertEvents(events, homes, expected) {
  const namesByHome = new Map(homes.map((home) => [home.id, home.kind === "main" ? "primary" : "secondary"]));
  assert.equal(
    events.reduce((sum, event) => sum + event.total.total, 0),
    expected.total,
  );
  assert.equal(events.length, expected.eventCount);
  const ordinary = events.filter((event) => event.model === "remote-auto-review-parent");
  assert.deepEqual(
    ordinary.map((event) => event.total.total),
    [100, 40],
  );
  const reviews = events.filter((event) => event.model !== "remote-auto-review-parent");
  assert.deepEqual(
    reviews
      .map((event) => [namesByHome.get(event.homeId), event.sessionId, event.timestamp, event.model, event.total.total])
      .sort(),
    [...expected.reviews].sort(),
  );
  return reviews;
}

async function assertAccounting(store, expected) {
  const events = await store.publishedHistoryUsageEvents();
  const reviews = assertEvents(events, store.publishedUsageHomes(), expected);
  assert.equal((await store.summarizeHistory(summaryOptions)).totals.total, expected.total);
  return reviews;
}

async function assertDirectAccounting(options, expected) {
  const report = await buildUsageReport(options);
  const reviews = assertEvents(report.events, report.homes, expected);
  const index = await buildUsageIndex(options);
  const indexed = index.events.map((event) => ({
    homeId: index.strings[event.h],
    sessionId: index.strings[event.s],
    timestamp: new Date(event.t).toISOString(),
    model: index.strings[event.m],
    total: { total: event.total },
    guardianAuxiliary: event.guardianAuxiliary,
  }));
  const indexedReviews = assertEvents(indexed, index.homes, expected);
  return { reviews, indexedReviews };
}

for (const [name, { files, expected }] of Object.entries(scenarios)) {
  test(`Guardian accounting: ${name}`, async (t) => {
    const fixture = await accountingFixture(t);
    for (const file of files) await fixture.write(file);
    await fixture.store.sync();
    const reviews = await assertAccounting(fixture.store, expected);
    if (name === "classifierParentOnly") {
      assert.equal(reviews.some(isQuotaUsage), false);
      fixture.store.registerReadFunctions();
      const filter = eventRangeFilter({ quotaWindow: true });
      const result = fixture.store.database
        .prepare(`SELECT COUNT(*) n FROM events WHERE ${filter.sql}`)
        .get(...filter.params);
      assert.equal(result.n, 0);
      assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM rate_limit_observations").get().n, 0);
    }
  });
}

for (const [name, { files, expected }] of Object.entries(scenarios)) {
  test(`Guardian direct report and index: ${name}`, async (t) => {
    const fixture = await accountingFixture(t);
    for (const file of files) await fixture.write(file);
    const direct = await assertDirectAccounting(fixture.options, expected);
    if (name === "classifierParentOnly") {
      assert.equal(direct.reviews.some(isQuotaUsage), false);
      assert.equal(direct.reviews[0].guardianAuxiliary, true);
      assert.equal(direct.indexedReviews[0].guardianAuxiliary, true);
    }
  });
}

for (const sealed of [false, true]) {
  test(`a late booked Guardian review replaces the ${sealed ? "sealed" : "active"} parent with its input offline`, async (t) => {
    const fixture = await accountingFixture(t);
    const [parent, reviewer] = scenarios.mirrored.files;
    const parentPath = await fixture.write(parent);
    const reviewerPath = await fixture.write(scenarios.reviewerRecordWithoutCount.files[1]);

    await fixture.store.sync();
    await assertAccounting(fixture.store, scenarios.parentOnly.expected);

    const archive = path.join(fixture.root, "guardian-cold.sqlite");
    let archiveBytes;
    if (sealed) {
      await sealUsage(fixture.store, archive, Date.parse(parent.rows[0].timestamp));
      archiveBytes = await readFile(archive);
      assert.equal(fixture.store.publishedUsageEvents().length, 0);
      await assertAccounting(fixture.store, scenarios.parentOnly.expected);
    }

    const offlinePath = path.join(fixture.root, parent.name);
    await rename(parentPath, offlinePath);
    fixture.reopen();
    await fixture.store.sync();
    await assertAccounting(fixture.store, scenarios.parentOnly.expected);

    await appendFile(reviewerPath, jsonl(reviewer.rows.slice(-1)));
    await fixture.store.sync();
    await assertAccounting(fixture.store, scenarios.mirrored.expected);
    const revision = fixture.store.readMetaRaw("history_archive_event_revisions");
    if (sealed) {
      const removed = JSON.parse(revision).revisions.flatMap((entry) => entry.removed);
      assert.deepEqual(
        removed.map(({ payload, count }) => [payload.model, payload.total, count]),
        [["remote-auto-review-reviewer", 7, 1]],
      );
      assert.match(removed[0].payload.source_event_id, /^codex:guardian:[a-f0-9]{64}$/);
      assert.deepEqual(await readFile(archive), archiveBytes);
    }

    const archivedRollouts = path.join(fixture.homes.primary, "archived_sessions");
    await mkdir(archivedRollouts, { recursive: true });
    const relocated = path.join(archivedRollouts, parent.name);
    const relocatedReviewer = path.join(archivedRollouts, reviewer.name);
    if (!sealed) {
      await writeFile(`${relocated}.zst`, zstdCompressSync(Buffer.from(jsonl([...parent.rows, parent.rows.at(-1)]))));
      await writeFile(`${relocatedReviewer}.zst`, zstdCompressSync(await readFile(reviewerPath)));
      await rm(offlinePath);
      await rm(reviewerPath);
    } else {
      await rename(offlinePath, relocated);
      await appendFile(relocated, jsonl(parent.rows.slice(-1)));
      await rename(reviewerPath, relocatedReviewer);
    }
    await fixture.store.sync();
    await assertAccounting(fixture.store, scenarios.mirrored.expected);
    if (!sealed) {
      const bound = fixture.store.database.prepare("SELECT path FROM source_files WHERE path = ?");
      assert.ok(bound.get(`${relocated}.zst`));
      assert.ok(bound.get(`${relocatedReviewer}.zst`));
      assert.equal(bound.get(parentPath), undefined);
      assert.equal(bound.get(reviewerPath), undefined);
    }

    fixture.reopen();
    await fixture.store.sync({ forceFull: true });
    await assertAccounting(fixture.store, scenarios.mirrored.expected);
    if (sealed) assert.deepEqual(await readFile(archive), archiveBytes);
  });
}

test("a booked Guardian reviewer still suppresses a late mirror while the reviewer input is offline", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = scenarios.reviewerOnly.files;
  const parentPath = await fixture.write(parent);
  const reviewerPath = await fixture.write(reviewer);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.reviewerOnly.expected);

  await rename(reviewerPath, path.join(fixture.root, reviewer.name));
  fixture.reopen();
  await appendFile(parentPath, jsonl(scenarios.mirrored.files[0].rows.slice(-1)));
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
});

test("Guardian child evidence crosses a checkpoint and follows accepted ordinary delivery", async (t) => {
  const fixture = await accountingFixture(t);
  const file = scenarios.reviewerRecordWithoutCount.files[1];
  const filePath = await fixture.write(file);
  const source = { id: "fixture-home", kind: "main", path: fixture.homes.primary, label: "Codex" };
  const delivery = [];
  const onGuardian = (evidence) => delivery.push(["guardian", evidence.factId]);
  let checkpoint;
  await streamUsageFileEvents(filePath, source, () => assert.fail("record alone emitted usage"), {
    onGuardian,
    onProgress: (value) => {
      checkpoint = value;
    },
  });
  assert.deepEqual(delivery, []);
  assert.ok(checkpoint);

  await appendFile(filePath, jsonl(scenarios.mirrored.files[1].rows.slice(-1)));
  await streamUsageFileEvents(filePath, source, () => false, { onGuardian, resume: checkpoint });
  assert.deepEqual(delivery, []);

  await streamUsageFileEvents(
    filePath,
    source,
    async (event) => {
      assert.equal(event.usage.total, 7);
      assert.equal(event.guardianAuxiliary, true);
      assert.match(event.sourceEventId, /^codex:guardian-child:[a-f0-9]{64}$/);
      delivery.push(["ordinary", event.sourceEventId]);
    },
    { onGuardian, resume: checkpoint },
  );
  assert.equal(delivery.length, 2);
  assert.deepEqual(delivery[1], ["guardian", delivery[0][1]]);
});

test("a Guardian parent fact stays outside the ordinary cumulative baseline of a later file", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent] = scenarios.parentOnly.files;
  const [meta, context, firstRecord, firstCount, secondRecord, secondCount, review] = parent.rows;
  const laterAt = "2026-12-04T00:00:01.000Z";
  await fixture.write({ ...parent, rows: [meta, context, firstRecord, firstCount, review] });
  await fixture.store.sync();
  assert.deepEqual(
    fixture.store.publishedUsageEvents().map((event) => event.total.total),
    [100, 7],
  );

  await fixture.write({
    ...parent,
    name: parent.name.replace(parent.name.slice(8, 27), laterAt.slice(0, 19).replaceAll(":", "-")),
    rows: [
      { ...meta, timestamp: laterAt, payload: { ...meta.payload, timestamp: laterAt } },
      { ...context, timestamp: laterAt },
      { ...secondRecord, timestamp: laterAt },
      { ...secondCount, timestamp: laterAt },
    ],
  });
  await assertDirectAccounting(fixture.options, scenarios.parentOnly.expected);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.parentOnly.expected);
});

test("conflicting mirror components preserve the ordinary reviewer and produce a diagnostic in every reader", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = structuredClone(scenarios.mirrored.files);
  parent.rows.at(-1).payload.token_usage.input_tokens = 6;
  parent.rows.at(-1).payload.token_usage.output_tokens = 1;
  await fixture.write(parent);
  await fixture.write(reviewer);
  const expected = scenarios.reviewerOnly.expected;
  await assertDirectAccounting(fixture.options, expected);
  for (const api of [buildUsageReport, buildUsageIndex]) {
    const result = await api(fixture.options);
    assert.ok(result.warnings.some((warning) => warning.includes("conflicting response")));
  }
  await fixture.store.sync();
  await assertAccounting(fixture.store, expected);
  assert.ok(fixture.store.warnings.some((warning) => warning.includes("conflicting response")));
});

test("the Guardian reader upgrade marks a sealed legacy reviewer without counting its mirror", async (t) => {
  const fixture = await accountingFixture(t, LiteUsageStore);
  const [parent, reviewer] = scenarios.mirrored.files;
  await fixture.write({ ...parent, rows: parent.rows.slice(0, -1) });
  await fixture.write({
    ...reviewer,
    rows: reviewer.rows.filter((row) => row.payload.type !== "task_started"),
  });
  await fixture.store.sync();
  const legacyRows = fixture.store.publishedUsageEvents();
  assertEvents(legacyRows, fixture.store.publishedUsageHomes(), scenarios.mirrored.expected);
  assert.ok(legacyRows.every((event) => !event.guardianAuxiliary));
  const archive = path.join(fixture.root, "guardian-legacy.sqlite");
  await sealUsage(fixture.store, archive, Date.parse(parent.rows[0].timestamp), cutoff + 1000);
  const original = await readFile(archive);
  for (const file of [parent, reviewer]) {
    const filePath = await fixture.write(file);
    const info = await stat(filePath);
    fixture.store.database
      .prepare("UPDATE source_files SET size=?,mtime_ms=? WHERE path=?")
      .run(info.size, info.mtimeMs, filePath);
  }
  fixture.store.writeMeta("codex_rollout_reader_version", "response-model-v1");
  fixture.reopen();
  await fixture.store.sync();
  const [restored] = await assertAccounting(fixture.store, scenarios.mirrored.expected);
  assert.equal(restored.guardianAuxiliary, true);
  assert.deepEqual(await readFile(archive), original);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 0);
  const report = await waifu.buildUsageReport(fixture.options);
  assertEvents(report.events, report.homes, scenarios.mirrored.expected);
  const index = await waifu.buildUsageIndex(fixture.options);
  assert.equal(waifu.summarizeUsageIndex(index, summaryOptions).totals.total, 147);

  const liveReviewer = await fixture.write(reviewer);
  const archivedRollouts = path.join(fixture.homes.primary, "archived_sessions");
  await mkdir(archivedRollouts, { recursive: true });
  await writeFile(path.join(archivedRollouts, `${reviewer.name}.zst`), zstdCompressSync(await readFile(liveReviewer)));
  await rm(liveReviewer);
  fixture.reopen();
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  assert.deepEqual(await readFile(archive), original);
});

test("a late reviewer withdraws only its matching sealed parent fact at a shared timestamp", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = scenarios.mirrored.files;
  const matching = structuredClone(parent.rows.at(-1));
  matching.timestamp = parent.rows.at(-2).timestamp;
  const unrelated = structuredClone(matching);
  unrelated.payload.response_id = "resp-unrelated-guardian";
  await fixture.write({ ...parent, rows: [...parent.rows.slice(0, -1), matching, unrelated] });
  await fixture.store.sync();

  const otherReview = [...scenarios.parentOnly.expected.reviews[0]];
  otherReview[2] = matching.timestamp;
  await assertAccounting(fixture.store, { total: 154, eventCount: 4, reviews: [otherReview, otherReview] });

  const archive = path.join(fixture.root, "guardian-collision.sqlite");
  await sealUsage(fixture.store, archive, Date.parse(parent.rows[0].timestamp));
  const original = await readFile(archive);
  await fixture.write(reviewer);
  await fixture.store.sync();
  await assertAccounting(fixture.store, {
    total: 154,
    eventCount: 4,
    reviews: [otherReview, scenarios.mirrored.expected.reviews[0]],
  });
  const revision = JSON.parse(fixture.store.readMetaRaw("history_archive_event_revisions"));
  const removed = revision.revisions.flatMap((entry) => entry.removed);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].count, 1);
  const matchedId = codexGuardianSourceEventId(
    parseCodexGuardianParent(matching, fixture.store.publishedUsageHomes()[0].id, parent.rows[0].payload.id),
  );
  assert.equal(removed[0].payload.source_event_id, matchedId);
  assert.equal(removed[0].payload.timestamp_ms, Date.parse(matching.timestamp));
  assert.deepEqual(await readFile(archive), original);
});

test("interrupted Guardian publication retries its durable ordinary evidence with both inputs offline", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = scenarios.mirrored.files;
  const parentPath = await fixture.write(parent);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.parentOnly.expected);

  const replace = fixture.store.replaceFile;
  const interruption = new Error("injected Guardian publication failure");
  t.mock.method(fixture.store, "replaceFile", function (file, options) {
    if (file.guardianAuxiliary) throw interruption;
    return replace.call(this, file, options);
  });
  const reviewerPath = await fixture.write(reviewer);
  await assert.rejects(fixture.store.sync(), (error) => error === interruption);
  assert.equal(
    fixture.store.database
      .prepare("SELECT COUNT(*) n FROM events WHERE source_event_id GLOB 'codex:guardian-child:*'")
      .get().n,
    1,
  );
  await assert.rejects(fixture.store.publishedHistoryUsageEvents(), { code: "SOURCE_DEPENDENCY_PENDING" });

  await rename(parentPath, path.join(fixture.root, parent.name));
  await rename(reviewerPath, path.join(fixture.root, reviewer.name));
  fixture.reopen();
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
});

test("an ordinary reviewer without TaskStarted attribution leaves the parent fact booked", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, original] = scenarios.mirrored.files;
  const reviewer = structuredClone(original);
  delete reviewer.rows.find((row) => row.payload.type === "task_started").payload.turn_attribution;
  await fixture.write(parent);
  await fixture.write(reviewer);
  const expected = {
    total: 154,
    eventCount: 4,
    reviews: [...scenarios.parentOnly.expected.reviews, ...scenarios.reviewerOnly.expected.reviews],
  };
  await fixture.store.sync();
  await assertAccounting(fixture.store, expected);
  const direct = await assertDirectAccounting(fixture.options, expected);
  const directReviewer = direct.reviews.find((event) => event.sessionId === reviewer.rows[0].payload.id);
  assert.equal(Boolean(directReviewer.guardianAuxiliary), false);
});

async function writeArchived(fixture, file) {
  const directory = path.join(fixture.homes[file.home], "archived_sessions");
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, file.name);
  await writeFile(filePath, jsonl(file.rows));
  return filePath;
}

test("a Guardian rollout present in both roots is accounted once in every path", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = scenarios.mirrored.files;
  const parentPath = await fixture.write(parent);
  const parentCopy = await writeArchived(fixture, parent);
  const reviewerPath = await fixture.write(reviewer);
  const reviewerCopy = await writeArchived(fixture, reviewer);
  const direct = await assertDirectAccounting(fixture.options, scenarios.mirrored.expected);

  await fixture.store.sync();
  const reviews = await assertAccounting(fixture.store, scenarios.mirrored.expected);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 3);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM rate_limit_observations").get().n, 0);
  const stored = fixture.store.database
    .prepare("SELECT source_event_id,model,total FROM events ORDER BY total DESC,model")
    .all();
  assert.deepEqual(
    stored.map((row) => [row.model, row.total]),
    [
      ["remote-auto-review-parent", 100],
      ["remote-auto-review-parent", 40],
      ["remote-auto-review-reviewer", 7],
    ],
    "the parent stays split into its two ordinary facts and the reviewer contributes exactly one child fact",
  );
  const reviewIds = stored
    .filter((row) => row.model === "remote-auto-review-reviewer")
    .map((row) => row.source_event_id);
  assert.deepEqual(
    stored.filter((row) => row.model === "remote-auto-review-parent").map((row) => row.source_event_id),
    ["", ""],
    "ordinary parent facts keep their legacy empty event id",
  );
  assert.match(reviewIds[0], /^codex:guardian-child:[a-f0-9]{64}$/);
  assert.equal(reviews.length, scenarios.mirrored.expected.reviews.length);
  assert.equal(direct.reviews.length, reviews.length, "the direct report keeps the same reviewer attribution");
  assert.equal(reviews[0].sessionId, reviewer.rows[0].payload.id);
  assert.equal(reviews[0].timestamp, "2026-12-04T00:00:00.100Z");
  // The internal Guardian binding is an auxiliary source, not a rollout copy to collapse.
  assert.ok(
    fixture.store.database
      .prepare("SELECT 1 FROM source_files WHERE path=?")
      .get(path.join(fixture.homes.primary, ".waifu-guardian-usage")),
    "Guardian auxiliary evidence survives duplicate collapse",
  );
  assert.ok(
    fixture.store.database.prepare("SELECT 1 FROM source_files WHERE path=?").get(parentPath),
    "the live parent remains the retained source",
  );
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(parentCopy).n, 0);
  assert.equal(
    fixture.store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(reviewerPath).n,
    1,
  );
  assert.equal(
    fixture.store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(reviewerCopy).n,
    0,
  );

  // A later refresh and a restart with both roots still present must not re-book the copies.
  await fixture.store.sync({ forceFull: true });
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  fixture.reopen();
  await fixture.store.sync({ forceFull: true });
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 3);
  assert.equal(await fixture.store.summarizeHistory(summaryOptions).then((summary) => summary.totals.total), 147);
});

test("parent-only Guardian usage duplicated across roots stays at 147 in every path", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent] = scenarios.parentOnly.files;
  await fixture.write(parent);
  await writeArchived(fixture, parent);
  await assertDirectAccounting(fixture.options, scenarios.parentOnly.expected);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.parentOnly.expected);
  assert.equal(
    fixture.store.database.prepare("SELECT COUNT(*) n FROM events").get().n,
    3,
    "two ordinary parent facts plus the auxiliary booked review fact",
  );
  await fixture.store.sync({ forceFull: true });
  await assertAccounting(fixture.store, scenarios.parentOnly.expected);
});

test("Guardian duplicate facts already indexed converge on a supported refresh", async (t) => {
  const fixture = await accountingFixture(t);
  const [parent, reviewer] = scenarios.mirrored.files;
  await fixture.write(parent);
  await fixture.write(reviewer);
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  const archived = path.join(fixture.homes.primary, "archived_sessions");
  await mkdir(archived, { recursive: true });
  const copy = path.join(archived, parent.name);
  await writeFile(copy, jsonl(parent.rows));
  const home = fixture.store.homes[0];
  await fixture.store.replaceFile({
    filePath: copy,
    source: { id: home.id, kind: home.kind, label: home.label, path: home.path },
    info: await stat(copy),
  });
  const duplicated = fixture.store.database.prepare("SELECT SUM(total) s, COUNT(*) n FROM events").get();
  assert.deepEqual([duplicated.s, duplicated.n], [287, 5], "the legacy duplicate is present");
  await fixture.store.sync();
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM events").get().n, 3);
  assert.equal(fixture.store.database.prepare("SELECT COUNT(*) n FROM source_files WHERE path=?").get(copy).n, 0);
  const replaced = fixture.store.database
    .prepare("SELECT occurrence_count FROM history_replaced_facts WHERE fact_table='events'")
    .all();
  assert.deepEqual(
    replaced.map((row) => row.occurrence_count),
    [1, 1],
    "the removed parent duplicate facts remain recoverable",
  );
  fixture.reopen();
  await fixture.store.sync({ forceFull: true });
  await assertAccounting(fixture.store, scenarios.mirrored.expected);
});
