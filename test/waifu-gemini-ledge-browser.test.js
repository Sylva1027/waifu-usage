import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { startGeminiHome } from "../scripts/gemini-home-preview.mjs";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { timing } from "../scripts/waifu-visuals/gemini-ledge-cels.mjs";
import { timing as wake } from "../scripts/waifu-visuals/gemini-wake-cels.mjs";

test("Gemini stirs on the same sleeve and puts both boots down before releasing the rim", () => {
  assert.deepEqual(wake.frames[0], { ...timing.frames.at(-1), wind: 0 });
  const grip = wake.frames.findIndex((f) => f.cel === "reach6");
  const step = wake.frames.findIndex((f) => f.cel === "bridge4");
  const balanced = wake.frames.findIndex((f) => f.cel === "balance3");
  const release = wake.frames.findIndex((f) => f.load === 0);
  assert(0 < grip && grip < step && step < balanced && balanced < release);
  for (let n = grip; n < release; n++) {
    const f = wake.frames[n];
    assert(f.contacts?.length && f.load > 0 && f.load <= wake.frames[n - 1].load);
    // The ivory fist on the chain is the pivot throughout the crossing.
    assert.equal(f.x, 167);
    assert(Math.abs(f.y - 248) <= 1);
  }
  assert(wake.frames.slice(release).every((f) => !f.contacts));
  assert(wake.frames.slice(-wake.fps).every((f) => f.take === "rest-a" && f.index === 0));
});

test("Gemini keeps the star until hand contact, then rests on the rim", () => {
  const { frames, count, sleepLoop } = timing;
  assert.equal(frames.length, count);
  const grip = frames.findIndex((f) => f.contacts);
  const both = frames.findIndex((f) => f.contacts?.length >= 2);
  const release = frames.findIndex((f) => f.load === 1);
  assert(grip < both && both < release);
  assert(frames.slice(grip, release).every((f, i) => f.load >= frames[grip + i - 1].load && f.contacts));
  assert(frames.slice(release).every((f) => f.load === 1 && f.contacts?.length >= 2));
  assert(frames.slice(sleepLoop).every((f) => f.sheet === "sleep"));
  assert.deepEqual(frames.at(-1), frames[sleepLoop]);
});

async function openDesk(t, mode) {
  const art = [
    "../output/gemini-home/art/manifest.json",
    "../docs/plans/2026-12-15-waifu-diorama/concepts/gemini-ledge-v1/sleep.png",
  ];
  if (mode === "wake") art.push("../docs/plans/2026-12-15-waifu-diorama/concepts/gemini-wake-v1/rub.png");
  if (!art.every((file) => existsSync(new URL(file, import.meta.url)))) return t.skip("Requires local Gemini drawings");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) return t.skip("No local browser runtime");
  const home = await startGeminiHome(0, mode);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await home.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1512, height: 982 }, reducedMotion: "no-preference" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.goto(`${home.url}desk?theme=light`);
  const doc = page.frameLocator("iframe");
  const cat = doc.locator(`#gemini-${mode}`);
  await doc.locator(`#gemini-${mode}[data-running="true"]`).waitFor({ state: "attached" });
  await page.clock.pauseAt(now + 60000);
  await page.keyboard.press("r");
  assert.equal(await cat.getAttribute("data-frame"), "0");
  return { page, cat, doc, errors };
}

test("Gemini can replay the wake-up after rejoining the actual A swing", async (t) => {
  const desk = await openDesk(t, "wake");
  if (!desk) return;
  const { page, cat, doc, errors } = desk;
  const original = doc.locator("#gemini-home");
  assert.equal(await cat.getAttribute("data-cel"), "sleep4");
  await page.clock.runFor(4500);
  assert.match(await cat.getAttribute("data-cel"), /^yawn/);
  await page.clock.runFor(7050);
  assert.match(await cat.getAttribute("data-cel"), /^bridge/);
  await page.clock.runFor(5700);
  assert.equal(await original.getAttribute("data-take"), "rest-a");
  assert.equal(await original.getAttribute("data-sprite"), "0");
  assert.equal(await cat.isVisible(), false);
  await page.clock.runFor(3000);
  assert.equal(await original.getAttribute("data-take"), "swing");
  await page.keyboard.press("r");
  assert.equal(await cat.getAttribute("data-cel"), "sleep4");
  assert.equal(await original.isVisible(), false);
  assert.deepEqual(errors, []);
});

test("Gemini follows the chart in her sleep and replays from C on the sample desk", async (t) => {
  const desk = await openDesk(t, "ledge");
  if (!desk) return;
  const { page, cat, doc, errors } = desk;
  await page.clock.runFor(14560);
  assert.equal(await cat.getAttribute("data-cel"), "span1");
  assert.equal(await cat.isVisible(), true);
  assert.equal(await doc.locator("#gemini-home").isVisible(), false);
  await page.clock.runFor(9800);
  const distance = () =>
    cat.evaluate((el) => {
      const rim = document.querySelector(".chart-panel").getBoundingClientRect();
      return el.getBoundingClientRect().top - rim.top;
    });
  const before = await distance();
  await cat.evaluate(() => window.scrollTo({ top: 40, behavior: "instant" }));
  await page.clock.runFor(500);
  assert(await cat.evaluate(() => window.scrollY > 0));
  assert(Math.abs((await distance()) - before) < 1);
  await page.clock.runFor(5000);
  assert.match(await cat.getAttribute("data-cel"), /^sleep/);
  await page.keyboard.press("r");
  assert.equal(await cat.evaluate(() => window.scrollY), 0);
  assert.equal(await cat.getAttribute("data-frame"), "0");
  assert.equal(await doc.locator("#gemini-home").isVisible(), true);
  assert.deepEqual(errors, []);
});
