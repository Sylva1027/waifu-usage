import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SKIN_PREFERENCE, SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime } from "../scripts/skin-palette/capture.mjs";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

const artReady = {
  chatgpt: "#chatgpt-ambient .wing",
  claude: '#claude-ambient .claude-paper-left[style*="--breeze-atlas"]',
  deepseek: "#deepseek-ambient .deepseek-glint",
  gemini: '#gemini-ambient-wall[data-ready="true"]',
  glm: "#glm-ambient .glm-band",
  grok: "#grok-ambient .grok-stage",
  kimi: "#kimi-ambient .kimi-stamp",
  qwen: "#qwen-ambient:not([hidden])",
};
const staticArtReady = { ...artReady, claude: "#claude-ambient .claude-paper-left", grok: "#grok-ambient" };
const layers = Object.keys(artReady)
  .map((skin) => `#${skin}-ambient`)
  .concat("#gemini-ambient-wall")
  .join(", ");
const sheets = 'link[rel="stylesheet"][href*="/skin-ambient/"]';
const controls = 'button, input, select, textarea, [role="button"], [tabindex="0"]';

function isPortraitRequest(url) {
  return url.startsWith("/assets/skins/") || /^\/skin-ambient\/(?:glm|kimi)\/(?:dark\/)?occlusion-/.test(url);
}

async function checkGeminiWires(page, theme) {
  await page.locator(`#gemini-ambient[data-ready=true][data-mode=${theme}]`).waitFor();
  const strands = await page.locator("#gemini-ambient [data-strand]").evaluateAll((nodes) =>
    nodes.map((node) => ({
      name: node.dataset.strand,
      masks: Array.from(node.querySelectorAll("img"), (image) => getComputedStyle(image).maskImage),
    })),
  );
  assert.deepEqual(strands.map(({ name }) => name).sort(), ["edge", "inner", "long", "short", "short", "slender"]);
  for (const { name, masks } of strands) {
    assert.ok(masks.length && masks.every((mask) => mask === masks[0]), `${name} aligns across joints`);
    if (theme === "dark") assert.match(masks[0], /^linear-gradient\(/);
    else assert.equal(masks[0], "none");
  }
  assert.ok(
    await page
      .locator("#gemini-ambient-wall [data-shadow] img")
      .evaluateAll(
        (images) => images.length > 0 && images.every((image) => getComputedStyle(image).maskImage === "none"),
      ),
  );
}

async function chooseSkin(page, skin) {
  await page.locator("#skinToggle").click();
  await page.locator(skin === "classic" ? "#resetSkinClassicButton" : `#skinDialog [data-skin-id="${skin}"]`).click();
  await page.keyboard.press("Escape");
  await page.locator(`html[data-skin="${skin}"]`).waitFor({ state: "attached" });
}

async function openDashboard(t) {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }

  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await server.close();
      } finally {
        await fixture.close();
      }
    }
  });
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  return { browser, url: `http://127.0.0.1:${server.address().port}/` };
}

test("the Waifu dashboard loads only the selected ambient skin and releases it on exit", async (t) => {
  const dashboard = await openDashboard(t);
  if (!dashboard) return;
  const { browser, url } = dashboard;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const requests = [];
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/skin-ambient/") && response.status() >= 400) {
      failures.push(`${response.status()} ${url.pathname}`);
    }
  });
  await page.addInitScript(
    ([key, preference]) => {
      localStorage.setItem(key, JSON.stringify(preference));
      localStorage.setItem("codexUsageTheme", "light");
      localStorage.setItem("codexUsageAutoRefresh", "off");
    },
    [SKIN_PREFERENCE_KEY, DEFAULT_SKIN_PREFERENCE],
  );
  await page.goto(url);
  await page.waitForFunction(() => typeof window.__skinTestHook?.selectSkin === "function");
  assert.equal(await page.locator("#skinCharacters").getAttribute("aria-hidden"), "true");
  assert.deepEqual(
    requests.filter((url) => url.startsWith("/skin-ambient/")),
    [],
  );

  // Finishing a delayed import must not attach an old scene after leaving the skin.
  const requested = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const delayed = "**/skin-ambient/qwen/scene.js";
  await page.route(delayed, async (route) => {
    requested.resolve();
    await pending.promise;
    await route.continue();
  });
  await page.evaluate(() => {
    document.addEventListener(
      "load",
      function onLoad({ target }) {
        if (!target.matches?.('link[href$="/skin-ambient/qwen/scene.css"]')) return;
        window.qwenStyleLoaded = true;
        document.removeEventListener("load", onLoad, true);
      },
      true,
    );
  });
  try {
    await chooseSkin(page, "qwen");
    await requested.promise;
    // Leaving before CSS loads would cancel the mount even with the stale-import guard removed.
    await page.waitForFunction(() => window.qwenStyleLoaded);
    await chooseSkin(page, "classic");
  } finally {
    pending.resolve();
  }
  await page.evaluate(() => import("/skin-ambient/qwen/scene.js").then(() => undefined));
  await page.unroute(delayed);
  assert.equal(await page.locator(layers).count(), 0);
  assert.equal(await page.locator(sheets).count(), 0);

  for (const [skin, ready] of Object.entries(artReady)) {
    const before = requests.length;
    await chooseSkin(page, skin);
    await page.locator(ready).first().waitFor({ state: "attached" });
    assert.equal(await page.locator(sheets).count(), 1, skin);
    assert.ok(await page.locator(`#${skin}-ambient`).isVisible(), skin);
    assert.equal(await page.locator("#skinCharacters *").count(), 0, skin);
    assert.equal(await page.locator(`#${skin}-ambient`).getAttribute("aria-hidden"), "true");
    assert.equal(await page.locator(layers).locator(controls).count(), 0, skin);
    assert.match(await page.locator(sheets).getAttribute("href"), new RegExp(`/skin-ambient/${skin}/scene\\.css$`));
    assert.ok(
      requests
        .slice(before)
        .filter((url) => url.startsWith("/skin-ambient/"))
        .every((url) => url.startsWith(`/skin-ambient/${skin}/`)),
      `${skin} must not fetch a different skin’s artwork`,
    );

    const theme = await page.locator("html").getAttribute("data-theme");
    const nextTheme = theme === "light" ? "dark" : "light";
    if (skin === "gemini") await checkGeminiWires(page, theme);
    await page.locator("#themeToggle").click();
    await page.locator(`html[data-theme="${nextTheme}"]:not([data-theme-transition])`).waitFor();
    await page.locator(ready).first().waitFor({ state: "attached" });
    if (skin === "gemini") await checkGeminiWires(page, nextTheme);
    assert.equal(await page.locator(sheets).count(), 1, skin);
    assert.ok(await page.locator(`#${skin}-ambient`).isVisible(), `${skin}/${nextTheme}`);
    assert.equal(await page.locator("#skinCharacters *").count(), 0, `${skin}/${nextTheme}`);
    assert.equal(await page.locator(layers).locator(controls).count(), 0, `${skin}/${nextTheme}`);

    await chooseSkin(page, "classic");
    await page.locator(layers).first().waitFor({ state: "detached" });
    assert.equal(await page.locator(sheets).count(), 0);
  }

  assert.deepEqual(
    requests.filter((url) => url.startsWith("/dev/") || isPortraitRequest(url)),
    [],
  );
  assert.deepEqual(failures, []);
});

async function openColdContext(browser, skinId, theme) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const requests = [];
  context.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await context.addInitScript(
    ({ key, preference, theme }) => {
      localStorage.setItem(key, JSON.stringify(preference));
      localStorage.setItem("codexUsageTheme", theme);
      localStorage.setItem("codexUsageAutoRefresh", "off");
    },
    { key: SKIN_PREFERENCE_KEY, preference: { ...DEFAULT_SKIN_PREFERENCE, skinId }, theme },
  );
  return { context, requests };
}

test("cold dashboard starts and the palette studio never request portrait artwork", async (t) => {
  const dashboard = await openDashboard(t);
  if (!dashboard) return;
  const { browser, url } = dashboard;
  for (const skin of ["classic", ...Object.keys(artReady)]) {
    for (const theme of ["light", "dark"]) {
      const { context, requests } = await openColdContext(browser, skin, theme);
      try {
        const page = await context.newPage();
        await page.goto(url);
        await page.waitForFunction(() => Boolean(window.__skinTestHook));
        assert.equal(await page.locator("html").getAttribute("data-skin"), skin);
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
        if (theme === "light") {
          assert.equal(
            await page.locator(".topbar").evaluate((node) => getComputedStyle(node).borderBottomColor),
            "rgba(0, 0, 0, 0)",
            `${skin} leaves the wallpaper clear above the metrics`,
          );
        }
        if (skin === "classic") {
          await page.locator("#skinToggle").click();
          const cards = page.locator("#skinDialog [data-skin-id]");
          assert.equal(await cards.count(), 8);
          for (const card of await cards.all()) await card.scrollIntoViewIfNeeded();
        } else {
          await page.locator(staticArtReady[skin]).first().waitFor({ state: "attached" });
          if (skin === "gemini") {
            await checkGeminiWires(page, theme);
            const walls = await page
              .locator("#gemini-ambient-wall .gemini-ambient-scene")
              .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundImage));
            assert.equal(walls.length, 2);
            assert.equal(walls[0], walls[1], "both edges reuse the same motif layer");
            if (theme === "dark") {
              assert.ok(walls[0].includes("data:image/svg+xml"));
              assert.ok(!requests.includes("/skin-ambient/gemini/art/background-dark.webp"));
            } else {
              assert.ok(walls[0].includes("/skin-ambient/gemini/art/background-light.webp"));
            }
          }
        }
        assert.equal(await page.locator("#skinCharacters *").count(), 0, `${skin}/${theme}`);
        assert.deepEqual(requests.filter(isPortraitRequest), [], `${skin}/${theme}`);
      } finally {
        await context.close();
      }
    }
  }

  const { context, requests } = await openColdContext(browser, "classic", "light");
  try {
    const page = await context.newPage();
    await page.goto(new URL("skin-palette-studio.html", url).href);
    const dashboardFrame = page.frameLocator("#studioFrame");
    await dashboardFrame.locator("#studioPaletteSheet").waitFor({ state: "attached" });
    await dashboardFrame.locator('html[data-skin="deepseek"][data-theme="light"]').waitFor({ state: "attached" });
    await page.locator('#studioSkinChips [data-skin-id="kimi"]').click();
    await page.locator('#studioModeTabs [data-mode="dark"]').click();
    await dashboardFrame
      .locator('html[data-skin="kimi"][data-theme="dark"]:not([data-theme-transition])')
      .waitFor({ state: "attached" });
    assert.equal(await dashboardFrame.locator("#skinCharacters *").count(), 0);
    assert.deepEqual(requests.filter(isPortraitRequest), []);
  } finally {
    await context.close();
  }
});
