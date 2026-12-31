import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { PROVIDER_PROFILES } from "../test-support/release-fixture.mjs";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

// Keep the peak at 14:00 even when this test runs before the first completed hour.
test("pace → hour → model → cost → rates preserves the same peak and source scope", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser");
    return t.skip("No local browser runtime");
  }
  const fixture = await createPaletteFixture();
  const pathToLog = path.join(path.dirname(fixture.homeDir), "palette-workspace", ".codex-usage", "usage.jsonl");
  const first = JSON.parse((await readFile(pathToLog, "utf8")).split("\n")[0]);
  const today = new Date();
  today.setHours(17, 30, 0, 0);
  // HTTP reads use new Date() for the cutoff. Let Date.now() still advance for timeouts.
  t.mock.timers.enable({ apis: ["Date"], now: today.getTime() });
  const origin = performance.now();
  t.mock.method(Date, "now", () => today.getTime() + performance.now() - origin);
  const rows = [];
  const add = (days, hour, model, input) => {
    const time = new Date(today);
    time.setDate(time.getDate() - days);
    time.setHours(hour, 5, 0, 0);
    rows.push(
      JSON.stringify({
        ...first,
        ...PROVIDER_PROFILES[model],
        timestamp: time.toISOString(),
        source: "codex",
        channel: "Codex",
        model,
        session_id: "scope",
        request_id: `entry-${rows.length}`,
        usage: { total: input, input, cached: 0, output: 0 },
      }),
    );
  };
  for (let day = 1; day <= 8; day++) add(day, 8, "gpt-5.6-sol", 50000);
  add(0, 8, "gpt-5.6-sol", 100000);
  add(0, 14, "gpt-5.6-sol", 250000);
  add(0, 14, "glm-5.3", 50000);
  add(0, 14, "solo-unpriced", 15400);
  await writeFile(pathToLog, `${rows.join("\n")}\n`);
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await server.close();
    await fixture.close();
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(9000);
  await page.clock.setFixedTime(today);
  await page.addInitScript(() => {
    localStorage.setItem("codexUsageAutoRefresh", "off");
    localStorage.setItem("codexUsageLocale", "en-US");
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const mode = (id) => page.locator(`[data-timeline-mode="${id}"]`);
  const source = page.locator("#sourcePicker");
  const row = (model) => page.locator(`#detailList [data-series="${model}"]`);
  const slot = page.locator("#clearSlot");
  const series = page.locator("#clearSeries");
  const price = page.locator("#modelRateLink");
  const chart = page.locator("#timelineChart");
  const tooltip = page.locator("#usageTooltip");
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await row("gpt-5.6-sol").waitFor();
  assert.equal(await mode("model").getAttribute("aria-pressed"), "true", "one source with multiple models");
  await mode("channel").click();
  await page.locator("#comparisonSummary").click();
  const plot = page.locator("[data-overview-trend-dialog-plot]");
  const jump = page.locator(".trend-peak");
  const unpin = page.locator(".overview-trend-figure .trend-unpin");
  const interval = page.locator(".trend-interval");
  const latest = await interval.getAttribute("data-slot");
  assert.ok(await unpin.isHidden());
  const beforePin = await plot.boundingBox();
  await jump.click();
  assert.equal(await interval.getAttribute("data-total"), "315400");
  assert.match(await unpin.getAttribute("aria-label"), /Unpin interval.*14:00.*15:00/);
  assert.equal(await jump.getAttribute("data-target"), "latest");
  const marker = await unpin.boundingBox();
  const summary = await page.locator(".overview-trend-summary").boundingBox();
  const topTick = await plot.locator(".overview-trend-axis-tick").boundingBox();
  assert.deepEqual(await plot.boundingBox(), beforePin);
  assert.ok(marker.height <= 24 && marker.y > summary.y + summary.height && marker.y + marker.height < topTick.y);
  assert.ok(Math.abs(marker.x + marker.width - (beforePin.x + beforePin.width)) < 1);
  await page.waitForFunction(
    () => {
      const band = document.querySelector(".overview-trend-selection-band");
      const line = band?.ownerSVGElement.querySelector(".overview-trend-axis");
      // The fixture's selected hour occupies one of the 24 equal time slots.
      return band && line && Math.abs(band.getBoundingClientRect().width - line.getBoundingClientRect().width / 24) < 1;
    },
    undefined,
    { timeout: 3000 },
  );
  assert.equal(await plot.evaluate((node) => node === document.activeElement), true);
  await jump.click();
  assert.equal(await interval.getAttribute("data-slot"), latest);
  assert.ok(await unpin.isHidden());
  const axis = await plot.locator(".overview-trend-axis").boundingBox();
  const y = axis.y + axis.height / 2;
  const endOfHour = (hour) => axis.x + (axis.width * (hour + 1)) / 24;
  await page.mouse.click(endOfHour(14), y);
  await page.mouse.move(endOfHour(8), y);
  assert.match(await unpin.innerText(), /14:00.*15:00/);
  assert.equal(await interval.getAttribute("data-total"), "315400");
  await unpin.click();
  assert.ok(await unpin.isHidden());
  assert.equal(await interval.getAttribute("data-slot"), latest);
  await page.mouse.move(endOfHour(8), y);
  assert.equal(await interval.getAttribute("data-total"), "100000");
  assert.ok(await unpin.isHidden());
  await plot.press("Home");
  await unpin.press("Enter");
  assert.equal(await interval.getAttribute("data-slot"), latest);
  assert.ok(await plot.evaluate((node) => node === document.activeElement));
  await plot.press("Home");
  for (let i = 0; i < 14; i++) await page.keyboard.press("ArrowRight");
  const reading = page.locator(".trend-interval");
  assert.equal(await reading.getAttribute("data-total"), "315400");
  await page.keyboard.press("Enter");
  await slot.waitFor();
  assert.equal(await slot.innerText(), "14:00–15:00");
  assert.equal(await page.locator("#detailSlotTotal").textContent(), "315,400 tokens");
  assert.equal(await mode("model").getAttribute("aria-pressed"), "true");
  await row("gpt-5.6-sol").click();
  await chart.focus();
  for (const text of [await tooltip.innerText(), await chart.getAttribute("aria-label")]) {
    assert.match(text, /250\.00K tokens/);
    assert.match(text, /79\.3%/);
    assert.doesNotMatch(text, /时段合计|Interval total|315,400 tokens|glm-5\.3/);
  }
  await mode("cost").click();
  assert.ok(await row("gpt-5.6-sol").isVisible(), await page.locator("#detailList").innerText());
  assert.equal(await row("gpt-5.6-sol").getAttribute("aria-pressed"), "true");
  await chart.focus();
  const amount = await row("gpt-5.6-sol").locator(".bar-value").textContent();
  assert.ok((await tooltip.innerText()).includes(amount));
  assert.ok((await chart.getAttribute("aria-label")).includes(amount));
  await price.click();
  await page.locator("#pricingDialog").waitFor();
  assert.equal(await page.locator("#pricingSearch").inputValue(), "gpt-5.6-sol");
  const directory = page.locator("#pricingDialog .pricing-directory");
  const lookupHeight = (await directory.boundingBox()).height;
  assert.ok(lookupHeight < 200);
  assert.equal(await page.locator("#showMissingRates").isHidden(), true);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.pricingModel), "gpt-5.6-sol");
  await page.keyboard.press("Enter");
  await page.locator("#modelPricingDialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#modelPricingDialog").waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  assert.equal(await price.evaluate((node) => node === document.activeElement), true);
  await page.locator("#comparisonSummary").click();
  await reading.waitFor();
  assert.equal(await reading.getAttribute("data-total"), "315400");
  assert.ok(await unpin.isVisible());
  await unpin.click();
  assert.equal(await interval.getAttribute("data-slot"), latest);
  await page.keyboard.press("Escape");
  assert.equal(await slot.innerText(), "14:00–15:00");
  await mode("model").click();
  await row("solo-unpriced").click();
  await mode("cost").click();
  assert.equal(await series.innerText(), "solo-unpriced");
  await price.click();
  await page.locator("#pricingDialog").waitFor();
  assert.equal(await page.locator("#pricingSearch").inputValue(), "solo-unpriced");
  await page.locator("#pricingSearch").fill("");
  assert.ok((await directory.boundingBox()).height > 2 * lookupHeight);
  assert.equal(await page.locator("#pricingSearch").evaluate((node) => node === document.activeElement), true);
  await page.keyboard.press("Escape");
  await series.click();
  await slot.click();
  assert.ok((await slot.isHidden()) && (await series.isHidden()));
  await page.locator("#quotaFiveHours:enabled").click();
  await page.locator("#addImportButton").click();
  await source.locator("[data-source-only]").first().waitFor();
  const project = source.locator(".source-choice").filter({ hasText: "palette-workspace" });
  const only = project.locator("[data-source-only]");
  await only.click();
  await page.locator("#quotaFiveHours:disabled").waitFor();
  assert.equal(await page.locator("#quotaWeek").isDisabled(), true);
  assert.equal(await page.locator('[data-preset="today"]').getAttribute("aria-pressed"), "true");
  assert.equal(await source.locator("input:checked").count(), 1);
  assert.ok(await only.evaluate((node) => node === document.activeElement));
  await page.locator("#selectAllSources").click();
  await page.locator("#quotaFiveHours:enabled").waitFor();
  assert.equal(await source.locator("input:not(:checked)").count(), 0);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
});
