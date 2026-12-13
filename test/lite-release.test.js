import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { checkLiteReceipts } from "../scripts/lite/check-candidate.mjs";
import { exportLiteSource } from "../scripts/lite/export-source.mjs";
import { liteRequest, refreshLite, withLiteCli } from "../test-support/lite-cli.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";
import {
  commonHashes,
  defaultReleaseOutput,
  releaseOptions,
  removeTemporary,
  sha256,
  validateManifest,
  validateProduct,
} from "../scripts/package-release.mjs";

const read = async (file) => JSON.parse(await readFile(file, "utf8"));
const descriptor = await read(new URL("../lite/package.json", import.meta.url));

test("Lite has its own command map and cannot acquire development or runtime packages", () => {
  const product = validateProduct("lite", descriptor);
  assert.equal(product.name, "agent-usage");
  assert.equal(product.bin["agent-usage"], "./src/cli.js");
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])
    assert.throws(() => validateProduct("lite", { ...descriptor, [key]: { three: "1" } }), /Unexpected Lite/);
  const broken = structuredClone(descriptor);
  broken.bin.cud = "./src/cli-lite.js";
  assert.throws(() => validateProduct("lite", broken));
  assert.throws(() => validateProduct("lite", { ...descriptor, releaseVersion: "../1.0" }));
});

test("single and combined release commands keep separate defaults and reject ambiguous selections", () => {
  assert.equal(defaultReleaseOutput(), "output/releases");
  assert.equal(defaultReleaseOutput("lite"), "output/releases-lite");
  assert.equal(defaultReleaseOutput("waifu"), "output/releases-waifu");
  assert.deepEqual(releaseOptions(["output/kept", "--browser"], true), {
    output: "output/kept",
    edition: undefined,
    browserRequested: true,
  });
  assert.equal(releaseOptions(["--edition=lite", "output/unique"]).edition, "lite");
  for (const args of [["--edition", "unknown"], ["--edition", "lite", "--edition", "waifu"], ["a", "b"], ["--browser"]])
    assert.throws(() => releaseOptions(args));
});

test("a dual release verifies byte parity while product metadata and archive versions evolve independently", () => {
  function entry(name, version, releaseVersion) {
    const files = { "package.json": sha256(name), "src/cli.js": sha256(name), "src/cli-core.js": sha256("core") };
    return {
      version,
      releaseVersion,
      filename: `${releaseVersion}-${name}.zip`,
      files,
      filesSha256: sha256(JSON.stringify(files)),
    };
  }
  const lite = entry("lite", "2.0.0", "2.0");
  const waifu = entry("waifu", "1.5.0", "1.5");
  const core = commonHashes(lite.files, waifu.files);
  assert.deepEqual(Object.keys(core), ["src/cli-core.js"]);
  const both = {
    version: waifu.version,
    releaseVersion: waifu.releaseVersion,
    variants: { lite, waifu },
    core,
    coreSha256: sha256(JSON.stringify(core)),
  };
  const single = { version: lite.version, releaseVersion: lite.releaseVersion, variants: { lite } };
  assert.deepEqual(validateManifest(both), ["lite", "waifu"]);
  assert.deepEqual(validateManifest(single, "lite"), ["lite"]);
  assert.throws(() => validateManifest(single));
  assert.throws(() => validateManifest(both, "lite"));
  assert.throws(() => validateManifest({ ...both, coreSha256: "bad" }));
  lite.filename = "1.5-lite.zip";
  assert.throws(() => validateManifest(both));
  lite.filename = "2.0-lite.zip";
  lite.files["src/cli-core.js"] = sha256("changed");
  assert.throws(() => validateManifest(single, "lite"), /digest/);
  lite.filesSha256 = sha256(JSON.stringify(lite.files));
  assert.throws(() => validateManifest(both), /Shared core differs/);
});

test("Lite release acceptance loads without a product runtime, visual tools or a skin fixture", async () => {
  const hook = registerHooks({
    resolve(specifier, context, next) {
      assert.doesNotMatch(specifier, /(?:^|\/)(?:public\/|src\/|waifu-release-|skin-palette)/);
      return next(specifier, context);
    },
  });
  try {
    const { checkRelease } = await import("../scripts/check-release.mjs");
    assert.equal(typeof checkRelease, "function");
  } finally {
    hook.deregister();
  }
});

test("release checks require 92 local days on the default Lite published dashboard", async (t) => {
  const { assertLiteRetention } = await import("../scripts/check-release.mjs");
  const fixture = createLiteEditionFixture({ firstMs: Date.now() - 86_400_000 });
  t.after(fixture.close);
  await withLiteCli(fixture, async ({ base }) => {
    await refreshLite(base);
    const payload = await liteRequest(base);
    assertLiteRetention(payload);
    assert.deepEqual(payload.summary.totals, fixture.expected.totals);
    const { retention } = payload.metadata;
    for (const change of [
      undefined,
      { ...retention, days: 91 },
      { ...retention, startMs: retention.startMs - 1 },
      { ...retention, nextChangeAt: retention.asOf },
    ]) {
      assert.throws(() => assertLiteRetention({ ...payload, metadata: { retention: change } }));
    }
  });
});

test("a Lite candidate requires three separate platforms to accept the same bytes", () => {
  const variant = {
    sha256: sha256("candidate"),
    version: descriptor.version,
    releaseVersion: descriptor.releaseVersion,
    native: { sha256: sha256("native") },
    files: { "package.json": sha256("fixture") },
  };
  function report(platform) {
    return {
      platform,
      status: "passed",
      browser: "passed",
      editions: {
        lite: {
          zipSha256: variant.sha256,
          version: variant.version,
          releaseVersion: variant.releaseVersion,
          files: 1,
          cli: { historyBackupVerifyRestore: "passed", backupProgramVersion: variant.version },
          moduleBoundary: { forbidden: 0 },
          native: {
            ...variant.native,
            receipt: "passed",
            pairedLocks: platform === "win32" ? "passed" : "not-applicable",
          },
          browser: ["zh-CN", "en-US"].map((locale) => ({ locale, errors: [], forbiddenRequests: [] })),
          totals: { total: 310, cached: 50 },
        },
      },
    };
  }
  const all = { lite: report("win32"), "ubuntu-24.04": report("linux"), "macos-15": report("darwin") };
  checkLiteReceipts(variant, all);
  for (const change of [
    (r) => delete r["macos-15"],
    (r) => {
      r["macos-15"] = r.lite;
    },
    (r) => {
      r["ubuntu-24.04"].editions.lite.zipSha256 = sha256("repacked");
    },
    (r) => {
      r.lite.editions.lite.native.pairedLocks = "not-applicable";
    },
    (r) => {
      r.lite.editions.lite.moduleBoundary.forbidden++;
    },
    (r) => {
      r["macos-15"].editions.lite.totals.cached++;
    },
    (r) => {
      r["ubuntu-24.04"].editions.lite.browser.pop();
    },
    (r) => {
      r.lite.browser = "not-run";
    },
    (r) => {
      r.lite.status = "failed";
    },
  ]) {
    const copy = structuredClone(all);
    change(copy);
    assert.throws(() => checkLiteReceipts(variant, copy));
  }
});

test("Lite standalone checkout contains only its own toolchain, runtime and native source", async (t) => {
  const directory = await exportLiteSource();
  t.after(() => removeTemporary(directory, path.dirname(directory), "agent-usage-source-"));
  const tools = await read(path.join(directory, "package.json"));
  const lock = await read(path.join(directory, "package-lock.json"));
  assert.equal(tools.version, descriptor.version);
  assert.equal(tools.edition, "lite");
  assert.deepEqual(tools.devDependencies, lock.packages[""].devDependencies);
  assert.deepEqual(Object.keys(lock.packages), ["", "node_modules/typescript"]);
  const files = (await readdir(directory, { recursive: true })).map((file) => file.split(path.sep).join("/"));
  for (const name of [
    "src/cli-lite.js",
    "lite/package.json",
    "scripts/package-release.mjs",
    "scripts/check-release.mjs",
    "scripts/lite/check-candidate.mjs",
    "scripts/lite/stability.mjs",
    "native/windows-source-proof/build.ps1",
  ])
    assert.ok(files.includes(name), name);
  for (const name of files)
    assert.doesNotMatch(
      name,
      /^(?:node_modules|public\/(?:skins|assets|app\.js)|src\/(?:waifu|pricing\.js|cli\.js)|scripts\/(?:waifu-|skin-palette)|test-support\/skin-palette|native\/windows-source-proof\/(?:bin|target))/,
    );
});
