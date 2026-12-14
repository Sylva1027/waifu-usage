// Compare ordinary dashboard servers from two checkouts. Point both at the same checkout for A/A.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { SKINS, SKIN_PREFERENCE_KEY } from "../../public/skins.js";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../../test-support/skin-palette-fixture.mjs";
import { recordTrace, summarizeTrace } from "./trace.mjs";

const { values } = parseArgs({
  options: {
    "baseline-dir": { type: "string" },
    "candidate-dir": { type: "string", default: "." },
    output: { type: "string" },
    skin: { type: "string", default: "classic" },
    theme: { type: "string", default: "light" },
    hardware: { type: "boolean" },
    dpr: { type: "string", default: "1" },
    width: { type: "string", default: "1440" },
    height: { type: "string", default: "900" },
  },
});
assert.ok(values["baseline-dir"], "Pass --baseline-dir with the pinned main checkout or archive.");
assert.ok(SKINS.some(({ id }) => id === values.skin) && ["light", "dark"].includes(values.theme));
const viewport = { width: Number(values.width), height: Number(values.height) };
const deviceScaleFactor = Number(values.dpr);
assert.ok(
  Number.isInteger(viewport.width) &&
    viewport.width >= 900 &&
    Number.isInteger(viewport.height) &&
    viewport.height > 0 &&
    deviceScaleFactor > 0,
);
const roots = { previous: resolve(values["baseline-dir"]), dashboard: resolve(values["candidate-dir"]) };
const frameSelector = "[data-glass-frame], [data-glass-frame-list] > .comparison-item";
const runId = `${new Date().toISOString().replaceAll(":", "-")}-${process.pid}`;
const output = resolve(values.output ?? `output/playwright/dashboard-glass/${runId}`);
const runtime = await resolveBrowserRuntime();
assert.ok(runtime, "A local Chromium runtime is required.");
await mkdir(output, { recursive: true });
const resultsFile = resolve(output, "results.json");
await writeFile(resultsFile, JSON.stringify({ status: "recording", roots }), { flag: "wx" });
const servers = {};
const fixtures = [];
const sources = {};
async function fingerprint(root) {
  const digest = createHash("sha256");
  for (const file of (await readdir(resolve(root, "public"), { recursive: true, withFileTypes: true }))
    .filter((x) => x.isFile())
    .map((x) => resolve(x.parentPath, x.name))
    .sort()) {
    const name = file.slice(root.length + 1).replaceAll("\\", "/");
    if (!name.startsWith("public/dev/"))
      digest
        .update(name)
        .update("\0")
        .update(await readFile(file));
  }
  return digest.digest("hex");
}
let browser;
try {
  for (const [mode, root] of Object.entries(roots)) {
    const fixture = await createPaletteFixture();
    fixtures.push(fixture);
    sources[mode] = await fingerprint(root);
    const { createUsageServer } = await import(pathToFileURL(resolve(root, "src/server.js")));
    servers[mode] = createUsageServer(createPaletteServerOptions(fixture));
    await listenOnFetchPort(servers[mode]);
  }
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    args: values.hardware
      ? ["--disable-software-rasterizer", ...(process.platform === "win32" ? ["--use-angle=d3d11"] : [])]
      : [],
  });
  const cdp = await browser.newBrowserCDPSession();
  const { gpu } = await cdp.send("SystemInfo.getInfo");
  await cdp.detach();
  if (values.hardware)
    assert.ok(
      gpu.featureStatus.gpu_compositing?.startsWith("enabled") &&
        !/swiftshader|llvmpipe|software/i.test(gpu.auxAttributes?.glRenderer ?? ""),
      "Hardware compositing is required for this run",
    );
  const environment = {
    browser: browser.version(),
    gpu: gpu.auxAttributes?.glRenderer,
    compositor: gpu.featureStatus.gpu_compositing,
    viewport,
    deviceScaleFactor,
    skin: values.skin,
    theme: values.theme,
  };
  const coldStarts = [];
  const openPage = async (mode, idle = false) => {
    const page = await browser.newPage({ viewport, deviceScaleFactor });
    await page.addInitScript(
      ({ idle, skin, theme, key }) => {
        localStorage.setItem("codexUsageAutoRefresh", "off");
        localStorage.setItem("codexUsageTheme", theme);
        localStorage.setItem(key, JSON.stringify({ version: 1, skinId: skin, showCharacters: true, opacity: 0.5 }));
        if (idle) {
          const raf = window.requestAnimationFrame.bind(window);
          window.audit = { feature: 0, all: 0, enabled: false };
          window.requestAnimationFrame = (cb) => {
            if (window.audit.enabled) {
              window.audit.all++;
              if (/waifu-(?:motion|liquid-glass|frame-glass)[^/]*\.js/.test(new Error().stack)) window.audit.feature++;
            }
            return raf(cb);
          };
        }
      },
      { idle, skin: values.skin, theme: values.theme, key: SKIN_PREFERENCE_KEY },
    );
    await page.goto(`http://127.0.0.1:${servers[mode].address().port}/`);
    await page.waitForFunction(() => window.__skinTestHook && document.querySelector("#homeList .home-row"));
    await page.evaluate(() => document.fonts.ready);
    if (values.skin !== "classic") await page.locator(`#${values.skin}-ambient`).waitFor();
    const optical =
      (await page.locator("html").getAttribute("data-skin")) === "classic" ||
      (await page.evaluate(() =>
        performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === "/waifu-motion.js"),
      ));
    if (optical) await page.waitForSelector("html[data-frame-refraction]", { state: "attached" });
    coldStarts.push({
      mode,
      ...(await page.evaluate(() => ({
        readyMs: performance.now(),
        resources: performance.getEntriesByType("resource").length,
        bytes: performance.getEntriesByType("resource").reduce((n, e) => n + e.transferSize, 0),
      }))),
    });
    await page.waitForTimeout(1100);
    return page;
  };
  async function scroll(page) {
    const distance = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    assert.ok(distance > 0);
    const session = await page.context().newCDPSession(page);
    try {
      const gesture = (yDistance) =>
        session.send("Input.synthesizeScrollGesture", {
          x: 5,
          y: 400,
          yDistance,
          speed: 1400,
          preventFling: true,
          gestureSourceType: "mouse",
        });
      await gesture(-distance - 4);
      const bottom = await page.evaluate(() => scrollY);
      assert.ok(bottom >= distance - 4, `Scroll must expose the bottom panels (${bottom}/${distance}).`);
      await gesture(distance + 4);
      await page.waitForFunction(() => scrollY < 2);
      return { distance, bottom };
    } finally {
      await session.detach();
    }
  }

  async function refresh(page) {
    const totals = [];
    for (const preset of ["all", "today"]) {
      const previous = await page.locator("#totalTokens").textContent();
      const requested = page.waitForResponse((response) => {
        const u = new URL(response.url());
        return u.pathname === "/api/usage" && u.searchParams.get("preset") === preset;
      });
      await page.locator(`#presetButtons [data-preset="${preset}"]`).click();
      assert.ok((await requested).ok());
      await page.waitForFunction((previous) => {
        const text = document.querySelector("#totalTokens").textContent;
        return text !== previous && text !== "-";
      }, previous);
      totals.push(await page.locator("#totalTokens").textContent());
    }
    return { totals };
  }

  async function switchSkin(page) {
    await page.evaluate((skin) => window.__skinTestHook.selectSkin(skin), values.skin === "glm" ? "grok" : "glm");
    await page.locator(values.skin === "glm" ? "#grok-ambient" : "#glm-ambient").waitFor();
    await page.evaluate((skin) => window.__skinTestHook.selectSkin(skin), values.skin);
    if (values.skin !== "classic") await page.locator("#" + values.skin + "-ambient").waitFor();
    else await page.locator("#glm-ambient").waitFor({ state: "detached" });
    return {};
  }
  async function nestedWindow(page) {
    await page.locator("#updatePricingButton").click();
    // Compare the same task across the former three-window and current inline directory.
    const nested = (await page.locator("#providerPricingDialog").count()) > 0;
    if (nested) await page.locator("[data-pricing-provider]").first().click();
    await page.locator("#pricingModelList [data-pricing-model]").first().click();
    await page.locator("#modelPricingDialog[open]").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#modelPricingDialog[open]").waitFor({ state: "detached" });
    if (nested) {
      await page.locator("#closeProviderPricingButton").click();
      await page.locator("#providerPricingDialog[open]").waitFor({ state: "detached" });
    }
    await page.keyboard.press("Escape");
    return {};
  }
  const runs = [];
  for (const [round, order] of [
    ["previous", "dashboard"],
    ["dashboard", "previous"],
    ["previous", "dashboard"],
  ].entries()) {
    for (const mode of order) {
      const page = await openPage(mode);
      try {
        for (const [name, action] of [
          ["scroll", scroll],
          ["refresh", refresh],
          ["switch", switchSkin],
          ["window", nestedWindow],
        ]) {
          const file = `trace-${round + 1}-${mode}-${name}.json`;
          const detail = await recordTrace(page, resolve(output, file), async () => {
            await page.evaluate(() => {
              let last;
              window.frameSample = [];
              const frame = (t) => {
                if (last !== undefined) window.frameSample.push(t - last);
                last = t;
                window.sampleId = requestAnimationFrame(frame);
              };
              window.sampleId = requestAnimationFrame(frame);
            });
            const data = await action(page);
            const intervals = await page.evaluate(() => {
              cancelAnimationFrame(window.sampleId);
              return window.frameSample;
            });
            return { ...data, intervals };
          });
          const sorted = [...detail.intervals].sort((a, b) => a - b);
          assert.ok(sorted.length > 0);
          runs.push({ mode, round: round + 1, name, file, ...detail, p95: sorted[Math.floor(sorted.length * 0.95)] });
        }
      } finally {
        await page.close();
      }
    }
  }
  const idles = {};
  for (const mode of ["previous", "dashboard"]) {
    const page = await openPage(mode, true);
    const hasMotion = await page.locator("html[data-frame-refraction]").count();
    try {
      await page.evaluate(() => {
        window.audit.enabled = true;
      });
      await page.locator("#skinToggle").dispatchEvent("pointerdown", { isPrimary: true, pointerId: 1, button: 0 });
      await page.waitForTimeout(90);
      await page.locator("#skinToggle").dispatchEvent("pointercancel", { isPrimary: true, pointerId: 1 });
      await page.waitForTimeout(1200);
      idles[mode] = await page.evaluate(async (frameSelector) => {
        const positiveControl = window.audit.feature;
        window.audit.feature = window.audit.all = 0;
        let writes = 0;
        // Direct frame attributes plus the feature's decorative nodes. Business content can keep updating.
        const observer = new MutationObserver((records) => {
          writes += records.length;
        });
        for (const node of document.querySelectorAll(`${frameSelector}, [data-glass-optical-control]`)) {
          observer.observe(node, { attributes: true });
        }
        for (const node of document.querySelectorAll(
          "[data-glass-surface], [data-motion-indicator], .lg-cover, .lg-tick, [data-glass-optical], svg:has(filter[id^=mg-frame])",
        ))
          observer.observe(node, { subtree: true, attributes: true, childList: true });
        const start = performance.now();
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        observer.disconnect();
        window.audit.enabled = false;
        return {
          positiveControl,
          featureRafs: window.audit.feature,
          pageRafs: window.audit.all,
          writes,
          duration: performance.now() - start,
        };
      }, frameSelector);
      idles[mode].hasMotion = Boolean(hasMotion);
    } finally {
      await page.close();
    }
  }
  for (const run of runs) run.pipeline = await summarizeTrace(resolve(output, run.file));
  for (const [mode, root] of Object.entries(roots)) {
    assert.equal(await fingerprint(root), sources[mode], `The ${mode} build changed during measurement.`);
  }
  await writeFile(resultsFile, JSON.stringify({ roots, sources, coldStarts, environment, runs, idles }, null, 2));
  console.log(JSON.stringify({ output, idles }));
  for (const idle of Object.values(idles)) {
    assert.ok(
      !idle.hasMotion || idle.positiveControl > 0,
      "The idle probe must observe a real spring before timing starts.",
    );
    assert.equal(idle.featureRafs, 0);
    assert.equal(idle.writes, 0);
  }
} finally {
  await browser?.close();
  for (const server of Object.values(servers)) if (server.listening) await server.close();
  for (const fixture of fixtures) await fixture.close();
}
