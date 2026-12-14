import assert from "node:assert/strict";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createUsageServer } from "../src/server.js";
import { UsageStore } from "../src/usage-store.js";
import { paletteDeclarations, SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { resolveBrowserRuntime, USAGE_RENDER_READY_WAIT_SOURCE } from "../scripts/skin-palette/capture.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { createCodexIntegrationFixture, createUsageIntegrationFixture } from "../test-support/usage-fixture.mjs";

/*
 * Offline Noto Sans SC subset pins the mixed-font probes independently of installed Noto fonts.
 * shortcut: subset covers 总模型 only; expand it if the mixed-font samples change.
 * Source: https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400&text=%E6%80%BB%E6%A8%A1%E5%9E%8B
 *
 * Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'
 *
 * This Font Software is licensed under the SIL Open Font License, Version 1.1.
 * This license is copied below, and is also available with a FAQ at:
 * https://scripts.sil.org/OFL
 *
 *
 * -----------------------------------------------------------
 * SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
 * -----------------------------------------------------------
 *
 * PREAMBLE
 * The goals of the Open Font License (OFL) are to stimulate worldwide
 * development of collaborative font projects, to support the font creation
 * efforts of academic and linguistic communities, and to provide a free and
 * open framework in which fonts may be shared and improved in partnership
 * with others.
 *
 * The OFL allows the licensed fonts to be used, studied, modified and
 * redistributed freely as long as they are not sold by themselves. The
 * fonts, including any derivative works, can be bundled, embedded,
 * redistributed and/or sold with any software provided that any reserved
 * names are not used by derivative works. The fonts and derivatives,
 * however, cannot be released under any other type of license. The
 * requirement for fonts to remain under this license does not apply
 * to any document created using the fonts or their derivatives.
 *
 * DEFINITIONS
 * "Font Software" refers to the set of files released by the Copyright
 * Holder(s) under this license and clearly marked as such. This may
 * include source files, build scripts and documentation.
 *
 * "Reserved Font Name" refers to any names specified as such after the
 * copyright statement(s).
 *
 * "Original Version" refers to the collection of Font Software components as
 * distributed by the Copyright Holder(s).
 *
 * "Modified Version" refers to any derivative made by adding to, deleting,
 * or substituting -- in part or in whole -- any of the components of the
 * Original Version, by changing formats or by porting the Font Software to a
 * new environment.
 *
 * "Author" refers to any designer, engineer, programmer, technical
 * writer or other person who contributed to the Font Software.
 *
 * PERMISSION & CONDITIONS
 * Permission is hereby granted, free of charge, to any person obtaining
 * a copy of the Font Software, to use, study, copy, merge, embed, modify,
 * redistribute, and sell modified and unmodified copies of the Font
 * Software, subject to the following conditions:
 *
 * 1) Neither the Font Software nor any of its individual components,
 * in Original or Modified Versions, may be sold by itself.
 *
 * 2) Original or Modified Versions of the Font Software may be bundled,
 * redistributed and/or sold with any software, provided that each copy
 * contains the above copyright notice and this license. These can be
 * included either as stand-alone text files, human-readable headers or
 * in the appropriate machine-readable metadata fields within text or
 * binary files as long as those fields can be easily viewed by the user.
 *
 * 3) No Modified Version of the Font Software may use the Reserved Font
 * Name(s) unless explicit written permission is granted by the corresponding
 * Copyright Holder. This restriction only applies to the primary font name as
 * presented to the users.
 *
 * 4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
 * Software shall not be used to promote, endorse or advertise any
 * Modified Version, except to acknowledge the contribution(s) of the
 * Copyright Holder(s) and the Author(s) or with their explicit written
 * permission.
 *
 * 5) The Font Software, modified or unmodified, in part or in whole,
 * must be distributed entirely under this license, and must not be
 * distributed under any other license. The requirement for fonts to
 * remain under this license does not apply to any document created
 * using the Font Software.
 *
 * TERMINATION
 * This license becomes null and void if any of the above conditions are
 * not met.
 *
 * DISCLAIMER
 * THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
 * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
 * OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
 * COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
 * INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
 * DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
 * OTHER DEALINGS IN THE FONT SOFTWARE.
 */
const NOTO_SANS_SC_SUBSET =
  "AAEAAAASAQAABAAgQkFTRWv7eSkAAANgAAAA3kdQT1NEdEx1AAABZAAAAB5HU1VCbSJZEAAAAnQAAABAT1MvMpLrZ+oAAAMAAAAAYFNUQVR4kmzdAAACDAAAAC5jbWFwIxb/gAAAArQAAABMZ2FzcAAAABAAAAE0AAAACGdseWbFTSm/AAAGrAAAA0RoZWFkIuEhXwAAAjwAAAA2aGhlYQwRCHUAAAHEAAAAJGhtdHgI2wCzAAABVAAAABBsb2NhAT8CXQAAATwAAAAMbWF4cABaAkkAAAGEAAAAIG5hbWUxWU89AAAEQAAAAmpwb3N0/4YAMgAAAaQAAAAgcHJlcGgGjIUAAAEsAAAAB3ZoZWEMnhcgAAAB6AAAACR2bXR4B4EAVgAAAUgAAAAMuAH/hbAEjQAAAQAB//8ADwAAACsAKwCQARQBogPoAAADcAAuACkAKAPoAGQA4AAAA+gALwArACAAAQAAAAoAHAAcAAFERkxUAAgABAAAAAD//wAAAAAAAAABAAAABQJIAFQAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAMAAAAAAAD/gwAyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAABIj+4AAAC7j8Fv3ZC3AAAQAAAAAAAAAAAAAAAAAAAAMAARAAAfT+DAAAC7j/Nv1bC3AAAAABAAAAAAAAAAAAAAAAAAEAAQABAAgAAQAAABQAAQAAABwAAndnaHQBAQAAAAIAAwAAAAIAAgGQAAACvAAAAAAAAQAAAAIBBszuEClfDzz1AAMD6AAAAADcsCSnAAAAAN+St9f8FvvoC3AHEAAAAAYAAgAAAAAAAAABAAAACgA+AD4ABkRGTFQAKmN5cmwAJmdyZWsAJmhhbmkAJmthbmEAJmxhdG4AJgAAAAAABAAAAAD//wAAAAAAAAACAAAAAwAAABQAAwABAAAAFAAEADgAAAAKAAgAAgACACBXi2A7aiH//wAAACBXi2A7aiH////hqHefyJXjAAEAAAAAAAAAAAAAAAQD4AGQAAUAAAKKAlgAAABLAooCWAAAAV4AMgFFAAACCwIAAAAAAAAAIAAAgyrfPBAAAAAWAAAAAEFEQk8AQAAgaiEDcP+IAAAEiAEgYAYBBwAAAAACHwLdAAAAIAAGAAEAAQBqAAwAAAAAAMAABAAGREZMVAA4Y3lybAAmZ3JlawAmaGFuaQA4a2FuYQA4bGF0bgAmAAYAAAAAAAMABAAoACIAfAAeAAYAAAAAAAIABAAWABAAagAMAAEAeAADA74AAAADACoAAABiAAQABkRGTFQAOGN5cmwAJmdyZWsAJmhhbmkAOGthbmEAOGxhdG4AJgAGAAAAAAADAAQALAAmACIAHgAGAAAAAAACAAQAGgAUABAADAABAAAAAf+IAAMDRgAAAAP/sgAAAARpY2ZiaWNmdGlkZW9yb21uAAAAAAAJAHIAAwABBAkAAACcAVwAAwABBAkAAQAYAUQAAwABBAkAAgAOATYAAwABBAkAAwBAAPYAAwABBAkABAAoAM4AAwABBAkABQBqAGQAAwABBAkABgAkAEAAAwABBAkADgA0AAwAAwABBAkBAQAMAAAAVwBlAGkAZwBoAHQAaAB0AHQAcAA6AC8ALwBzAGMAcgBpAHAAdABzAC4AcwBpAGwALgBvAHIAZwAvAE8ARgBMAE4AbwB0AG8AUwBhAG4AcwBTAEMALQBSAGUAZwB1AGwAYQByAFYAZQByAHMAaQBvAG4AIAAyAC4AMAAwADQALQBIADIAOwBoAG8AdABjAG8AbgB2ACAAMQAuADAALgAxADEAOAA7AG0AYQBrAGUAbwB0AGYAZQB4AGUAIAAyAC4ANQAuADYANQA2ADAAMwBOAG8AdABvACAAUwBhAG4AcwAgAFMAQwAgAFIAZQBnAHUAbABhAHIAMgAuADAAMAA0AC0ASAAyADsAQQBEAEIATwA7AE4AbwB0AG8AUwBhAG4AcwBTAEMALQBSAGUAZwB1AGwAYQByAFIAZQBnAHUAbABhAHIATgBvAHQAbwAgAFMAYQBuAHMAIABTAEMAKABjACkAIAAyADAAMQA0AC0AMgAwADIAMQAgAEEAZABvAGIAZQAgACgAaAB0AHQAcAA6AC8ALwB3AHcAdwAuAGEAZABvAGIAZQAuAGMAbwBtAC8AKQAsACAAdwBpAHQAaAAgAFIAZQBzAGUAcgB2AGUAZAAgAEYAbwBuAHQAIABOAGEAbQBlACAAJwBTAG8AdQByAGMAZQAnAC4AAAAFAGT/iAOEA3AAAwAGAAkADAAPAAAXESERAQEhAQERASEBAREBZAMg/nABPv2EAV4BPv1kAnz+wv6iAT54A+j8GAIdAZn+Pv5nAzL8pQGZAcL8zgGZAAkAL//TA7gDQgADAAcACwAPABMAFwAbAC0APAAAEyEVIQchFSEDIRUhEyEVIRMzESM3MxEjEzMRIxMzERQGBwYGIyYmJxYWNzY2NQEzFRQGBgcuAic+AjVkAcT+PCEB+v4GFAOJ/HdoArn9R+1HR09NTahFRbtHDxcXSjUDDggrRAsMCP2NRRdDQgQTEwc8ORMDH0KKQ/4JRgEKRQJs/jUT/p0DJv6xAYL+QB8gCQgFDycPAQEBAQcKAYCqNHJqKQgUEwUlWF4rAAAIACv/uwO+A0cACQATADUAPgBHAFAAVABYAAAlNx4CFwcuAiU3HgIXBy4CBzMVFBYzOgQzMjY2Nx4CFw4CIyoEIyImJjUnFwYGByc+AhM3FhYXBy4CJRcGBgcnPgIFFSE1JSERIQL3OR45LQo9Cys3/og1IkU9EjgSO0WkTxswCSk2Ni4LGRkKAwgaGgsGGDQuCC08PC0HO0EakEcNMSJFFSQcgUAiPA5FCCApAZVNIUghPRUtKv5rAdj92QJ6/YbWISFOTCAmH05QWioVOTkYMBk7OwbOFg4OLCwGCgkCOT8XEi0ovw09gi0hGUhRAmseJ10kIxg8PzsfOXYrHh1NUO+wsEf+wQANACD/sAPGA0gAAwAHAAsADwATABcAGwApADQAOAA8AEsAVwAAASEVIQMhFSETMxUjNzMVIwUVITUlFSE1JSERITczDgMHJiYnPgMXFhYXDgIHJiYnASEVIRMzESMTFw4DBy4CJz4DFx4DFwcuAycBaAJJ/bcUAlv9padHR+FJSf78AVz+pAFc/l4B6/4VzUkII0Z5XgUYC1dtPh5hIIpjBxMPBWuQI/24ASz+1H1ISAUuCiEoLhkEDg8HFy0oHkkJIychBzAHHiIgCQL1QP4ZQAK63t7eyUhIfUZGOf7KCUl4XkUWDSQLEjpPZTNOaBUHFhcKHX9fAdxGAQf8aQKpEDyCfWwnCxsaCSFfbnIIDDdBOA02FD9EOhEA";

const NEAR = 0.5;
const LONG_PRICING_MODEL = "geometry-long-model-name-".repeat(3);
const FREE_PRICING_MODEL = "geometry-fixture-free";
const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];
const OVERVIEW_METRIC_IDS = [
  "totalTokens",
  "totalCost",
  "cacheHitRate",
  "outputTokens",
  "priceModelCount",
  "sessionCount",
];

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= NEAR, `${label}: ${actual} vs ${expected}`);
}

async function createDashboardPage(browser, viewport, locale, theme) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: "Asia/Shanghai" });
  await context.addInitScript(
    ({ locale, theme }) => {
      localStorage.setItem("codexUsageLocale", locale);
      localStorage.setItem("codexUsageTheme", theme);
      localStorage.setItem("codexUsageAutoRefresh", "off");
    },
    { locale, theme },
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const archiveRequests = [];
  const lineartRequests = [];
  context.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.startsWith("/api/history/archives")) archiveRequests.push(request.url());
    if (pathname.startsWith("/assets/skins/")) lineartRequests.push(pathname);
  });
  await page.clock.setFixedTime(new Date("2026-10-04T13:00:00.000Z"));
  return { context, page, errors, archiveRequests, lineartRequests };
}

async function openDashboard(browser, url, viewport, locale, theme) {
  const session = await createDashboardPage(browser, viewport, locale, theme);
  const { page } = session;
  const bootErrors = [];
  const logConsoleError = (message) => {
    if (message.type() === "error") bootErrors.push(message.text());
  };
  page.on("console", logConsoleError);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    // Preset clicks are ignored while the initial snapshot is pending.
    await page.waitForFunction(USAGE_RENDER_READY_WAIT_SOURCE);
    await page.locator('#presetButtons button[data-preset="all"]').click();
    await page.waitForFunction(USAGE_RENDER_READY_WAIT_SOURCE);
    await page.waitForFunction(() => Number.parseFloat(document.querySelector("#totalTokens")?.textContent) > 0);
    await page.locator("#dateRangeButton").click();
    await page.locator('[data-date="2026-09-28"]').click();
    await page.locator('[data-date="2026-10-04"]').click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".overview-trends > .metrics > .metric").length === 6 &&
        document.querySelector("#comparisonSummary > [data-overview-trend-plot]") &&
        document.querySelector(".period-comparison-table"),
    );
    await page.evaluate(() => document.fonts.ready);
    await page.locator("#costEstimateNote p").first().waitFor({ state: "attached" });
    await page.locator("#achievementToggle").waitFor();
    return session;
  } catch (error) {
    await session.context.close();
    throw new Error(
      `Dashboard setup failed for ${viewport.width} ${locale} ${theme}: ${[...session.errors, ...bootErrors].join("\n") || error.message}`,
      { cause: error },
    );
  } finally {
    page.off("console", logConsoleError);
  }
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = (element) => {
      const r = element.getBoundingClientRect();
      return {
        x: r.x + scrollX,
        y: r.y + scrollY,
        width: r.width,
        height: r.height,
        right: r.right + scrollX,
        bottom: r.bottom + scrollY,
        radius: Number.parseFloat(getComputedStyle(element).borderRadius),
      };
    };
    const one = (selector) => {
      const node = document.querySelector(selector);
      return node ? box(node) : null;
    };
    const sectionSelectors = {
      topbar: ".topbar",
      toolbar: ".toolbar",
      overview: ".overview-trends",
      metrics: ".overview-trends > .metrics",
      comparison: "#comparisonSummary",
      main: ".main-grid",
      period: ".period-comparison-grid",
      bottom: ".bottom-grid",
    };
    const trendEntry = document.querySelector("#comparisonSummary");
    const trendPlot = trendEntry?.querySelector("[data-overview-trend-plot]");
    return {
      locale: document.documentElement.lang,
      theme: document.documentElement.dataset.theme,
      pageWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      shell: one("main.shell"),
      brand: one(".topbar h1"),
      actions: one(".topbar-actions"),
      railGap: parseFloat(getComputedStyle(document.querySelector(".topbar")).columnGap),
      rowGap: parseFloat(getComputedStyle(document.querySelector(".period-comparison-grid")).gap),
      bottomPadding: parseFloat(getComputedStyle(document.querySelector(".shell")).paddingBottom),
      actionOrder: [...document.querySelector(".topbar-actions").children].map((node) => node.id),
      archivePanels: document.querySelectorAll("#historyArchivesPanel").length,
      sections: Object.fromEntries(Object.entries(sectionSelectors).map(([name, selector]) => [name, one(selector)])),
      toolbarControls: [...document.querySelector(".toolbar").children].map(box),
      toolbarHeadings: [...document.querySelectorAll(".toolbar > .control-group .range-heading")].map(box),
      toolbarWells: ["#presetButtons", "#dateRangeButton", ".auto-refresh-well"].map(one),
      refresh: {
        headingOrder: [...document.querySelector(".auto-refresh-heading").children].map((node) => node.id),
        liveRegion: document.querySelector(".auto-refresh-info").getAttribute("aria-live"),
        relativeTimeIsLive: Boolean(document.querySelector("#lastSuccessfulCheck").closest("[aria-live]")),
        statusIsInWell: Boolean(document.querySelector(".auto-refresh-well #runtimeStatusText")),
        refreshIconHidden: document.querySelector("#manualRefreshButton svg").getAttribute("aria-hidden"),
      },
      panelWells: [
        [".chart-panel", ".timeline-chart-well"],
        [".period-comparison-panel", ".comparison-table-frame"],
      ].map(([panelSelector, wellSelector]) => {
        const panel = document.querySelector(panelSelector);
        const well = panel.querySelector(wellSelector);
        return { selector: panelSelector, panel: box(panel), well: well ? box(well) : null };
      }),
      overviewTrend: trendEntry
        ? {
            tagName: trendEntry.tagName.toLowerCase(),
            type: trendEntry.getAttribute("type"),
            ariaHaspopup: trendEntry.getAttribute("aria-haspopup"),
            box: box(trendEntry),
            pace: one(".pace-reading"),
            plot: trendPlot ? box(trendPlot) : null,
          }
        : null,
      metricGroups: [...document.querySelectorAll(".overview-trends > .metrics")].map((group) => ({
        box: box(group),
        cards: [...group.querySelectorAll(".metric")].map(box),
        ids: [...group.querySelectorAll(".metric > strong")].map((node) => node.id),
        values: [...group.querySelectorAll(".metric > strong")].map((node) => node.textContent),
      })),
      baseline: [...document.querySelectorAll(".metrics .metric > strong")].map((node) => {
        const css = getComputedStyle(node);
        return { bottom: box(node).bottom, size: parseFloat(css.fontSize) };
      }),
      mainPanels: [...document.querySelector(".main-grid").children].map(box),
      periodPanels: [...document.querySelector(".period-comparison-grid").children].map(box),
      bottomPanels: [...document.querySelector(".bottom-grid").children].map(box),
      sourceList: one("#homeList"),
      bottomTitles: [...document.querySelectorAll(".bottom-grid #homesTitle")].map(box),
      bottomButtons: [...document.querySelectorAll(".bottom-grid .panel-action")].map(box),
      bottomTextLines: [...document.querySelectorAll(".bottom-grid :is(#homesTitle, .panel-action)")].map((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        return { y: r.y + scrollY, height: r.height };
      }),
      periodSlots: [...document.querySelectorAll(".period-comparison-table")].map(box),
      headingLines: [...document.querySelectorAll("main.shell .panel-heading h2")].map(
        (node) => getComputedStyle(node).lineHeight,
      ),
      totalTokens: document.querySelector("#totalTokens").textContent,
    };
  });
}

function assertOverviewTrendGeometry(g, { valuesReady = false } = {}) {
  const s = g.sections;
  assert.ok(s.overview, "overview trend row rendered");
  assert.ok(s.metrics, "overview metric grid rendered");
  assert.ok(s.comparison, "overview trend trigger rendered");
  assert.equal(g.metricGroups.length, 1, "overview uses one metric grid");
  const group = g.metricGroups[0];
  const trend = g.overviewTrend;
  assert.ok(trend, "overview trend data rendered");
  assert.equal(trend.tagName, "button");
  assert.equal(trend.type, "button");
  assert.equal(trend.ariaHaspopup, "dialog");
  assert.ok(trend.plot, "overview trend plot rendered");
  const center = (box) => box.y + box.height / 2;
  near(center(group.box), center(s.comparison), "trend and metric rail are centered");
  near(group.box.x, s.overview.x, "metrics at the start of the rail");
  near(s.comparison.right, s.overview.right, "trend ends the rail");
  near(s.comparison.x - group.box.right, 16, "overview column gap");
  assert.ok(s.comparison.y - s.overview.y >= 20 && s.overview.bottom - s.comparison.bottom >= 19);
  assert.ok(trend.pace && trend.pace.right < trend.plot.x && trend.plot.right < trend.box.right);
  assert.ok(trend.plot.width > 100 && trend.plot.height >= 60, "compact chart stays readable");
  near(center(trend.plot), center(trend.box), "sparkline centered in glass");
  assert.equal(group.cards.length, 6);
  near(group.cards[1].width, group.cards[2].width, "cost and cache follow the same column rhythm");
  near(group.cards[2].width, group.cards[3].width, "cache and output share a column width");
  near(group.cards[4].width, group.cards[5].width, "short counts share a column width");
  assert.deepEqual(group.ids, OVERVIEW_METRIC_IDS);
  for (const [index, card] of group.cards.entries()) {
    near(card.y, group.box.y, "one row of desktop metrics");
    near(card.height, group.box.height, "shared metric height");
    if (index) near(card.x, group.cards[index - 1].right, "continuous readout rail");
  }
  assert.ok(g.baseline[0].size > g.baseline[1].size * 1.4, "total is the primary readout");
  for (const entry of g.baseline.slice(1)) near(entry.bottom, g.baseline[1].bottom, "secondary readings align");
  if (valuesReady) {
    assert.ok(
      group.values.every((value) => value.trim() && value.trim() !== "-"),
      "metrics rendered",
    );
  }
}

function assertMainGeometry(g) {
  const s = g.sections;
  near(g.scrollWidth, g.pageWidth, "page overflow");
  for (const name of ["overview", "main", "period"]) {
    const r = s[name];
    near(r.x, s.topbar.x, `${name} left edge`);
    near(r.right, s.topbar.right, `${name} right edge`);
  }
  assert.deepEqual(g.actionOrder, ["languageToggle", "skinToggle", "themeToggle", "achievementToggle", "shareToggle"]);
  assert.equal(g.archivePanels, 0, "maintenance archive panel is absent from dashboard");
  near(g.actions.x - s.toolbar.right, g.railGap, "toolbar right edge");
  assert.ok(g.brand.right + g.railGap <= s.toolbar.x + NEAR, "brand has breathing room");
  near(g.actions.right, s.topbar.right, "actions end the header");
  near(s.toolbar.y, g.actions.y, "range controls align with the action buttons");
  near(s.topbar.bottom, s.overview.y, "overview follows the header");
  near(s.overview.bottom, s.main.y, "the plot follows the readouts");
  near(g.shell.bottom - s.bottom.bottom, g.bottomPadding, "page bottom padding");
  assert.equal(g.toolbarControls.length, 3);
  for (const [i, control] of g.toolbarControls.entries()) {
    near(control.height, 40, "toolbar control height");
    if (i > 0) assert.ok(control.x >= g.toolbarControls[i - 1].right + 8, "toolbar controls must not overlap");
  }
  assert.equal(g.toolbarHeadings.length, 1, "runtime text is the only stacked heading");
  assert.deepEqual(g.refresh.headingOrder, ["autoRefreshToggle", "lastSuccessfulCheck"]);
  assert.equal(g.refresh.liveRegion, "polite");
  assert.equal(g.refresh.relativeTimeIsLive, false, "the local minute tick must not be announced");
  assert.equal(g.refresh.statusIsInWell, true);
  assert.equal(g.refresh.refreshIconHidden, "true", "busy text owns the live announcement");
  for (const well of g.toolbarWells) {
    near(well.y, g.toolbarWells[0].y, "toolbar top edges align");
    near(well.height, 40, "toolbar well height");
  }
  for (const { selector, panel, well } of g.panelWells) {
    assert.ok(well, `${selector} content well rendered`);
    const gutter = well.x - panel.x;
    assert.ok(selector === ".chart-panel" ? gutter >= 20 : gutter <= 2, `${selector} content gutter ${gutter}`);
    assert.ok(well.right <= panel.right + NEAR);
  }
  assertOverviewTrendGeometry(g, { valuesReady: true });
  assert.equal(g.mainPanels.length, 2);
  assert.equal(g.periodPanels.length, 2);
  near(g.mainPanels[0].right, g.mainPanels[1].x, "plot and distribution share a dividing line");
  near(g.periodPanels[1].x - g.periodPanels[0].right, g.rowGap, "paired table gap");
  near(g.periodPanels[0].width, g.periodPanels[1].width, "tables get equal space");
  for (const [a, b] of [g.mainPanels, g.periodPanels]) {
    near(a.y, b.y, "paired panel top edges");
    near(a.bottom, b.bottom, "paired panel bottom edges");
  }
  assert.ok(g.mainPanels[0].width >= 2 * g.mainPanels[1].width);
  near(s.bottom.x - s.topbar.x, s.topbar.right - s.bottom.right, "centered source strip");
  assert.ok(s.bottom.width <= s.topbar.width * 0.82 + NEAR);
  assert.equal(g.bottomPanels.length, 2);
  assert.equal(g.bottomTitles.length, 1);
  assert.equal(g.bottomButtons.length, 2);
  near(g.bottomButtons[0].width, g.bottomButtons[0].height, "square source editor");
  const editGap = g.bottomButtons[0].x - g.bottomTitles[0].right;
  assert.ok(editGap >= 0 && editGap <= 6, "source editor sits beside the title");
  assert.ok(g.bottomButtons[0].right < g.sourceList.x, "source names follow the editor");
  for (const button of g.bottomButtons) {
    near(button.y + button.height / 2, g.bottomTitles[0].y + g.bottomTitles[0].height / 2, "footer control centers");
  }
  for (const slot of g.periodSlots) {
    near(slot.height, s.period.height - 2, "table fills its panel");
    assert.ok(slot.height > 300, "a useful set of rows fits before scrolling");
  }
  for (const [before, after] of [
    ["main", "period"],
    ["period", "bottom"],
  ]) {
    near(s[after].y - s[before].bottom, g.rowGap, `${before} to ${after} gap`);
  }
  assert.ok(
    g.headingLines.every((line) => Number.parseFloat(line) >= 19),
    "legible section titles",
  );
  assert.ok(Number.parseFloat(g.totalTokens) > 0, "real usage rendered");
}

function assertOverviewTrendFrames(actual, expected, label) {
  for (const name of ["overview", "metrics", "comparison"]) {
    for (const dimension of ["x", "y", "width", "height"]) {
      near(actual.sections[name][dimension], expected.sections[name][dimension], `${label} ${name} ${dimension}`);
    }
  }
  for (const dimension of ["x", "y", "width", "height"]) {
    near(
      actual.overviewTrend.plot[dimension],
      expected.overviewTrend.plot[dimension],
      `${label} trend plot ${dimension}`,
    );
  }
  for (const [i, card] of actual.metricGroups[0].cards.entries()) {
    for (const dimension of ["x", "y", "width", "height"]) {
      near(card[dimension], expected.metricGroups[0].cards[i][dimension], `${label} metric ${i} ${dimension}`);
    }
  }
}

function assertStableFrames(actual, expected, label) {
  assertOverviewTrendFrames(actual, expected, label);
  for (const name of ["topbar", "toolbar", "main", "period"]) {
    for (const dimension of ["x", "y", "width", "height"]) {
      near(actual.sections[name][dimension], expected.sections[name][dimension], `${label} ${name} ${dimension}`);
    }
  }
  actual.periodSlots.forEach((slot, index) => {
    near(slot.height, expected.periodSlots[index].height, `${label} period slot`);
  });
  for (const [before, after] of [
    ["main", "period"],
    ["period", "bottom"],
  ]) {
    near(actual.sections[after].y - actual.sections[before].bottom, actual.rowGap, `${label} section gap`);
  }
  near(actual.scrollWidth, actual.pageWidth, `${label} horizontal overflow`);
}

async function platformFonts(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    assert.ok(nodeId, "font sample exists");
    return (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts;
  } finally {
    await cdp.detach();
  }
}

async function dialogGeometry(page, selector) {
  return page.locator(selector).evaluate((shell) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        right: r.right,
        bottom: r.bottom,
        lineHeight: style.lineHeight,
        display: style.display,
      };
    };
    const root = shell.querySelector("form") || shell;
    const children = [...root.children].filter(
      (node) => !node.hasAttribute("data-glass-optical") && node.getBoundingClientRect().height > 0,
    );
    return {
      shell: box(shell),
      title: box(shell.querySelector("h2")),
      gaps: children.slice(1).map((node, i) => box(node).y - box(children[i]).bottom),
      viewport: { width: innerWidth, height: innerHeight },
      horizontalOverflow: shell.scrollWidth > shell.clientWidth,
    };
  });
}

function assertDialogGeometry(g, label, { headingLine = "21px", gap = 12 } = {}) {
  assert.ok(g.shell.width > 100 && g.shell.height > 100, `${label} visible shell`);
  assert.ok(g.shell.x >= 0 && g.shell.y >= 0, `${label} top/left reachable`);
  assert.ok(g.shell.right <= g.viewport.width && g.shell.bottom <= g.viewport.height, `${label} fits viewport`);
  assert.equal(g.title.lineHeight, headingLine, `${label} heading line`);
  assert.equal(g.horizontalOverflow, false, `${label} horizontal overflow`);
  for (const actual of g.gaps) near(actual, gap, `${label} group gap`);
}

async function verifyImportAndSkin(page, fixture) {
  for (const selector of ["#importDialog", "#skinDialog", "#pricingDialog", "#modelPricingDialog"]) {
    assert.equal(await page.locator(selector).isVisible(), false, `${selector} starts hidden`);
  }
  await page.locator("#addImportButton").click();
  await page.waitForFunction(() => document.activeElement?.id === "importDialogTitle");
  const empty = await dialogGeometry(page, "#importDialog .dialog");
  assertDialogGeometry(empty, "import");
  const importParts = await page.locator("#importForm").evaluate((form) => {
    const rect = (selector) => form.querySelector(selector).getBoundingClientRect();
    return {
      status: rect("#importMessage").toJSON(),
      compact: form.querySelector("#importCandidatesField").hidden,
      picker: rect("#pickImportDirectoryButton").toJSON(),
      rescan: rect("#rescanImportsButton").toJSON(),
      legendGap: rect("#sourcePicker").y - rect("legend").bottom,
    };
  });
  near(importParts.status.height, 21, "scan result occupies one feedback line");
  near(importParts.legendGap, 8, "legend to source list");
  near(importParts.picker.height, 36, "pick directory");
  near(importParts.rescan.height, 36, "rescan");
  near(importParts.picker.y, importParts.rescan.y, "align discovery actions");
  assert.equal(await page.locator("#submitImportButton").isDisabled(), true);
  if (importParts.compact) {
    assert.equal(await page.locator("#submitImportButton").isVisible(), false);
    assert.ok(importParts.status.right < importParts.rescan.left);
    near(importParts.status.y + importParts.status.height / 2, importParts.picker.y + 18, "scan tools and status");
  }
  await page.route(
    "**/api/pick-directory",
    (route) => route.fulfill({ json: { path: "invalid-relative-directory" } }),
    { times: 1 },
  );
  await page.locator("#pickImportDirectoryButton").click();
  const submit = page.locator("#submitImportButton");
  await submit.waitFor({ state: "visible" });
  const footer = await submit.boundingBox();
  const pending = await dialogGeometry(page, "#importDialog .dialog");
  const picker = await page.locator("#pickImportDirectoryButton").boundingBox();
  near(footer.height, 36, "import control");
  near(footer.x + footer.width, picker.x + picker.width, "import aligns with the folder picker");
  assert.ok(footer.y > picker.y + picker.height);
  assert.equal(
    await submit.innerText(),
    (await page.locator("html").getAttribute("lang")) === "en-US" ? "Import" : "导入",
  );
  await submit.click();
  await page.locator("#importMessage.error").waitFor({ state: "visible" });
  const feedback = await dialogGeometry(page, "#importDialog .dialog");
  assertDialogGeometry(feedback, "import feedback");
  near(feedback.shell.height - pending.shell.height, 0, "error reuses the scan feedback line");
  const errorLine = await page.locator("#importMessage").boundingBox();
  assert.ok(errorLine.height >= 21 && errorLine.height <= 42, "errors fit one or two lines within the footer");
  near(errorLine.y + errorLine.height / 2, footer.y + footer.height / 2, "error stays aligned with import");
  const longPath = "C:\\" + "record-directory".repeat(140);
  await page.route("**/api/pick-directory", (route) => route.fulfill({ json: { path: longPath } }), { times: 1 });
  await page.locator("#pickImportDirectoryButton").click();
  await page.locator("#importCandidates input").first().uncheck();
  await page.locator("#submitImportButton").click();
  await page.waitForFunction((p) => document.querySelector("#importMessage").textContent.includes(p), longPath);
  assert.deepEqual((await dialogGeometry(page, "#importDialog .dialog")).shell, pending.shell);
  assert.deepEqual(await page.locator("#submitImportButton").boundingBox(), footer);
  const status = page.locator("#importMessage");
  const wrapped = await status.boundingBox();
  assert.ok(wrapped.height >= 42 && wrapped.x + wrapped.width < footer.x, "wrapped messages stay alongside import");
  assert.ok(await status.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth));
  await status.focus();
  await status.press("End");
  await page.waitForFunction(() => document.querySelector("#importMessage").scrollTop > 0);
  const source = page.locator("#sourcePicker input[data-source-id]").first();
  assert.equal(await source.isChecked(), true);
  const sourceId = await source.getAttribute("data-source-id");
  const excludeRequest = page.waitForResponse(
    (response) =>
      response.url().includes("/api/usage?") && new URL(response.url()).searchParams.get("exclude")?.includes(sourceId),
  );
  await source.uncheck();
  await excludeRequest;
  await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
  assert.ok(
    await page.evaluate((id) => JSON.parse(localStorage.getItem("codexUsageExcludedHomes")).includes(id), sourceId),
  );
  const includeRequest = page.waitForResponse(
    (response) => response.url().includes("/api/usage?") && !new URL(response.url()).searchParams.has("exclude"),
  );
  await source.check();
  await includeRequest;
  await page.locator('#manualRefreshButton[aria-busy="false"]').waitFor();
  await page.locator("#pickImportDirectoryButton").click();
  await page.waitForFunction(
    (path) => [...document.querySelectorAll("#importCandidates input:checked")].some((input) => input.value === path),
    fixture.pickedPath,
  );
  assert.equal(await page.locator("#importMessage").evaluate((node) => node.classList.contains("error")), false);
  await page.locator("#submitImportButton").press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "closeImportDialog");
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.activeElement?.matches("#sourcePicker input"), null, { timeout: 5_000 });
  assert.equal(
    await page.evaluate(() => document.activeElement?.matches("#sourcePicker input")),
    true,
    "import focus wraps",
  );
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#importDialog").isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "addImportButton");

  await page.locator("#skinToggle").click();
  await page.waitForFunction(() => document.activeElement?.id === "resetSkinClassicButton");
  const skin = await dialogGeometry(page, "#skinDialog .dialog");
  assertDialogGeometry(skin, "skin");
  const skinParts = await page.locator("#skinDialog").evaluate((dialog) => ({
    rows: [...dialog.querySelectorAll(".skin-toggle-row, #resetSkinClassicButton")].map(
      (node) => node.getBoundingClientRect().height,
    ),
    cardRows: Object.values(
      Object.groupBy([...dialog.querySelectorAll(".skin-card")], (card) => card.getBoundingClientRect().top),
    ).map((row) => row.length),
  }));
  for (const height of skinParts.rows) near(height, 36, "skin control row");
  assert.deepEqual(skinParts.cardRows, [4, 4], "the eight desktop cards form two rows of four");
  assert.deepEqual(
    (await page.locator("#skinGrid .skin-card").allInnerTexts()).map((text) => text.trim()),
    ["ChatGPT", "Claude", "Gemini", "Grok", "Kimi", "DeepSeek", "Qwen", "GLM"],
  );
  assert.equal(await page.locator("#skinDialog .dialog-actions").count(), 0);
  assert.ok(await page.locator("#skinGrid").evaluate((grid) => grid.scrollHeight === grid.clientHeight));
  assert.equal(await page.locator("#skinGrid img, #skinOpacity").count(), 0);
  const samples = await page.locator(".skin-preview-scope").evaluateAll((scopes) =>
    scopes.map((scope) => ({
      id: scope.closest(".skin-card").dataset.skinId,
      mode: scope.dataset.previewTheme,
      bg: scope.firstElementChild.style.getPropertyValue("--skin-preview-page"),
    })),
  );
  assert.equal(samples.length, 16);
  for (const { id, mode, bg } of samples) {
    assert.equal(bg, new Map(paletteDeclarations(id, mode)).get("--bg"));
  }
  assert.equal(await page.locator("#skinDialog input[type=checkbox]").count(), 0, "gallery only selects the skin");
  const readSavedSkin = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SKIN_PREFERENCE_KEY);
  await page.locator('.skin-card[data-skin-id="deepseek"]').click();
  assert.equal(await page.locator('.skin-card[data-skin-id="deepseek"]').getAttribute("aria-checked"), "true");
  const savedBeforeToggle = await readSavedSkin();
  await page.locator('.skin-card[data-skin-id="deepseek"]').focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator('.skin-card[data-skin-id="deepseek"]').getAttribute("aria-checked"), "false");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.skinId), "qwen");
  const changedSkin = await dialogGeometry(page, "#skinDialog .dialog");
  near(changedSkin.shell.height, skin.shell.height, "skin controls preserve shell height");
  for (const skinId of ["glm", "gemini", "qwen", "grok"]) {
    await page.locator(`.skin-card[data-skin-id="${skinId}"]`).click();
    await page.waitForFunction((id) => document.documentElement.dataset.skin === id, skinId);
    assert.equal(await page.locator(`.skin-card[data-skin-id="${skinId}"]`).getAttribute("aria-checked"), "true");
    assert.equal((await readSavedSkin()).skinId, skinId);
  }
  assert.equal(await page.locator("#skinCharacters > *").count(), 0);
  await page.locator("#resetSkinClassicButton").click();
  assert.deepEqual(await readSavedSkin(), { ...savedBeforeToggle, skinId: "classic", showCharacters: true });
  await page.locator("#skinDialog").click({ position: { x: 3, y: 3 } });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "skinToggle");
  assert.equal(await page.locator("#skinDialog").isVisible(), false);
}

async function verifyPricing(page) {
  await page.locator("#updatePricingButton").click();
  await page.locator("#pricingDialog").waitFor({ state: "visible" });
  const ratesPane = page.locator("#pricingRates");
  await ratesPane.waitFor();
  const directory = await page.locator(".pricing-providers").boundingBox();
  const ratesBox = await ratesPane.boundingBox();
  near(directory.x + directory.width, ratesBox.x, "provider filter adjoins the rate table");
  near(directory.height, ratesBox.height, "provider and model panes use one height");
  assert.ok(await page.locator("#pricingModelList [data-pricing-model]").count(), "rates are visible on first open");
  const normal = await dialogGeometry(page, "#pricingDialog .dialog");
  assertDialogGeometry(normal, "pricing");
  assert.equal(await page.locator("#pricingScope, .pricing-update-details, .pricing-controls").count(), 0);
  const toolbar = await page.locator(".pricing-toolbar").evaluate((node) =>
    [...node.children]
      .filter((child) => !child.hidden)
      .map((child) => {
        const box = child.getBoundingClientRect();
        const contactShadow = child.classList.contains("panel-action") ? 2 : 0;
        return { center: box.y + (box.height + contactShadow) / 2, width: box.width };
      }),
  );
  for (const control of toolbar) near(control.center, toolbar[0].center, "pricing toolbar stays on one row");
  const controlBoxes = await page
    .locator("#pricingSearch, #pricingCurrency, #usdToCnyRate, #refreshPricingButton")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        const contactShadow = node.classList.contains("panel-action") ? 2 : 0;
        return { top: rect.top, height: rect.height + contactShadow };
      }),
    );
  for (const box of controlBoxes) {
    near(box.height, 36, "pricing controls align including the raised button's contact shadow");
    near(box.top, controlBoxes[0].top, "pricing control top edges align");
  }
  assert.ok(toolbar[0].width <= 170, "search gives the gallery more room");
  const stamp = await page.locator("#pricingUpdatedAt").boundingBox();
  const save = await page.locator("#savePricingButton").boundingBox();
  near(stamp.y + stamp.height, save.y + save.height, "timestamp aligns with action bottoms");
  const english = (await page.locator("html").getAttribute("lang")) === "en-US";
  assert.equal(await page.locator("#pricingDialogTitle").innerText(), english ? "Pricing Rates" : "计价标准");
  assert.ok(
    await page
      .getByText(english ? "Standard (short context) / 1M tokens" : "标准模式（短上下文）/ 1M tokens", { exact: true })
      .isVisible(),
  );
  assert.match(await page.locator("#pricingUpdatedAt").innerText(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  const galleryHeight = (await page.locator(".pricing-providers").boundingBox()).height;
  assert.ok(galleryHeight > 240, "reclaimed vertical space belongs to manufacturers");
  await page.locator('[data-pricing-provider="other"]').click();
  const longRow = page.locator(`[data-pricing-model="${LONG_PRICING_MODEL}"]`);
  await longRow.waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-pricing-provider="other"]').getAttribute("aria-pressed"), "true");
  await longRow.click();
  const native = await dialogGeometry(page, "#modelPricingDialog");
  assertDialogGeometry(native, "native model pricing", { headingLine: "24px", gap: 18 });
  assert.equal(await page.locator("#modelPricingDialog").evaluate((node) => node.matches(":modal")), true);
  assert.equal(await page.locator("#modelPricingDialog details").count(), 0);
  assert.deepEqual(
    await page
      .locator("#modelPricingDialog .dialog-actions button")
      .evaluateAll((buttons) => buttons.map((button) => button.id)),
    ["applyModelPricingButton"],
  );
  const title = page.locator("#modelPricingTitle");
  assert.ok(await title.evaluate((node) => node.scrollWidth <= node.clientWidth && node.offsetHeight > 24));
  assert.equal(await page.locator("#applyModelPricingButton").isDisabled(), true);
  await page.keyboard.press("Escape");
  await page.locator("#modelPricingDialog").waitFor({ state: "hidden" });
  assert.equal(await ratesPane.isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#pricingDialog").isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.pricingProvider), "other");
  await page.locator("#pricingSearch").fill("__no_pricing_geometry_match__");
  await page.locator("#pricingModelList > .empty").waitFor({ state: "visible" });
  const noMatch = await dialogGeometry(page, "#pricingDialog .dialog");
  for (const key of ["x", "y", "width", "height"]) near(noMatch.shell[key], normal.shell[key], `pricing empty ${key}`);
  near(
    (await page.locator(".pricing-providers").boundingBox()).height,
    galleryHeight,
    "empty gallery preserves height",
  );
  await page.locator("#pricingSearch").fill(LONG_PRICING_MODEL);
  assert.equal(await page.locator("[data-pricing-provider]").count(), 1);
  await page.locator('[data-pricing-provider="other"]').click();
  assert.equal(await page.locator("#pricingModelList .pricing-model-row").count(), 1);
  await page.locator("#showAllRates").click();
  assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "updatePricingButton");
}

// Native optical layers must never capture a pointer or activate a window shell.
async function hoverSurface(page, selector, options) {
  const target = page.locator(selector).first();
  await target.hover(options);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const state = await target.evaluate((node) => ({
    hovered: node.matches(":hover"),
    activeWindows: document.querySelectorAll("[data-glass-window][data-glass-frame-active]").length,
    intercepted: document.querySelector("[data-glass-optical]:hover") !== null,
  }));
  assert.deepEqual(state, { hovered: true, activeWindows: 0, intercepted: false }, selector);
}

async function sampleShadowMarker(page, clip, railOffset) {
  const screenshot = await page.screenshot({ clip, scale: "css" });
  return page.evaluate(
    async ({ image, railOffset }) => {
      const bitmap = await createImageBitmap(await (await fetch(image)).blob());
      const { width, height } = bitmap;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = context.getImageData(0, 0, width, height).data;
      const counts = { rail: 0, corner: 0 };
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (pixels[i] < 160 || pixels[i + 1] > 80 || pixels[i + 2] < 160) continue;
          if (x >= railOffset) counts.rail++;
          if (x < 16 && y >= height - 16) counts.corner++;
        }
      }
      return counts;
    },
    { image: `data:image/png;base64,${screenshot.toString("base64")}`, railOffset },
  );
}

test("UI geometry uses the production app and isolated source fixtures", async (t) => {
  const runtime = await resolveBrowserRuntime();
  if (!runtime) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    t.skip("No local browser runtime");
    return;
  }
  const palette = await createPaletteFixture();
  const usage = createUsageIntegrationFixture({ sources: ["zcode", "dsh", "opencode"] });
  const codex = createCodexIntegrationFixture();
  const serverOptions = {
    ...createPaletteServerOptions(palette),
    extraZcodeHomes: usage.reportOptions.extraZcodeHomes,
    extraDshHomes: usage.reportOptions.extraDshHomes,
    extraOpencodeHomes: usage.reportOptions.extraOpencodeHomes,
    extraHomes: codex.codexHome,
  };
  const store = new UsageStore(serverOptions);
  try {
    await store.sync({ options: serverOptions });
    const home = store.homes.find((candidate) => path.resolve(candidate.path) === path.resolve(codex.codexHome));
    assert.ok(home, "geometry fixture must discover its Codex home");
  } finally {
    store.close();
  }
  const server = createUsageServer(serverOptions);
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await palette.close();
    usage.close();
    codex.close();
  });
  const imports = JSON.parse(await readFile(palette.importStoreFile, "utf8"));
  const projectLog = `${imports.imports[0].path}/.codex-usage/usage.jsonl`;
  const seed = JSON.parse((await readFile(projectLog, "utf8")).trim().split("\n")[0]);
  await appendFile(
    projectLog,
    `${[LONG_PRICING_MODEL, FREE_PRICING_MODEL]
      .map((model, i) =>
        JSON.stringify({
          ...seed,
          channel: "ZCode",
          source: "zcode",
          model,
          timestamp: "2026-10-02T12:00:00.000Z",
          session_id: `geometry-pricing-${i}`,
          request_id: `geometry-pricing-${i}`,
        }),
      )
      .join("\n")}\n`,
  );
  await listenOnFetchPort(server);
  browser = await runtime.chromium.launch({
    executablePath: runtime.executablePath,
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const catalog = await fetch(`${url}api/pricing`).then((response) => response.json());
  catalog.models[LONG_PRICING_MODEL] = structuredClone(catalog.models["claude-sonnet-4-6"]);
  const seeded = await fetch(`${url}api/pricing`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(catalog),
  });
  assert.equal(seeded.status, 200, await seeded.clone().text());
  for (const viewport of VIEWPORTS) {
    let reference;
    for (const locale of ["zh-CN", "en-US"]) {
      for (const theme of ["light", "dark"]) {
        await t.test(`${viewport.width} ${locale} ${theme}`, async () => {
          const session = await openDashboard(browser, url, viewport, locale, theme);
          try {
            const g = await geometry(session.page);
            assert.equal(g.locale, locale);
            assert.equal(g.theme, theme);
            assertMainGeometry(g);
            if (reference) {
              for (const name of ["topbar", "toolbar", "overview", "metrics", "comparison", "main", "period"]) {
                for (const dimension of ["x", "y", "width", "height"]) {
                  near(
                    g.sections[name][dimension],
                    reference.sections[name][dimension],
                    `${name} locale/theme ${dimension}`,
                  );
                }
              }
            } else {
              reference = g;
            }
            const editLabel = locale === "zh-CN" ? "编辑数据来源" : "Edit sources";
            assert.equal(await session.page.locator("#addImportButton").getAttribute("aria-label"), editLabel);
            await verifyImportAndSkin(session.page, palette);
            await verifyPricing(session.page);
            assert.deepEqual(session.archiveRequests, [], "dashboard avoids archive maintenance requests");
            assert.deepEqual(session.lineartRequests, [], "homepage and palette picker request no lineart");
            assert.deepEqual(session.errors, []);
          } finally {
            await session.context.close();
          }
        });
      }
    }
  }

  await t.test("retired skin preferences and drafts migrate without crediting studio preview", async () => {
    const { context, page, errors } = await createDashboardPage(browser, VIEWPORTS[0], "en-US", "dark");
    try {
      const events = [];
      const retiredArtRequests = [];
      const studioKey = "codexUsageSkinPaletteStudioV1";
      const pendingKey = "waifu-agent-usage-achievement-pending-v1";
      const retainedDraft = {
        colors: ["#101112", "#434445", "#767778", "#DADBDC"],
        overrides: { light: { accent: "#143264" }, dark: {} },
      };
      await context.route("**/api/achievements/operations", async (route) => {
        events.push(route.request().postDataJSON());
        await route.fulfill({ json: { ok: true } });
      });
      context.on("request", (request) => {
        if (/\/assets\/skins\/[^/]+\/(?:Muse|Mimo)-/.test(request.url())) retiredArtRequests.push(request.url());
      });
      await context.addInitScript(
        ({ skinKey, studioKey, pendingKey, retainedDraft }) => {
          if (window !== window.top || localStorage.getItem(skinKey)) return;
          localStorage.setItem(
            skinKey,
            JSON.stringify({ version: 1, skinId: "muse", showCharacters: false, opacity: 0 }),
          );
          localStorage.setItem(
            studioKey,
            JSON.stringify({
              version: 1,
              activeSkinId: "mimo",
              activeMode: "light",
              drafts: {
                muse: retainedDraft,
                mimo: retainedDraft,
                qwen: retainedDraft,
              },
            }),
          );
          localStorage.setItem(
            pendingKey,
            JSON.stringify([
              { kind: "skin", characterId: "muse" },
              { kind: "skin", characterId: "mimo" },
              { kind: "share", receipt: "real-queued-share" },
            ]),
          );
        },
        { skinKey: SKIN_PREFERENCE_KEY, studioKey, pendingKey, retainedDraft },
      );
      await page.goto(new URL("skin-palette-studio.html", url).href);
      const preview = page.frameLocator("#studioFrame");
      await preview.locator(':root[data-skin="deepseek"][data-theme="light"]').waitFor({ state: "attached" });
      assert.deepEqual(events, [], "preview must not credit a character or send the homepage queue");
      const stored = await page.evaluate(
        ([skinKey, studioKey]) => [
          JSON.parse(localStorage.getItem(skinKey)),
          JSON.parse(localStorage.getItem(studioKey)),
        ],
        [SKIN_PREFERENCE_KEY, studioKey],
      );
      assert.deepEqual(stored[0], {
        version: 1,
        skinId: "classic",
        showCharacters: false,
        opacity: 0.25,
        opacityLevel: "low",
      });
      assert.equal(stored[1].activeSkinId, "deepseek");
      assert.deepEqual(stored[1].drafts, { qwen: retainedDraft });

      const queuedShare = page.waitForRequest((request) => request.url().endsWith("/api/achievements/operations"));
      await page.goto(url);
      await page.locator(':root[data-skin="classic"][data-theme="dark"]').waitFor({ state: "attached" });
      await queuedShare;
      await page.waitForFunction((key) => localStorage.getItem(key) === "[]", pendingKey);
      assert.deepEqual(events, [{ kind: "share", receipt: "real-queued-share" }]);

      await page.locator("#skinToggle").click();
      const cardRows = () =>
        page
          .locator("#skinGrid .skin-card")
          .evaluateAll((cards) =>
            Object.values(Object.groupBy(cards, (card) => card.getBoundingClientRect().top)).map((row) => row.length),
          );
      assert.deepEqual(await cardRows(), [4, 4]);
      await page.setViewportSize({ width: 900, height: 800 });
      assert.deepEqual(await cardRows(), [3, 3, 2]);
      await page.setViewportSize({ width: 390, height: 700 });
      assert.deepEqual(await cardRows(), [2, 2, 2, 2]);

      const realSelection = page.waitForRequest((request) => request.url().endsWith("/api/achievements/operations"));
      await page.getByRole("radio", { name: "DeepSeek" }).click();
      assert.deepEqual((await realSelection).postDataJSON(), { kind: "skin", characterId: "deepseek" });
      assert.deepEqual(retiredArtRequests, []);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

  await t.test("real font splitting preserves mixed text, input and placeholder geometry", async (t) => {
    const session = await openDashboard(browser, url, VIEWPORTS[0], "zh-CN", "light");
    try {
      const { page } = session;
      await page.evaluate(async (font) => {
        const cjk = new FontFace("Geometry Noto Sans SC", `url(data:font/ttf;base64,${font})`);
        document.fonts.add(await cjk.load());
        document.documentElement.style.setProperty("--ui-font-sans", '"Segoe UI", "Geometry Noto Sans SC", sans-serif');
      }, NOTO_SANS_SC_SUBSET);
      await page.evaluate(() => document.fonts.ready);
      const chinese = await geometry(page);
      assertMainGeometry(chinese);
      const mixedFonts = await platformFonts(page, ".overview-trends > .metrics > .metric > span");
      assert.ok(
        mixedFonts.some((font) => font.familyName === "Segoe UI" && !font.isCustomFont && font.glyphCount > 0),
        "Latin text uses physical Segoe UI",
      );
      assert.ok(
        mixedFonts.some((font) => font.familyName === "Noto Sans SC" && font.isCustomFont && font.glyphCount > 0),
        "CJK text uses embedded Noto Sans SC",
      );
      const input = page.locator("#modelComparisonSearch");
      const before = await input.boundingBox();
      await input.evaluate((node) => {
        node.placeholder = "Model 模型";
      });
      await input.fill("Model 模型");
      const valueBox = await input.boundingBox();
      near(valueBox.height, before.height, "mixed input height");
      near(valueBox.width, before.width, "mixed input width");
      await input.fill("");
      assert.equal(await input.getAttribute("placeholder"), "Model 模型");
      const placeholderBox = await input.boundingBox();
      near(placeholderBox.height, before.height, "mixed placeholder height");
      await page.locator("#languageToggle").click();
      await page.waitForFunction(() => document.documentElement.lang === "en-US");
      await page.evaluate(() => document.fonts.ready);
      const english = await geometry(page);
      assertMainGeometry(english);
      assertStableFrames(english, chinese, "split-font locale switch");
      const latinFonts = await platformFonts(page, ".overview-trends > .metrics > .metric > span");
      assert.ok(latinFonts.some((font) => font.familyName === "Segoe UI" && font.glyphCount > 0));
      t.diagnostic(JSON.stringify({ mixedFonts, latinFonts }));
      assert.deepEqual(session.errors, []);
    } finally {
      await session.context.close();
    }
  });

  for (const theme of ["light", "dark"]) {
    await t.test(`${theme} Classic glass wells keep scrollbars clear and preserve detail gaps`, async (t) => {
      const session = await openDashboard(browser, url, VIEWPORTS[0], "zh-CN", theme);
      const { page } = session;
      const wells = await page
        .locator(".auto-refresh-well, #homeList, #costEstimateNote")
        .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).boxShadow));
      assert.equal(wells.length, 3);
      assert.equal(wells[0], "none", "the refresh readout shares the header");
      assert.equal(wells[2], "none", "the cost note uses the secondary dialog surface");
      assert.equal(wells[1], "none", "directories share their panel rim with the title");
      const metricFaces = await page
        .locator(".overview-trends .metric > strong")
        .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
      assert.equal(metricFaces.length, 6);
      assert.ok(
        metricFaces.every((color) => color === "rgba(0, 0, 0, 0)"),
        "Classic readouts use the card surface",
      );
      try {
        for (const button of ["#addImportButton", "#updatePricingButton"]) {
          await hoverSurface(page, button);
          const paint = await page.locator(button).evaluate((button) => ({
            shadow: getComputedStyle(button).boxShadow,
            lens: getComputedStyle(button).backgroundImage,
            toolbarLens: getComputedStyle(document.querySelector("#themeToggle")).getPropertyValue("--glass-lens"),
          }));
          assert.equal(paint.shadow, "none", `${button} uses the flat Classic glass face`);
          assert.equal(paint.lens, "none", "footer controls share the surface of their parent");
          assert.match(paint.toolbarLens, /linear-gradient/, "toolbar keeps its independent lens recipe");
        }
        for (const id of ["modelComparisonTable", "repositoryComparisonTable"]) {
          const scroll = page.locator(`#${id} .comparison-table-scroll`);
          await scroll.evaluate((node) => {
            const body = node;
            while (body.children.length < 30) body.append(body.firstElementChild.cloneNode(true));
            // Keep the scrollbar boundary between two device pixels even on machines with integer layout.
            const x = node.getBoundingClientRect().x;
            node.parentElement.style.translate = `${Math.floor(x) + 0.375 - x}px 0`;
            node.scrollIntoView({ block: "center" });
          });
          await hoverSurface(page, `#${id} .comparison-table-footer`);
          // Compare screenshots that differ only in the rounded well's inset edge.
          await scroll.evaluate(async (node) => {
            const panel = node.closest(".period-comparison-panel");
            await Promise.all(panel.getAnimations({ subtree: true }).map((animation) => animation.finished));
          });
          const geometry = await scroll.evaluate((node) => {
            const frame = node.closest(".comparison-table-frame");
            const cells = (selector) =>
              [...frame.querySelectorAll(selector)].map((cell) => cell.getBoundingClientRect().right);
            return {
              radius: getComputedStyle(node).borderRadius,
              gutter: node.offsetWidth - node.clientWidth,
              thumbInset: getComputedStyle(node, "::-webkit-scrollbar-thumb").borderLeftWidth,
              thumbClip: getComputedStyle(node, "::-webkit-scrollbar-thumb").backgroundClip,
              headerRight: frame.querySelector("thead").getBoundingClientRect().right,
              footerRight: frame.querySelector(".comparison-table-footer").getBoundingClientRect().right,
              headerRule: getComputedStyle(frame.querySelector("thead th:last-child")).borderBottomWidth,
              rowRule: getComputedStyle(node.querySelector("tr + tr")).backgroundImage,
              footerBorder: getComputedStyle(frame.querySelector(".comparison-table-foot")).borderTopWidth,
              lastBorders: [...node.querySelectorAll("tbody > tr:last-child > *")].map(
                (cell) => getComputedStyle(cell).borderBottomWidth,
              ),
              bodyColumns: cells("thead th"),
              footerColumns: cells("tfoot > tr > *"),
            };
          });
          assert.equal(geometry.radius, "0px", "the scrollport starts beneath the rounded header");
          assert.equal(geometry.gutter, 8, "the full-width native drag target remains available");
          assert.equal(geometry.thumbInset, "2px");
          assert.equal(geometry.thumbClip, "padding-box", "the visible thumb is narrower than its hit target");
          near(geometry.headerRight, geometry.footerRight, "header and footer cover the entire rail");
          assert.equal(geometry.headerRule, "0px", "the header has no cell border ending at the gutter");
          assert.match(geometry.rowRule, /linear-gradient/, "row separators stop inside both text margins");
          assert.equal(geometry.footerBorder, "0px");
          assert.ok(
            geometry.lastBorders.every((width) => width === "0px"),
            "no hard baseline crosses rounded corners",
          );
          geometry.bodyColumns.forEach((right, i) => {
            near(right, geometry.footerColumns[i], `${id} column ${i}`);
          });
          for (const fraction of [0, 0.5, 1]) {
            await scroll.evaluate((node, fraction) => {
              node.scrollTop = (node.scrollHeight - node.clientHeight) * fraction;
            }, fraction);
            const positions = await scroll.evaluate((node) => {
              const box = node.getBoundingClientRect();
              const head = node.parentElement.querySelector("thead th").getBoundingClientRect();
              const footer = node
                .closest(".comparison-table-frame")
                .querySelector(".comparison-table-footer")
                .getBoundingClientRect();
              const rail = document.elementFromPoint(box.right - 4, box.top + box.height / 2);
              return { header: head.bottom - box.top, footer: footer.top - box.bottom, direct: rail === node };
            });
            near(positions.header, 0, "headers stay pinned while the list scrolls");
            near(positions.footer, 0, "totals stay pinned below the list");
            assert.equal(positions.direct, true, "the native scrollbar remains above all optical layers");
          }
        }
        for (const mode of ["channel", "model", "cost"]) {
          await page.locator(`#timelineModes button[data-timeline-mode="${mode}"]`).click();
          await page.locator("#detailList .bar-row").first().waitFor();
          await page.locator('#detailModes [data-reading="value"]').click();
          assert.ok(await page.locator("#detailList .bar-value").first().isVisible());
          assert.ok(await page.locator("#detailList .bar-percent").first().isHidden());
          await page.locator('#detailModes [data-reading="percent"]').click();
          assert.ok(await page.locator("#detailList .bar-percent").first().isVisible());
          assert.ok(await page.locator("#detailList .bar-value").first().isHidden());
          const detail = await page.locator("#detailList").evaluate((list) => {
            while (list.children.length < 30) list.append(list.firstElementChild.cloneNode(true));
            const box = list.getBoundingClientRect();
            const track = list.querySelector(".bar-track").getBoundingClientRect();
            const value = list.querySelector(".bar-percent").getBoundingClientRect();
            return {
              leftGap: track.left - box.left,
              rightGap: box.left + list.clientWidth - track.right,
              valueGap: box.left + list.clientWidth - value.right,
              overflow: list.scrollHeight > list.clientHeight,
              thumbInset: getComputedStyle(list, "::-webkit-scrollbar-thumb").borderLeftWidth,
              thumbClip: getComputedStyle(list, "::-webkit-scrollbar-thumb").backgroundClip,
              trackBackground: getComputedStyle(list, "::-webkit-scrollbar-track").backgroundColor,
              cornerBackground: getComputedStyle(list, "::-webkit-scrollbar-corner").backgroundColor,
              shadow: getComputedStyle(list.querySelector(".bar-track")).boxShadow,
              barFace: getComputedStyle(list.querySelector(".bar-track")).backgroundColor,
              chartWell: getComputedStyle(document.querySelector(".timeline-chart-well")).backgroundColor,
            };
          });
          assert.ok(detail.overflow, `${mode}: exercise a scrolling list`);
          near(detail.leftGap, 10, `${mode} left inset`);
          near(detail.rightGap, 14, `${mode} gap before scrollbar`);
          near(detail.valueGap, 14, `${mode} value gap before scrollbar`);
          assert.equal(detail.thumbInset, "2px");
          assert.equal(detail.thumbClip, "padding-box");
          assert.equal(detail.trackBackground, "rgba(0, 0, 0, 0)");
          assert.equal(detail.cornerBackground, "rgba(0, 0, 0, 0)");
          assert.equal(detail.shadow, "none", `${mode}: flat glass track`);
          assert.notEqual(detail.barFace, "rgba(0, 0, 0, 0)");
          assert.notEqual(detail.barFace, detail.chartWell, `${mode}: track remains distinct from the chart surface`);
          await hoverSurface(page, "#detailList .timeline-legend-item");
        }
        const screenshots = new URL("../output/ui-scrollbars/", import.meta.url);
        await mkdir(screenshots, { recursive: true });
        for (const width of [1600, 1366]) {
          await t.test(`viewport ${width} scrollbar screenshots`, async () => {
            await page.setViewportSize({ width, height: 1000 });
            const gaps = await page.locator("#detailList").evaluate((list) => {
              const right = list.getBoundingClientRect().left + list.clientWidth;
              return [".bar-track", ".bar-percent"].map(
                (selector) => right - list.querySelector(selector).getBoundingClientRect().right,
              );
            });
            gaps.forEach((gap) => {
              near(gap, 14, `${width} gap before scrollbar`);
            });
            await hoverSurface(page, "#detailList .timeline-legend-item");
            await page.locator("#detailPanel").screenshot({
              path: fileURLToPath(new URL(`${width}-${theme}-detail.png`, screenshots)),
            });
            for (const id of ["modelComparisonTable", "repositoryComparisonTable"]) {
              await page.locator(`#${id} .comparison-table-scroll`).evaluate((node) => {
                node.scrollTop = node.scrollHeight;
              });
              await hoverSurface(page, `#${id} .comparison-table-footer`);
              await page.locator(`#${id}`).screenshot({
                path: fileURLToPath(new URL(`${width}-${theme}-${id}.png`, screenshots)),
              });
            }
          });
        }
        assert.deepEqual(session.errors, []);
      } finally {
        await session.context.close();
      }
    });

    await t.test(`${theme} character skin glass preserves pointer targets, geometry and disclosures`, async () => {
      const session = await openDashboard(browser, url, VIEWPORTS[0], "zh-CN", theme);
      const { page } = session;
      try {
        await page.evaluate(() => window.__skinTestHook.selectSkin("deepseek"));
        await page.locator('html[data-skin="deepseek"][data-frame-refraction]').waitFor({ state: "attached" });
        const normal = await geometry(page);
        const disclosures = await page.locator("details").evaluateAll((nodes) => nodes.map((node) => node.open));
        assert.equal(
          await page.locator(".auto-refresh-well").evaluate((node) => getComputedStyle(node).boxShadow),
          "none",
        );
        assert.equal(
          await page.locator("#costEstimateNote").evaluate((node) => getComputedStyle(node).boxShadow),
          "none",
        );
        assert.equal(await page.locator("#homeList").evaluate((node) => getComputedStyle(node).boxShadow), "none");
        const targets = [
          ".topbar h1",
          "#skinToggle",
          "#languageToggle",
          "#themeToggle",
          "#presetButtons [data-preset='today']",
          "#dateRangeButton .date-range-icon",
          "#dateRangeButton",
          "#autoRefreshStatus",
          "#recentValue",
          "#timelinePanelTitle",
          '#timelineModes button[aria-pressed="true"]',
          "#timelineChart",
          "#detailPanelTitle",
          "#detailList .bar-name",
          "#detailList .timeline-legend-item",
          ".period-comparison-panel h2",
          "#modelComparisonSearch",
          "#repositoryComparisonSearch",
          "#modelComparisonTable .comparison-table-scroll",
          "#repositoryComparisonTable .comparison-table-scroll",
          "#modelComparisonTable .comparison-table-footer",
          "#repositoryComparisonTable .comparison-table-footer",
          ".homes-panel h2",
          "#addImportButton",
          "#homeList .home-row",
          "#updatePricingButton",
        ];
        for (const selector of targets) await hoverSurface(page, selector);
        await page.locator("#updatePricingButton").click();
        await page.locator("#estimateToggle").click();
        await hoverSurface(page, "#costEstimateNote p");
        await page.locator("#closeEstimateDialog").click();
        assert.ok(await page.locator("#pricingDialog").isVisible());
        assert.equal(await page.evaluate(() => document.activeElement.id), "estimateToggle");
        await page.locator("#closePricingDialog").click();
        const table = page.locator("#modelComparisonTable");
        for (const selector of ["[data-comparison-sort]", "[data-period-expand]"]) {
          const action = table.locator(selector).first();
          await action.hover();
          assert.match(await action.evaluate((button) => getComputedStyle(button).backdropFilter), /mg-frame-control/);
        }
        const expand = table.locator("[data-period-expand]").first();
        await expand.click();
        assert.equal(await expand.getAttribute("aria-expanded"), "true");
        await expand.click();
        assert.equal(await expand.getAttribute("aria-expanded"), "false");
        for (const id of await page
          .locator(".overview-trends > .metrics > .metric > strong")
          .evaluateAll((nodes) => nodes.map((node) => node.id))) {
          await hoverSurface(page, `.metric:has(#${id}) > span`);
          await hoverSurface(page, `#${id}`);
        }
        await hoverSurface(page, "#comparisonSummary");
        for (const [button, menu] of [["#recentMenuButton", "#recentRangeMenu"]]) {
          await page.locator(button).click();
          await hoverSurface(page, menu, { position: { x: 3, y: 20 } });
          await hoverSurface(page, `${menu} button`);
          await page.locator(button).click();
        }
        await page.locator("#dateRangeButton").click();
        await hoverSurface(page, ".date-picker-nav");
        await hoverSurface(page, ".date-picker-day");
        await page.locator("#dateRangeButton").click();
        for (const [open, dialog] of [
          ["#addImportButton", "#importDialog"],
          ["#skinToggle", "#skinDialog"],
          ["#updatePricingButton", "#pricingDialog"],
        ]) {
          await page.locator(open).click();
          await hoverSurface(page, `${dialog} .dialog-heading`);
          await page.keyboard.press("Escape");
        }
        await page.mouse.move(0, 0);
        assert.deepEqual(
          await page.locator("details").evaluateAll((nodes) => nodes.map((node) => node.open)),
          disclosures,
        );
        assertStableFrames(await geometry(page), normal, "hover sweep");
        assertMainGeometry(await geometry(page));
        assert.deepEqual(session.errors, []);
      } finally {
        await session.context.close();
      }
    });
  }

  await t.test("compact directory and inset source-picker scrollbar", async () => {
    const session = await openDashboard(browser, url, VIEWPORTS[0], "zh-CN", "dark");
    try {
      const { page } = session;
      const home = page.locator("#homeList");
      assert.equal(await home.evaluate((node) => getComputedStyle(node.parentElement).clipPath), "none");
      const marker = await page.addStyleTag({
        content: "#sourcePicker::-webkit-scrollbar-thumb { background: magenta; border-radius: 0; }",
      });
      await page.locator("#addImportButton").click();
      const list = page.locator("#sourcePicker");
      const box = await list.boundingBox();
      assert.ok(
        await list.evaluate(
          (node) => node.scrollHeight > node.clientHeight && node.offsetWidth - node.clientWidth === 8,
        ),
      );
      const paint = () =>
        list.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const rail = { x: Math.floor(box.x + box.width) - 8, width: 8, height: 12 };
      for (const bottom of [false, true]) {
        await list.evaluate((node, end) => {
          node.scrollTop = end ? node.scrollHeight : 0;
        }, bottom);
        const clip = { ...rail, y: bottom ? Math.floor(box.y + box.height) - rail.height : Math.ceil(box.y) };
        await paint();
        const clipped = (await sampleShadowMarker(page, clip, 0)).rail;
        const unclip = await page.addStyleTag({
          content: ".source-picker-frame { overflow: visible; clip-path: none; } #sourcePicker { border-radius: 0; }",
        });
        await paint();
        const full = (await sampleShadowMarker(page, clip, 0)).rail;
        await unclip.evaluate((node) => node.remove());
        assert.ok(
          clipped > 0 && clipped < full,
          "corner coverage at bottom=" + bottom + ": " + clipped + " of " + full + " pixels visible",
        );
      }
      await marker.evaluate((node) => node.remove());
      const rim = await list.evaluate((node) => {
        const { boxShadow, clipPath, borderRadius, zIndex, inset } = getComputedStyle(node.parentElement, "::after");
        return { boxShadow, clipPath, borderRadius, zIndex, inset };
      });
      assert.equal(rim.clipPath, "none", "the rim extends into the scrollbar gutter");
      assert.equal(rim.inset, "0px");
      assert.equal(rim.borderRadius, "14px");
      assert.equal(rim.zIndex, "1", "the rim paints over the scrolling surface");
      assert.match(rim.boxShadow, /inset/);
      assert.deepEqual(await list.boundingBox(), box);
    } finally {
      await session.context.close();
    }
  });

  await t.test("a real isolated layout break fails, and removing it passes", async (t) => {
    const session = await openDashboard(browser, url, VIEWPORTS[0], "en-US", "dark");
    try {
      assertMainGeometry(await geometry(session.page));
      const brokenStyle = await session.page.addStyleTag({ content: ".toolbar { transform: translateX(8px); }" });
      const broken = await geometry(session.page);
      assert.throws(() => assertMainGeometry(broken), /toolbar right edge/);
      await brokenStyle.evaluate((node) => node.remove());
      assertMainGeometry(await geometry(session.page));
      t.diagnostic("An isolated 8px toolbar displacement was rejected; removing it restored a passing geometry check.");
    } finally {
      await session.context.close();
    }
  });

  await t.test(
    "long values and names stay inside their slots; skins and visible cost details keep their intended geometry",
    async () => {
      const session = await openDashboard(browser, url, VIEWPORTS[0], "zh-CN", "light");
      try {
        const { page } = session;
        const normal = await geometry(page);
        await page.evaluate(() => {
          document.querySelector("#totalTokens").textContent = "123,456,789,012,345,678.90";
          document.querySelector(".overview-trends > .metrics > .metric > span").textContent =
            "Long metric label 很长的指标标签 ".repeat(6);
        });
        assertMainGeometry(await geometry(page));
        assertStableFrames(await geometry(page), normal, "long content");
        const overflow = await page.locator("#totalTokens").evaluate((node) => {
          // A pending chart redraw can replace the probe between browser calls.
          node.textContent = "123,456,789,012,345,678.90";
          return {
            clipped: node.scrollWidth > node.clientWidth,
            fontSize: getComputedStyle(node).fontSize,
            whiteSpace: getComputedStyle(node).whiteSpace,
            textOverflow: getComputedStyle(node).textOverflow,
          };
        });
        assert.deepEqual(overflow, { clipped: true, fontSize: "54px", whiteSpace: "nowrap", textOverflow: "ellipsis" });
        await page.locator("#skinToggle").click();
        await page.locator('.skin-card[data-skin-id="deepseek"]').click();
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.documentElement.dataset.skin === "deepseek");
        assertStableFrames(await geometry(page), normal, "character skin");
        await page.locator("#skinToggle").click();
        await page.locator("#resetSkinClassicButton").click();
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => document.documentElement.dataset.skin === "classic");
        assertStableFrames(await geometry(page), normal, "classic skin");
        const pricingPanel = page.locator(".pricing-note-panel");
        assert.equal(await pricingPanel.isVisible(), false, "cost explanation starts folded");
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        const scrolled = await page.evaluate(() => window.scrollY);
        await page.locator("#updatePricingButton").click();
        await page.locator("#estimateToggle").click();
        assert.equal(await pricingPanel.isVisible(), true);
        assert.equal(await page.locator("#estimateDialog").evaluate((node) => node.open), true);
        assert.equal(await page.evaluate(() => window.scrollY), scrolled);
        assertStableFrames(await geometry(page), normal, "modal cost explanation");
        await page.locator("#closeEstimateDialog").click();
        assert.ok(await page.locator("#pricingDialog").isVisible());
        assert.equal(await page.evaluate(() => document.activeElement.id), "estimateToggle");
        await page.locator("#closePricingDialog").click();
        assert.equal(await page.evaluate(() => window.scrollY), scrolled);
        assert.equal(await pricingPanel.isVisible(), false);
        const list = page.locator("#homeList");
        assert.equal(await list.locator(".home-path,.home-remove").count(), 0);
        const samples = await list.evaluate(async (node) => {
          const { createSourceManager } = await import("/source-view.js");
          const manager = createSourceManager({ compactHomes: true });
          const homes = Array.from({ length: 90 }, (_, index) => ({
            id: String(index),
            kind: "project",
            path: `C:/records/${"long-directory-name".repeat(14)}/project-${index}`,
          }));
          return [1, 2, 3, 7, 90, 2].map((count) => {
            manager.renderHomes(homes.slice(0, count));
            const rows = [...node.querySelectorAll(".home-row:not([hidden])")];
            return {
              count,
              omitted: Number(node.querySelector(".home-overflow")?.textContent || 0),
              cleanGap: rows.every((row) => getComputedStyle(row, "::before").content === "none"),
              visible: node.clientHeight,
              panel: node.closest(".homes-panel").getBoundingClientRect().height,
              overflow: node.scrollHeight > node.clientHeight,
              fits:
                node.scrollWidth <= node.clientWidth &&
                !node.innerText.includes("C:/") &&
                !node.innerText.includes("long-directory-name"),
              labelCount: rows.length,
            };
          });
        });
        for (const sample of samples) {
          assert.ok(sample.fits && sample.visible <= 24);
          assert.equal(sample.labelCount + sample.omitted, sample.count);
          assert.ok(sample.cleanGap && sample.labelCount > 0);
          assert.equal(sample.overflow, false);
          assert.equal(sample.omitted > 0, sample.count === 90);
          near(sample.panel, samples[0].panel, "Directory counts never move the footer actions");
        }
        await list.evaluate(async (node) => {
          const { createSourceManager } = await import("/source-view.js");
          const manager = createSourceManager({ compactHomes: true });
          manager.renderHomes([]);
          if (!node.querySelector(".empty")?.innerText) throw new Error("Missing empty state");
          manager.renderHomes(
            Array.from({ length: 30 }, (_, index) => ({ id: String(index), label: "long-project-name-".repeat(4) })),
          );
        });
        const omitted = await list.locator(".home-overflow").textContent();
        await page.setViewportSize({ width: 1220, height: 1080 });
        await page.waitForFunction(
          (value) => Number(document.querySelector(".home-overflow")?.textContent) > value,
          Number(omitted),
        );
        await page.setViewportSize(VIEWPORTS[0]);
        await page.waitForFunction((value) => document.querySelector(".home-overflow")?.textContent === value, omitted);
        assert.ok(await list.evaluate((node) => node.scrollWidth <= node.clientWidth));
        const bottom = await geometry(page);
        near(
          bottom.shell.bottom - bottom.sections.bottom.bottom,
          bottom.bottomPadding,
          "directory list keeps page bottom padding",
        );
        assert.deepEqual(session.errors, []);
      } finally {
        await session.context.close();
      }
    },
  );

  const loadingScreenshots = new URL("../output/comparison-loading/", import.meta.url);
  await mkdir(loadingScreenshots, { recursive: true });
  await t.test("overview trend geometry is stable from first paint through app load", async () => {
    const session = await createDashboardPage(browser, VIEWPORTS[0], "zh-CN", "dark");
    const release = Promise.withResolvers();
    let completion = Promise.resolve();
    try {
      await session.page.route("**/app.js", (route) => {
        completion = release.promise.then(() => route.continue());
        return completion;
      });
      await session.page.goto(url, { waitUntil: "commit" });
      await session.page.locator("#comparisonSummary > [data-overview-trend-plot]").waitFor({ state: "visible" });
      assert.equal(await session.page.locator(".overview-trends > .metrics > .metric").count(), 6);
      const before = await geometry(session.page);
      assertOverviewTrendGeometry(before);
      await session.page.screenshot({ path: fileURLToPath(new URL("first-paint-zh-CN-dark.png", loadingScreenshots)) });
      const firstUsage = session.page.waitForResponse((response) => new URL(response.url()).pathname === "/api/usage");
      release.resolve();
      const response = await firstUsage;
      assert.equal(response.status(), 200, response.status() === 200 ? undefined : await response.text());
      const loaded = await session.page.evaluate(async () => {
        const app = await import("/app.js");
        await app.activeUsageLoadDone;
        return {
          totalTokens: document.querySelector("#totalTokens")?.textContent,
          status: document.querySelector("#autoRefreshStatus")?.textContent,
        };
      });
      assert.ok(
        Number.isFinite(Number.parseFloat(loaded.totalTokens)),
        JSON.stringify({ ...loaded, errors: session.errors }),
      );
      const after = await geometry(session.page);
      assertOverviewTrendGeometry(after, { valuesReady: true });
      assertOverviewTrendFrames(after, before, "first paint to loaded");
      assert.deepEqual(session.errors, []);
    } finally {
      release.resolve();
      await completion;
      await session.context.close();
    }
  });

  for (const [locale, theme] of [
    ["zh-CN", "light"],
    ["en-US", "dark"],
  ]) {
    await t.test(`${locale} ${theme} real empty, no comparison, loading and error states`, async (t) => {
      const normalSession = await openDashboard(browser, url, VIEWPORTS[0], locale, theme);
      const normal = await geometry(normalSession.page);
      const states = [];
      try {
        const { page } = normalSession;
        assertOverviewTrendGeometry(normal, { valuesReady: true });
        const allUsage = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/usage");
        await page.locator('#presetButtons button[data-preset="all"]').click();
        const allResponse = await allUsage;
        assert.equal(allResponse.status(), 200);
        await page.evaluate(async () => {
          const app = await import("/app.js");
          await app.activeUsageLoadDone;
        });
        const noComparison = await geometry(page);
        assertOverviewTrendGeometry(noComparison, { valuesReady: true });
        states.push(["no comparison business", noComparison]);
        await page.locator('#presetButtons button[data-preset="today"]').click();
        await page.locator("#detailList .empty").waitFor({ state: "visible" });
        await page.locator("#modelComparisonSearch").fill("__no_geometry_match__");
        await page.locator("#repositoryComparisonSearch").fill("__no_geometry_match__");
        await page.locator("#modelComparisonTable > .empty").waitFor({ state: "visible" });
        await page.locator("#repositoryComparisonTable > .empty").waitFor({ state: "visible" });
        states.push(["real empty state", await geometry(page)]);
        assert.deepEqual(normalSession.errors, []);
      } finally {
        await normalSession.context.close();
      }

      const loading = await createDashboardPage(browser, VIEWPORTS[0], locale, theme);
      const release = Promise.withResolvers();
      let completion = Promise.resolve();
      try {
        const usageRequest = loading.page.waitForRequest((request) => request.url().includes("/api/usage?"));
        await loading.page.route("**/api/usage?**", (route) => {
          completion = release.promise.then(() =>
            route.fulfill({ status: 503, json: { error: "Geometry fixture unavailable" } }),
          );
          return completion;
        });
        await loading.page.goto(url, { waitUntil: "domcontentloaded" });
        await usageRequest;
        await loading.page.waitForFunction(() => window.__skinTestHook);
        const loadingMetrics = await loading.page
          .locator(".overview-trends > .metrics > .metric > strong")
          .allTextContents();
        assert.equal(loadingMetrics.length, 6);
        assert.ok(loadingMetrics.every((value) => ["-", "—"].includes(value.trim())));
        assert.ok(await loading.page.locator("#comparisonSummary > [data-overview-trend-plot]").isVisible());
        await loading.page.screenshot({
          path: fileURLToPath(new URL(`loading-${locale}-${theme}.png`, loadingScreenshots)),
        });
        states.push(["initial loading", await geometry(loading.page)]);
        release.resolve();
        await loading.page.waitForFunction(() =>
          document.querySelector("#autoRefreshError").classList.contains("is-error"),
        );
        states.push(["initial API error", await geometry(loading.page)]);
        const errorTrigger = loading.page.locator("#autoRefreshError");
        assert.ok(await errorTrigger.evaluate((node) => node.scrollWidth <= node.clientWidth), "error action fits");
        await errorTrigger.hover();
        await loading.page.mouse.down();
        const errorStyle = await errorTrigger.evaluate((node) => {
          const style = getComputedStyle(node);
          return [
            style.backgroundColor,
            style.backgroundImage,
            style.boxShadow,
            style.transform,
            style.textDecorationLine,
          ];
        });
        assert.deepEqual(errorStyle, ["rgba(0, 0, 0, 0)", "none", "none", "none", "underline"]);
        await loading.page.mouse.up();
        const errorText = loading.page.locator("#autoRefreshErrorText");
        assert.match(await errorText.inputValue(), locale === "en-US" ? /HTTP 503/ : /Geometry fixture unavailable/);
        assert.ok((await errorText.boundingBox()).height >= 36, "refresh error keeps two readable text lines");
        const errorHeading = loading.page.locator("#autoRefreshErrorDetails .auto-refresh-details-heading");
        const headingBox = await errorHeading.boundingBox();
        const bodyBox = await errorText.boundingBox();
        assert.ok(bodyBox.y >= headingBox.y + headingBox.height, "details sit below the heading");
        assert.ok(bodyBox.width >= headingBox.width - 1, "the message uses the full panel width");
        assert.match(await errorText.evaluate((node) => getComputedStyle(node).boxShadow), /2px 0px 0px 0px inset/);
        states.push(["refresh error details", await geometry(loading.page)]);
        await loading.page.locator("#autoRefreshErrorBack").click();
        assert.equal(await loading.page.locator("#autoRefreshErrorDetails").isVisible(), false);
        assert.equal(await loading.page.evaluate(() => document.activeElement?.id), "autoRefreshError");
        assert.deepEqual(loading.errors, []);
      } finally {
        release.resolve();
        await completion;
        await loading.context.close();
      }
      t.diagnostic(
        JSON.stringify(
          states.map(([label, g]) => ({
            label,
            main: g.sections.main.height,
            period: g.sections.period.height,
          })),
        ),
      );
      for (const [label, state] of states) {
        assertOverviewTrendGeometry(state);
        assertStableFrames(state, normal, label);
      }
    });
  }

  for (const locale of ["zh-CN", "en-US"]) {
    await t.test(`${locale} model edits survive save, recalculation and reopening`, async () => {
      const session = await openDashboard(browser, url, VIEWPORTS[0], locale, "light");
      try {
        const { page } = session;
        await page.locator("#updatePricingButton").click();
        await page.locator('[data-pricing-provider="other"]').click();
        const row = page.locator(`[data-pricing-model="${LONG_PRICING_MODEL}"]`);
        await row.click();
        const input = page.locator('#modelPricingFields input[data-context="short"][data-field="input"]');
        const nextInput = Number(await input.inputValue()) + 0.125;
        await input.fill("-1");
        assert.equal(await page.locator("#applyModelPricingButton").isDisabled(), true);
        await input.fill(String(nextInput));
        assert.equal(await page.locator("#applyModelPricingButton").isDisabled(), false);
        await page.locator("#applyModelPricingButton").click();
        assert.equal(await page.locator("#modelPricingDialog").isVisible(), false);
        assert.ok((await row.locator('[data-pricing-rate="input"]').textContent()).includes(String(nextInput)));
        await page.locator("#showAllRates").click();
        assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
        const rate = page.locator("#usdToCnyRate");
        const nextRate = Number((Number(await rate.inputValue()) + 0.01).toFixed(2));
        const shell = page.locator("#pricingDialog .dialog");
        const normalBox = await shell.boundingBox();
        await rate.evaluate((input) => {
          input.addEventListener("invalid", () => {
            input.dataset.nativeInvalid = "true";
          });
        });
        let saveRequests = 0;
        page.on("request", (request) => {
          if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/pricing") saveRequests++;
        });
        for (const invalid of ["", "0", "1e2"]) {
          await rate.fill(invalid);
          await rate.press("Enter");
          assert.equal(await rate.getAttribute("aria-invalid"), "true");
          assert.match(
            await page.locator("#pricingMessage").innerText(),
            locale === "en-US" ? /greater than zero/ : /大于 0/,
          );
          assert.deepEqual(await shell.boundingBox(), normalBox, "rate validation stays inside the original frame");
        }
        assert.equal(await rate.getAttribute("data-native-invalid"), null);
        assert.equal(saveRequests, 0);
        await rate.fill(String(nextRate));
        assert.equal(await rate.getAttribute("aria-invalid"), null);
        assert.equal(await page.locator("#pricingMessage").textContent(), "");
        const beforeError = await dialogGeometry(page, "#pricingDialog .dialog");
        await page.route("**/api/pricing", (route) =>
          route.request().method() === "PUT"
            ? route.fulfill({ status: 503, json: { error: "Fixture save unavailable ".repeat(50) } })
            : route.continue(),
        );
        await page.locator("#savePricingButton").click();
        await page.locator("#pricingMessage.error").waitFor({ state: "visible" });
        const failed = await dialogGeometry(page, "#pricingDialog .dialog");
        assertDialogGeometry(failed, "pricing save feedback");
        assert.deepEqual(failed.shell, beforeError.shell, "save feedback keeps the original pricing frame");
        if (locale === "zh-CN") {
          const scrolled = await page.locator("#pricingMessage").evaluate((node) => {
            node.scrollTop = node.scrollHeight;
            return node.scrollTop > 0 && node.scrollWidth <= node.clientWidth;
          });
          assert.ok(scrolled, "the full server message is reachable inside the footer");
        }
        assert.equal(await page.locator("#savePricingButton").isEnabled(), true);
        await page.unroute("**/api/pricing");
        const savedResponse = page.waitForResponse(
          (response) => response.url().endsWith("/api/pricing") && response.request().method() === "PUT",
        );
        await page.locator("#savePricingButton").click();
        const saved = await savedResponse;
        assert.equal(saved.status(), 200);
        const payload = saved.request().postDataJSON();
        assert.equal(payload.models[LONG_PRICING_MODEL].short.input, nextInput);
        assert.equal(payload.usdToCnyRate, nextRate);
        await page.locator("#pricingDialog").waitFor({ state: "hidden" });
        const persisted = await page.request.get(`${url}api/pricing`);
        assert.equal(persisted.status(), 200);
        const current = await persisted.json();
        assert.equal(current.models[LONG_PRICING_MODEL].short.input, nextInput);
        assert.equal(current.usdToCnyRate, nextRate);
        await page.locator("#updatePricingButton").click();
        assert.equal(Number(await rate.inputValue()), nextRate, "reopening uses the newly saved catalog");
        await page.locator('[data-pricing-provider="other"]').click();
        await row.click();
        assert.equal(Number(await input.inputValue()), nextInput, "reopening uses the newly saved model rate");
        assert.equal(await page.locator("#applyModelPricingButton").isDisabled(), true);
        await page.keyboard.press("Escape");
        await page.locator("#modelPricingDialog").waitFor({ state: "hidden" });
        await page.locator("#showAllRates").click();
        assert.equal(await page.locator("#showAllRates").getAttribute("aria-pressed"), "true");
        await page.keyboard.press("Escape");
        await page.locator("#languageToggle").click();
        assert.equal(await page.locator("html").getAttribute("lang"), locale === "zh-CN" ? "en-US" : "zh-CN");
        await page.locator("#updatePricingButton").click();
        assert.equal(Number(await rate.inputValue()), nextRate, "language switch preserves saved rates");
        await page.keyboard.press("Escape");
        assert.deepEqual(session.errors, []);
      } finally {
        await session.context.close();
      }
    });
  }
});
