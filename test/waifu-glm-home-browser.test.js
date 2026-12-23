import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { startGlmHome } from "../scripts/glm-home-preview.mjs";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";

const desktop = { width: 1920, height: 1080 };

async function checkPath(page, stage) {
  const box = await stage.boundingBox();
  const click = (x, y) => page.mouse.click(box.x + x, box.y + y);
  const pose = () => stage.getAttribute("data-pose");
  const book = () => stage.evaluate((canvas) => Array.from(canvas.getContext("2d").getImageData(87, 262, 52, 25).data));

  // Use real pointer hits in the margin. The character canvas is transparent
  // to input, including the portion that passes behind the comparison pane.
  await page.keyboard.press("r");
  assert.equal(await pose(), "1");
  const onGround = await book();
  assert.ok(onGround.some((v, i) => i % 4 === 3 && v > 128));
  await page.clock.fastForward(3000);
  await click(58, 137);
  // Sample the held peek, independent of wall-clock scheduling or the
  // precise exposure on which the walk changes direction.
  for (let step = 0; step < 25 && (await pose()) !== "17-edge"; step++) await page.clock.fastForward(200);
  assert.equal(await pose(), "17-edge");
  assert.deepEqual(await book(), onGround, "The extra steps must leave the book in place");
  await page.clock.fastForward(12000);
  assert.equal(await pose(), "45");

  await click(95, 46);
  await page.clock.fastForward(500);
  assert.ok([40, 41, 42, 43, 44].includes(Number(await stage.getAttribute("data-cel"))));
  await page.clock.fastForward(3000);
  assert.equal(await pose(), "45");

  // R inside the search box is text. Outside the box the same key replays
  // the ordinary eight-second take, without the previously requested detour.
  const search = page.locator("#repositoryComparisonSearch");
  await search.press("r");
  assert.equal(await search.inputValue(), "r");
  assert.equal(await pose(), "45");
  await search.clear();
  await search.blur();
  await page.keyboard.press("r");
  assert.equal(await pose(), "1");
  await page.clock.fastForward(2800);
  const beforePause = await pose();
  assert.notEqual(beforePause, "45");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('#glm-home[data-view="walk"][data-cel="45"]').waitFor();
  await page.keyboard.press("r");
  await page.clock.fastForward(12000);
  assert.equal(await pose(), "45");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator('#glm-home[data-view="walk"]:not([data-cel="45"])').waitFor();
  assert.equal(await pose(), beforePause, "Paused time must not restart or fast-forward the walk");
  await page.clock.fastForward(5400);
  assert.equal(await pose(), "45");
}

async function checkDashboard(page, stage) {
  const box = await stage.boundingBox();
  const beforeScroll = await stage.evaluate((canvas) => canvas.style.maskImage);
  await page.mouse.move(box.x + 95, box.y + 46);
  await page.mouse.wheel(0, 420);
  await page.waitForFunction(
    (previous) => window.scrollY > 0 && document.querySelector("#glm-home").style.maskImage !== previous,
    beforeScroll,
  );
  assert.deepEqual(await stage.boundingBox(), box, "The ribbon stays fixed when the tables scroll");

  const table = page.locator("#repositoryComparisonTable");
  const names = table.locator(".comparison-row-label");
  const search = page.locator("#repositoryComparisonSearch");
  assert.ok((await names.count()) > 1);
  await search.fill("console");
  await page.waitForFunction(
    () => document.querySelectorAll("#repositoryComparisonTable .comparison-row-label").length === 1,
  );
  assert.deepEqual(await names.allTextContents(), ["console"]);
  const detail = table.locator("button[data-period-expand][data-period=all]").first();
  await detail.click();
  assert.equal(await detail.getAttribute("aria-expanded"), "true");
  await detail.click();
  assert.equal(await detail.getAttribute("aria-expanded"), "false");
  await search.clear();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#glm-home[data-view="tail"][data-cel="45"]').waitFor({ state: "attached" });
  await page.setViewportSize(desktop);
  await page.locator('#glm-home[data-view="walk"]').waitFor();
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=light]:not([data-theme-transition])").waitFor();
  await page.locator("#skinToggle").click();
  await page.locator("#resetSkinClassicButton").click();
  await stage.waitFor({ state: "detached" });
  await page.locator("#skinDialog [data-skin-id=glm]").click();
  await page.keyboard.press("Escape");
  await stage.waitFor();
  assert.equal(await stage.count(), 1);
}

test("GLM home takes a book detour, responds to a touch and leaves the dashboard usable", async (t) => {
  // This rehearsal reads a locally exported atlas, outside the product bundle.
  const art = new URL("../output/glm-home/art/", import.meta.url);
  if (!existsSync(new URL("manifest.json", art)) && !existsSync(new URL("sheet.webp", art)))
    return t.skip("Export local GLM art with node scripts/waifu-visuals/glm-home-art.mjs");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const preview = await startGlmHome(0);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await preview.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: desktop, reducedMotion: "no-preference" });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.goto(`${preview.url}?theme=dark`);
  const stage = page.locator("#glm-home");
  await page.locator("html[data-skin=glm][data-theme=dark] #glm-home[data-view=walk]").waitFor();
  await page.locator("#detailList .bar-row").first().waitFor();
  const placement = await stage.evaluate((canvas) => {
    const box = canvas.getBoundingClientRect();
    const band = document.querySelector("#glm-ambient [data-pattern=lower]").getBoundingClientRect();
    const edge = document.querySelector(".period-comparison-panel").getBoundingClientRect().left;
    return {
      size: [box.width, box.height],
      pointer: getComputedStyle(canvas).pointerEvents,
      anchored: Math.abs(box.top + 136 - (band.top + band.height / 2)) <= 1,
      behind: box.left + 74 < edge && edge < box.right && getComputedStyle(canvas).maskImage !== "none",
    };
  });
  assert.deepEqual(placement, { size: [216, 152], pointer: "none", anchored: true, behind: true });
  await page.clock.pauseAt(now + 60000);
  await checkPath(page, stage);
  await page.clock.resume();
  await checkDashboard(page, stage);
  await page.goto(`${preview.url}?still=1`);
  await page.locator("#glm-ambient[data-draped]").waitFor({ state: "attached" });
  assert.equal(await stage.count(), 0);
  assert.deepEqual(errors, []);
});

test("GLM pounce uses the complete take on both real themes with the ribbon behind the glass", async (t) => {
  const art = new URL("../output/glm-pounce-home/art/", import.meta.url);
  if (!existsSync(new URL("manifest.json", art)))
    return t.skip("Run glm-home-art.mjs --pounce to export the local atlas");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) return t.skip("No local browser runtime");
  const preview = await startGlmHome(0, "pounce");
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await preview.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: desktop, reducedMotion: "no-preference" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.goto(`${preview.url}?theme=dark`);
  const stage = page.locator("#glm-home");
  const key = () => stage.getAttribute("data-pose");
  const advance = (ms) => page.clock.fastForward(ms);
  const { frames, join, fps, joinsAt } = JSON.parse(readFileSync(new URL("manifest.json", art), "utf8"));
  const end = String(frames.length);
  let elapsed = 0;
  async function checkAt(cel) {
    const target = Math.ceil((1000 * (cel.firstFrame + 0.3)) / fps);
    await advance(target - elapsed);
    elapsed = target;
    assert.equal(await key(), String(cel.number), cel.section);
  }
  await page.locator("#glm-home[data-view=pounce]").waitFor();
  await page.locator("#detailList .bar-row").first().waitFor();
  const box = await stage.boundingBox();
  const edge = await page
    .locator(".period-comparison-panel")
    .first()
    .evaluate((p) => p.getBoundingClientRect().left);
  const ground = await page
    .locator("[data-pattern=lower]")
    .evaluate((b) => b.getBoundingClientRect().y + b.getBoundingClientRect().height / 2);
  assert.deepEqual([box.width, box.height], [360, 210]);
  assert.equal(box.y + 180, Math.round(ground));
  assert.equal(await stage.evaluate((c) => getComputedStyle(c).pointerEvents), "none");
  assert.ok(box.x + 36 >= 0 && box.x + 222 < edge);
  await page.clock.pauseAt(now + 60000);
  await page.keyboard.press("r");
  assert.equal(await key(), "1");
  for (const section of ["向左听", "抬眼罩", "低头看", "向右看", "蓄力", "扑跃"]) {
    const cel = frames.find((f) => f.section === section);
    assert.ok(cel, section);
    await checkAt(cel);
  }
  // Read the opaque part of the book. Its pixels are pinned even when
  // the available runway changes the airborne displacement.
  const book = () => stage.evaluate((c) => Array.from(c.getContext("2d").getImageData(288, 358, 22, 10).data));
  const onGround = await book();
  const checkBook = async () => {
    const current = await book();
    assert.ok(
      current.every((v, i) => Math.abs(v - onGround[i]) <= 3),
      "Ink on the cover stays registered when the shadow moves",
    );
  };
  assert.ok(onGround.some((x, i) => i % 4 === 3 && x > 246));
  await checkAt(frames.filter((f) => f.section === "扑跃")[4]);
  const ghost = await stage.evaluate((c) => c.getContext("2d").getImageData(173, 246, 1, 1).data[3]);
  assert.ok(ghost < 10, "A held sleeping pose was not cleared on takeoff");
  await checkAt(frames.find((f) => f.section === "落地"));
  await checkBook();
  await checkAt(frames[join - 2]);
  await checkAt(frames[join - 1]);
  await checkBook();
  await advance(8400);
  assert.equal(await key(), end);
  await page.mouse.click(box.x + 187, box.y + 90);
  await advance(500);
  assert.ok(Number(await key()) < frames.length);
  await advance(2300);
  assert.equal(await key(), end);
  await page.keyboard.press("r");
  await advance(Math.ceil((joinsAt * 1000) / fps) + 900);
  const edgePose = `${join + 16}-edge`;
  await page.mouse.click(box.x + 150, box.y + 181);
  for (let i = 0; i < 30 && (await key()) !== edgePose; i++) await advance(200);
  assert.equal(await key(), edgePose);
  await checkBook();
  await advance(12000);
  assert.equal(await key(), end);
  await page.clock.resume();
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=light]:not([data-theme-transition])").waitFor();
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.getElementById("glm-home").dataset.cel === "1");
  assert.deepEqual(await stage.boundingBox(), box);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(`#glm-home[data-cel="${end}"]`).waitFor();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(`#glm-home:not([data-cel="${end}"])`).waitFor();
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.waitForFunction(() => document.getElementById("glm-home").getBoundingClientRect().left > 0);
  assert.equal((await stage.boundingBox()).height, 210);
  await page.locator("#skinToggle").click();
  await page.locator("#resetSkinClassicButton").click();
  await stage.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
