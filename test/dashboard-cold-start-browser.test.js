import assert from "node:assert/strict";
import test from "node:test";
import { buildPreferenceSeedSource, resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { createUsageServer as createLiteServer } from "../src/server-lite.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

async function dashboard(t, { lite = false, paused = false } = {}) {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    t.skip("No local browser runtime");
    return;
  }
  const fixture = await createPaletteFixture();
  const server = (lite ? createLiteServer : createUsageServer)(createPaletteServerOptions(fixture));
  let browser, page;
  const releases = [];
  t.after(async () => {
    for (const release of releases) release();
    await page?.unrouteAll({ behavior: "wait" });
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    locale: "zh-CN",
    timezoneId: "Pacific/Honolulu",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(10_000);
  await page.addInitScript(
    buildPreferenceSeedSource({ skinId: "gemini", theme: "dark", autoRefresh: paused ? "off" : "on" }),
  );
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const url = `http://127.0.0.1:${server.address().port}`;
  async function hold(match) {
    const hit = Promise.withResolvers();
    const release = Promise.withResolvers();
    releases.push(release.resolve);
    await page.route(match, async (route) => {
      hit.resolve();
      await release.promise;
      await route.continue();
    });
    return { hit: hit.promise, release: release.resolve };
  }
  return { page, hold, url, errors };
}

const todayRead = (url) => url.pathname === "/api/usage" && url.searchParams.get("preset") === "today";
const all = '[data-preset="all"]';

test("core accepts live input before optional modules and the first data response", { timeout: 45_000 }, async (t) => {
  const h = await dashboard(t);
  if (!h) return;
  const { page, hold, url, errors } = h;
  const entry = await hold("**/app.js");
  const skins = await hold("**/skin-ui.js");
  const achievements = await hold("**/achievement-dialog.js");
  const today = await hold(todayRead);
  await page.goto(url, { waitUntil: "commit" });
  await entry.hit;
  await page.locator(all).waitFor();
  for (const selector of [
    all,
    "#languageToggle",
    "#dateRangeButton",
    "#manualRefreshButton",
    "#comparisonSummary",
    "#recentValue",
  ])
    assert.ok(await page.locator(selector).isDisabled(), selector);
  entry.release();
  await today.hit;
  await Promise.all([skins.hit, achievements.hit]);
  assert.ok(await page.locator(all).isEnabled());
  assert.ok(await page.locator("#dateRangeButton").isDisabled());
  assert.ok(await page.locator("#themeToggle").isDisabled());
  assert.ok(await page.locator("#quotaFiveHours").isDisabled());
  assert.ok(await page.locator("#quotaWeek").isDisabled());
  await page.locator("#languageToggle").click();
  await page.locator('[data-timeline-mode="model"]').press("Enter");
  assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
  assert.equal(await page.locator('[data-timeline-mode="model"]').getAttribute("aria-pressed"), "true");
  await page.locator(all).click();
  await page.waitForFunction(() => document.querySelector("#totalTokens").textContent === "242.80K");
  assert.ok(await page.locator("#shareToggle").isDisabled());
  assert.ok(await page.locator("#dateRangeButton").isEnabled());
  const oldRead = page.waitForResponse((r) => todayRead(new URL(r.url())));
  today.release();
  await (await oldRead).finished();
  const unread = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/achievements");
  achievements.release();
  assert.ok((await unread).ok());
  await page.locator("#achievementToggle").waitFor();
  skins.release();
  await page.locator("#shareToggle:enabled").waitFor();
  assert.equal(await page.locator("#achievementToggle").count(), 1);
  assert.equal(await page.locator(all).getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#totalTokens").innerText(), "242.80K");
  assert.equal(await page.locator("html").getAttribute("data-skin"), "gemini");
  assert.deepEqual(errors, []);
});

test("late skin and achievement imports leave a disposed dashboard alone", { timeout: 30_000 }, async (t) => {
  const h = await dashboard(t, { paused: true });
  if (!h) return;
  const { page, hold, url, errors } = h;
  const skin = await hold("**/skin-ui.js");
  const awards = await hold("**/achievement-dialog.js");
  await page.goto(url, { waitUntil: "commit" });
  await Promise.all([skin.hit, awards.hit]);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  skin.release();
  awards.release();
  await page.evaluate(async () => {
    await Promise.all([
      import("/skin-ui.js"),
      import("/achievement-dialog.js"),
      import("/achievement-notice.js"),
      import("/achievement-unread.js"),
    ]);
    await new Promise(requestAnimationFrame);
  });
  assert.ok(await page.locator("#skinToggle").isDisabled());
  assert.equal(await page.locator("#achievementToggle, #achievementDialog").count(), 0);
  assert.deepEqual(errors, []);
});

for (const module of ["skin-ui.js", "achievement-dialog.js"]) {
  test(`core survives a failed ${module} import`, async (t) => {
    const h = await dashboard(t);
    if (!h) return;
    const { page, url, errors } = h;
    await page.route(`**/${module}`, (route) => route.abort("failed"));
    await page.goto(url);
    await page.locator(all).click();
    await page.waitForFunction(() => document.querySelector("#totalTokens").textContent === "242.80K");
    if (module === "skin-ui.js") {
      assert.ok(await page.locator("#themeToggle").isDisabled());
      await page.locator("#achievementToggle").waitFor();
      assert.ok(await page.locator("#skinToggle").isDisabled());
      assert.ok(await page.locator("#shareToggle").isDisabled());
    } else {
      await page.locator("#skinToggle:enabled").waitFor();
      assert.equal(await page.locator("#achievementToggle").count(), 0);
    }
    assert.deepEqual(errors, []);
  });
}

test("Waifu holds only snapshot-dependent actions during the first frozen read", {
  timeout: 45_000,
}, async (t) => {
  const h = await dashboard(t, { paused: true });
  if (!h) return;
  const { page, hold, url, errors } = h;
  const first = await hold(todayRead);
  const queries = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/usage") queries.push(u.searchParams);
  });
  await page.goto(url, { waitUntil: "commit" });
  await first.hit;
  for (const selector of [all, "#recentValue", "#recentMenuButton", "#dateRangeButton", "#updatePricingButton"])
    assert.ok(await page.locator(selector).isDisabled(), selector);
  assert.ok(await page.locator(".recent-segment").evaluate((segment) => segment.inert));
  const box = await page.locator(all).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator("#languageToggle").press("Enter");
  assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
  const firstResponse = page.waitForResponse((r) => todayRead(new URL(r.url())));
  first.release();
  const { snapshotId } = await (await firstResponse).json();
  assert.ok(snapshotId);
  const filtered = page.waitForRequest((r) => {
    const u = new URL(r.url());
    return u.pathname === "/api/usage" && u.searchParams.get("preset") === "all";
  });
  await page.locator(all).click();
  assert.equal(new URL((await filtered).url()).searchParams.get("snapshot"), snapshotId);
  await page.waitForFunction(() => document.querySelector("#totalTokens").textContent === "242.80K");
  assert.equal(queries.filter((q) => q.has("freeze")).length, 1);
  const pricing = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/pricing");
  await page.locator("#updatePricingButton").click();
  assert.equal(new URL((await pricing).url()).searchParams.get("snapshot"), snapshotId);
  assert.deepEqual(errors, []);
});

test("Lite accepts range input during its first index read and loads records on refresh", {
  timeout: 45_000,
}, async (t) => {
  const h = await dashboard(t, { lite: true, paused: true });
  if (!h) return;
  const { page, hold, url, errors } = h;
  const first = await hold(todayRead);
  const queries = [];
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (target.pathname === "/api/usage" || target.pathname === "/api/usage/refresh") queries.push(target);
  });
  await page.goto(url, { waitUntil: "commit" });
  await first.hit;
  assert.ok(await page.locator(all).isEnabled());
  assert.ok(await page.locator("#manualRefreshButton").isEnabled());
  await page.locator("#languageToggle").press("Enter");
  assert.equal(await page.locator("html").getAttribute("lang"), "en-US");

  const allResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get("preset") === "all");
  await page.locator(all).click();
  assert.equal((await (await allResponse).json()).code, "USAGE_INDEX_UNAVAILABLE");
  assert.equal(
    queries.some((target) => target.pathname === "/api/usage/refresh"),
    false,
  );

  const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/usage/refresh");
  await page.locator("#manualRefreshButton").click();
  assert.equal((await refreshed).status(), 200);
  await page.waitForFunction(() => document.querySelector("#totalTokens").title === "242,800");
  const lateResponse = page.waitForResponse((response) => todayRead(new URL(response.url())));
  first.release();
  assert.equal((await (await lateResponse).json()).summary.range.preset, "today");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.locator(`${all}.active`).isVisible());
  assert.equal(await page.locator("#totalTokens").textContent(), "242.80K");
  assert.equal(await page.locator("#totalTokens").getAttribute("title"), "242,800");
  assert.ok(
    queries
      .filter((target) => target.pathname === "/api/usage")
      .every(
        ({ searchParams }) =>
          searchParams.get("published") === "1" && !searchParams.has("freeze") && !searchParams.has("snapshot"),
      ),
  );
  assert.deepEqual(errors, []);
});

test("a failed first freeze leaves the range available to retry", async (t) => {
  const h = await dashboard(t, { paused: true });
  if (!h) return;
  const { page, url, errors } = h;
  await page.route(todayRead, (route) => route.fulfill({ status: 503, json: { error: "store busy" } }), { times: 1 });
  await page.goto(url);
  await page.locator("#autoRefreshError:not([hidden])").waitFor();
  assert.ok(await page.locator(all).isEnabled());
  const retry = page.waitForRequest((r) => {
    const u = new URL(r.url());
    return u.pathname === "/api/usage" && u.searchParams.get("preset") === "all";
  });
  await page.locator(all).click();
  assert.equal(new URL((await retry).url()).searchParams.get("freeze"), "1");
  await page.waitForFunction(() => document.querySelector("#totalTokens").textContent === "242.80K");
  assert.ok(await page.locator(all).isEnabled());
  assert.deepEqual(errors, []);
});
