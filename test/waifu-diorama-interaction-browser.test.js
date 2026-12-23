import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";

// Keep the input contract testable without any of the local character art.
test("diorama input leaves native controls alone and releases a borrowed pose exactly once", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.setContent(`
    <style>body { margin:0; min-height:200vh } #surface { height:160px; cursor:crosshair }</style>
    <div id="surface"></div>
    <button><span>Action</span></button>
    <input>
    <div data-glass-frame>Chart</div>
    <div id="reserved">Reserved</div>
    <dialog>Reading details</dialog>
  `);
  const code = await readFile(new URL("../scripts/waifu-visuals/diorama-interaction.mjs", import.meta.url), "base64");
  await page.evaluate(async (source) => {
    const { mountInteractions } = await import(source);
    const owner = new AbortController();
    const events = [];
    const actor = mountInteractions({
      signal: owner.signal,
      enabled: () => true,
      exclude: (target) => target.id === "reserved",
      // Deliberately overestimate the contact region so every native
      // control is inside it. The host, not this test actor, has priority.
      hit: () => ({ part: "page", cursor: "grab", drag: true }),
      begin(_zone, point) {
        if (point.x > 500) return;
        let done = false;
        return {
          step: () => !done,
          up: () => {
            done = true;
            events.push("up");
          },
          dispose: () => events.push("dispose"),
        };
      },
      hold: () => events.push("hold"),
      restore: () => events.push("restore"),
    });
    window.probe = { events, owner, actor };
    document.querySelector("button").addEventListener("click", () => events.push("native"));
  }, `data:text/javascript;base64,${code}`);
  const events = () => page.evaluate(() => window.probe.events);
  const cursor = () => page.locator("#surface").evaluate((el) => getComputedStyle(el).cursor);
  const { mouse } = page;
  await page.locator("button span").click();
  await page.locator("input").click();
  await page.keyboard.type("search text");
  assert.equal(await page.locator("input").inputValue(), "search text");
  for (const selector of ["[data-glass-frame]", "#reserved"])
    await page.locator(selector).click({ position: { x: 25, y: 8 } });
  await page.locator("dialog").evaluate((d) => d.show());
  await mouse.click(100, 88);
  await page.locator("dialog").evaluate((d) => d.close());
  await mouse.click(700, 88);
  await page.keyboard.down("Control");
  await mouse.click(100, 88);
  await page.keyboard.up("Control");
  assert.deepEqual(await events(), ["native"]);
  await mouse.move(100, 80);
  assert.equal(await cursor(), "grab");
  await mouse.down();
  assert.equal(await cursor(), "grabbing");
  await mouse.up();
  await page.waitForFunction(() => !window.probe.actor.active);
  assert.equal(await cursor(), "crosshair");
  const once = ["native", "hold", "up", "dispose", "restore"];
  assert.deepEqual(await events(), once);
  await mouse.down();
  await page.evaluate(() => window.scrollBy({ top: 10, behavior: "instant" }));
  await page.waitForFunction(() => !window.probe.actor.active);
  await mouse.up();
  assert.deepEqual(await events(), [...once, "hold", "dispose", "restore"]);
  await mouse.down();
  await page.evaluate(() => window.probe.owner.abort());
  await mouse.up();
  await mouse.click(110, 90);
  assert.equal(await cursor(), "crosshair");
  assert.deepEqual(await events(), [...once, "hold", "dispose", "restore", "hold", "dispose"]);
  assert.deepEqual(errors, []);
});
