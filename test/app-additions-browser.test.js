import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createUsageServer } from "../src/server.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

test("an internally scrolling distribution, uncut quota control and immediate theme changes work in the real dashboard", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const imports = JSON.parse(await readFile(fixture.importStoreFile, "utf8"));
  const log = `${imports.imports[0].path}/.codex-usage/usage.jsonl`;
  const seed = JSON.parse((await readFile(log, "utf8")).trim().split("\n")[0]);
  await appendFile(
    log,
    `${Array.from({ length: 80 }, (_, index) =>
      JSON.stringify({
        ...seed,
        model: `overflow-model-${index}`,
        session_id: `overflow-${index}`,
        request_id: `overflow-${index}`,
      }),
    ).join("\n")}\n`,
  );
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fixture.close();
  });
  await listenOnFetchPort(server);
  const url = `http://127.0.0.1:${server.address().port}`;
  // Complete acquisition of the expanded fixture before exercising the frozen dashboard.
  const prepared = await fetch(`${url}/api/usage?preset=all`);
  assert.ok(prepared.ok, await prepared.clone().text());
  const { summary } = await prepared.json();
  assert.ok(summary.models.length >= 80);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await context.addInitScript(() => {
    localStorage.setItem("codexUsageAutoRefresh", "off");
    localStorage.setItem("codexUsageTheme", "light");
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await Promise.all([
    page.waitForResponse(
      (response) => {
        const request = new URL(response.url());
        return request.pathname === "/api/usage" && request.searchParams.get("preset") === "all" && response.ok();
      },
      { timeout: 60_000 },
    ),
    page.locator('#presetButtons button[data-preset="all"]').click(),
  ]);
  await page.waitForSelector("#detailList .bar-row");
  const height = () => page.locator("#detailPanel").evaluate((node) => node.getBoundingClientRect().height);
  const beforeSwitch = await height();
  assert.ok(beforeSwitch > 200, "the plot remains readable at desktop height");
  await page.locator('#timelineModes [data-timeline-mode="model"]').click();
  await page.waitForFunction(() => document.querySelectorAll("#detailList button[data-series]").length >= 80);
  const geometry = await page.evaluate(() => {
    const detail = document.getElementById("detailPanel");
    const list = document.querySelector("#detailList");
    return {
      height: detail.getBoundingClientRect().height,
      chartHeight: document.querySelector(".chart-panel").getBoundingClientRect().height,
      scrolls: list.scrollHeight > list.clientHeight,
      thumb: getComputedStyle(list, "::-webkit-scrollbar").width,
      quotaClip: getComputedStyle(document.querySelector("[data-quota-mode]"), "::before").clipPath,
    };
  });
  assert.equal(geometry.height, beforeSwitch, "switching category count keeps the tables in place");
  assert.equal(geometry.height, geometry.chartHeight);
  assert.equal(geometry.scrolls, true);
  assert.equal(geometry.thumb, "8px");
  assert.equal(geometry.quotaClip, "none");
  await mkdir(new URL("../output/additions-ui/", import.meta.url), { recursive: true });
  await page.screenshot({
    path: fileURLToPath(new URL("../output/additions-ui/layout.png", import.meta.url)),
    fullPage: true,
  });

  for (let i = 0; i < 2; i++) {
    const before = await page.locator("html").getAttribute("data-theme");
    await page.locator("#themeToggle").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), before === "light" ? "dark" : "light");
    assert.equal(await page.locator("html").getAttribute("data-theme-transition"), null);
    assert.equal(await page.locator("#themeToggle").isEnabled(), true);
  }
  assert.deepEqual(errors, []);
});
