import assert from "node:assert/strict";
import test from "node:test";
import { startGlmPreview } from "../scripts/glm-diorama-preview.mjs";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { fillPaletteDashboard } from "../test-support/skin-palette-fixture.mjs";

async function compareFace() {
  const { portrait, loadArt } = await import("./portrait.js");
  const { painter } = await import("./ink.js");
  const { figure } = await import("./figure.js");
  const { story } = await import("./story.js");
  const art = await loadArt("./glm-chibi-v1.png");
  const canvas = document.createElement("canvas");
  canvas.width = art.width;
  canvas.height = art.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const p = { ...painter(ctx), art };
  const forward = [410, 382, 302, 201];
  const reflected = [390, 380, 346, 250];
  ctx.drawImage(art, 0, 0);
  const original = ctx.getImageData(...forward).data;
  const leftward = ctx.getImageData(...reflected).data;
  const results = [];
  // The foreshortened side locks and asymmetric ornaments are new drawings.
  // Follow the original eye line and tapered jaw inside them. Keep the full
  // original rectangle for every forward-facing pose.
  const cos = Math.cos(0.266),
    sin = Math.sin(0.266);
  const compare = (x, y, reverse, live) => {
    const u = 536 + (x - 536) * cos - (y - 375) * sin;
    const v = 375 + (x - 536) * sin + (y - 375) * cos;
    if (reverse) {
      if (v < 443 || v > 622) return false;
      // The face narrows below the lash line, then again below the cheeks.
      const halfWidth = 142 - 0.5 * Math.max(0, v - 490) - 0.7 * Math.max(0, v - 535);
      if (Math.abs(u - 542) > halfWidth) return false;
    }
    if (!live) return true;
    // Live cels animate the pupils, eyelids and mouth.
    return !(
      (v > 458 && v < 545 && ((u > 352 && u < 516) || (u > 582 && u < 720))) ||
      (v > 561 && v < 606 && u > 523 && u < 585)
    );
  };
  const turns = [6.61, 6.68, 7.21, 7.74, 8.17, 8.83, 8.9];
  const neutral = [13.8, 3.23, 5.3, ...turns, 10.64, 15.32];
  const active = [2.88, 3.23, 3.42, 3.47, 3.5, 3.52, 3.56, 3.84, 4.52, 5.32, ...turns, 10.64, 13.64, 15.32, 17.88];
  for (const live of [false, true]) {
    for (const time of live ? active : neutral) {
      const s = story(time);
      if (turns.includes(time) !== !!s.reverse) throw new Error(`Unexpected head direction at ${time}`);
      // Use the real neutral frame first. For the other poses, remove only
      // the intended expression and prop to test for a drifting face.
      if (!live && time !== 13.8)
        Object.assign(s, { mask: 0, gaze: s.reverse ? -0.64 : 0.64, lookY: 0, eyes: 1, wink: 0, smile: 0.6, mouth: 0 });
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      // A reflection along the original tilted eye line is its own inverse.
      ctx.translate(536, 375);
      if (s.reverse) {
        ctx.rotate(-0.266);
        ctx.translate(1082 - 69 * s.turn - 2 * 536, 0);
        ctx.scale(-1, 1);
        ctx.rotate(0.266);
      }
      ctx.rotate(-s.tilt - 0.206);
      ctx.scale(1448 / 128, 1448 / 128);
      ctx.translate(-s.head[0], -s.head[1]);
      if (live) figure(p, s);
      else portrait(p, s);
      const area = s.reverse ? reflected : forward;
      const expected = s.reverse ? leftward : original;
      const actual = ctx.getImageData(...area).data;
      let changed = 0,
        max = 0;
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < actual.length; i += 4) {
        const x = ((i / 4) % area[2]) + area[0],
          y = Math.floor(i / (area[2] * 4)) + area[1];
        if (!compare(x, y, s.reverse, live)) continue;
        let delta = 0;
        for (let j = i; j < i + 4; j++) delta = Math.max(delta, Math.abs(actual[j] - expected[j]));
        // The turned portrait already includes painted hair behind the face,
        // even in isolation. A translucent pixel can pick up at most
        // (255 - alpha) levels from the background.
        const transmitted = live || s.reverse ? 255 - expected[i + 3] : 0;
        if (delta > 2 + transmitted) {
          changed++;
          bounds[0] = Math.min(bounds[0], x);
          bounds[1] = Math.min(bounds[1], y);
          bounds[2] = Math.max(bounds[2], x);
          bounds[3] = Math.max(bounds[3], y);
        }
        max = Math.max(max, delta);
      }
      results.push({ time, live, changed, max, ...(changed ? { bounds } : {}) });
    }
  }
  return results;
}

async function checkNeck() {
  const { angle, painter } = await import("./ink.js");
  const { story, PEAK } = await import("./story.js");
  const { IMPACT, PERIOD } = await import("./keys.js");
  const { loadArt, portrait } = await import("./portrait.js");
  const { neck } = await import("./neck.js");
  const { torso } = await import("./costume.js");
  const { embrace } = await import("./hold.js");
  const { figure } = await import("./figure.js");
  const art = await loadArt("./glm-chibi-v1.png");
  const scale = 4;
  const side = 26 * scale;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const p = { ...painter(ctx), art };
  // Align the sample with the head-to-shoulder axis. During the dive the
  // throat meets the cheek under the ear, well behind the tip of the chin.
  const layer = (paint, s) => {
    ctx.resetTransform();
    ctx.clearRect(0, 0, side, side);
    ctx.translate(side / 2, -8 * scale);
    ctx.scale(scale, scale);
    ctx.rotate(Math.PI / 2 - angle(s.head, s.shoulder));
    ctx.translate(-s.head[0], -s.head[1]);
    paint(p, s);
    return ctx.getImageData(0, 0, side, side).data;
  };
  // A column needs one solid run of neck overlapping both the skin and
  // the painted collar. Only warm pixels count as skin, excluding the
  // hair and bells still embedded in the portrait.
  const contactWidth = (face, throat, collar) => {
    const connected = (x) => {
      let touchesSkin = false;
      for (let i = 4 * x; i < throat.length; i += 4 * side) {
        if (throat[i + 3] < 180) {
          touchesSkin = false;
          continue;
        }
        if (face[i + 3] > 200 && face[i] > 160 && face[i + 1] > 95 && face[i] > face[i + 2] + 15) touchesSkin = true;
        if (touchesSkin && collar[i + 3] > 180) return true;
      }
      return false;
    };
    let run = 0;
    let widest = 0;
    for (let x = 0; x < side; x++) {
      run = connected(x) ? run + 1 : 0;
      widest = Math.max(widest, run);
    }
    return widest / scale;
  };
  const times = new Set([PEAK, IMPACT, 3.22, 6.61, 7.98, 8.25, 8.78, 8.91, 9.19, 12.61, 15.32, 17.88]);
  // Match every exported video frame, plus the off-grid contacts above.
  for (let frame = 0; frame <= PERIOD * 60; frame++) times.add(frame / 60);
  for (const options of [{ catchLight: true }, { catchLight: false, bookOffset: 16 }]) {
    for (const time of times) {
      const s = story(time, options);
      const face = layer(portrait, { ...s, mask: 0 });
      const throat = layer(neck, s);
      const collar = layer(s.hug >= 0.9 ? embrace : torso, s);
      // The prone poses expose only a sliver of cheek below the ear.
      const width = contactWidth(face, throat, collar);
      const minimum = time >= 6 && time <= 18 ? 4 : 1;
      if (width < minimum) throw new Error(`Neck contact ${width}px at ${time}s (${s.caught ? "catch" : "miss"})`);
      // This exposed step also catches a missing neck call in the full figure.
      if (time === 8.78) {
        const live = layer(figure, s);
        let seen = 0;
        for (let i = 0; i < live.length; i += 4) {
          if (face[i + 3] || collar[i + 3] || throat[i + 3] !== 255) continue;
          if (live[i] === throat[i] && live[i + 1] === throat[i + 1] && live[i + 2] === throat[i + 2]) seen++;
        }
        if (seen < scale * scale) throw new Error("No exposed neck in the live figure at 8.78s");
      }
    }
  }
}

test("GLM rehearsal keeps the painted face registered and lets the real fixture release its preview", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const preview = await startGlmPreview(0);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await preview.close();
    }
  });
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  const errors = [];
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    reducedMotion: "no-preference",
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${preview.stage}#compare`);
  await page.waitForSelector("[data-ready]");
  assert.equal(await page.locator("#elapsed").textContent(), "13.80");
  const faces = await page.evaluate(compareFace);
  t.diagnostic(JSON.stringify(faces));
  for (const frame of faces) assert.equal(frame.changed, 0, `face changed at ${frame.time}`);
  await page.evaluate(checkNeck);
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator("#elapsed").textContent(), "13.82");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#elapsed").textContent(), "13.80");
  await page.locator("#zoom").click();
  assert.equal(await page.locator("#zoom").textContent(), "看五官");
  const seek = (t) =>
    page.locator("#time").evaluate((bar, seconds) => {
      bar.value = String(seconds);
      bar.dispatchEvent(new Event("input"));
    }, t);
  await page.locator("[data-mode=close]").click();
  await seek(5.26);
  assert.equal(await page.locator("#chapter").textContent(), "扑空了");
  await page.locator("[data-end=catch]").click();
  assert.equal(await page.locator("#chapter").textContent(), "抓住了");
  // At a paused beat, drag the book without advancing the rest of the pose.
  const spot = await page.locator("#stage").evaluate(async (c) => {
    const { arrangement } = await import("./camera.js");
    const { x0, floor, scale } = arrangement(c.width, c.height, "close");
    return { x: x0 + 104 * scale, y: floor - 7.47 * scale, scale };
  });
  const cover = () =>
    page.locator("#stage").evaluate((c, { x, y, scale }) => {
      const ctx = c.getContext("2d");
      const strip = ctx.getImageData(Math.round(x - 4 * scale), Math.round(y + 2 * scale), Math.round(scale * 8), 2);
      return [...strip.data].join(",");
    }, spot);
  const before = await cover();
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 19 * spot.scale, spot.y, { steps: 6 });
  await page.mouse.up();
  assert.notEqual(await cover(), before);
  assert.equal(await page.locator("#elapsed").textContent(), "05.26");
  await seek(3.3525);
  await page.locator("[data-mode=home]").click();
  await page.waitForFunction(() => !!document.querySelector("iframe")?.contentWindow?.glmClock);
  await seek(3.3525);
  const peak = await page.evaluate(() => {
    const frame = document.querySelector("iframe").contentWindow;
    const stack = frame.document.querySelectorAll("[data-pattern=lower] .glm-lamp");
    return Number(frame.getComputedStyle(stack[3]).opacity);
  });
  assert.ok(Math.abs(peak - 0.86) < 0.01, `wrong peak ${peak}`);
  await page.goto(preview.url);
  await fillPaletteDashboard(page);
  await page.waitForSelector("#glm-rehearsal");
  const placement = await page.evaluate(() => {
    const stage = document.getElementById("glm-rehearsal");
    return {
      pointer: getComputedStyle(stage).pointerEvents,
      outside:
        !stage.closest("#glm-ambient") &&
        stage.getBoundingClientRect().right <= document.querySelector(".shell").getBoundingClientRect().left,
      count: document.getElementById("skinCharacters").childElementCount,
      bottom: stage.getBoundingClientRect().bottom,
    };
  });
  assert.deepEqual(placement, { pointer: "none", outside: true, count: 0, bottom: 1080 });
  await page.mouse.wheel(0, 500);
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=light]:not([data-theme-transition])").waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#glm-rehearsal").waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.waitForSelector("#glm-rehearsal");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(
    () => document.querySelector("#glm-ambient").getAnimations({ subtree: true }).length === 0,
  );
  const image = () => page.locator("#glm-rehearsal").evaluate((c) => c.toDataURL());
  const still = await image();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await image(), still);
  // Returning from reduced motion may not create a new ambient pass.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(
    () => document.querySelector("[data-pattern=lower] .glm-lamp")?.getAnimations().length > 0,
  );
  await page.locator("#themeToggle").click();
  await page.locator("html[data-theme=dark]:not([data-theme-transition])").waitFor();
  const columns = await page.evaluate(() =>
    [...document.querySelector("[data-pattern=lower]").querySelectorAll(".glm-lamp")].map(
      (n) => n.getAnimations().length,
    ),
  );
  assert.ok(columns.length > 3 && columns.every((count) => count === 1), "duplicate lower lamps after theme switch");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.getElementById("glm-ambient").getAnimations({ subtree: true }).length);
  await page.evaluate(() => {
    document.documentElement.dataset.skin = "classic";
  });
  await page.locator("#glm-rehearsal").waitFor({ state: "detached" });
  await page.evaluate(() => {
    document.documentElement.dataset.skin = "glm";
  });
  await page.waitForSelector("#glm-rehearsal");
  assert.equal(await page.locator("#glm-rehearsal").count(), 1);
  assert.deepEqual(errors, []);
});
