import {
  createAchievementLayout,
  fitAchievementStory,
  renderAchievementLayout,
  renderAchievementShareCard,
} from "../../../achievement-share-card.js";
import { catalog, languages, diagnose, draftStyle } from "./catalog.js";

const stylesheet = await fetch("/achievement-share-card.css").then((response) => {
  if (!response.ok) throw new Error("无法读取分享卡样式");
  return response.text();
});
const index = new DOMParser().parseFromString(await fetch("/index.html").then((r) => r.text()), "text/html");
document.querySelector("h1").append(...index.querySelectorAll("h1 .brand-mark,h1 .brand-type"));

function options(row, locale, appearance) {
  return { id: row.id, grade: row.grade, locale, earnedAt: "2026-11-28T12:00:00Z", timeZone: "UTC", ...appearance };
}

// Measure the actual lines without inserting any spans or disturbing line breaking.
function linesOf(node) {
  if (!node) return [];
  const range = document.createRange();
  const lines = [];
  let top = null;
  let offset = 0;
  for (const char of node.data) {
    range.setStart(node, offset);
    offset += char.length;
    range.setEnd(node, offset);
    const rect = range.getBoundingClientRect();
    if (!rect.width || (/^\s$/u.test(char) && top === null)) continue;
    if (top === null || Math.abs(rect.top - top) > 3) {
      lines.push("");
      top = rect.top;
    }
    lines[lines.length - 1] += char;
  }
  return lines.map((s) => s.trim().replaceAll("\u00a0", " ")).filter(Boolean);
}

function inspect(card) {
  fitAchievementStory(card);
  const query = (s) => card.querySelector(s);
  const parts = ["h2", ".fact", ".qualifier", ".detail", ".detail-attribution"].map((s) =>
    linesOf(query(s)?.firstChild),
  );
  const story = query(".story");
  const copy = query(".story-copy");
  const overflow = copy.offsetHeight > story.clientHeight + 1 || copy.scrollWidth > story.clientWidth + 1;
  const credit = query(".detail-attribution");
  let sameLine = false;
  if (credit) {
    const range = document.createRange();
    range.selectNodeContents(query(".detail").firstChild);
    const end = [...range.getClientRects()].filter((rect) => rect.width > 1).at(-1);
    sameLine = Boolean(end && credit.getBoundingClientRect().top < end.bottom - 3);
  }
  const type = [".fact", ".qualifier", ".detail", ".detail-attribution"].map((s) => {
    const el = query(s);
    if (!el) return null;
    const css = getComputedStyle(el);
    return [Math.round(parseFloat(css.fontSize) * 10) / 10, Number(css.fontWeight)];
  });
  return { parts, type, issues: diagnose(parts, overflow, sameLine), credit: Boolean(credit) };
}

export async function audit(rules) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:960px;visibility:hidden;contain:layout style";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = stylesheet + (rules ? draftStyle(rules) : "");
  root.append(style);
  document.body.append(host);
  const results = new Map();
  try {
    await document.fonts.ready;
    for (const [index, row] of catalog.entries()) {
      const pair = languages.map((locale) => {
        const card = createAchievementLayout(options(row, locale));
        root.append(card);
        const info = inspect(card);
        card.remove();
        return info;
      });
      results.set(row.key, pair);
      if (index % 12 === 11) await new Promise(requestAnimationFrame);
    }
  } finally {
    host.remove();
  }
  return results;
}

export async function print(row, locale, appearance, rules) {
  const input = options(row, locale, appearance);
  const css = rules && draftStyle(rules);
  if (!css) return renderAchievementShareCard(input);
  return renderAchievementLayout(createAchievementLayout(input), input, stylesheet + css);
}
