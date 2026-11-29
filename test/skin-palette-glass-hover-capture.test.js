import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";

import {
  buildStateReadyWaitSource,
  resolveBrowserRuntime,
  settleStateEvidenceViewport,
  STATE_MATRIX_GROUPS,
} from "../scripts/skin-palette/capture.mjs";
import { buildProbeSource } from "../scripts/skin-palette/browser-measure.mjs";

test("metric glassHover guard accepts token units and rejects unrelated child markup", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const selector = ".metric:has(> #totalTokens) > #totalTokens";
  for (const [value, valid] of [
    ["123.45M", true],
    ...["M", "B", "T"].map((unit) => [`123.45<small class="metric-unit">${unit}</small>`, true]),
    ['123.45<span class="metric-unit">M</span>', false],
    ["123.45<small>M</small>", false],
    ['123.45<small class="metric-unit"><b>M</b></small>', false],
    ['123.45<small class="metric-unit">M</small><small class="metric-unit">B</small>', false],
  ]) {
    await page.setContent(`<div class="metric"><span>Tokens</span><strong id="totalTokens">${value}</strong></div>`);
    await page.evaluate(buildProbeSource("scroll-begin"));
    const probe = await page.evaluate(buildProbeSource("node-probe", selector, null, null, true));
    const guard = await page.evaluate(buildProbeSource("glass-hover-metric-guard", probe.attemptToken));
    assert.equal(guard.identityValid, true, value);
    assert.equal(guard.leafIsMetricValue, valid, value);
    if (valid) assert.deepEqual(guard.targetRangeRects, probe.nodes[0].rawTextRects);
    if (value.includes('<small class="metric-unit">M</small>') && valid) {
      await page.locator(".metric-unit").evaluate((unit) => unit.replaceWith(unit.cloneNode(true)));
      const replaced = await page.evaluate(buildProbeSource("glass-hover-metric-guard", probe.attemptToken));
      assert.equal(replaced.identityValid, false, "Replacing the unit still invalidates the measurement");
    }
    await page.evaluate(buildProbeSource("release-attempt", probe.attemptToken));
    await page.evaluate(buildProbeSource("scroll-restore"));
  }
});

const HOST_SELECTOR = ".shell .metric[data-glass-mounted]:hover:has(.metric-label:not(:empty))";
const ACTIVE_HOST_SELECTOR = ".shell [data-glass-mounted]:hover:not(:has([data-glass-mounted]:hover))";
const DEFAULT_OPTICAL_STYLE = {
  visibility: "visible",
  opacity: "1",
  pointerEvents: "none",
  backdropFilter: 'url("#mg-frame-static")',
};

function createHost({ isConnected = true, direct = false, rects = [{}], hasLayer = true } = {}) {
  const layer = { getClientRects: () => rects };
  return {
    ...layer,
    isConnected,
    matches: () => direct,
    querySelector: () => (hasLayer ? layer : null),
  };
}

function runGlassHoverReady({
  selector = HOST_SELECTOR,
  matches,
  activeHosts,
  host = createHost(),
  opticalStyle = DEFAULT_OPTICAL_STYLE,
  styleError,
  queryError,
} = {}) {
  const selected = matches ?? [host];
  const active = activeHosts ?? [host];
  const document = {
    querySelectorAll(value) {
      if (queryError) throw queryError;
      if (value === selector) return selected;
      if (value === ACTIVE_HOST_SELECTOR) return active;
      return [];
    },
  };
  const getComputedStyle = () => {
    if (styleError) throw styleError;
    return opticalStyle;
  };
  return vm.runInNewContext(buildStateReadyWaitSource({ kind: "glassHoverHost", selector }), {
    document,
    getComputedStyle,
  });
}

test("glass hover requires one visible optical host with CSS refraction and no intercepting child", () => {
  assert.equal(runGlassHoverReady(), true);
  assert.equal(
    runGlassHoverReady({
      host: createHost({ direct: true }),
      opticalStyle: { ...DEFAULT_OPTICAL_STYLE, pointerEvents: "auto" },
    }),
    true,
  );
  assert.throws(() => buildStateReadyWaitSource({ kind: "glassHoverHost" }), /需要 selector/);
  for (const style of [
    { pointerEvents: "auto" },
    { opacity: "0" },
    { visibility: "hidden" },
    { backdropFilter: "none" },
    { backdropFilter: "blur(5px)" },
  ]) {
    assert.equal(runGlassHoverReady({ opticalStyle: { ...DEFAULT_OPTICAL_STYLE, ...style } }), false);
  }
  const host = createHost();
  assert.equal(runGlassHoverReady({ matches: [host, createHost()], activeHosts: [host] }), false);
  assert.equal(runGlassHoverReady({ host, activeHosts: [host, createHost()] }), false);
  assert.equal(runGlassHoverReady({ host, activeHosts: [createHost()] }), false);
  assert.equal(runGlassHoverReady({ host: createHost({ isConnected: false }) }), false);
  assert.equal(runGlassHoverReady({ host: createHost({ rects: [] }) }), false);
  assert.equal(runGlassHoverReady({ host: createHost({ hasLayer: false }) }), false);
  assert.equal(runGlassHoverReady({ styleError: new Error("computed style failed") }), false);
  assert.equal(runGlassHoverReady({ queryError: new Error("invalid selector") }), false);
  assert.equal(runGlassHoverReady({ matches: [] }), false);
});

test("existing ready kinds keep their previous boolean behavior", () => {
  const node = { getBoundingClientRect: () => ({ width: 20, height: 10 }) };
  const context = {
    document: {
      querySelector: () => node,
      querySelectorAll: () => [{ textContent: "-" }, { textContent: "12" }],
    },
    getComputedStyle: () => ({ visibility: "visible" }),
  };
  assert.equal(vm.runInNewContext(buildStateReadyWaitSource({ kind: "matches", selector: ".ready" }), context), true);
  assert.equal(vm.runInNewContext(buildStateReadyWaitSource({ kind: "exists", selector: ".ready" }), context), true);
  assert.equal(vm.runInNewContext(buildStateReadyWaitSource({ kind: "visible", selector: ".ready" }), context), true);
  assert.equal(
    vm.runInNewContext(buildStateReadyWaitSource({ kind: "nonZeroText", selector: ".metric strong" }), context),
    true,
  );
  assert.equal(
    vm.runInNewContext(buildStateReadyWaitSource({ kind: "dataCount", selector: "tbody tr", min: 2 }), context),
    true,
  );
});

function createFakePage({ scrollError, paintError } = {}) {
  const events = [];
  const scroll = { x: 17, y: 420 };
  const window = {
    get scrollX() {
      return scroll.x;
    },
    get scrollY() {
      return scroll.y;
    },
    scrollTo(x, y) {
      events.push("scrollTo");
      if (scrollError) throw scrollError;
      scroll.x = x;
      scroll.y = y;
    },
  };
  const page = {
    async evaluate(source) {
      if (source.includes("window.scrollTo")) {
        events.push("scroll-evaluate");
        return vm.runInNewContext(source, { window });
      }
      events.push("paint-evaluate");
      if (paintError) throw paintError;
      return await vm.runInNewContext(source, {
        requestAnimationFrame(callback) {
          events.push("raf");
          callback();
        },
      });
    },
  };
  return { page, events, scroll };
}

test("evidence viewport helper preserves only explicit opt-ins, settles after scrolling, and propagates errors", async () => {
  assert.deepEqual(
    STATE_MATRIX_GROUPS.flatMap((group) => group.units)
      .filter((unit) => unit.preserveTriggerViewport === true)
      .map((unit) => unit.id),
    [
      "button-hover",
      "glass-hover-language-selected",
      "glass-hover-metric-label",
      "glass-hover-timeline-heading",
      "glass-hover-detail-bars",
      "glass-hover-detail-fill",
    ],
  );

  const s6 = STATE_MATRIX_GROUPS.find((group) => group.id === "S6");
  const metricUnit = s6.units.find((unit) => unit.id === "glass-hover-metric-label");
  const timelineUnit = s6.units.find((unit) => unit.id === "glass-hover-timeline-heading");
  const detailUnit = s6.units.find((unit) => unit.id === "glass-hover-detail-bars");
  const fillUnit = s6.units.find((unit) => unit.id === "glass-hover-detail-fill");
  assert.deepEqual(
    s6.units.slice(-4).map((unit) => unit.id),
    ["glass-hover-metric-label", "glass-hover-timeline-heading", "glass-hover-detail-bars", "glass-hover-detail-fill"],
  );
  assert.deepEqual(metricUnit, {
    id: "glass-hover-metric-label",
    kind: "catalog",
    stateId: "glass-hover-metric-label",
    clipSelector: ".metric:has(> #totalTokens)",
    preserveTriggerViewport: true,
    preSteps: [
      { action: "click", selector: '#presetButtons button[data-preset="all"]' },
      { action: "setGlassHover", value: "off" },
    ],
  });
  assert.deepEqual(fillUnit, {
    id: "glass-hover-detail-fill",
    kind: "catalog",
    stateId: "glass-hover-detail-fill",
    clipSelector: "#detailPanel",
    preserveTriggerViewport: true,
    preSteps: [
      { action: "click", selector: '#presetButtons button[data-preset="all"]' },
      { action: "click", selector: '#timelineModes [data-timeline-mode="channel"]' },
      { action: "setGlassHover", value: "off" },
    ],
  });
  assert.deepEqual(timelineUnit, {
    id: "glass-hover-timeline-heading",
    kind: "catalog",
    stateId: "glass-hover-timeline-heading",
    clipSelector: ".chart-panel",
    preserveTriggerViewport: true,
    preSteps: [
      { action: "click", selector: '#presetButtons button[data-preset="all"]' },
      { action: "setGlassHover", value: "off" },
    ],
  });
  assert.deepEqual(detailUnit, {
    id: "glass-hover-detail-bars",
    kind: "catalog",
    stateId: "glass-hover-detail-bars",
    clipSelector: "#detailPanel",
    preserveTriggerViewport: true,
    preSteps: [
      { action: "click", selector: '#presetButtons button[data-preset="all"]' },
      { action: "click", selector: '#timelineModes [data-timeline-mode="channel"]' },
      { action: "setGlassHover", value: "off" },
    ],
  });

  const preserved = createFakePage();
  await settleStateEvidenceViewport(preserved.page, { preserveTriggerViewport: true });
  assert.deepEqual(preserved.scroll, { x: 17, y: 420 });
  assert.deepEqual(preserved.events, ["paint-evaluate", "raf", "raf"]);

  const defaulted = createFakePage();
  await settleStateEvidenceViewport(defaulted.page, {});
  assert.deepEqual(defaulted.scroll, { x: 0, y: 0 });
  assert.deepEqual(defaulted.events, ["scroll-evaluate", "scrollTo", "paint-evaluate", "raf", "raf"]);

  const unexpectedTruthy = createFakePage();
  await settleStateEvidenceViewport(unexpectedTruthy.page, { preserveTriggerViewport: 1 });
  assert.deepEqual(unexpectedTruthy.scroll, { x: 0, y: 0 });

  const scrollError = new Error("scroll failed");
  const failedScroll = createFakePage({ scrollError });
  await assert.rejects(settleStateEvidenceViewport(failedScroll.page, {}), (error) => error === scrollError);
  assert.deepEqual(failedScroll.events, ["scroll-evaluate", "scrollTo"]);

  const paintError = new Error("paint failed");
  const failedPaint = createFakePage({ paintError });
  await assert.rejects(
    settleStateEvidenceViewport(failedPaint.page, { preserveTriggerViewport: true }),
    (error) => error === paintError,
  );
  assert.deepEqual(failedPaint.events, ["paint-evaluate"]);
});
