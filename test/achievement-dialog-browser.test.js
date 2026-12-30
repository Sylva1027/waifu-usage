import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { createAchievementUiFixture } from "../test-support/achievement-ui-fixture.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createUsageServer as createLiteUsageServer } from "../src/server-lite.js";

async function setup(t, options = {}) {
  const runtime = await resolveBrowserRuntime();
  assert.ok(runtime, "Desktop browser runtime is required for S09-A acceptance");
  let fixture;
  if (options.edition === "lite") {
    const source = await createPaletteFixture();
    const server = createLiteUsageServer(createPaletteServerOptions(source));
    fixture = {
      ...source,
      get url() {
        return `http://127.0.0.1:${server.address().port}`;
      },
      async close() {
        await server.close();
        await source.close();
      },
    };
    try {
      await listenOnFetchPort(server);
    } catch (error) {
      await fixture.close();
      throw error;
    }
  } else {
    fixture = await createAchievementUiFixture(options);
  }
  let browser;
  t.after(async () => {
    await browser?.close();
    await fixture.close();
  });
  if (options.edition !== "lite") await fixture.ready();
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    args: options.graphics ? ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] : [],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
    hasTouch: options.hasTouch ?? false,
  });
  await page.addInitScript(
    ({ key, skinId }) => {
      localStorage.setItem("codexUsageAutoRefresh", "off");
      localStorage.setItem("codexUsageLocale", "zh-CN");
      localStorage.setItem("codexUsageTheme", "dark");
      localStorage.setItem(key, JSON.stringify({ version: 1, skinId, showCharacters: true, opacity: 0.5 }));
    },
    { key: SKIN_PREFERENCE_KEY, skinId: options.skinId ?? "chatgpt" },
  );
  const errors = [],
    requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push({ path: new URL(request.url()).pathname, method: request.method() }));
  return { fixture, page, errors, requests };
}

async function open(page) {
  await page.locator("#achievementToggle").click();
  await page.waitForFunction(
    () =>
      document.querySelector("#achievementDialog")?.open && !document.querySelector("#achievementList [role=status]"),
  );
}

async function box(page) {
  return page.locator("#achievementDialog").evaluate((dialog) => {
    const rect = dialog.getBoundingClientRect();
    const list = dialog.querySelector(".achievement-list-frame").getBoundingClientRect();
    const buttons = [...dialog.querySelectorAll("[data-category]")];
    const detail = dialog.querySelector(".detail-panel")?.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      listHeight: list.height,
      titleSize: getComputedStyle(dialog.querySelector("h2")).fontSize,
      categoryWidths: buttons.map((button) => button.getBoundingClientRect().width),
      categoryFonts: buttons.map((button) => getComputedStyle(button).fontSize),
      detailInside: !detail || (detail.left >= rect.left + 12 && detail.right <= rect.right - 12),
      scrollbar: getComputedStyle(dialog.querySelector(".list-well"), "::-webkit-scrollbar").width,
      clip: getComputedStyle(dialog.querySelector(".achievement-list-frame"), "::after").clipPath,
    };
  });
}

test("production modal uses real API progress and dates; material preview is read-only and a real upgrade survives reopening", async (t) => {
  const { fixture, page, errors, requests } = await setup(t);
  await page.goto(fixture.url);
  await open(page);
  assert.equal(await page.evaluate(() => document.activeElement.id), "achievementTitle");
  await page.locator('[data-category="用量规模"]').click();
  await page.locator('[data-achievement="A01"]').click();
  const before = await (await fetch(`${fixture.url}/api/achievements`)).json();
  const row = before.rows.find((row) => row.id === "A01");
  assert.equal(row.highestEarned, "silver");
  assert.equal(row.earnedAt.bronze, row.earnedAt.silver, "Single scan awards share the exact date");
  assert.equal(
    await page.locator(".detail-panel > .badge").getAttribute("src"),
    "/assets/achievements/A01/silver.webp",
  );
  const bronzeDate = await page.locator('[data-preview-grade="bronze"]').getAttribute("title");
  assert.match(bronzeDate, /^获得日期 \d{4}\.\d{2}\.\d{2}$/);
  assert.equal(bronzeDate, await page.locator('[data-preview-grade="silver"]').getAttribute("title"));
  assert.equal(await page.locator('[data-preview-grade="gold"]').getAttribute("title"), null);
  assert.deepEqual(await page.locator(".metal-swatch > span:first-child").allTextContents(), ["50B", "200B", "5T"]);
  assert.match(await page.locator(".detail-panel .progress-meta").textContent(), /^226\.1B \/ 5T$/);
  await page.locator('[data-preview-grade="gold"]').click();
  assert.equal(await page.locator(".detail-panel > .badge").getAttribute("src"), "/assets/achievements/A01/gold.webp");
  assert.equal(
    await page.locator(".detail-panel > .badge").evaluate((badge) => getComputedStyle(badge).opacity),
    "0.22",
  );
  await page.locator('[data-preview-grade="silver"]').click();
  assert.equal(await page.locator(".detail-panel > .badge").evaluate((badge) => getComputedStyle(badge).opacity), "1");
  const afterPreview = await (await fetch(`${fixture.url}/api/achievements`)).json();
  assert.equal(afterPreview.awardRevision, before.awardRevision);
  assert.deepEqual(afterPreview.rows, before.rows);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement.id), "achievementToggle");
  const upgraded = await fixture.addGold();
  await open(page);
  await page.waitForFunction(() => document.querySelector('[data-preview-grade="gold"]')?.title);
  assert.equal(upgraded.rows.find((row) => row.id === "A01").earnedAt.bronze, row.earnedAt.bronze);
  assert.ok(await page.locator('[data-preview-grade="gold"]').getAttribute("title"));
  await page.locator('[data-preview-grade="gold"]').click();
  assert.equal(await page.locator(".detail-panel > .badge").evaluate((badge) => getComputedStyle(badge).opacity), "1");
  assert.ok(
    requests.some((request) => request.path === "/api/achievements/seen" && request.method === "POST"),
    "A successfully displayed Recent view acknowledges its captured revision",
  );
  assert.deepEqual(errors, []);
});

test("the achievement share button exports the displayed earned medal and returns to its opener", async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { graphics: true });
  const skin = Promise.withResolvers();
  await page.route("**/skin-ui.js", async (route) => {
    await skin.promise;
    await route.continue();
  });
  t.after(skin.resolve);
  await page.goto(fixture.url, { waitUntil: "commit" });
  await open(page);
  const share = page.locator("#achievementShareToggle");
  assert.equal(await share.locator("svg").innerHTML(), await page.locator("#shareToggle svg").innerHTML());
  const { card, action } = await share.evaluate((button) => ({
    card: button.closest(".detail-panel").getBoundingClientRect().toJSON(),
    action: button.getBoundingClientRect().toJSON(),
  }));
  assert.equal(action.width, action.height);
  assert.ok(action.top > card.top && action.top - card.top < 20);
  assert.ok(card.right > action.right && card.right - action.right < 20);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-category="用量规模"]').click();
  await page.locator('[data-achievement="A01"]').click();
  await page.locator('[data-preview-grade="gold"]').click();
  assert.equal(await share.isEnabled(), false);
  assert.equal(
    requests.some(({ path }) => path === "/achievement-share-card.js"),
    false,
  );
  await page.locator('[data-preview-grade="bronze"]').click();
  assert.ok(await share.isDisabled(), "an earned medal waits for its actual skin");
  skin.resolve();
  await page.locator("#achievementShareToggle:enabled").waitFor();
  await share.click();
  await page.locator('#shareDialog[data-layout="achievement"][open]').waitFor();
  await page.waitForFunction(() => !document.querySelector("#saveShareImage").disabled);
  const result = await page.locator("#shareImage").evaluate(async (image) => {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return {
      ratio: image.naturalWidth / image.naturalHeight,
      corner: context.getImageData(0, 0, 1, 1).data[3],
      body: context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3],
    };
  });
  assert.deepEqual(result, { ratio: 0.8, corner: 0, body: 255 });
  const desktopSizes = [
    [1440, 1000],
    [1440, 620],
  ];
  for (const [width, height] of process.env.WAIFU_GLASS_DESKTOP_ONLY
    ? desktopSizes
    : [...desktopSizes, [390, 844], [320, 480]]) {
    await page.setViewportSize({ width, height });
    const { gaps, dialogWidth, horizontalOverflow } = await page.locator("#shareDialog").evaluate((dialog) => {
      const well = dialog.querySelector(".share-preview-well").getBoundingClientRect();
      const card = dialog.querySelector("#shareImage").getBoundingClientRect();
      return {
        gaps: [card.left - well.left, well.right - card.right, card.top - well.top, well.bottom - card.bottom],
        dialogWidth: dialog.getBoundingClientRect().width,
        horizontalOverflow: dialog.scrollWidth > dialog.clientWidth,
      };
    });
    assert.ok(dialogWidth <= Math.min(497, width - 40));
    assert.equal(horizontalOverflow, false);
    assert.ok(
      gaps.every((gap) => Math.abs(gap) < 0.1),
      `Uneven preview margins at ${width}×${height}: ${gaps}`,
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  assert.ok(requests.some(({ path }) => path.startsWith("/assets/achievement-share/chatgpt/")));
  const download = page.waitForEvent("download");
  await page.locator("#saveShareImage").click();
  assert.match((await download).suggestedFilename(), /\.png$/);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#achievementDialog").evaluate((dialog) => dialog.open));
  assert.equal(await page.evaluate(() => document.activeElement.id), "achievementShareToggle");
  assert.deepEqual(errors, []);
});

test("the inline medal rotates in place and shares its actual Three.js orientation", async (t) => {
  const { fixture, page, errors } = await setup(t, { graphics: true, skinId: "classic" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    // The six-index plane is the obverse. Compare real shader transforms before
    // and after export rather than checking the JS object passed to the dialog.
    const draw = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      if (args[1] === 6) {
        const program = this.getParameter(this.CURRENT_PROGRAM);
        const location = program && this.getUniformLocation(program, "modelViewMatrix");
        if (location) {
          const matrix = Array.from(this.getUniform(program, location));
          if (this.canvas.classList.contains("badge-canvas")) window.badgeLocal = matrix;
          else if (!this.canvas.isConnected) window.badgeExport = matrix;
        }
      }
      return draw.apply(this, args);
    };
    document.addEventListener(
      "click",
      (event) => {
        if (event.target.closest("#achievementShareToggle")) window.badgeAtClick = window.badgeLocal;
      },
      true,
    );
  });
  await page.goto(fixture.url);
  await open(page);
  await page.locator('[data-category="用量规模"]').click();
  await page.locator('[data-achievement="A01"]').click();
  const canvas = page.locator("#achievementDetail .badge-canvas.is-ready");
  const badge = page.locator('#achievementDetail img.badge[role="button"]');
  await canvas.waitFor();
  const retained = await canvas.elementHandle();
  const small = await canvas.boundingBox();
  const share = page.locator("#achievementShareToggle");
  assert.equal(await share.count(), 1);
  assert.deepEqual(
    await share.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.boxShadow, style.borderWidth, style.backgroundColor, element.hasAttribute("data-glass-control")];
    }),
    ["none", "0px", "rgba(0, 0, 0, 0)", false],
  );
  await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
  await page.mouse.down();
  await page.mouse.move(small.x + small.width * 1.22, small.y + small.height * 0.48, { steps: 9 });
  await page.mouse.up();
  await page.mouse.move(20, 20);
  await page.waitForFunction(() => window.badgeLocal?.[2] < -0.58);
  assert.deepEqual(await canvas.boundingBox(), small);
  assert.ok(await page.locator("#achievementList").isVisible());
  assert.equal(await page.locator(".badge-back,.badge-loupe,[data-inspecting]").count(), 0);
  assert.ok(await retained.evaluate((node) => node.isConnected));
  await badge.press("Home");
  await page.waitForFunction(() => Math.abs(window.badgeLocal[2]) < 0.25);
  for (let i = 0; i < 3; i++) await badge.press("ArrowRight");
  await page.waitForFunction(() => window.badgeLocal?.[2] < -0.58);
  await page.locator("#achievementShareToggle").click();
  await page.locator('#shareDialog[open] #shareImage[src^="blob:"]').waitFor();
  const [screen, exported] = await page.evaluate(() => [window.badgeAtClick, window.badgeExport]);
  assert.equal(screen.length, 16);
  assert.deepEqual(exported, screen);
  await page.keyboard.press("Escape");
  await page.locator("#shareDialog").waitFor({ state: "hidden" });
  await badge.press("Home");
  await page.waitForFunction(() => Math.abs(window.badgeLocal[2]) < 0.25);
  assert.equal(await page.locator("#achievementDialog").isVisible(), true);
  assert.ok(await retained.evaluate((node) => node.isConnected));
  await page.keyboard.press("Escape");
  await page.locator("#achievementDialog").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});

// Four real PNG exports share one page and compare hashes across both themes.
// macOS runners can take over two minutes in total. Keep each interaction's own deadline.
const themedDownload =
  "the themed achievement download keeps its ribbon, medal and left column across character preferences";
test(themedDownload, { timeout: process.platform === "darwin" ? 180_000 : undefined }, async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { skinId: "claude", graphics: true });
  await page.addInitScript(() => {
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (node) {
      const card = node.querySelector?.(".card[data-share-export]");
      if (card?.querySelector(".medal")) {
        const bounds = card.getBoundingClientRect();
        const rect = (selector) => {
          const el = card.querySelector(selector);
          const { left, top, width, height } = el.getBoundingClientRect();
          return { x: left - bounds.left, y: top - bounds.top, width, height, align: getComputedStyle(el).textAlign };
        };
        window.achievementExportLayout = {
          medal: rect(".medal"),
          ribbon: rect(".ribbon"),
          brand: rect(".share-brand"),
          date: rect(".date"),
          dateLines: card.querySelector(".date").innerText.trim().split(/\n+/).length,
          title: rect(".heading h2"),
          fact: rect(".fact"),
          detail: rect(".detail"),
          hasStandee: Boolean(card.querySelector(".standee, .character, .table")),
        };
      }
      return serialize.call(this, node);
    };
  });
  await page.goto(fixture.url);
  const evidence = process.env.WAIFU_ACHIEVEMENT_EXPORT_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  const variants = [];
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.locator("#themeToggle").click();
    for (const characters of ["on", "off"]) {
      await page.locator("#shareToggle").click();
      await page.locator('#shareDialog[open] #shareImage[src^="blob:"]').waitFor();
      await page.locator("#skinCharactersToggle").setChecked(characters === "on");
      await page.locator("#closeShareDialog").click();
      await page.locator("#shareDialog").waitFor({ state: "hidden" });
      await page.locator(`html[data-skin="claude"][data-theme="${theme}"]`).waitFor();
      assert.equal(
        await page.evaluate(() => window.__skinTestHook.getPreference().showCharacters),
        characters === "on",
      );
      const start = requests.length;
      await open(page);
      await page.locator('[data-category="用量规模"]').click();
      await page.locator('[data-achievement="A01"]').click();
      await page.locator('[data-preview-grade="bronze"]').click();
      await page.locator("#achievementShareToggle").click();
      const preview = page.locator('#shareDialog[open] #shareImage[src^="blob:"]');
      await preview.waitFor();
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#saveShareImage").click()]);
      const bytes = await readFile(await download.path());
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const result = await preview.evaluate(async (image, base64) => {
        const saved = new Image();
        saved.src = `data:image/png;base64,${base64}`;
        await saved.decode();
        const hash = await crypto.subtle.digest("SHA-256", await (await fetch(image.src)).arrayBuffer());
        return {
          width: saved.naturalWidth,
          height: saved.naturalHeight,
          previewSha256: Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(""),
          layout: window.achievementExportLayout,
        };
      }, bytes.toString("base64"));
      const exportRequests = requests.slice(start).map(({ path }) => path);
      assert.deepEqual(
        exportRequests.filter((url) => url.startsWith("/assets/skins/")),
        [],
      );
      const artwork = exportRequests.filter((url) => url.startsWith("/assets/achievement-share/"));
      assert.deepEqual(artwork, [`/assets/achievement-share/claude/background-${theme}.webp`]);
      assert.deepEqual([result.width, result.height], [960, 1200]);
      assert.equal(result.previewSha256, sha256);
      assert.equal(result.layout.hasStandee, false);
      const { medal, ribbon, brand, date, dateLines, title, fact, detail } = result.layout;
      const medalCenter = medal.x + medal.width / 2;
      assert.ok(Math.abs(medalCenter - 662) < 3 && Math.abs(medal.y + medal.height / 2 - 394) < 3);
      assert.ok(Math.abs(medal.width - 538) < 3 && Math.abs(medal.height - 538) < 3);
      assert.ok(Math.abs(ribbon.x + ribbon.width / 2 - medalCenter) < 1, "Ribbon should hang above the medal");
      assert.ok(Math.abs(ribbon.y) < 1 && ribbon.height > medal.y && ribbon.width < medal.width);
      assert.ok(Math.abs(brand.y - 74) < 6 && Math.abs(brand.width - 270) < 12 && brand.x + brand.width < medal.x);
      assert.ok(Math.abs(date.y - 278) < 6 && date.y > brand.y + brand.height);
      assert.equal(dateLines, 2);
      assert.ok(Math.abs(brand.x - 73) < 4);
      for (const block of [date, title, fact]) {
        assert.ok(Math.abs(block.x - brand.x) < 5, `Misaligned text at x=${block.x}`);
        assert.match(block.align, /^(left|start)$/);
      }
      assert.equal(detail.align, "center");
      assert.ok(Math.abs(detail.x + detail.width / 2 - result.width / 2) < 1);
      assert.ok(Math.abs(title.y - 682) < 8 && title.y > medal.y + medal.height);
      assert.ok(fact.y >= title.y + title.height);
      assert.ok(detail.y - (fact.y + fact.height) >= 36, "Keep the quote visually separate from the condition");
      assert.ok(Math.round(detail.y + detail.height) <= result.height - 65);
      const name = `claude-${theme}-characters-${characters}.png`;
      if (evidence) await download.saveAs(path.join(evidence, name));
      variants.push({ theme, characters, name, sha256, bytes: bytes.length, artwork, ...result });
      await page.keyboard.press("Escape");
      await page.locator("#shareDialog").waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
      await page.locator("#achievementDialog").waitFor({ state: "hidden" });
    }
    assert.equal(variants.at(-1).sha256, variants.at(-2).sha256, theme);
  }
  assert.notEqual(variants[0].sha256, variants[2].sha256, "Each theme uses its own artwork");
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(path.join(evidence, "downloads.json"), `${JSON.stringify(variants, null, 2)}\n`);
});

test("the baked ribbon bends the underlying pattern only inside the hanging film", async (t) => {
  const { fixture, page, requests } = await setup(t, { skinId: "classic" });
  await page.goto(fixture.url);
  const sample = await page.evaluate(async () => {
    const { ribbonField, paintRibbon } = await import("/achievement-ribbon.js");
    const field = await ribbonField();
    const canvas = document.createElement("canvas");
    canvas.width = field.width;
    canvas.height = field.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "white";
    for (let x = 0; x < canvas.width; x += 16) ctx.fillRect(x, 0, 8, canvas.height);
    paintRibbon(ctx, field, canvas.width / 2, "#fff8fb");
    const { data } = ctx.getImageData(0, 0, canvas.width, 110);
    let displaced = 0,
      outside = 0;
    for (let i = 0; i < data.length; i += 4) {
      const x = (i / 4) % canvas.width;
      const stripe = x % 16 < 8;
      if (x < 6 || x >= canvas.width - 6) {
        if (data[i] !== (stripe ? 255 : 0)) outside++;
      } else if (stripe && data[i] < 85) displaced++;
    }
    return { displaced, outside, cached: field === (await ribbonField()) };
  });
  assert.ok(sample.displaced > 500, "Dark stripes must bend into the white regions");
  assert.equal(sample.outside, 0);
  assert.ok(sample.cached);
  assert.equal(requests.filter(({ path }) => path === "/assets/glass/award-ribbon.webp").length, 1);
});

test("Classic achievement PNG uses the active glass palette and preserves bronze across themes", async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { skinId: "classic", graphics: true });
  await page.goto(fixture.url);
  let darkBronze;
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.locator("#themeToggle").click();
    await page.locator(`html[data-skin="classic"][data-theme="${theme}"]`).waitFor();
    await open(page);
    await page.locator('[data-category="用量规模"]').click();
    await page.locator('[data-achievement="A01"]').click();
    await page.locator('[data-preview-grade="bronze"]').click();
    await page.locator("#achievementShareToggle").press("Enter");
    const preview = page.locator('#shareDialog[open] #shareImage[src^="blob:"]');
    const renderError = page.locator("#shareStatus").filter({ hasText: "图片加载失败，请重新打开。" });
    await preview.or(renderError).waitFor({ state: "visible", timeout: 60_000 });
    assert.equal(await renderError.isVisible(), false, `The ${theme} Classic share failed to render`);
    const result = await preview.evaluate(async (img) => {
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--blue").trim();
      const rgb = Number.parseInt(accent.slice(1), 16);
      let accentPixels = 0;
      // Only the title band counts, even if the accent also appears in the brand or ribbon.
      for (let y = 682; y < 780; y += 2) {
        for (let x = 75; x < 885; x += 2) {
          const i = (y * canvas.width + x) * 4;
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
          if (data[i + 3] !== 255) continue;
          const color = (r << 16) | (g << 8) | b;
          if (color === rgb) accentPixels++;
        }
      }
      // Sample the unlit obverse inside the rim. Its bronze relief survives the change of room lighting.
      const channels = [[], [], []];
      for (let dy = -120; dy <= 120; dy += 2) {
        for (let dx = -120; dx <= 120; dx += 2) {
          if (dx * dx + dy * dy > 120 ** 2) continue;
          const i = ((394 + dy) * canvas.width + 662 + dx) * 4;
          for (let c = 0; c < 3; c++) channels[c].push(data[i + c]);
        }
      }
      const bronze = channels.map((values) => {
        values.sort((a, b) => a - b);
        return [0.1, 0.5, 0.9].map((p) => values[Math.floor(values.length * p)]);
      });
      // Compare the exposed wallpaper and the transparent ribbon against the same desktop gradients.
      const wall = document.createElement("div");
      const style = getComputedStyle(document.body);
      Object.assign(wall.style, {
        width: "100%",
        height: "100%",
        backgroundImage: style.backgroundImage,
        backgroundColor: style.backgroundColor,
      });
      const reference = new Image();
      const markup = new XMLSerializer().serializeToString(wall);
      reference.src =
        "data:image/svg+xml," +
        encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`,
        );
      await reference.decode();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(reference, 0, 0);
      const wallpaper = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const difference = (x, y) => {
        const i = (y * canvas.width + x) * 4;
        return Math.max(...[0, 1, 2].map((c) => Math.abs(wallpaper[i + c] - data[i + c])));
      };
      const wallError = Math.max(difference(32, 210), difference(350, 30), difference(68, 560), difference(24, 1030));
      let ribbonPixels = 0;
      for (let y = 4; y < 90; y += 2) {
        for (let x = 536; x < 788; x += 2) {
          if (difference(x, y) > 4) ribbonPixels++;
        }
      }
      return {
        size: [canvas.width, canvas.height],
        cornerAlpha: data[3],
        accent,
        accentPixels,
        bronze,
        wallError,
        ribbonPixels,
      };
    });
    assert.deepEqual(result.size, [960, 1200]);
    assert.equal(result.cornerAlpha, 0);
    assert.equal(result.accent, theme === "dark" ? "#acbfff" : "#3659ad");
    assert.ok(result.accentPixels > 100, `The exported title must use the live ${theme} accent`);
    assert.ok(
      result.wallError <= 2,
      `The ${theme} exported room differs from the desktop wallpaper by ${result.wallError}`,
    );
    assert.ok(result.ribbonPixels > 300, `The ${theme} ribbon must be visible in the PNG`);
    const [red, green, blue] = result.bronze;
    assert.ok(
      red.every((r, i) => r > green[i] && green[i] > blue[i]),
      "Shadows, midtones and highlights stay warm",
    );
    assert.ok(red[2] - red[0] > 100, "Bronze highlights remain distinct from the recess");
    if (theme === "dark") darkBronze = result.bronze.flat();
    else assert.ok(result.bronze.flat().every((channel, i) => Math.abs(channel - darkBronze[i]) <= 2));
    await page.keyboard.press("Escape");
    await page.locator("#shareDialog").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.id === "achievementShareToggle");
    await page.keyboard.press("Escape");
    await page.locator("#achievementDialog").waitFor({ state: "hidden" });
  }
  assert.ok(requests.some(({ path }) => path === "/assets/achievements/A01/bronze.webp"));
  assert.deepEqual(errors, []);
});

test("only the displayed earned tier loads and draws the 3D badge; redraws, fallback and closing preserve the original", async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { graphics: true, hasTouch: true });
  const bundle = "/waifu-achievement-badge.js";
  const canvas = page.locator("#achievementDetail .badge-canvas");
  const image = page.locator(".detail-panel > img.badge");
  await page.clock.install();
  await page.addInitScript(() => {
    const clear = WebGL2RenderingContext.prototype.clear;
    window.badgeFrames = [];
    WebGL2RenderingContext.prototype.clear = function (...args) {
      if (this.canvas.classList.contains("badge-canvas")) window.badgeFrames.push(performance.now());
      return clear.apply(this, args);
    };
  });
  await page.goto(fixture.url);
  await open(page);
  await page.locator('[data-category="用量规模"]').click();
  await page.locator('[data-achievement="A01"]').click();
  assert.equal(await canvas.count(), 0, "Reduced motion uses the WebP on an earned tier");
  await page.locator('[data-preview-grade="gold"]').click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await canvas.count(), 0, "A locked gold preview on an earned silver badge stays static");
  assert.equal(requests.filter(({ path }) => path === bundle).length, 0);

  // Hold a real module response until the user has already left the earned tier.
  const loading = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(
    `**${bundle}`,
    async (route) => {
      loading.resolve();
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.locator('[data-preview-grade="silver"]').click();
  await loading.promise;
  assert.equal(await image.evaluate((node) => getComputedStyle(node).opacity), "1");
  await page.locator('[data-preview-grade="gold"]').click();
  const arrived = page.waitForResponse((response) => new URL(response.url()).pathname === bundle);
  release.resolve();
  await arrived;
  assert.equal(await canvas.count(), 0);
  assert.equal(await image.evaluate((node) => getComputedStyle(node).opacity), "0.22");
  assert.equal(await page.evaluate(() => window.badgeFrames.length), 0);

  await page.locator('[data-preview-grade="silver"]').click();
  await page.locator(".detail-panel > .badge-canvas.is-ready").waitFor();
  const retained = await canvas.elementHandle();
  for (const [height, size] of [
    [1000, 120],
    [660, 72],
  ]) {
    await page.setViewportSize({ width: 1440, height });
    // The resize handler can reposition the dialog between browser calls.
    const { original, overlay } = await image.evaluate((badge) => ({
      original: badge.getBoundingClientRect().toJSON(),
      overlay: badge.parentElement.querySelector(".badge-canvas").getBoundingClientRect().toJSON(),
    }));
    assert.equal(original.width, size);
    assert.deepEqual(overlay, original);
  }
  await page.locator('[data-preview-grade="silver"]').click();
  assert.ok(await retained.evaluate((node) => node === document.querySelector(".detail-panel > canvas")));
  assert.equal(await image.evaluate((node) => getComputedStyle(node).opacity), "0");
  assert.equal(
    await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches),
    false,
    "The primary input is touch while a separate mouse drives the badge",
  );
  await image.scrollIntoViewIfNeeded();
  // Drive input and redraw deadlines on the same clock, even on a slow software GPU.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 60_000));
  for (const [edge, x, y, axis, sign] of [
    ["left", 0.1, 0.5, 2, 1],
    ["right", 0.9, 0.5, 2, -1],
    ["top", 0.5, 0.1, 6, -1],
    ["bottom", 0.5, 0.9, 6, 1],
  ]) {
    const badgeBox = await image.boundingBox();
    assert.ok(badgeBox);
    await page.mouse.move(badgeBox.x + badgeBox.width * x, badgeBox.y + badgeBox.height * y);
    await page.clock.runFor(200);
    // In the actual vertex shader's model-view matrix, entries 2 and 6 are the
    // right/up axes' camera-space Z components. Increasing Z approaches the viewer.
    const tilt = await canvas.evaluate((node, matrixAxis) => {
      const gl = node.getContext("webgl2");
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const location = program && gl.getUniformLocation(program, "modelViewMatrix");
      return location && gl.getUniform(program, location)[matrixAxis];
    }, axis);
    assert.ok(tilt * sign > 0.04, `Hovering the ${edge} edge must tilt it away from the viewer (Z: ${tilt})`);
  }
  const mouseTimer = await image.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    window.badgeFrames = [];
    return setInterval(() => {
      node.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          pointerType: "mouse",
          clientX: rect.left + rect.width * (0.5 + Math.sin(performance.now() / 140) * 0.4),
          clientY: rect.top + rect.height / 2,
        }),
      );
    }, 16);
  });
  await page.clock.runFor(1500);
  const frameTimes = await page.evaluate((timer) => {
    clearInterval(timer);
    return window.badgeFrames;
  }, mouseTimer);
  assert.ok(frameTimes.length >= 2 && frameTimes.length <= 20, `Unexpected draw count in 1.5 s: ${frameTimes.length}`);
  for (let i = 1; i < frameTimes.length; i++) {
    assert.ok(frameTimes[i] - frameTimes[i - 1] >= 1000 / 12 - 1, "Badge draws must stay within the 12 fps cap");
  }
  await page.clock.runFor(250);
  // The throttled renderer draws the resting pose once after the mouse leaves.
  const beforeLeave = await page.locator("#achievementDetail").evaluate((detail) => {
    const frames = window.badgeFrames.length;
    detail.dispatchEvent(new PointerEvent("pointerleave"));
    return frames;
  });
  await page.clock.runFor(250);
  const idle = await page.evaluate(() => window.badgeFrames.length);
  assert.equal(idle, beforeLeave + 1, "Leaving must draw the resting pose once");
  const badgeBox = await image.boundingBox();
  assert.ok(badgeBox);
  await image.dispatchEvent("pointermove", {
    pointerType: "touch",
    clientX: badgeBox.x + badgeBox.width * 0.9,
    clientY: badgeBox.y + badgeBox.height * 0.5,
  });
  await page.clock.runFor(250);
  assert.equal(await page.evaluate(() => window.badgeFrames.length), idle, "Touch must leave the resting badge idle");
  await page.clock.resume();
  await canvas.evaluate((node) => node.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
  await canvas.waitFor({ state: "detached" });
  assert.equal(await image.evaluate((node) => getComputedStyle(node).opacity), "1");
  assert.ok(await image.evaluate((node) => node.complete && node.naturalWidth === 256));
  await page.locator('[data-preview-grade="bronze"]').click();
  await page.locator(".badge-canvas.is-ready").waitFor();
  await page.keyboard.press("Escape");
  await canvas.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});

test("S07 desktop geometry, filters, search, focus and bilingual themed card presentation remain stable", async (t) => {
  const { fixture, page, errors } = await setup(t);
  await page.goto(fixture.url);
  const pageOverflow = await page.evaluate(() => getComputedStyle(document.body).overflowY);
  await open(page);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflowY), pageOverflow);
  const initial = await box(page);
  assert.equal(initial.width, 980);
  assert.equal(initial.listHeight, 486);
  assert.equal(initial.titleSize, "20px");
  assert.deepEqual(initial.categoryFonts, Array(6).fill("15px"));
  assert.ok(Math.max(...initial.categoryWidths) - Math.min(...initial.categoryWidths) < 0.1);
  assert.equal(initial.scrollbar, "8px");
  assert.equal(initial.clip, "inset(0px 8px 0px 0px)");
  assert.ok(initial.detailInside);
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 6);
  await mkdir("output/playwright", { recursive: true });
  await page.screenshot({ path: "output/playwright/s09-a-zh-dark-chatgpt.png" });
  await page.locator('[data-category="模型工具"]').click();
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 10);
  assert.equal((await box(page)).height, initial.height);
  await page.locator('[data-achievement="A07"]').focus();
  const refreshed = page.waitForResponse((response) => response.url().endsWith("/api/achievements"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;
  await page.waitForFunction(() => document.activeElement.dataset.achievement === "A07");
  await page.locator("#achievementSearch").fill("You're All My Wings");
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 1);
  assert.equal(await page.locator("#achievementList .achievement-row").getAttribute("data-achievement"), "A07");
  await page.locator("#achievementSearch").fill("");
  await page.locator("#achievementStatusFilter").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#achievementStatusMenu").isVisible(), false);
  assert.equal(await page.locator("#achievementDialog").evaluate((dialog) => dialog.open), true);
  await page.locator("#achievementStatusFilter").press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#achievementStatusValue").textContent(), "未获得");
  assert.ok(await page.locator("#achievementList .achievement-row.is-locked").count());
  assert.equal(await page.locator(".detail-date").textContent(), "");
  assert.equal((await box(page)).height, initial.height);
  await page.keyboard.press("Escape");
  await page.locator("#languageToggle").click();
  await open(page);
  assert.deepEqual(await page.locator("[data-category]").allTextContents(), [
    "Recent",
    "Toolkit",
    "Projects",
    "Usage",
    "Activity",
    "Stories",
  ]);
  assert.equal(await page.locator("#achievementTitle").textContent(), "Achievements");
  await page.locator("#achievementStatusFilter").click();
  await page.locator('[data-status="all"]').click();
  assert.equal(await page.locator("#achievementStatusValue").textContent(), "All");
  await page.locator('[data-category="故事纪念"]').click();
  await page.locator('[data-achievement="A76"]').click();
  assert.equal(await page.locator(".detail-panel h3").textContent(), "What a Long, Strange Trip It's Been");
  assert.equal(await page.locator(".detail-flavor").evaluate((node) => getComputedStyle(node).wordBreak), "normal");
  const geometry = await page.locator("#achievementDialog .detail-panel").boundingBox();
  const outer = await page.locator("#achievementDialog").boundingBox();
  assert.ok(geometry.y + geometry.height <= outer.y + outer.height - 12, "Long copy stays within the fixed modal");
  await mkdir("output/playwright", { recursive: true });
  await page.screenshot({ path: "output/playwright/s09-a-en-dark.png" });
  await page.keyboard.press("Escape");
  await page.locator("#themeToggle").click();
  await page.locator("#skinToggle").click();
  await page.locator('#skinGrid [data-skin-id="deepseek"]').click();
  await page.locator('html[data-theme="light"][data-skin="deepseek"]').waitFor();
  await page.keyboard.press("Escape");
  await open(page);
  assert.equal((await box(page)).height, initial.height);
  assert.ok((await box(page)).detailInside);
  await page.screenshot({ path: "output/playwright/s09-a-en-light-deepseek.png" });
  await page.mouse.click(10, 10);
  assert.equal(await page.locator("#achievementDialog").evaluate((dialog) => dialog.open), false);
  assert.deepEqual(errors, []);
});

test("an empty archive, initial network failure and retry never display invented awards; a later failure preserves complete rows", async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { empty: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  let reject = true;
  await page.route("**/api/achievements", async (route) => {
    if (reject) await route.fulfill({ status: 503, json: { error: "isolated failure" } });
    else await route.continue();
  });
  await page.goto(fixture.url);
  await page.waitForFunction(() => document.querySelector("#totalTokens").textContent !== "-");
  await page.locator("#achievementToggle").click();
  await page.locator("[data-retry]").waitFor();
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 0);
  reject = false;
  await page.locator("[data-retry]").click();
  await page.getByText("还没有近期成就", { exact: true }).waitFor();
  await page.locator('[data-category="用量规模"]').click();
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 6);
  assert.equal(await page.locator("#achievementList .achievement-row:not(.is-locked)").count(), 0);
  assert.equal(await page.locator(".detail-date").textContent(), "");
  assert.equal(
    await page.locator(".detail-panel > .badge").getAttribute("src"),
    "/assets/achievements/A01/bronze.webp",
  );
  assert.equal(await page.locator('[data-preview-grade="bronze"]').getAttribute("aria-pressed"), "true");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
    for (const grade of ["bronze", "silver", "gold"]) {
      await page.locator(`[data-preview-grade="${grade}"]`).click();
      const style = await page.locator(".detail-panel > .badge").evaluate((badge) => ({
        opacity: getComputedStyle(badge).opacity,
        filter: getComputedStyle(badge).filter,
        src: badge.getAttribute("src"),
      }));
      assert.deepEqual(style, { opacity: "0.22", filter: "none", src: `/assets/achievements/A01/${grade}.webp` });
    }
    assert.equal(
      await page
        .locator('#achievementList [data-achievement="A01"] .badge')
        .evaluate((badge) => getComputedStyle(badge).opacity),
      "0.22",
    );
  }
  await page.locator('[data-category="故事纪念"]').click();
  await page.locator('[data-achievement="A31"]').click();
  assert.equal(await page.locator(".detail-panel > canvas").count(), 0);
  assert.equal(requests.filter(({ path }) => path === "/waifu-achievement-badge.js").length, 0);
  assert.equal(
    await page.locator(".detail-panel > .badge").evaluate((badge) => getComputedStyle(badge).opacity),
    "0.22",
  );
  await page.locator('[data-category="用量规模"]').click();
  reject = true;
  await page.keyboard.press("Escape");
  const failedResponse = page.waitForResponse(
    (response) => response.url().endsWith("/api/achievements") && response.status() === 503,
  );
  await page.locator("#achievementToggle").click();
  await failedResponse;
  assert.equal(await page.locator("#achievementList .achievement-row").count(), 6);
  assert.deepEqual(errors, []);
});

test("Lite page never creates the entry, dialog or frontend achievement dependency requests", async (t) => {
  const { fixture, page, errors, requests } = await setup(t, { edition: "lite" });
  const html = await readFile(new URL("../public/lite/index.html", import.meta.url), "utf8");
  assert.equal(await fetch(fixture.url).then((response) => response.text()), html);
  await page.goto(fixture.url);
  await page.locator('[data-preset="all"]').click();
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/usage/refresh" && response.request().method() === "POST",
  );
  await page.locator("#manualRefreshButton").click();
  assert.equal((await refreshed).status(), 200);
  await page.waitForFunction(() => Number.parseFloat(document.querySelector("#totalTokens")?.textContent) > 0);
  assert.equal(await page.locator("html").getAttribute("data-edition"), "lite");
  assert.equal(await page.locator("#achievementToggle, #achievementDialog").count(), 0);
  assert.deepEqual(
    requests.filter((request) => /achievement-|assets\/achievements|\/api\/achievements/.test(request.path)),
    [],
  );
  assert.deepEqual(errors, []);
});
