import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

const exec = promisify(execFile);
export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export { releaseInputs, isLiteForbidden } from "./release-dependencies.mjs";
import { EDITIONS, ENTRY_OVERRIDES, releaseInputs, readReleaseInput } from "./release-dependencies.mjs";
const NATIVE = "native/windows-source-proof";
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function walk(directory, extension) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Refusing linked release input: ${file}`);
    if (entry.isDirectory()) files.push(...(await walk(file, extension)));
    else if (entry.isFile() && file.endsWith(extension)) files.push(file);
  }
  return files;
}

export async function releaseFiles(edition, root = ROOT) {
  return Object.keys(await releaseInputs(edition, root));
}

// Only a new output child is writable; no overwrite or recursive removal of caller-provided paths.
export async function releaseDirectory(root, output) {
  const directory = path.resolve(root, output);
  const relative = path.relative(path.resolve(root, "output"), directory);
  assert.ok(
    relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative),
    "Release directory must be a child of workspace/output",
  );
  let current = path.resolve(root);
  for (const segment of path.relative(current, directory).split(path.sep)) {
    current = path.join(current, segment);
    try {
      const info = await lstat(current);
      assert.ok(info.isDirectory() && !info.isSymbolicLink(), `Refusing linked/non-directory output: ${current}`);
    } catch (error) {
      if (error.code === "ENOENT") break;
      throw error;
    }
  }
  return directory;
}

export async function removeTemporary(directory, parent, prefix) {
  assert.equal(path.dirname(directory), parent);
  assert.ok(path.basename(directory).startsWith(prefix));
  assert.ok(!(await lstat(directory)).isSymbolicLink());
  await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

export async function nativeCheck(directory) {
  await exec("pwsh", ["-NoProfile", "-NonInteractive", "-File", path.join(directory, NATIVE, "build.ps1"), "-Check"], {
    cwd: directory,
  });
}

export async function fileHashes(directory) {
  const files = await walk(directory, "");
  const hashes = {};
  for (const file of files.sort())
    hashes[path.relative(directory, file).split(path.sep).join("/")] = sha256(await readFile(file));
  return hashes;
}

export function commonHashes(lite, waifu) {
  const core = {};
  for (const file of Object.keys(lite).sort()) {
    if (!Object.hasOwn(waifu, file) || Object.hasOwn(ENTRY_OVERRIDES, file)) continue;
    assert.equal(lite[file], waifu[file], `Shared core differs: ${file}`);
    core[file] = lite[file];
  }
  assert.ok(Object.keys(core).length > 0, "No shared release modules");
  return core;
}

export async function extractChecked(zip, destination, expected) {
  const tar = process.platform === "linux" ? "bsdtar" : "tar";
  const { stdout } = await exec(tar, ["-tf", zip], { maxBuffer: 4 * 1024 * 1024 });
  const entries = stdout
    .trim()
    .split(/\r?\n/)
    .map((name) => name.replaceAll("\\", "/"));
  for (const name of entries) {
    assert.ok(
      !name.startsWith("/") && !name.includes(":") && !name.split("/").includes(".."),
      `Unsafe ZIP entry: ${name}`,
    );
    assert.ok(
      Object.hasOwn(expected, name) ||
        (name.endsWith("/") && Object.keys(expected).some((file) => file.startsWith(name))),
      `Unexpected ZIP entry: ${name}`,
    );
  }
  const files = entries.filter((name) => !name.endsWith("/"));
  assert.equal(new Set(files).size, files.length, "Duplicate ZIP entry");
  assert.deepEqual(files.sort(), Object.keys(expected).sort(), "ZIP inventory differs");
  await mkdir(destination);
  await exec(tar, ["-xf", zip, "-C", destination]);
  assert.deepEqual(await fileHashes(destination), expected, "Extracted ZIP hashes differ");
}

function selectedEditions(edition) {
  if (edition === undefined) return EDITIONS;
  assert.ok(EDITIONS.includes(edition), `Unknown edition: ${edition}`);
  return [edition];
}

export function releaseOptions(args, checking = false) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      edition: { type: "string", multiple: true },
      ...(checking && { browser: { type: "boolean" } }),
    },
    allowPositionals: true,
  });
  assert.ok(positionals.length <= 1, "Expected at most one output directory");
  assert.ok(!values.edition || values.edition.length === 1, "Select exactly one edition or omit --edition for both");
  const edition = values.edition?.[0];
  selectedEditions(edition);
  return { output: positionals[0], edition, browserRequested: values.browser ?? false };
}

export function defaultReleaseOutput(edition) {
  selectedEditions(edition);
  return edition === undefined ? "output/releases" : `output/releases-${edition}`;
}

function validateVersion({ version, releaseVersion }) {
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
  assert.match(releaseVersion, /^\d+\.\d+[a-z]?$/);
}

const runtimeScripts = { summary: "node src/cli.js summary", serve: "node src/cli.js run" };

export function waifuRuntimePackage({ devDependencies, scripts, ...pkg }) {
  return { ...pkg, scripts: { summary: scripts.summary, serve: scripts.serve } };
}

export function validateProduct(edition, pkg) {
  const { name, version, releaseVersion, bin } = pkg;
  validateVersion(pkg);
  assert.equal(pkg.type, "module");
  const commands = ["waifu-usage", "waifu-agent-usage", "codex-usage", "cud"];
  if (edition === "lite") {
    assert.equal(name, "agent-usage");
    assert.equal(pkg.edition, "lite");
    commands.unshift("agent-usage");
    for (const key of ["devDependencies", "dependencies", "optionalDependencies", "peerDependencies", "workspaces"])
      assert.equal(Object.hasOwn(pkg, key), false, `Unexpected Lite runtime field: ${key}`);
  } else {
    assert.equal(edition, "waifu");
    assert.equal(name, "waifu-usage");
    assert.ok(!Object.hasOwn(pkg, "devDependencies"));
  }
  assert.deepEqual(pkg.scripts, runtimeScripts);
  assert.deepEqual(bin, Object.fromEntries(commands.map((command) => [command, "./src/cli.js"])));
  return { name, version, releaseVersion, bin };
}

// Extract the format declarations from the exact staged files, without running either product.
export async function releaseMetadata(edition, stage) {
  const json = async (file) => JSON.parse(await readReleaseInput(stage, file));
  const number = async (file, key) => {
    const source = (await readReleaseInput(stage, file)).toString("utf8");
    const literal = source.match(new RegExp(`^export const ${key} = ([0-9]+);`, "m"));
    assert.ok(literal, `Missing release format: ${key}`);
    return Number(literal[1]);
  };
  const product = validateProduct(edition, await json("package.json"));
  const { target, bytes, sha256: hash } = await json(`${NATIVE}/bin/windows-source-proof.build.json`);
  const binary = await readReleaseInput(stage, `${NATIVE}/bin/windows-source-proof.exe`);
  assert.match(target, /^[\w-]+-windows-[\w-]+$/);
  assert.equal(bytes, binary.length);
  assert.equal(hash, sha256(binary));
  return {
    ...product,
    filename: `${product.releaseVersion}-${edition}.zip`,
    schemaVersion: await number("src/usage-fact-store.js", "STORE_SCHEMA_VERSION"),
    backupFormatVersion: await number("src/history-backup.js", "HISTORY_BACKUP_FORMAT_VERSION"),
    native: { target, bytes, sha256: hash },
  };
}

export function validateManifest(manifest, edition) {
  const editions = selectedEditions(edition);
  assert.deepEqual(Object.keys(manifest.variants).sort(), [...editions].sort(), "Unexpected release editions");
  const anchor = manifest.variants[edition ?? "waifu"];
  assert.equal(manifest.version, anchor.version);
  assert.equal(manifest.releaseVersion, anchor.releaseVersion);
  for (const name of editions) {
    const variant = manifest.variants[name];
    validateVersion(variant);
    assert.equal(variant.filename, `${variant.releaseVersion}-${name}.zip`);
    assert.equal(variant.filesSha256, sha256(JSON.stringify(variant.files)), "File manifest digest differs");
  }
  if (editions.length === 2) {
    const core = commonHashes(manifest.variants.lite.files, manifest.variants.waifu.files);
    assert.deepEqual(core, manifest.core);
    assert.equal(sha256(JSON.stringify(core)), manifest.coreSha256);
  } else {
    assert.ok(!Object.hasOwn(manifest, "core") && !Object.hasOwn(manifest, "coreSha256"));
  }
  return editions;
}

export async function packageRelease(output, { edition: selection } = {}) {
  const editions = selectedEditions(selection);
  const directory = await releaseDirectory(ROOT, output ?? defaultReleaseOutput(selection));
  await mkdir(path.dirname(directory), { recursive: true });
  await mkdir(directory); // EEXIST keeps earlier releases and unrelated files intact.
  const work = await mkdtemp(path.join(directory, ".package-"));
  try {
    const variants = {};
    for (const edition of editions) {
      const stage = path.join(work, edition);
      for (const [file, sourceFile] of Object.entries(await releaseInputs(edition, ROOT))) {
        const bytes = await readReleaseInput(ROOT, sourceFile);
        await mkdir(path.dirname(path.join(stage, file)), { recursive: true });
        const content =
          edition === "waifu" && file === "package.json"
            ? JSON.stringify(waifuRuntimePackage(JSON.parse(bytes)), null, 2) + "\n"
            : bytes;
        await writeFile(path.join(stage, file), content);
      }
      await nativeCheck(stage);
      const files = await fileHashes(stage);
      assert.deepEqual(
        Object.keys(files).sort(),
        Object.keys(await releaseInputs(edition, stage, { packaged: true })).sort(),
        "Packaged dependency closure differs",
      );
      variants[edition] = {
        ...(await releaseMetadata(edition, stage)),
        files,
        filesSha256: sha256(JSON.stringify(files)),
      };
    }
    // Only the combined command has a shared-core contract. Each ZIP owns its version.
    const { version, releaseVersion } = variants[selection ?? "waifu"];
    const manifest = { version, releaseVersion, createdAt: new Date().toISOString(), variants };
    if (editions.length === 2) {
      manifest.core = commonHashes(variants.lite.files, variants.waifu.files);
      manifest.coreSha256 = sha256(JSON.stringify(manifest.core));
    }
    validateManifest(manifest, selection);
    for (const edition of editions) {
      const stage = path.join(work, edition);
      const variant = variants[edition];
      const zip = path.join(directory, variant.filename);
      await exec(
        "pwsh",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          '$ErrorActionPreference = "Stop"; Get-ChildItem -LiteralPath $env:AGENT_USAGE_PACKAGE_STAGE | Compress-Archive -DestinationPath $env:AGENT_USAGE_PACKAGE_ZIP',
        ],
        { env: { ...process.env, AGENT_USAGE_PACKAGE_STAGE: stage, AGENT_USAGE_PACKAGE_ZIP: zip } },
      );
      await extractChecked(zip, path.join(work, `verify-${edition}`), variant.files);
      variant.sha256 = sha256(await readFile(zip));
    }
    await writeFile(path.join(directory, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return {
      directory,
      version,
      releaseVersion,
      coreSha256: manifest.coreSha256,
      archives: Object.values(variants).map(({ filename }) => filename),
    };
  } finally {
    await removeTemporary(work, directory, ".package-");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = releaseOptions(process.argv.slice(2));
  console.log(JSON.stringify(await packageRelease(options.output, options), null, 2));
}
