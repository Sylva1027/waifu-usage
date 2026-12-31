import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { enumerateSourceAssets, SKIN_MODES, SKINS } from "../public/skins.js";
import {
  commonHashes,
  validateProduct,
  waifuRuntimePackage,
  packageRelease,
  releaseDirectory,
  releaseFiles,
  ROOT,
  sha256,
} from "../scripts/package-release.mjs";
import {
  ENTRY_OVERRIDES,
  assertRuntimePath,
  isLiteForbidden,
  readReleaseInput,
  releaseInputs,
  scriptReferences,
} from "../scripts/release-dependencies.mjs";

test("release paths reject reachable authoring files and keep license notices", () => {
  for (const file of [
    "docs/research/data.json",
    "scripts/waifu/studio/cli.mjs",
    "scripts/waifu/motion-lab/replay.py",
    "public/dev/example.js",
    "public/assets/research/sample.json",
    "src/notes.md",
    "public/guide.pdf",
    "public/skin-palette-studio.html",
    "public/skin-palette-studio.js",
  ]) {
    assert.throws(() => assertRuntimePath(file), /Non-runtime/, file);
  }
  for (const file of ["LICENSE", "CREDITS.md", "public/assets/fonts/Inter-OFL.txt"]) assertRuntimePath(file);
});

test("Waifu ZIP metadata keeps the CLI and drops development scripts and dependencies", async () => {
  const source = JSON.parse(await readReleaseInput(ROOT, "package.json"));
  const pkg = waifuRuntimePackage(source);
  validateProduct("waifu", pkg);
  assert.equal(pkg.devDependencies, undefined);
  assert.deepEqual(Object.keys(pkg.scripts).sort(), ["serve", "summary"]);
  assert.throws(() => validateProduct("waifu", source));
});

test("Lite closure binds all canonical entries and retains the exact common runtime and history formats", async () => {
  const inputs = await releaseInputs("lite", ROOT);
  for (const [file, source] of Object.entries(ENTRY_OVERRIDES)) assert.equal(inputs[file], source);
  for (const file of [
    "src/cli-core.js",
    "src/server-core.js",
    "src/usage-executor-client.js",
    "src/usage-executor-worker.js",
    "src/usage-executor-lite.js",
    "src/usage-store-lite.js",
    "src/usage-record-migration.js",
    "src/achievement-backup-format.js",
    "src/achievement-format-descriptor.js",
    "src/pricing-catalog-format.js",
    "src/service-tier-evidence-format.js",
    "public/locale.js",
    "public/source-view.js",
    "public/source-picker.css",
    "public/dashboard-activity.js",
    "public/lite/runtime.js",
    "public/dashboard-view-utils.js",
    "public/lite/index.html",
  ])
    assert.ok(inputs[file], file);
  assert.ok(Object.keys(inputs).length > 60);
  assert.deepEqual(Object.keys(inputs).filter(isLiteForbidden), []);
  assert.equal(inputs["public/waifu-achievement-badge.js"], undefined);
  assert.equal(inputs["public/waifu-achievement-notice-effect.js"], undefined);
  assert.equal(inputs["public/waifu-visuals-core.js"], undefined);
  assert.doesNotMatch(Object.keys(inputs).join("\n"), /^public\/waifu-(?:motion|liquid-glass|frame-glass)/m);
  assert.doesNotMatch(
    Object.keys(inputs).join("\n"),
    /^public\/(?:assets|dev\/|i18n|share|skin|achievement)|^src\/waifu/m,
  );
});

test("Waifu closure keeps all achievement badges, share artwork, and dashboard environments", async () => {
  const files = await releaseFiles("waifu");
  const badges = files.filter((file) => file.startsWith("public/assets/achievements/"));
  assert.equal(badges.length, 96);
  assert.equal(new Set(badges.map((file) => file.split("/")[3])).size, 42);
  assert.ok(files.includes("public/skin-ambient.js"));
  for (const { id } of SKINS.filter((skin) => !skin.isClassic)) {
    assert.ok(files.includes(`public/skin-ambient/${id}/scene.js`), id);
    assert.ok(files.includes(`public/skin-ambient/${id}/scene.css`), id);
    for (const mode of SKIN_MODES) assert.ok(files.includes(`public/assets/usage-share/${id}/landscape-${mode}.webp`));
  }
  assert.doesNotMatch(files.join("\n"), /^public\/skin-ambient\/.*preview/m);
  const shareArt = SKINS.filter((skin) => !skin.isClassic).flatMap(({ id }) =>
    SKIN_MODES.map((mode) => `public/assets/achievement-share/${id}/background-${mode}.webp`),
  );
  assert.equal(new Set(shareArt).size, 16);
  // ChatGPT also ships its original square plates for the dashboard's animated nacre.
  const portraits = SKIN_MODES.map((mode) => `public/assets/achievement-share/chatgpt/portrait-${mode}.webp`);
  assert.deepEqual(
    files.filter((file) => file.startsWith("public/assets/achievement-share/")).sort(),
    [...shareArt, ...portraits].sort(),
  );
  for (const file of [
    "src/achievement-runtime.js",
    "src/achievement-restore.js",
    "src/usage-record-store.js",
    "src/pricing.js",
    "public/share-card.js",
    "public/waifu-achievement-badge.js",
    "public/waifu-achievement-notice-effect.js",
    "public/waifu-visuals-core.js",
    "public/waifu-motion.js",
    "public/waifu-motion-controls.js",
    "public/waifu-motion-glass.css",
    "public/source-picker.css",
    "public/assets/fonts/waifu.css",
    "public/assets/fonts/inter-693b77d4.woff2",
    "public/assets/fonts/Inter-OFL.txt",
    "public/assets/fonts/NotoSansSC-OFL.txt",
    "public/assets/glass/preset-reflection.svg",
    "public/assets/glass/award-ribbon.webp",
    "public/waifu-glass-dialogs.css",
    "public/waifu-glass-feature-windows.css",
    "public/waifu-frame-glass.js",
    "native/windows-source-proof/src/usn.rs",
    "native/windows-source-proof/src/fingerprints.rs",
    "src/waifu/rollout-fingerprints.js",
    "src/waifu/rollout-prefetch.js",
    "src/waifu/range-cache.js",
    "src/waifu/range-statistics.js",
    "src/waifu/detail-groups.js",
    "src/usage-string-pool.js",
    "src/usage-log-cache.js",
    "native/windows-source-proof/bin/windows-source-proof.build.json",
  ])
    assert.ok(files.includes(file), file);
  assert.equal(files.filter((file) => /^public\/assets\/fonts\/noto-sans-sc-v41\/.*\.woff2$/.test(file)).length, 101);
  assert.ok(!files.some((file) => /^public\/waifu-liquid-glass\.(?:css|js)$/.test(file)));
  assert.doesNotMatch(files.join("\n"), /target\/|node_modules\/|^(?:test|docs|scripts|output)\//m);
  assert.equal(
    files.some((file) => file.endsWith(".png")),
    false,
  );
  assert.doesNotMatch(files.join("\n"), /^public\/dev\//m);
  assert.equal(files.includes("src/cli-lite.js"), false);
  await assert.rejects(releaseFiles("standard"), /Unknown edition/);
});

test("Waifu runtime and browser closures retain the exact ordinary share character and Kimi paper assets", async () => {
  const lineart = enumerateSourceAssets()
    .map(({ publicPath }) => publicPath)
    .sort();
  assert.equal(lineart.length, 32);
  const kimiArtwork = [
    "skin-ambient/kimi/paper-light.webp",
    "skin-ambient/kimi/dark/paper-dark.webp",
    "skin-ambient/kimi/dark/occlusion-side.webp",
  ];
  const shareFile = "public/share-card.js";
  const shareReferences = scriptReferences(shareFile, (await readReleaseInput(ROOT, shareFile)).toString("utf8"));
  for (const file of kimiArtwork) assert.ok(shareReferences.includes(`./${file}`), file);
  for (const browserOnly of [false, true]) {
    const files = Object.keys(await releaseInputs("waifu", ROOT, { browserOnly }));
    assert.deepEqual(files.filter((file) => file.startsWith("public/assets/skins/")).sort(), lineart);
    for (const file of kimiArtwork) assert.ok(files.includes(`public/${file}`), file);
  }
});

test("dependency parsing follows static, dynamic, require, worker URLs and assets but rejects unresolved edges", () => {
  assert.deepEqual(
    scriptReferences(
      "src/example.js",
      'import "./a.js"; export * from "./b.js"; import("./c.js"); require("./d.js"); new URL("./worker.js", import.meta.url);',
    ),
    ["./a.js", "./b.js", "./c.js", "./d.js", "./worker.js"],
  );
  assert.deepEqual(scriptReferences("public/example.js", 'const asset="/assets/skins/a.webp"; import "./view.js";'), [
    "/assets/skins/a.webp",
    "./view.js",
  ]);
  assert.deepEqual(
    scriptReferences("src/example.js", '/** @type {import("./type.js").Type} */\nimport "node:fs";'),
    [],
  );
  assert.throws(() => scriptReferences("src/example.js", "import(variable)"), /Nonliteral/);
  assert.throws(() => scriptReferences("src/example.js", 'import "unshipped-dependency"'), /External/);
});

test("missing release inputs and unsafe paths fail closed", async () => {
  await assert.rejects(readReleaseInput(ROOT, "public/does-not-exist-c19.js"), { code: "ENOENT" });
  for (const file of ["../outside", "C:/outside", "/outside", "src/../../outside"])
    await assert.rejects(readReleaseInput(ROOT, file), /Unsafe/);
});

test("browser manifest follows served imports without exposing Node-only public parser modules", async () => {
  const runtime = await releaseInputs("lite", ROOT);
  const browser = await releaseInputs("lite", ROOT, { browserOnly: true });
  assert.ok(runtime["public/quota-usage.js"]);
  assert.equal(browser["public/quota-usage.js"], undefined);
  assert.ok(browser["public/dashboard-activity.js"]);
  assert.ok(browser["public/lite/runtime.js"]);
  assert.equal(browser["public/dashboard-runtime.js"], undefined);
  assert.equal(browser["public/usage-dashboard-state.js"], undefined);
  assert.ok(browser["public/lite/app.js"]);
  assert.ok(Object.keys(browser).every((file) => file.startsWith("public/")));
});

test("shared hashes compare actual common modules, allowing concrete edition entries and exclusive resources", () => {
  const waifu = {
    "src/cli.js": "waifu",
    "src/cli-core.js": "shared",
    "src/pricing.js": "price",
    "public/locale.js": "locale",
  };
  const lite = {
    "src/cli.js": "lite",
    "src/cli-core.js": "shared",
    "src/usage-store-lite.js": "lite-store",
    "public/locale.js": "locale",
  };
  assert.deepEqual(commonHashes(lite, waifu), { "public/locale.js": "locale", "src/cli-core.js": "shared" });
  assert.throws(() => commonHashes({ ...lite, "src/cli-core.js": "changed" }, waifu), /Shared core differs/);
  assert.throws(() => commonHashes({}, waifu), /No shared/);
});

test("runtime inventory shares identical original bytes for every real common dependency", async () => {
  const variants = {};
  for (const edition of ["lite", "waifu"]) {
    variants[edition] = {};
    for (const [file, source] of Object.entries(await releaseInputs(edition, ROOT)))
      variants[edition][file] = sha256(await readReleaseInput(ROOT, source));
  }
  const core = commonHashes(variants.lite, variants.waifu);
  assert.ok(core["src/cli-core.js"]);
  assert.ok(core["src/history-backup.js"]);
  assert.ok(!Object.hasOwn(core, "src/cli.js"));
  assert.ok(!Object.hasOwn(core, "src/pricing.js"));
});

test("output validation preserves earlier releases and rejects user/source or linked locations", async (t) => {
  for (const directory of [".", "output", "public", "output/..", "../outside", path.parse(ROOT).root])
    await assert.rejects(releaseDirectory(ROOT, directory), /child of workspace\/output/);
  await mkdir(path.join(ROOT, "output"), { recursive: true });
  const fixture = await mkdtemp(path.join(ROOT, "output/package-test-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const existing = path.join(fixture, "existing");
  await mkdir(existing);
  await writeFile(path.join(existing, "user-data.txt"), "keep");
  await assert.rejects(packageRelease(existing), { code: "EEXIST" });
  await assert.rejects(releaseDirectory(ROOT, path.join(existing, "user-data.txt/release")), /linked\/non-directory/);
  assert.equal(await readFile(path.join(existing, "user-data.txt"), "utf8"), "keep");
});
