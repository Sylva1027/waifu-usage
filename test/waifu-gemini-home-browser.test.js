import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { startGeminiHome } from "../scripts/gemini-home-preview.mjs";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";

async function openHome(t, theme) {
  if (!existsSync(new URL("../output/gemini-home/art/manifest.json", import.meta.url)))
    return t.skip("Run gemini-star-map.mjs --home-art to build the preview");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) return t.skip("No local browser runtime");
  const home = await startGeminiHome(0);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await home.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const viewport = { width: 1920, height: 1080 };
  const page = await browser.newPage({ viewport, reducedMotion: "no-preference" });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.goto(`${home.url}?theme=${theme}`);
  const cat = page.locator("#gemini-home");
  await cat.waitFor();
  await page.locator("#detailList .bar-row").first().waitFor();
  await page.clock.pauseAt(now + 60000);
  const take = () => cat.getAttribute("data-take");
  const position = () =>
    cat.evaluate((c) => [
      c.dataset.take,
      c.dataset.frame,
      c.dataset.sprite,
      document.querySelector("#gemini-ambient").dataset.frame,
    ]);
  const advance = async (key, timeout) => {
    for (let i = 0; i < timeout * 2 && (await take()) !== key; i++) await page.clock.runFor(500);
    assert.equal(await take(), key);
  };
  return { page, home, viewport, cat, now, errors, advance, take, position };
}

test("Gemini chooses her next perch on the live sample and keeps the same grip through a theme change", async (t) => {
  const desk = await openHome(t, "dark");
  if (!desk) return;
  const { page, home, viewport, cat, now, errors, advance, take, position } = desk;
  const masks = () =>
    page
      .locator("#gemini-ambient [data-strand] img")
      .evaluateAll((images) => images.map((image) => getComputedStyle(image).maskImage));
  const darkMasks = await masks();
  assert(darkMasks.length > 0 && darkMasks.every((mask) => mask.startsWith("linear-gradient(")));
  assert.equal(await take(), "swing");
  assert.equal(await cat.evaluate((c) => getComputedStyle(c).pointerEvents), "none");
  await advance("slide", 15);
  await page.clock.runFor(3900);
  const grip = await position();
  assert.equal(grip[1], grip[3]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('#gemini-home[data-running="false"]').waitFor();
  await page.clock.runFor(10000);
  assert.deepEqual(await position(), grip);
  await page.clock.resume();
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=light]:not([data-theme-transition]) #gemini-home[data-mode=light]").waitFor();
  assert((await masks()).every((mask) => mask === "none"));
  assert.deepEqual(await position(), grip);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator('#gemini-home[data-running="true"]').waitFor();
  await page.clock.pauseAt(now + 180000);
  await advance("nap-c", 8);
  await page.clock.runFor(5500);
  const sleeping = await position();
  assert.equal(sleeping[3], "0");
  const seat = await cat.boundingBox();
  assert(seat.x > 0 && seat.y > 460 && seat.x + seat.width < 240);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  assert(await page.evaluate(() => window.scrollY > 0));
  assert.deepEqual(await cat.boundingBox(), seat);
  await page.clock.resume();
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=dark]:not([data-theme-transition]) #gemini-home[data-mode=dark]").waitFor();
  assert.equal(await take(), "nap-c");
  await page.clock.pauseAt(now + 300000);
  await advance("climb", 18);
  await page.clock.runFor(7500);
  const climbing = await position();
  assert.equal(+climbing[1] - 64, +climbing[3]);
  await advance("rest-a", 9);
  assert.equal((await position())[2], "0");
  await page.setViewportSize({ width: 1680, height: 1050 });
  for (let i = 0; i < 25; i++) {
    await page.clock.runFor(1000);
    assert(["rest-a", "swing"].includes(await take()));
  }
  await page.setViewportSize(viewport);
  await advance("slide", 16);
  await page.clock.resume();
  const search = page.locator("#repositoryComparisonSearch");
  await search.fill("console");
  await page.waitForFunction(
    () => document.querySelectorAll("#repositoryComparisonTable .comparison-row-label").length === 1,
  );
  await search.clear();
  await page.locator("#skinToggle").click();
  await page.locator("#resetSkinClassicButton").click();
  await cat.waitFor({ state: "detached" });
  assert.equal(await page.locator("#gemini-rim").count(), 0);
  await page.locator("#skinDialog [data-skin-id=gemini]").click();
  await page.keyboard.press("Escape");
  await cat.waitFor();
  assert.equal(await cat.count(), 1);
  assert.equal(await page.locator("#gemini-rim").count(), 1);
  await page.goto(`${home.url}?theme=dark&still=1`);
  await page.locator("#gemini-ambient[data-ready=true]").waitFor();
  assert.equal(await cat.count(), 0);
  assert.deepEqual(await masks(), darkMasks, "the preview and the production scene use the same dark wires");
  assert.deepEqual(errors, []);
});

test("the live day trip uses the real rim, stays with the panel while scrolled, then wakes at night on the same pose", async (t) => {
  const desk = await openHome(t, "light");
  if (!desk) return;
  const { page, cat, now, errors, advance, take, position } = desk;
  const rim = page.locator("#gemini-rim");
  const cast = page.locator("#gemini-ambient-wall canvas");
  const scroll = (top) => page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
  await advance("nap-c", 27);
  await advance("ledge", 29);
  assert(await cat.isVisible());
  assert(!(await rim.isVisible()));
  await page.clock.runFor(14550);
  assert.match(await rim.getAttribute("data-cel"), /^span/);
  assert(await rim.isVisible());
  assert(!(await cat.isVisible()));
  assert(!(await cast.isVisible()));
  assert.equal(await rim.evaluate((c) => getComputedStyle(c).pointerEvents), "none");
  const hold = await position();
  await scroll(45);
  await page.clock.runFor(3800);
  assert.deepEqual(await position(), hold);
  await scroll(0);
  await advance("sleep", 9);
  const gap = () =>
    rim.evaluate(
      (node) => node.getBoundingClientRect().y - document.querySelector(".chart-panel").getBoundingClientRect().y,
    );
  const restingGap = await gap();
  await scroll(55);
  await page.clock.runFor(46000);
  assert.equal(await take(), "sleep");
  assert(await page.evaluate(() => window.scrollY > 9));
  assert(Math.abs(restingGap - (await gap())) < 1);
  assert.match(await rim.getAttribute("data-cel"), /^sleep/);
  assert.equal((await position())[3], "108");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('#gemini-home[data-running="false"]').waitFor({ state: "attached" });
  const before = await position();
  await scroll(0);
  await page.clock.resume();
  await page.locator("#themeToggle").click();
  await page
    .locator("html[data-theme=dark]:not([data-theme-transition]) #gemini-home[data-mode=dark]")
    .waitFor({ state: "attached" });
  assert.deepEqual(await position(), before);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator('#gemini-home[data-running="true"]').waitFor({ state: "attached" });
  await page.clock.pauseAt(now + 240000);
  await advance("wake", 4);
  assert.equal(await rim.getAttribute("data-cel"), "sleep4");
  await page.clock.runFor(4300);
  assert.match(await rim.getAttribute("data-cel"), /^yawn/);
  await page.clock.runFor(6750);
  assert.match(await rim.getAttribute("data-cel"), /^bridge/);
  await advance("rest-a", 8);
  assert.equal((await position())[2], "0");
  assert(await cat.isVisible());
  assert(await cast.isVisible());
  assert(!(await rim.isVisible()));
  await advance("swing", 5);
  assert.deepEqual(errors, []);
});

// Pause the real browser clock while sending ordinary pointer events. The
// tests never call the actor, policy, hit geometry or scene hooks directly.
async function playWithCat(t, theme) {
  const desk = await openHome(t, theme);
  if (!desk) return;
  const { page, cat } = desk;
  const active = () => cat.getAttribute("data-interaction");
  const drawing = () => cat.getAttribute("data-reaction");
  const step = (ms) => page.clock.runFor(ms);
  async function finish() {
    for (let n = 0; n < 55 && (await active()); n++) await step(80);
    assert.equal(await active(), null);
    assert.equal(await drawing(), null);
    assert.equal(await cat.getAttribute("data-running"), "true");
  }
  const chain = () =>
    page.evaluate(() => {
      const metal = document.querySelector('[data-strand="long"]');
      const shadow = document.querySelector('[data-shadow="long"]');
      const angles = (node) => [node.style.rotate, node.querySelector("[data-joint]").style.rotate];
      return [angles(metal), angles(shadow)];
    });
  return { ...desk, active, drawing, step, finish, chain, mouse: page.mouse };
}

test("the two ears wink independently, a stroke follows the hand and the canvas never intercepts controls", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { mouse, cat, page, active, drawing, step, finish, advance, position, errors } = desk;
  await advance("rest-a", 14);
  const base = await position();
  await mouse.move(144, 251);
  await step(150);
  assert.equal(await active(), null);
  await mouse.move(153, 251);
  assert.equal(await active(), "head");
  await step(740);
  assert.match(await drawing(), /^leanin/);
  await mouse.move(140, 251);
  await step(720);
  assert.match(await drawing(), /^nuzzle/);
  await finish();
  assert.deepEqual(await position(), base);
  for (const [x, y, ear, pose] of [
    [129, 244, "ear-left", /^flick/],
    [166, 236, "ear-right", /^jewel/],
  ]) {
    await mouse.click(x, y);
    assert.equal(await active(), ear);
    await step(410);
    assert.match(await drawing(), pose);
    await finish();
    assert.deepEqual(await position(), base);
  }
  await mouse.click(148, 251, { button: "right" });
  assert.equal(await active(), null);
  assert.equal(await cat.evaluate((c) => getComputedStyle(c).pointerEvents), "none");
  await page.locator("#skinToggle").click();
  assert(await page.locator("#skinDialog").isVisible());
  await mouse.click(148, 250);
  assert.equal(await active(), null);
  await page.keyboard.press("Escape");
  await advance("slide", 6);
  const body = await cat.boundingBox();
  await mouse.click(body.x + body.width * 0.45, body.y + 32);
  await mouse.click(190, 319);
  assert.equal(await active(), null);
  await advance("idle-c", 14);
  await mouse.click(176, 521);
  await step(720);
  assert.match(await drawing(), /^caress/);
  await finish();
  await mouse.click(190, 501);
  await step(320);
  assert.match(await drawing(), /^twitch[56]/);
  await finish();
  await step(4340);
  assert.equal(await cat.getAttribute("data-take"), "idle-c");
  assert(Number(await cat.getAttribute("data-frame")) >= 47);
  await mouse.click(182, 520);
  assert.equal(await active(), null, "wait until the skirt hand returns");
  await mouse.click(148, 251, { button: "middle" });
  assert.equal(await active(), null);
  assert.deepEqual(errors, []);
});

test("the real long strand and both shadows follow a pull, reverse and settle before a crossing", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { cat, page, step, active, drawing, finish, advance, position, mouse, chain, errors } = desk;
  await advance("rest-a", 14);
  const base = await position(),
    start = await cat.boundingBox();
  await mouse.move(198, 314);
  await mouse.down();
  assert.equal(await active(), "star");
  await step(315);
  assert.match(await drawing(), /^alert/);
  await mouse.move(225, 314);
  await step(100);
  const [upper, shadow] = await chain();
  assert.deepEqual(upper, shadow);
  assert(parseFloat(upper[0]) < 0 && parseFloat(upper[1]) > 0);
  await step(390);
  assert.match(await drawing(), /^counter[123]/);
  const right = await cat.boundingBox();
  // The tail stretches to the left as the metal moves right. Measure
  // the trailing edge of the hair instead of the moving tip of the tail.
  assert(right.x + right.width > start.x + start.width + 12 && right.x + right.width < 240);
  await mouse.move(166, 324);
  const crossing = new Set();
  for (let i = 0; i < 18; i++) {
    await step(40);
    crossing.add(await drawing());
  }
  assert.match(await drawing(), /^counter[456]/);
  assert(crossing.has(base[2]), "pass through the seated drawing when changing direction");
  assert(!crossing.has("recover6"), "never borrow a recovery drawing for a reversal");
  assert((await cat.boundingBox()).x < start.x - 24);
  await mouse.up();
  await step(290);
  await mouse.move(176, 321);
  await mouse.down();
  await mouse.move(200, 316);
  await step(330);
  assert(parseFloat((await chain())[0][0]) < 0, "re-grab an oscillating star");
  await mouse.up();
  await finish();
  assert.deepEqual(await position(), base);
  assert.deepEqual(await chain(), [
    ["", ""],
    ["", ""],
  ]);
  await advance("slide", 6);
  await advance("idle-c", 13);
  const seat = await cat.boundingBox();
  await mouse.move(192, 316);
  await mouse.down();
  await mouse.move(159, 310);
  await step(400);
  assert.match(await drawing(), /^brace/);
  assert(await cat.evaluate((c) => c.parentElement.matches("[data-joint]")));
  assert((await cat.boundingBox()).x < seat.x - 27);
  await mouse.up();
  await finish();
  await mouse.click(197, 315);
  await step(130);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('#gemini-home[data-running="false"]').waitFor();
  assert.equal(await active(), null);
  assert.deepEqual(await chain(), [
    ["", ""],
    ["", ""],
  ]);
  const paused = await position();
  await mouse.click(180, 521);
  await step(3000);
  assert.deepEqual(await position(), paused);
  assert.equal(await active(), null);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator('#gemini-home[data-running="true"]').waitFor();
  await advance("climb", 20);
  assert.deepEqual(errors, []);
});

test("sleepy pets on A, C and the chart corner respect the nap, scrolling and the wake-up", async (t) => {
  const desk = await playWithCat(t, "light");
  if (!desk) return;
  const { page, cat, step, active, drawing, mouse, advance, finish, position, errors } = desk;
  await advance("rest-a", 14);
  await mouse.click(148, 250);
  await step(840);
  assert.match(await drawing(), /^drowse/);
  await finish();
  await advance("nap-c", 18);
  await step(6300);
  const dozing = await position();
  await mouse.click(158, 512);
  await step(360);
  assert.match(await drawing(), /^snooze[23]/);
  await finish();
  assert.deepEqual(await position(), dozing);
  await mouse.click(197, 315);
  assert.equal(await drawing(), dozing[2], "the first beat of the tug keeps sleeping eyes closed");
  await step(360);
  assert.match(await drawing(), /^snooze/);
  await finish();
  await advance("ledge", 23);
  await step(14600);
  await mouse.click(212, 254);
  await mouse.click(202, 312);
  assert.equal(await active(), null);
  await advance("sleep", 10);
  const sleep = await position();
  await mouse.click(214, 225);
  await step(280);
  assert.equal(await active(), "ear-left");
  assert.equal(await page.locator("#gemini-rim").getAttribute("data-cel"), "doze3");
  await finish();
  assert.deepEqual(await position(), sleep);
  await page.evaluate(() => window.scrollTo({ top: 52, behavior: "instant" }));
  await step(80);
  const delta = await page.evaluate(() => scrollY);
  assert(delta > 30);
  await mouse.click(235, 224);
  assert.equal(await active(), null);
  await mouse.click(235, 224 - delta);
  assert.equal(await active(), "head");
  // A second stroke can draw just a short ear twitch in daylight.
  await step(360);
  assert.match(await drawing(), /^doze/);
  await finish();
  await step(47000);
  assert.equal(await cat.getAttribute("data-take"), "sleep");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await advance("wake", 5);
  await mouse.click(234, 222);
  assert.equal(await active(), null);
  await advance("rest-a", 21);
  assert.deepEqual(errors, []);
});

test("only a deliberate approach in free space earns a glance, which yields to a pet or a chart", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { page, mouse, advance, active, drawing, step, finish, errors } = desk;
  await advance("rest-a", 14);
  await mouse.move(58, 254);
  await step(20);
  await mouse.move(106, 254);
  assert.equal(await active(), null);
  await mouse.move(22, 254);
  await mouse.move(58, 254);
  await step(150);
  await mouse.move(87, 254);
  assert.equal(await active(), "look");
  assert.equal(await drawing(), "notice2");
  await mouse.move(92, 284);
  await step(120);
  assert.equal(await drawing(), "notice3");
  await mouse.move(279, 310);
  assert.equal(await active(), null);
  await mouse.move(58, 254);
  await step(150);
  await mouse.move(87, 254);
  assert.equal(await active(), null, "a glance has a cooldown");
  await mouse.click(151, 252);
  assert.equal(await active(), "head");
  await step(575);
  await mouse.click(128, 243);
  assert.equal(await active(), "ear-left");
  await finish();
  await advance("idle-c", 16);
  await mouse.move(94, 516);
  await step(144);
  await mouse.move(121, 516);
  assert.equal(await drawing(), "watch2");
  await mouse.click(190, 501);
  assert.equal(await active(), "ear-right");
  await finish();
  await page.locator("#repositoryComparisonSearch").fill("console");
  assert.equal(await active(), null);
  assert.deepEqual(errors, []);
});

test("the scaled desktop preview maps mouse coordinates to the real page and releases a drag on theme change", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { page, home, step, mouse, errors } = desk;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${home.url}desk?theme=dark`);
  const content = page.frameLocator("iframe");
  const stage = content.locator("#gemini-home");
  await stage.waitFor();
  const box = await page.locator("iframe").boundingBox();
  function at(x, y) {
    return [box.x + (x * box.width) / 1920, box.y + (y * box.height) / 1080];
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await content.locator('#gemini-home[data-running="true"]').waitFor();
  await mouse.click(...at(148, 250));
  assert.equal(await stage.getAttribute("data-interaction"), "head");
  await step(700);
  const wind = Number(await stage.getAttribute("data-frame"));
  assert(wind > 5, "the wind keeps running while she is being petted");
  await mouse.move(...at(202, 314));
  await mouse.down();
  await mouse.move(...at(177, 314));
  await step(250);
  assert.equal(await stage.getAttribute("data-interaction"), "star");
  await mouse.up();
  await page.clock.resume();
  await content.locator("#themeToggle").click();
  await content.locator("html[data-theme=light]:not([data-theme-transition]) #gemini-home[data-mode=light]").waitFor();
  assert.equal(await stage.getAttribute("data-interaction"), null);
  assert.equal(await content.locator("[data-strand=long]").evaluate((o) => o.style.rotate), "");
  assert.deepEqual(errors, []);
});

test("a stroke can cross an ear, but only the dashboard can start selecting its text", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { page, mouse, advance, active, step, drawing, finish, errors } = desk;
  await advance("rest-a", 14);
  const selected = () => page.evaluate(() => window.getSelection().toString());
  await mouse.move(123, 246);
  await step(150);
  await mouse.move(134, 246);
  assert.equal(await active(), null, "an inward pass across the ear is not an ear rub");
  await mouse.move(142, 246);
  await step(145);
  await mouse.move(150, 246);
  assert.equal(await active(), "head");
  for (const [x, y, part] of [
    [165, 235, "ear-right"],
    [131, 242, "ear-left"],
  ]) {
    await mouse.click(x, y);
    await step(190);
    assert.equal(await active(), part);
  }
  await step(820);
  assert.match(await drawing(), /^flick[56]/);
  await mouse.click(131, 242);
  await step(300);
  assert.match(await drawing(), /^flick[1234]/, "the next click can interrupt the return to rest");
  await mouse.move(145, 250);
  await mouse.down();
  await step(310);
  await mouse.move(665, 450, { steps: 10 });
  await mouse.up();
  assert.equal(await selected(), "");
  await finish();
  const title = page.locator("#timelinePanelTitle");
  const { x, y, width, height } = await title.boundingBox();
  await mouse.move(x + 1, y + height / 2);
  await mouse.down();
  await mouse.move(x + width - 1, y + height / 2, { steps: 8 });
  await mouse.up();
  assert.equal((await selected()).trim(), (await title.innerText()).trim());
  await mouse.move(x + 1, y + height / 2);
  await mouse.down();
  await mouse.move(149, 250, { steps: 10 });
  await step(160);
  await mouse.move(157, 250);
  await mouse.up();
  assert.equal(await active(), null);
  assert.deepEqual(errors, []);
});

test("holding the exposed star tip still cancels the gust under the hand without freezing the wind", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { page, mouse, step, cat, active, chain, finish, errors } = desk;
  const metal = page.locator('[data-strand="long"]').first();
  const tip = () =>
    metal.evaluate((el) => {
      const box = el.querySelector("img").getBoundingClientRect();
      return { x: box.x, y: box.y, wind: el.style.transform };
    });
  const start = await tip();
  const winds = new Set();
  await mouse.move(198, 314);
  await mouse.down();
  assert.equal(await active(), "star");
  for (let i = 0; i < 36; i++) {
    await step(100);
    const { x, y, wind } = await tip();
    winds.add(wind);
    assert(Math.hypot(x - start.x, y - start.y) < 0.2, "no slip at the metal on a wind frame");
  }
  assert(winds.size > 22);
  assert(Number(await cat.getAttribute("data-frame")) >= 43);
  await mouse.move(166, 314);
  await step(400);
  await mouse.move(-10, 313);
  await mouse.up();
  await finish();
  assert.deepEqual(await chain(), [
    ["", ""],
    ["", ""],
  ]);
  assert.equal(await page.evaluate(() => document.body.style.cursor), "");
  assert.deepEqual(errors, []);
});

test("releasing a four-second stationary hold never flashes a counter-lean as the wind resumes", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { mouse, step, active, drawing, finish, errors } = desk;
  await step(330);
  await mouse.move(193, 317);
  await mouse.down();
  assert.equal(await active(), "star");
  await step(4000);
  assert.equal(await active(), "star");
  await mouse.up();
  for (let i = 0; i < 65 && (await active()); i++) {
    await step(40);
    assert.doesNotMatch((await drawing()) ?? "", /^(counter|recover)/);
  }
  await finish();
  assert.deepEqual(errors, []);
});

test("switching skins during recoil detaches the interaction and a return creates only one cat", async (t) => {
  const desk = await playWithCat(t, "dark");
  if (!desk) return;
  const { page, mouse, cat, advance, active, step, errors } = desk;
  await advance("rest-a", 14);
  await mouse.move(197, 315);
  await mouse.down();
  await mouse.move(170, 315);
  await step(280);
  await mouse.up();
  assert.equal(await active(), "star");
  await page.clock.resume();
  const choose = async (skin) => {
    await page.locator("#skinToggle").click();
    await page.locator(skin === "classic" ? "#resetSkinClassicButton" : `#skinDialog [data-skin-id="${skin}"]`).click();
    await page.keyboard.press("Escape");
    await page.locator(`html[data-skin="${skin}"]`).waitFor({ state: "attached" });
  };
  await choose("classic");
  await cat.waitFor({ state: "detached" });
  assert.equal(await page.locator("#gemini-rim").count(), 0);
  await mouse.move(149, 250);
  await mouse.click(198, 316);
  assert.equal(await page.evaluate(() => document.body.style.cursor), "");
  await choose("gemini");
  await page.locator('#gemini-home[data-running="true"]').waitFor();
  assert.equal(await cat.count(), 1);
  assert.equal(await page.locator("#gemini-rim").count(), 1);
  await mouse.click(148, 250);
  assert.equal(await active(), "head");
  assert.deepEqual(errors, []);
});

test("quick links open directly on C or the pillow, react without a first trip, then resume the routine", async (t) => {
  const desk = await openHome(t, "light");
  if (!desk) return;
  const { page, home, errors } = desk;
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [where, theme, take, x, y, part] of [
    ["c", "dark", "rest-c", 180, 521, "head"],
    ["sleep", "light", "sleep", 214, 224, "ear-left"],
  ]) {
    await page.goto(`${home.url}desk?theme=${theme}&start=${where}`);
    const content = page.frameLocator("iframe");
    const stage = content.locator("#gemini-home");
    await stage.waitFor({ state: "attached" });
    assert.equal(await stage.getAttribute("data-take"), take);
    assert.equal(await content.locator("#gemini-rim").isVisible(), take === "sleep");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await content.locator('#gemini-home[data-running="true"]').waitFor({ state: "attached" });
    await page.mouse.click(x, y);
    assert.equal(await stage.getAttribute("data-interaction"), part);
    await page.clock.runFor(4000);
    assert.equal(await stage.getAttribute("data-interaction"), null);
    if (take === "sleep") {
      await page.clock.runFor(62000);
      assert(await stage.isVisible());
      assert(!(await content.locator("#gemini-rim").isVisible()));
    } else assert.equal(await stage.getAttribute("data-take"), "idle-c");
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
  await page.setViewportSize({ width: 1680, height: 1050 });
  await page.goto(`${home.url}?theme=dark&start=c`);
  await page.locator("#gemini-home").waitFor();
  assert.equal(await desk.take(), "swing", "leave a star behind the panel alone");
  assert.deepEqual(errors, []);
});
