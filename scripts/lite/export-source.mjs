import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nativeSourceFiles, readReleaseInput } from "../native-source-files.mjs";
import { liteRuntimeFiles } from "./runtime-files.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const toolchain = [
  "lite/package.json",
  "lite/toolchain/package.json",
  "lite/toolchain/package-lock.json",
  "LICENSE",
  "CREDITS.md",
  "scripts/check-release.mjs",
  "scripts/package-release.mjs",
  "scripts/release-contracts.mjs",
  "scripts/release-dependencies.mjs",
  "scripts/native-source-files.mjs",
  ...["benchmark", "check-candidate", "export-source", "metrics", "resource-probe", "runtime-files", "stability"].map(
    (name) => `scripts/lite/${name}.mjs`,
  ),
  "scripts/lite/README.md",
  ...[
    "browser-runtime",
    "fetch-port",
    "lite-boundary-probe",
    "lite-browser",
    "lite-cli",
    "lite-dependencies",
    "lite-edition-fixture",
    "release-fixture",
  ].map((name) => `test-support/${name}.mjs`),
  ...[
    "benchmark",
    "browser-contract",
    "data-compatibility",
    "dependencies",
    "frontend",
    "isolation",
    "release",
    "release-inputs",
    "server",
    "retention",
    "storage",
    "rolling-summary",
    "timeline",
    "usage-store",
  ].map((name) => `test/lite-${name}.test.js`),
];

// Bootstrap from Node built-ins only. Do not resolve tools from the parent checkout,
// or carry over installed modules, precompiled helpers, home directories or state.
export async function exportLiteSource() {
  const parent = await realpath(tmpdir());
  const relative = path.relative(await realpath(root), parent);
  assert.ok(
    path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`),
    "Use a temporary directory outside the checkout",
  );
  const directory = await mkdtemp(path.join(parent, "agent-usage-source-"));
  try {
    const files = [
      ...liteRuntimeFiles.filter((name) => name !== "package.json"),
      ...toolchain,
      ...(await nativeSourceFiles(root)),
    ];
    for (const file of files) {
      const bytes = await readReleaseInput(root, file);
      const dest = path.join(directory, file);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, bytes, { flag: "wx" });
    }
    const { version, releaseVersion } = JSON.parse(await readReleaseInput(directory, "lite/package.json"));
    const tools = JSON.parse(await readReleaseInput(directory, "lite/toolchain/package.json"));
    await writeFile(
      path.join(directory, "package.json"),
      `${JSON.stringify({ ...tools, version, releaseVersion }, null, 2)}\n`,
      { flag: "wx" },
    );
    await writeFile(
      path.join(directory, "package-lock.json"),
      await readReleaseInput(directory, "lite/toolchain/package-lock.json"),
      { flag: "wx" },
    );
    return directory;
  } catch (error) {
    if ((await realpath(directory)) === directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  assert.equal(process.argv.length, 2, "Usage: node scripts/lite/export-source.mjs");
  console.log(await exportLiteSource());
}
