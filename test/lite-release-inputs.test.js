import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { litePublicFiles, liteRuntimeFiles } from "../scripts/lite/runtime-files.mjs";
import { nativeRoot, nativeSourceFiles } from "../scripts/native-source-files.mjs";
import { releaseInputs } from "../scripts/release-dependencies.mjs";

const identity = (files) => Object.fromEntries(files.map((file) => [file, file]));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function temporaryRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), "lite-inputs-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

// Never build or execute a helper. The synthetic receipt exercises both fixed files
// and recursive Rust discovery on all three release platforms.
async function nativeFixture(root) {
  const folder = path.join(root, nativeRoot);
  const artifact = "windows-source-proof.exe";
  const receipt = "bin/windows-source-proof.build.json";
  const names = ["build.ps1", "Cargo.lock", "Cargo.toml", "src/main.rs", "src/nested/reader.rs"];
  await mkdir(path.join(folder, "src/nested"), { recursive: true });
  await mkdir(path.join(folder, "bin"));
  for (const name of [...names, "src/ignored.txt", `bin/${artifact}`]) await writeFile(path.join(folder, name), name);
  const sourceSha256 = Object.fromEntries(names.map((name) => [name, sha256(name)]));
  const proof = {
    format: 1,
    artifact,
    target: "x86_64-pc-windows-msvc",
    bytes: Buffer.byteLength(`bin/${artifact}`),
    sha256: sha256(`bin/${artifact}`),
    sourceSha256,
  };
  const update = (fields) => writeFile(path.join(folder, receipt), JSON.stringify({ ...proof, ...fields }));
  const files = names.map((file) => `${nativeRoot}/${file}`).sort();
  assert.deepEqual(await nativeSourceFiles(root), files);
  await update({});
  return { sourceSha256, update, files: [...files, `${nativeRoot}/${receipt}`, `${nativeRoot}/bin/${artifact}`] };
}

test("Lite maps its own metadata and exact runtime in a checkout without Waifu, then verifies packaged paths", async (t) => {
  const root = await temporaryRoot(t);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      assert.doesNotMatch(specifier, /waifu-release-assets|public\/skins/);
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());

  const files = [
    ...liteRuntimeFiles.filter((file) => file !== "package.json"),
    "lite/package.json",
    "LICENSE",
    "CREDITS.md",
  ];
  for (const file of files) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(new URL(`../${file}`, import.meta.url), target);
  }
  const browser = await releaseInputs("lite", root, { browserOnly: true });
  assert.deepEqual(browser, identity(litePublicFiles));
  assert.ok(!Object.hasOwn(browser, "public/quota-usage.js"));

  const native = await nativeFixture(root);
  const expected = {
    ...identity([
      ...files.filter((file) => file !== "lite/package.json" && file !== "src/cli-lite.js"),
      ...native.files,
    ]),
    "package.json": "lite/package.json",
    "src/cli.js": "src/cli-lite.js",
    "src/server.js": "src/server-lite.js",
    "src/usage-executor.js": "src/usage-executor-lite.js",
  };
  assert.deepEqual(await releaseInputs("lite", root), expected);
  for (const [target, source] of Object.entries(expected)) {
    if (source !== target) await copyFile(path.join(root, source), path.join(root, target));
  }
  await unlink(path.join(root, "lite/package.json"));
  await unlink(path.join(root, "src/cli-lite.js"));
  const packaged = () => releaseInputs("lite", root, { packaged: true });
  assert.deepEqual(await packaged(), identity(Object.keys(expected)));
  await assert.rejects(releaseInputs("lite", root), { code: "ENOENT" });

  const entry = path.join(root, "src/cli.js");
  const original = await readFile(entry, "utf8");
  await writeFile(entry, `${original}\nimport "./usage-summary-cache.js";`);
  await assert.rejects(packaged(), /Outside Lite: src\/cli-lite\.js -> \.\/usage-summary-cache\.js/);
  await writeFile(entry, original);
  const core = path.join(root, "src/cli-history.js");
  const source = await readFile(core, "utf8");
  await writeFile(core, source.replace('import("./history-archive-compaction.js")', "Promise.resolve({})"));
  await assert.rejects(packaged(), /Lite runtime dependency closure differs/);
  await writeFile(core, source);
  await native.update({ sha256: sha256("other helper") });
  await assert.rejects(packaged(), /Native hash differs/);
  await native.update({ sourceSha256: { ...native.sourceSha256, "src/main.rs": sha256("other source") } });
  await assert.rejects(packaged(), /Native hash differs/);
  await native.update({});
  await unlink(path.join(root, "LICENSE"));
  await assert.rejects(packaged(), { code: "ENOENT" });
});

test("A native receipt cannot expand, shrink or redirect the source inventory", async (t) => {
  const root = await temporaryRoot(t);
  const { sourceSha256, update } = await nativeFixture(root);
  const inputs = () => releaseInputs("lite", root);
  for (const extra of ["src/ignored.txt", "../../package.json", "src/../build.ps1", "src/untracked.rs"]) {
    await update({ sourceSha256: { ...sourceSha256, [extra]: sha256(extra) } });
    await assert.rejects(inputs(), /Native receipt source inventory differs/);
  }
  delete sourceSha256["src/nested/reader.rs"];
  await update({ sourceSha256 });
  await assert.rejects(inputs(), /Native receipt source inventory differs/);
  await update({ artifact: "../other.exe" });
  await assert.rejects(inputs(), /Invalid native receipt/);
});
