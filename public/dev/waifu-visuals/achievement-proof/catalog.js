import { ACHIEVEMENT_CONTENT } from "../../../achievement-content.js";
import { ACHIEVEMENT_SHARE_CONDITIONS } from "../../../achievement-share-conditions.js";

export const grades = { bronze: "铜章", silver: "银章", gold: "金章", stone: "石章" };
export const defaults = { heading: "balance", qualifier: "below", credit: "end", typography: "B" };
// Native px and CSS weight for the milestone, qualifier, quote and credit.
export const typeStyles = {
  base: { name: "原试排稿" },
  A: {
    name: "主条件突出",
    type: [
      [62, 750],
      [31, 400],
      [36, 500],
      [25, 350],
    ],
  },
  B: {
    name: "逐级递减",
    type: [
      [54, 700],
      [38, 550],
      [31, 400],
      [24, 350],
    ],
  },
  C: {
    name: "引文突出",
    type: [
      [47, 650],
      [30, 400],
      [46, 700],
      [26, 400],
    ],
  },
};

function typeCss(typography) {
  if (typography === "B") return "";
  const type = typeStyles[typography]?.type;
  if (!type)
    return `
    .fact{font-size:var(--fact-size);font-weight:620;line-height:1.35}
    .qualifier{font-size:.8em;font-weight:500;line-height:1.4;opacity:1}
    .detail{font-size:var(--detail-size);font-weight:430;line-height:1.58;margin-top:calc(var(--space) / 2);opacity:.8}
    .detail-attribution{font-size:.91em;font-weight:inherit;line-height:1.5;margin-top:4px;opacity:1}
  `;
  const selectors = [".fact", ".qualifier", ".detail", ".detail-attribution"];
  const minimum = [34, 26, 27, 22];
  return (
    type
      .map(
        ([size, weight], i) =>
          `${selectors[i]}{font-size:calc(${minimum[i]}px + var(--type-step) * ${size - minimum[i]});font-weight:${weight}}`,
      )
      .join("\n") + (typography === "C" ? ".detail{opacity:1}" : "")
  );
}
export const samples = ["A12-silver", "A53-silver"];
export const languages = ["zh-CN", "en-US"];
export const catalog = ACHIEVEMENT_CONTENT.flatMap((entry) => {
  const condition = ACHIEVEMENT_SHARE_CONDITIONS[entry.id];
  return (entry.tiered ? ["bronze", "silver", "gold"] : ["stone"]).map((grade, i) => ({
    id: entry.id,
    grade,
    key: entry.id + "-" + grade,
    entry,
    search: [
      entry.id,
      grades[grade],
      entry.category,
      entry.zh.name,
      entry.en.name,
      entry.zh.flavor,
      entry.en.flavor,
      ...condition.zh[i],
      ...condition.en[i],
    ]
      .join(" ")
      .toLowerCase(),
  }));
});

export function draftStyle({ heading, qualifier, credit, typography }) {
  return [
    heading === "natural" ? ".heading h2 {text-wrap:pretty;overflow-wrap:normal}" : "",
    qualifier === "wrap" ? ".qualifier{flex-basis:auto}" : "",
    credit !== "end" ? ".detail:has(.detail-attribution){width:auto}" : "",
    credit === "start" ? ".detail-attribution{text-align:left}" : "",
    typeCss(typography),
  ]
    .filter(Boolean)
    .join("\n");
}

export function diagnose(parts, overflow, sameLine) {
  const issues = [];
  if (overflow) issues.push("文字越界");
  if (parts[1].length > 1) issues.push("主条件断行");
  if (sameLine) issues.push("出处同行");
  if (parts.some((lines) => lines.length > 1 && [...lines.at(-1)].length === 1)) issues.push("末行孤字");
  if (
    parts
      .slice(1, 3)
      .some((lines) =>
        /(?:\d[kmbt]?|[亿万千百])\n(?:万|亿|天|种|月|tokens?\b|models?\b|days?\b)/iu.test(lines.join("\n")),
      )
  )
    issues.push("数量与单位分开");
  return issues;
}
