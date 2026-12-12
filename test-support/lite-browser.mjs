import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { resolveBrowserRuntime as resolveLiteBrowserRuntime } from "./browser-runtime.mjs";

export { resolveLiteBrowserRuntime };

// Capture browser timestamps at the actual control transitions, before Playwright polling or IPC.
function observeDashboard() {
  const observer = new MutationObserver(() => {
    const refresh = document.querySelector("#manualRefreshButton:enabled");
    if (!refresh || !document.querySelector('[data-preset="all"]:enabled')) return;
    if (!performance.getEntriesByName("lite-interactive").length) performance.mark("lite-interactive");
    if (refresh.ariaBusy !== "false" || !document.querySelector("#totalTokens")?.title) return;
    if (performance.getEntriesByName("lite-click").length) {
      performance.mark("lite-all");
      observer.disconnect();
    } else if (!performance.getEntriesByName("lite-data").length) {
      performance.mark("lite-data");
    }
  });
  observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["disabled", "aria-busy"] });
  document.addEventListener(
    "click",
    (event) => {
      if (event.isTrusted && event.target.closest('[data-preset="all"]')) performance.mark("lite-click");
    },
    true,
  );
}

async function readDashboard(page, preset, action) {
  const [response] = await Promise.all([
    page.waitForResponse((res) => {
      const url = new URL(res.url());
      return url.pathname === "/api/usage" && url.searchParams.get("preset") === preset;
    }),
    action(),
  ]);
  assert.equal(response.status(), 200, `Lite ${preset} requires a published fixture`);
  const mark = preset === "today" ? "lite-data" : "lite-all";
  await page.waitForFunction((name) => performance.getEntriesByName(name).length > 0, mark);
  const { summary } = await response.json();
  assert.equal(summary.range.preset, preset);
  const title = await page.locator("#totalTokens").getAttribute("title");
  assert.equal(title, summary.totals.total.toLocaleString("en-US"));
  return summary.totals.total;
}

async function measurePage(page, origin) {
  const requests = [];
  const responses = [];
  const errors = [];
  page.on("request", (request) => requests.push(request));
  page.on("response", (response) => responses.push(response));
  page.on("requestfailed", (request) => errors.push(request.url()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(observeDashboard);
  const todayTotal = await readDashboard(page, "today", () => page.goto(origin));
  const initialRequests = new Set(requests);
  assert.equal(await page.locator("html").getAttribute("data-edition"), "lite");
  const allTotal = await readDashboard(page, "all", () => page.locator('[data-preset="all"]').click());
  assert.ok(allTotal > 0);
  assert.ok(await page.locator('[data-preset="all"].active').isVisible());
  await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
  const times = await page.evaluate(() => {
    const at = (name) => performance.getEntriesByName(name)[0].startTime;
    return {
      fcpMs: at("first-contentful-paint"),
      interactiveMs: at("lite-interactive"),
      dataReadyMs: at("lite-data"),
      allReadyMs: at("lite-all") - at("lite-click"),
    };
  });

  const presets = [];
  const paths = requests.map((request) => {
    const { origin: host, pathname, searchParams } = new URL(request.url());
    assert.equal(host, origin);
    assert.equal(request.method(), "GET");
    if (pathname === "/api/usage") {
      assert.equal(searchParams.get("published"), "1");
      assert.equal(searchParams.get("view"), "dashboard");
      for (const key of ["freeze", "snapshot", "trendHistory", "allowIndexed", "refreshIndexed"])
        assert.ok(!searchParams.has(key), key);
      presets.push(searchParams.get("preset"));
    } else if (pathname === "/api/usage-events") {
      assert.equal(searchParams.get("watch"), "0");
    } else if (pathname.startsWith("/api/")) {
      assert.equal(pathname, "/api/imports");
    } else {
      assert.doesNotMatch(pathname, /^\/(?:assets\/|skin|waifu|pricing|achievement|share|overview-trend|i18n|app\.)/i);
    }
    return pathname;
  });
  assert.deepEqual(presets, ["today", "all"]);
  assert.deepEqual(errors, []);
  // Read decoded response bodies only after both measurements. Never wait for the open SSE body.
  let staticBytes = 0;
  let initialStaticBytes = 0;
  for (const response of responses) {
    assert.equal(response.status(), 200, response.url());
    if (new URL(response.url()).pathname.startsWith("/api/")) continue;
    const bytes = (await response.body()).byteLength;
    staticBytes += bytes;
    if (initialRequests.has(response.request())) initialStaticBytes += bytes;
  }
  return {
    ...times,
    todayTotal,
    allTotal,
    initialStaticBytes,
    initialRequestCount: initialRequests.size,
    staticBytes,
    requestCount: paths.length,
    paths,
  };
}

export async function measureLiteBrowser(base, { samples = 1 } = {}) {
  assert.ok(Number.isSafeInteger(samples) && samples > 0, "samples must be a positive integer");
  const { origin, hostname } = new URL(base);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(hostname), "Use a local Lite test server");
  const runtime = await resolveLiteBrowserRuntime();
  assert.ok(runtime, "Set AGENT_USAGE_PLAYWRIGHT_MODULE and AGENT_USAGE_EDGE_PATH for the Lite browser probe");
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const options = { viewport: { width: 1920, height: 1080 }, locale: "en-US", timezoneId: "Asia/Shanghai" };
  const rounds = [];
  try {
    for (let i = 0; i < samples; i++) {
      await wait(450);
      const context = await browser.newContext(options);
      try {
        rounds.push(await measurePage(await context.newPage(), origin));
      } finally {
        await context.close();
      }
    }
    return { browserVersion: browser.version(), ...options, rounds };
  } finally {
    await browser.close();
  }
}
