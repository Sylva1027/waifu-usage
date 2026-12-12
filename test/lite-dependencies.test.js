import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as lite from "../scripts/lite/runtime-files.mjs";
import { releaseReferences, scriptEdge } from "../scripts/release-dependencies.mjs";

const allowed = new Set(lite.liteRuntimeFiles);
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const dependencies = (file, source) => releaseReferences(file, source, lite);

test("Lite CLI reaches exactly the approved source and public files without reading Waifu or native artifacts", () => {
  const reached = new Set(["src/cli-lite.js"]);
  for (const file of reached) {
    for (const target of dependencies(file, read(file))) reached.add(target);
  }
  assert.deepEqual(reached, allowed);
});

test("Lite rejects new dependencies, reverse imports, computed edges and unapproved resources", () => {
  for (const [file, injected] of [
    ["src/cli-lite.js", 'import "./usage-summary-cache.js";'],
    ["src/usage-reader.js", 'export * from "./usage-store-lite.js";'],
    ["src/usage-reader.js", 'require("./waifu/unlisted.js");'],
    ["src/usage-reader.js", 'new URL("./unlisted.js", import.meta.url);'],
    ["src/usage-reader.js", "import(name);"],
    ["src/usage-reader.js", "new URL(file, import.meta.url);"],
    ["src/usage-reader.js", 'import "third-party";'],
    ["public/locale.js", 'import("./lite/app.js");'],
    ["public/lite/app.js", 'import("../currency-display.js");'],
    ["public/lite/app.js", 'import("../quota-usage.js");'],
    ["public/lite/app.js", 'fetch("/skins.js");'],
    ["public/lite/index.html", '<script>import("/skins.js")</script>'],
    ["public/lite/index.html", '<link href="/overview-trend.css">'],
    ["public/lite/backdrop.css", '@import url("/skins.css");'],
    ["public/lite/backdrop.css", 'body { background: url("../assets/character.webp") }'],
  ]) {
    assert.throws(
      () => dependencies(file, injected),
      /Outside Lite|Shared imports Lite|Nonliteral|External release dependency/,
      injected,
    );
  }
});

test("Lite server cannot expose extra assets through the allowlist or an alias", () => {
  const file = "src/server-lite.js";
  const source = read(file).replace("LITE_PUBLIC_FILES = [", 'LITE_PUBLIC_FILES = ["skins.js",');
  assert.throws(() => dependencies(file, source), /Server allowlist/);
  assert.throws(() => dependencies(file, 'publicFiles.set("/bad", "/skins.js");'), /Unexpected Lite public alias/);
});

test("Waifu history exceptions cannot admit a new static, unguarded or duplicate edge", () => {
  const file = "src/history-backup.js";
  const conditional = 'if (options.pricingCatalog === undefined && !lite) require("./pricing.js");';
  assert.throws(() => dependencies(file, conditional.replace(" && !lite", "")), /Unguarded history/);
  assert.equal(dependencies(file, conditional).size, 0);
  assert.throws(() => dependencies(file, 'import "./pricing.js";'), /Outside Lite/);
  assert.throws(() => dependencies(file, 'require("./pricing.js");'), /Unguarded history/);
  assert.throws(() => dependencies(file, conditional.repeat(2)), /Outside Lite/);
});

test("Lite dependency discovery and source export have no eager product imports", () => {
  for (const file of [
    "scripts/release-dependencies.mjs",
    "scripts/native-source-files.mjs",
    "scripts/lite/runtime-files.mjs",
  ]) {
    const imports = [];
    function visit(node) {
      if (ts.isFunctionLike(node)) return;
      const edge = scriptEdge(node);
      if (edge && !edge[1]?.text?.startsWith("node:")) imports.push(edge[1]?.text);
      ts.forEachChild(node, visit);
    }
    visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
    const expected = file === "scripts/release-dependencies.mjs" ? ["./native-source-files.mjs", "typescript"] : [];
    assert.deepEqual(imports.sort(), expected, file);
  }
});
