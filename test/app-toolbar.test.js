import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("toolbar embeds the single recent menu button inside the range segments", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");

  assert.ok(html.indexOf('data-preset="all"') < html.indexOf('data-preset="recent"'));
  assert.ok(html.indexOf('data-preset="all"') < html.indexOf('id="recentValue"'));
  for (const [preset, label] of [
    ["quota_5h", "5h"],
    ["quota_week", "7d"],
  ]) {
    const markup = html.match(new RegExp(`<button[^>]*data-quota-mode="${preset}"[^>]*>${label}</button>`));
    assert.ok(markup && markup.index < html.indexOf('data-preset="today"'));
  }
  assert.match(html, /id="quotaPresetStatus"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(html, /data-preset="today" class="active">今日<\/button>/);
  assert.match(html, /data-preset="week" data-i18n-en="Week">本周<\/button>/);
  assert.match(html, /data-preset="month" data-i18n-en="Month">本月<\/button>/);
  assert.match(html, /data-preset="all" data-i18n-en="All">全部<\/button>/);
  assert.doesNotMatch(html, /customRangeButton|data-preset="custom"/);
  assert.doesNotMatch(html, /recent-segment-label/);
  assert.doesNotMatch(html, /<button[^>]+data-preset="recent"[^>]*>最近<\/button>/);
  assert.doesNotMatch(html, /class="control-group recent-range"/);
  assert.doesNotMatch(html, /id="recentPresetSelect"/);
  assert.doesNotMatch(html, /<datalist/);
  assert.doesNotMatch(html, /list="recentRangeOptions"/);
  assert.doesNotMatch(html, /<input[^>]+id="recentValue"/);
  assert.match(
    html,
    /<button[^>]+id="recentMenuButton"[^>]+aria-controls="recentRangeMenu"[^>]*>\s*<span id="recentValue"/,
  );
  assert.match(html, /id="recentRangeMenu"/);
  assert.match(html, /id="recentMenuButton"/);
  assert.doesNotMatch(html, /<input[^>]+id="(?:start|end)Date"/);
  assert.match(html, /id="dateRangePicker"/);
  assert.match(html, /id="dateRangeButton"[^>]*aria-controls="dateRangePicker"/);
  assert.doesNotMatch(html, /id="(?:start|end)DatePicker"/);
  // 粒度选择已移除：时间粒度随范围预设自动推导。
  assert.doesNotMatch(html, /id="bucketSelect"/);
  assert.doesNotMatch(html, /粒度/);
  assert.match(css, /\.segmented\s+\.recent-segment\s*{[^}]*padding:\s*0 3px;/s);
  assert.match(css, /\.recent-combobox\s*{[^}]*border:\s*1px solid var\(--line\);/s);
  assert.match(css, /\.recent-combobox\s*{[^}]*height:\s*26px;/s);
  assert.match(css, /\.recent-combobox\s*{[^}]*position:\s*relative;/s);
  assert.match(css, /\.segmented\s+\.recent-menu-button\s*{[^}]*align-items:\s*center;/s);
  assert.match(css, /\.segmented\s+\.recent-menu-button\s*{[^}]*width:\s*100%;/s);
  assert.match(css, /\.segmented\s+\.recent-menu-button\s*{[^}]*font:\s*inherit;/s);
  assert.match(css, /\.recent-range-menu\s*{[^}]*position:\s*absolute;/s);
  assert.match(css, /\.recent-range-menu\s+button\[aria-selected="true"\]\s*{/);
  assert.match(css, /\.date-picker-popover\s*{[^}]*position:\s*absolute;/s);
  assert.match(css, /\.date-picker-grid\s*{[^}]*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\);/s);
  assert.match(css, /\.date-picker-day\.outside-month\s*{[^}]*color:\s*var\(--muted\);/s);

  for (const value of ["上一个5h", "上周", "上个月", "今年"]) {
    assert.match(html, new RegExp(`data-recent-option="${value}"`));
  }
  assert.match(html, /data-recent-option="上个月"[^>]+aria-selected="true"/);
});

test("one header combines range, refresh, and window controls in reading order", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const header = html.match(/<header class="topbar">([\s\S]*?)<\/header>/)?.[1];
  const toolbar = html.match(/<section class="toolbar"[\s\S]*?<\/section>/)?.[0];
  assert.ok(header);
  assert.ok(toolbar);
  assert.match(html, /<title>Waifu Usage<\/title>/);
  assert.match(
    header,
    /<h1 aria-label="Waifu Usage"><svg[^>]+aria-hidden="true"[\s\S]*?class="brand-type"[^>]+stroke-linejoin="round"[\s\S]*?<\/svg><\/h1>/,
  );
  assert.match(header, /class="topbar-actions"/);
  assert.ok(header.includes(toolbar));
  assert.ok(header.indexOf(toolbar) < header.indexOf('class="topbar-actions"'));
  assert.doesNotMatch(header, /calendarZoneSelect/);

  const rangeIndex = toolbar.indexOf('class="control-group range-controls"');
  const dateIndex = toolbar.indexOf('class="control-group date-range-controls"');
  const refreshIndex = toolbar.indexOf('id="autoRefreshStatus" class="control-group auto-refresh-status"');
  assert.ok(rangeIndex >= 0 && dateIndex > rangeIndex && refreshIndex > dateIndex);
  const refresh = toolbar.slice(refreshIndex);
  const heading = refresh.match(/class="range-heading auto-refresh-heading">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(heading);
  assert.match(heading, /<button id="autoRefreshToggle"[^>]*aria-pressed="true">自动刷新<\/button>/);
  assert.ok(heading.indexOf('id="autoRefreshToggle"') < heading.indexOf('id="lastSuccessfulCheck"'));
  assert.doesNotMatch(refresh, /autoRefreshSpinner|auto-refresh-spinner/);
  assert.match(refresh, /<button id="manualRefreshButton"[^>]*aria-label="刷新一次"[^>]*aria-busy="false"/);
  assert.ok(refresh.indexOf('class="auto-refresh-well"') < refresh.indexOf('id="runtimeStatusText"'));
  assert.doesNotMatch(refresh, /calendarZoneSelect|calendarZoneMenu|data-calendar-zone/);
  assert.match(refresh, /<span id="runtimeStatusText">正在加载数据…<\/span>/);
  assert.doesNotMatch(refresh, /autoRefreshInterval|auto-refresh-label|60s/);
  assert.doesNotMatch(heading, /aria-live|role="status"/);
  assert.match(refresh, /class="auto-refresh-info" aria-live="polite" aria-atomic="true"/);
  assert.doesNotMatch(refresh.slice(0, refresh.indexOf('class="auto-refresh-well"')), /aria-live/);
  assert.doesNotMatch(refresh, /日期范围时区/);
  assert.match(refresh, /class="auto-refresh-well"/);
  assert.match(refresh, /<button id="autoRefreshError"[^>]*type="button"/);
  assert.match(refresh, /auto-refresh-heading[\s\S]*?id="autoRefreshToggle"[\s\S]*?<\/span>/);
  assert.doesNotMatch(header, /importButton/);
  const css = await readFile(new URL("../public/waifu-dashboard.css", import.meta.url), "utf8");
  assert.match(css, /#autoRefreshToggle\[aria-pressed="false"\]::before\s*\{[^}]*border-inline:\s*2px solid/s);
});
