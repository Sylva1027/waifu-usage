import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createUsageContractFixture } from "../test-support/usage-contract-fixture.mjs";

test("a no-price bundle imported by Waifu fixes its chosen catalog before live and frozen HTTP queries", async (t) => {
  const fixture = createUsageContractFixture();
  const { UsageStore } = await import("../src/usage-store.js");
  const { publishHistoryArchiveBundle, publishHistoryArchiveImport } = await import("../src/history-archive.js");
  const { createHistoryArchiveImportServer } = await import("../src/server.js");
  const { getPricingCatalog, setPricingCatalog } = await import("../src/pricing.js");
  const { listenOnFetchPort } = await import("../test-support/fetch-port.mjs");
  const original = getPricingCatalog();
  const donor = new UsageStore(fixture.options);
  let server;
  t.after(async () => {
    await server?.close();
    donor.close();
    setPricingCatalog(original);
    fixture.close();
  });
  await donor.sync();
  const bundle = path.join(fixture.root, "no-price-bundle");
  const published = await publishHistoryArchiveBundle(donor.database, bundle, {
    pricingCatalog: null,
    serviceTierSnapshot: null,
  });
  assert.equal(published.manifest.formatVersion, 3);
  const mainManifest = JSON.parse(await readFile(path.join(bundle, published.manifest.main.manifestFile), "utf8"));
  assert.equal(mainManifest.pricing, null);
  const directory = path.join(fixture.root, "no-price-import");
  await publishHistoryArchiveImport(bundle, directory);
  const pricingFile = path.join(fixture.root, "import-pricing.json");
  await writeFile(pricingFile, JSON.stringify({ ...original, checkedAt: "2026-11-16", usdToCnyRate: 7 }));
  let externalRefreshes = 0;
  server = await createHistoryArchiveImportServer(directory, {
    homeDir: fixture.root,
    pricingFile,
    env: {},
    automaticDiscoveryEnabled: false,
    pricingFetcher: async () => {
      externalRefreshes++;
      throw new Error("unexpected imported pricing refresh");
    },
  });
  const chosen = getPricingCatalog();
  await listenOnFetchPort(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (route) => {
    const response = await fetch(base + route);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const initial = await get("/api/usage?preset=all&view=dashboard");
  assert.equal(initial.summary.totals.total, 310);
  assert.ok(initial.summary.costEstimate.totalUsd > 0);
  assert.equal(initial.pricingCatalog.version, chosen.version);
  const frozen = await get("/api/usage?preset=all&view=dashboard&freeze=1");
  assert.ok(frozen.snapshotId);
  const changed = structuredClone(chosen);
  changed.checkedAt = "2026-11-17";
  changed.usdToCnyRate = 21;
  for (const model of Object.values(changed.models))
    for (const rates of [model.short, model.long, model.fast?.short, model.fast?.long].filter(Boolean))
      for (const field of ["input", "cachedInput", "cacheWrite", "output"]) rates[field] *= 3;
  const liveCatalog = setPricingCatalog(changed);
  assert.notEqual(liveCatalog.version, chosen.version);
  await writeFile(pricingFile, JSON.stringify(changed));
  for (const route of [
    "/api/usage?preset=all&view=dashboard",
    `/api/usage?preset=all&view=dashboard&snapshot=${frozen.snapshotId}`,
  ]) {
    const data = await get(route);
    assert.equal(data.pricingCatalog.version, chosen.version);
    assert.deepEqual(data.summary.costEstimate, initial.summary.costEstimate);
  }
  assert.equal((await get("/api/pricing")).version, chosen.version);
  const refresh = await fetch(`${base}/api/pricing/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(refresh.status, 405);
  assert.equal((await refresh.json()).code, "IMPORT_PRICING_READ_ONLY");
  assert.equal(externalRefreshes, 0);
  await assert.rejects(access(path.join(directory, "runtime.sqlite.achievements.sqlite")), { code: "ENOENT" });
});

test("closing a published reader retains the source projection, quote inputs and borrowed period cache", async (t) => {
  const fixture = createUsageContractFixture();
  const { UsageStore } = await import("../src/usage-store.js");
  const owner = new UsageStore(fixture.options);
  let reader;
  t.after(() => {
    reader?.close();
    owner.close();
    fixture.close();
  });
  await owner.sync();
  await owner.dashboardHistory(fixture.filters, { includeDetails: true });
  const slot = owner.summaryProjectionCache;
  const inputs = slot?.quoteInputs;
  assert.ok(inputs?.complete);
  assert.equal(inputs.active, true);
  const length = inputs.length;
  reader = owner.acquirePublishedHotReader();
  assert.notEqual(reader.summaryProjectionCache, slot);
  assert.notEqual(reader.summaryProjectionCache.projection, slot.projection);
  assert.notEqual(reader.summaryProjectionCache.projection.timeline[0], slot.projection.timeline[0]);
  assert.equal(reader.summaryProjectionCache.quoteInputs, null);
  assert.notEqual(reader.eventCostMemo, owner.eventCostMemo);
  const shared = new Map();
  reader.borrowPeriodComparisonCache(shared);
  const database = reader.database;
  await reader.dashboardHistory(fixture.filters, { includeDetails: true });
  assert.ok(shared.size > 0);
  const cachedPeriods = [...shared];
  database.exec("ROLLBACK");
  reader.close();
  reader.close();
  assert.equal(database.isOpen, false);
  assert.deepEqual([...shared], cachedPeriods);
  assert.equal(owner.database.prepare("SELECT COUNT(*) AS n FROM events").get().n, 4);
  assert.equal(owner.summaryProjectionCache, slot);
  assert.equal(owner.summaryProjectionCache.quoteInputs, inputs);
  assert.equal(inputs.active, true);
  assert.equal(inputs.length, length);
  owner.close();
  assert.equal(inputs.active, false, "only the source owner releases its quote inputs");
});
