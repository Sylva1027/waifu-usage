import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { startGeminiHome } from "../scripts/gemini-home-preview.mjs";
import { startGlmHome } from "../scripts/glm-home-preview.mjs";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";

const desktop = { width: 1920, height: 1080 };
async function desk(t, animal = "glm", both = false) {
  const cat = animal === "gemini";
  const base = cat ? "gemini-home" : "glm-routine";
  if (!existsSync(new URL(`../output/${base}/art/manifest.json`, import.meta.url)))
    return t.skip("Local diorama art is not built");
  if (both && !existsSync(new URL("../output/gemini-home/art/manifest.json", import.meta.url)))
    return t.skip("Local cat art is not built");
  const runtime = await resolveBrowserRuntime();
  if (!runtime) return t.skip("No local browser runtime");
  const home = cat ? await startGeminiHome(0) : await startGlmHome(0, both ? "pets" : "routine");
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await home.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const page = await browser.newPage({ viewport: desktop, reducedMotion: "reduce" });
  page.setDefaultTimeout(13000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const now = Date.now();
  await page.clock.install({ time: now });
  const id = `#${animal}-home`;
  const stage = page.locator(id);
  const read = () => stage.evaluate((el) => ({ ...el.dataset }));
  const advance = (ms) => page.clock.runFor(ms);
  let paused = false;
  async function open(start, theme = "dark") {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${home.url}?theme=${theme}&start=${start}`);
    await stage.waitFor({ state: "attached" });
    await page.locator("#detailList .bar-row").first().waitFor();
    if (!paused) {
      await page.clock.pauseAt(now + 30000);
      paused = true;
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(`${id}[data-running="true"]`).waitFor({ state: "attached" });
  }
  const next = async (take, site) => {
    for (let i = 0; i < 240; i++) {
      const d = await read();
      if (d.take === take && (!site || d.site === site)) return;
      await advance(230);
    }
    assert.fail(`Missing ${take} at ${site}`);
  };
  return { page, home, stage, read, advance, open, next, mouse: page.mouse, errors };
}

async function three(desk, x, y, expected, approach = false) {
  const { read, mouse, advance } = desk;
  if (approach) {
    await mouse.move(x - 10, y);
    await advance(140);
    await mouse.move(x - 3, y);
    await advance(120);
    assert.equal((await read()).interaction, "head");
  }
  for (let n = 1; n <= 3; n++) {
    await mouse.click(x, y);
    await advance(205);
    assert.equal((await read()).interaction, n < 3 ? "head" : expected, `touch ${n}`);
  }
  await mouse.click(x, y);
  await advance(760);
  const state = await read();
  assert.equal(state.interaction, expected);
  if (expected === "hiss") assert.match(state.reaction, /^(prickle|ruffle|sputter)[345]$/);
  await advance(expected === "hiss" ? 2700 : 4800);
  assert.equal((await read()).interaction, undefined);
}

test("GLM jumps one real frame at a time, remains attached on scroll and yields to theme and skin lifecycle", async (t) => {
  const ctx = await desk(t);
  if (!ctx) return;
  const { page, stage, read, next, advance, errors } = ctx;
  await ctx.open("jump");
  assert.equal((await read()).take, "turn");
  await next("jump", "floor");
  await advance(1650);
  const flight = await read();
  assert.match(flight.cel, /^(leap|float)\d$/);
  assert.equal(await stage.evaluate((el) => getComputedStyle(el).pointerEvents), "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const held = await read();
  assert.equal(held.running, "false");
  await advance(9200);
  assert.deepEqual(await read(), held);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await next("read", "model");
  const relative = () =>
    stage.evaluate(
      (el) =>
        el.getBoundingClientRect().y - document.querySelector(".period-comparison-panel").getBoundingClientRect().y,
    );
  const before = await relative();
  await page.evaluate(() => window.scrollTo({ top: 42, behavior: "instant" }));
  await page.waitForFunction(() => scrollY > 0);
  await advance(80);
  assert(Math.abs((await relative()) - before) < 0.2);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await advance(80);
  await next("read", "chart");
  await page.locator("#themeToggle").click();
  await page.locator('html[data-theme="light"]:not([data-theme-transition]) #glm-home[data-mode="light"]').waitFor();
  assert.equal((await read()).site, "chart");
  await next("drop", "chart");
  await next("pause", "model");
  await next("drop", "model");
  await next("read", "floor");
  await page.locator("#skinToggle").click();
  await page.locator("#resetSkinClassicButton").click();
  await stage.waitFor({ state: "detached" });
  await page.locator("#skinDialog [data-skin-id=glm]").click();
  await page.keyboard.press("Escape");
  await stage.waitFor();
  assert.equal(await stage.count(), 1);
  await page.goto(`${ctx.home.url}?still=1`);
  await page.locator("#glm-ambient [data-pattern=lower]").first().waitFor({ state: "attached" });
  assert.equal(await stage.count(), 0);
  assert.deepEqual(errors, []);
});

test("GLM distinguishes an ear, a page turn, three head pets and a held button on four supports", async (t) => {
  const ctx = await desk(t);
  if (!ctx) return;
  const { read, mouse, advance, errors } = ctx;
  await ctx.open("read");
  await mouse.click(131, 948);
  assert.equal((await read()).interaction, "ear");
  await advance(1200);
  await mouse.click(161, 988);
  assert.equal((await read()).interaction, "book");
  await advance(1600);
  await three(ctx, 161, 947, "curl", true);
  assert.equal((await read()).cel, "open6");
  for (const [start, theme, x, y, cel] of [
    ["model", "dark", 237, 586, "edgeopen6"],
    ["chart", "light", 236, 184, "edgeopen6"],
    ["sleep", "light", 116, 1001, "P1"],
  ]) {
    await ctx.open(start, theme);
    await three(ctx, x, y, "curl");
    assert.equal((await read()).cel, cel);
    await mouse.down();
    await advance(1000);
    assert.equal((await read()).interaction, "head");
    await mouse.up();
    await advance(3200);
    assert.equal((await read()).interaction, undefined);
  }
  assert.deepEqual(errors, []);
});

test("three contacts can interrupt the same caress on A, C and the pillow without interrupting a crossing", async (t) => {
  const ctx = await desk(t, "gemini");
  if (!ctx) return;
  const { advance, errors } = ctx;
  await ctx.open("");
  await advance(6300);
  await three(ctx, 148, 250, "hiss", true);
  await ctx.open("c", "dark");
  await three(ctx, 185, 519, "hiss");
  await ctx.open("sleep", "light");
  await three(ctx, 240, 221, "hiss");
  assert.equal((await ctx.read()).take, "sleep");
  assert.deepEqual(errors, []);
});

test("the same local home swaps pets, drops the old listener, respects explicit links and keeps a plain reference", async (t) => {
  const ctx = await desk(t, "glm", true);
  if (!ctx) return;
  const { open, page, home, mouse, stage, read, advance, errors } = ctx;
  await open("read");
  await mouse.click(161, 947);
  await advance(150);
  assert.equal((await read()).interaction, "head");
  const cat = page.locator("#gemini-home");
  async function pick(id) {
    await page.locator("#skinToggle").click();
    await page.locator(`#skinDialog [data-skin-id=${id}]`).click();
    await page.keyboard.press("Escape");
    await page.locator(`#${id}-home[data-running=true]`).waitFor({ state: "attached" });
    assert.equal(await page.locator("#gemini-home,#glm-home").count(), 1);
  }
  await pick("gemini");
  await advance(6300);
  await mouse.click(149, 250);
  await advance(125);
  assert.equal(await cat.getAttribute("data-interaction"), "head");
  await pick("glm");
  assert.equal((await read()).take, "read");
  assert.equal((await read()).interaction, undefined);
  for (let i = 0; i < 2; i++) await mouse.click(161, 947);
  await advance(150);
  assert.equal((await read()).interaction, "head");
  await page.goto(`${home.url}?skin=gemini&start=c&theme=light`);
  await cat.waitFor({ state: "attached" });
  assert.equal(await stage.count(), 0);
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await page.goto(`${home.url}?skin=glm&theme=dark&start=chart`);
  await stage.waitFor({ state: "attached" });
  assert.equal((await read()).site, "chart");
  await page.goto(`${home.url}?skin=gemini&still=1`);
  await page.locator("#gemini-ambient [data-strand=long]").first().waitFor({ state: "attached" });
  assert.equal(await cat.count(), 0);
  assert.equal(await stage.count(), 0);
  assert.deepEqual(errors, []);
});

test("one held hand can pet three times by reversing over the head, never from a one-way drag", async (t) => {
  for (const [animal, start, x, y, protest] of [
    ["glm", "read", 161, 947, "curl"],
    ["gemini", "c", 185, 519, "hiss"],
  ]) {
    const ctx = await desk(t, animal);
    if (!ctx) return;
    const { mouse, advance, read, open, errors } = ctx;
    await open(start);
    await mouse.move(x - 8, y);
    await mouse.down();
    for (const [i, offset] of [9, -9, 9].entries()) {
      await advance(175);
      await mouse.move(x + offset, y, { steps: 3 });
      assert.equal((await read()).interaction, i === 2 ? protest : "head");
    }
    await mouse.up();
    await advance(5400);
    assert.equal((await read()).interaction, undefined);
    assert.deepEqual(errors, []);
  }
});

test("three slow passes with the button released work on both pets, a single fly-by does not", async (t) => {
  for (const [animal, start, x, y, protest] of [
    ["glm", "read", 161, 947, "curl"],
    ["gemini", "c", 185, 519, "hiss"],
  ]) {
    const ctx = await desk(t, animal);
    if (!ctx) return;
    const { mouse, advance, read, open, errors } = ctx;
    await open(start);
    // Cross the face once in less than the dwell interval.
    await mouse.move(x - 10, y);
    await advance(20);
    await mouse.move(x + 10, y);
    await mouse.move(x + 110, y);
    assert.equal((await read()).interaction, undefined);
    await advance(650);
    await mouse.move(x - 10, y);
    for (const [index, direction] of [1, -1, 1].entries()) {
      for (const delta of [-5, 0, 5, 10]) {
        await advance(55);
        await mouse.move(x + direction * delta, y);
      }
      assert.equal((await read()).interaction, index < 2 ? "head" : protest);
    }
    await advance(5400);
    assert.equal((await read()).interaction, undefined);
    assert.deepEqual(errors, []);
  }
});

test("the packed moving silhouettes clear the real metric and panel titles across desktop layouts", async (t) => {
  const ctx = await desk(t);
  if (!ctx) return;
  const { page, open, advance, errors } = ctx;
  await open("chart");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const scan = await page.evaluateHandle(async () => {
    const { action, response, still, position } = await import("/glm-home/glm-routine-cels.mjs");
    const { anchors } = await import("/glm-home/glm-routine.mjs");
    const { poses } = await fetch("/glm-home/manifest.json").then((r) => r.json());
    const sheets = new Map();
    await Promise.all(
      [...new Set(Object.values(poses).map((p) => p.sheet))].map(async (name) => {
        const image = new Image();
        image.src = `/glm-home/${name}`;
        await image.decode();
        sheets.set(name, image);
      }),
    );
    await document.fonts.ready;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d", { willReadFrequently: true });
    const parts = [
      action("floor", "jump", "model"),
      action("model", "jump", "chart"),
      action("chart", "drop", "model"),
      action("model", "drop", "floor"),
    ];
    for (const site of ["chart", "model"]) {
      for (const take of ["perch", "rise", "page", "drowse", "rouse"]) parts.push(action(site, take));
      for (const mode of ["read", "nod"]) {
        parts.push(still(site, mode, 8));
        for (const kind of ["head", "ear", "curl"]) parts.push({ site, frames: response(site, mode, kind) });
      }
    }
    // Compute the rightmost painted pixel of each row once. Transparent
    // ears and horizontal atlas padding are allowed to cross a title.
    const contours = new Map();
    for (const id of new Set(parts.flatMap((p) => p.frames))) {
      const {
        sheet,
        src,
        dest: [dx, dy, dw, dh],
      } = poses[id];
      const [, , w, h] = src;
      canvas.width = w;
      canvas.height = h;
      g.drawImage(sheets.get(sheet), ...src, 0, 0, w, h);
      const { data } = g.getImageData(0, 0, w, h),
        rows = [];
      for (let y = 0; y < h; y++)
        for (let x = w - 1; x >= 0; x--)
          if (data[(y * w + x) * 4 + 3] > 36) {
            rows.push([dx + ((x + 1) * dw) / w, dy + ((y + 0.5) * dh) / h]);
            break;
          }
      contours.set(id, rows);
    }
    return () => {
      const el = (q) => document.querySelector(q);
      const layout = anchors(
        el('#glm-ambient [data-pattern="lower"]'),
        el(".period-comparison-panel"),
        el(".chart-panel"),
      );
      if (!layout.canClimb || !layout.canSummit) throw Error("Both corners must be exercised");
      const guards = [".metric>span", "#totalTokens", "#timelinePanelTitle", ".period-comparison-panel h2"].map(
        (selector) => {
          const range = document.createRange();
          range.selectNodeContents(el(selector));
          const rect = range.getBoundingClientRect();
          if (!rect.width) throw Error(`No text at ${selector}`);
          return { selector, rect };
        },
      );
      const conflicts = new Set();
      for (const p of parts)
        for (let i = 0; i < p.frames.length; i += p.launch != null ? 0.25 : 1) {
          const id = p.frames[Math.floor(i)],
            cel = poses[id];
          const { x, y } = position(p, i, layout, cel.head[0]);
          if (x + cel.dest[0] < -1) conflicts.add(`${id} clipped at the left`);
          for (const { selector, rect } of guards) {
            if (x + cel.dest[0] + cel.dest[2] < rect.left) continue;
            if (contours.get(id).some(([u, v]) => y + v >= rect.top && y + v <= rect.bottom && x + u >= rect.left))
              conflicts.add(`${id} overlaps ${selector}`);
          }
        }
      return [...conflicts];
    };
  });
  for (const [width, height] of [
    [1920, 1080],
    [1920, 1200],
    [1680, 1050],
    [1728, 1117],
    [1800, 1150],
    [2048, 1152],
    [2560, 1080],
    [2560, 1440],
  ]) {
    await page.setViewportSize({ width, height });
    await advance(320);
    const hits = await scan.evaluate((run) => run());
    assert.deepEqual(hits, [], `${width} × ${height}  ${hits.join(", ")}`);
  }
  await scan.dispose();
  assert.deepEqual(errors, []);
});

test("on a short ribbon the mask clears the glass, the book stays under her hand and the return replaces a tiny walk", async (t) => {
  const ctx = await desk(t);
  if (!ctx) return;
  const { page, stage, advance, open, next, read, errors } = ctx;
  await page.setViewportSize({ width: 1680, height: 1050 });
  await open("sleep");
  assert.equal((await read()).cel, "P1");
  const surface = () =>
    stage.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const frame = document.querySelector(".period-comparison-panel").getBoundingClientRect();
      return { x: r.x + 180, y: r.y + 170, edge: frame.x, layer: +getComputedStyle(el).zIndex };
    });
  const nest = await surface();
  assert(nest.x < nest.edge && nest.x >= 110 && nest.layer > 0);
  await three(ctx, nest.x, nest.y - 26, "curl");
  await next("wake", "pillow");
  // With no horizontal run-up possible, a wake must end in a turn
  // instead of a pounce or a walk in place.
  let part;
  for (let i = 0; i < 65; i++) {
    await advance(90);
    part = await read();
    if (part.take !== "wake") break;
  }
  assert.equal(part.take, "return");
  assert.equal(part.site, "bedside");
  const first = await surface();
  await next("hug", "floor");
  const end = await surface();
  assert(Math.abs(first.x - (nest.x - 29)) < 2);
  assert(first.x < end.x && end.x - first.x < 18);
  assert.equal(end.y, nest.y);
  assert.deepEqual(errors, []);
});
