import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { ACHIEVEMENT_SHARE_CONDITIONS, keepUnitsTogether } from "../public/achievement-share-conditions.js";
import {
  catalog,
  diagnose,
  languages,
  samples,
  typeStyles,
  draftStyle,
  defaults,
} from "../public/dev/waifu-visuals/achievement-proof/catalog.js";

test("type comparisons preserve the centered quote and separate credit in all four variants", () => {
  const styles = Object.keys(typeStyles).map((typography) => draftStyle({ ...defaults, typography }));
  assert.equal(new Set(styles).size, 4);
  assert.equal(defaults.typography, "B");
  assert.equal(draftStyle(defaults), "", "B uses production layout without any overrides");
  const css = readFileSync(new URL("../public/achievement-share-card.css", import.meta.url), "utf8").replace(
    /\s+/g,
    "",
  );
  assert.match(css, /\.detail\{[^}]*text-align:center/);
  assert.match(css, /\.detail-attribution\{[^}]*display:block;[^}]*text-align:right/);
  assert.match(css, /\.qualifier\{[^}]*flex-basis:100%/);
  assert.match(css, /\.fact\{[^}]*white-space:nowrap/);
  for (const overrides of styles) assert.doesNotMatch(overrides, /text-align:|display:/);
  for (const { type } of Object.values(typeStyles).slice(1)) {
    assert.equal(type.length, 4);
    assert.ok(type[0][0] > type[1][0] && type[2][0] > type[3][0]);
    assert.ok(type[0][1] > type[1][1] && type[2][1] > type[3][1]);
  }
});

test("proof desk covers every grade and both languages from the production catalog", () => {
  assert.equal(catalog.length, 96);
  assert.equal(new Set(catalog.map((x) => x.key)).size, 96);
  assert.deepEqual(new Set(catalog.map((x) => x.id)), new Set(Object.keys(ACHIEVEMENT_SHARE_CONDITIONS)));
  assert.equal(languages.length * catalog.length, 192);
  for (const row of catalog) {
    assert.ok(
      existsSync(new URL("../public/assets/achievements/" + row.id + "/" + row.grade + ".webp", import.meta.url)),
    );
    const i = row.entry.tiered ? ["bronze", "silver", "gold"].indexOf(row.grade) : 0;
    for (const locale of languages) {
      const lang = locale.slice(0, 2);
      assert.ok(row.search.includes(row.entry[lang].name.toLowerCase()));
      const [main, qualifier] = ACHIEVEMENT_SHARE_CONDITIONS[row.id][lang][i];
      assert.ok(row.search.includes(main.toLowerCase()));
      if (qualifier) assert.equal(keepUnitsTogether(qualifier).replaceAll("\u00a0", " "), qualifier);
    }
  }
  for (const key of samples) assert.ok(catalog.some((x) => x.key === key));
});

test("proofing distinguishes broken conditions, bylines and legitimate multi-line text", () => {
  const check = (fact, qualifier = [], same = false) =>
    diagnose([["Title"], fact, qualifier, ["First line", "Second line"], []], false, same);
  assert.deepEqual(check(["一个仓库，7 种模", "型"]), ["主条件断行", "末行孤字"]);
  assert.deepEqual(check(["一个仓库，7 种模型"], ["每种模型累计至少 10 亿 Token"]), []);
  assert.deepEqual(check(["50 亿 Token"], [], true), ["出处同行"]);
  assert.deepEqual(check(["5B tokens"], ["At least 10M", "tokens"]), ["数量与单位分开"]);
  assert.equal(keepUnitsTogether("每种模型累计至少 10 亿 Token"), "每种模型累计至少 10\u00a0亿\u00a0Token");
  assert.equal(keepUnitsTogether("At least 1B tokens per model"), "At least 1B\u00a0tokens per model");
});
