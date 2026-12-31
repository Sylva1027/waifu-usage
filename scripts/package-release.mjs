import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

const exec = promisify(execFile);
export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export { releaseInputs } from "./release-dependencies.mjs";
import { releaseInputs, readReleaseInput } from "./release-dependencies.mjs";
export const edition = "waifu";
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

export async function releaseFiles(root = ROOT) {
  return Object.keys(await releaseInputs(root));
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

export function releaseOptions(args, checking = false) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      ...(checking && { browser: { type: "boolean" } }),
    },
    allowPositionals: true,
  });
  assert.ok(positionals.length <= 1, "Expected at most one output directory");
  return { output: positionals[0], browserRequested: values.browser ?? false };
}

export const defaultReleaseOutput = () => "output/releases";

function validateVersion({ version, releaseVersion }) {
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
  assert.match(releaseVersion, /^\d+\.\d+[a-z]?(?:-dev)?$/);
}

const runtimeScripts = { summary: "node src/cli.js summary", serve: "node src/cli.js run" };

export function runtimePackage({ devDependencies, scripts, ...pkg }) {
  return { ...pkg, scripts: { summary: scripts.summary, serve: scripts.serve } };
}

export function validateProduct(pkg) {
  const { name, version, releaseVersion, bin } = pkg;
  validateVersion(pkg);
  assert.equal(pkg.type, "module");
  const commands = ["waifu-usage", "codex-usage", "cud"];
  assert.equal(name, "waifu-usage");

  for (const key of ["devDependencies", "dependencies", "optionalDependencies", "peerDependencies", "workspaces"])
    assert.equal(Object.hasOwn(pkg, key), false, "Unexpected runtime field: " + key);
  assert.deepEqual(pkg.scripts, runtimeScripts);
  assert.deepEqual(bin, Object.fromEntries(commands.map((command) => [command, "./src/cli.js"])));
  return { name, version, releaseVersion, bin };
}

// Extract the format declarations from the exact staged files, without running any application code.
export async function releaseMetadata(stage) {
  const json = async (file) => JSON.parse(await readReleaseInput(stage, file));
  const number = async (file, key) => {
    const source = (await readReleaseInput(stage, file)).toString("utf8");
    const literal = source.match(new RegExp(`^export const ${key} = ([0-9]+);`, "m"));
    assert.ok(literal, `Missing release format: ${key}`);
    return Number(literal[1]);
  };
  const product = validateProduct(await json("package.json"));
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

export function validateManifest(manifest) {
  assert.deepEqual(Object.keys(manifest.variants), [edition], "Unexpected package");
  const variant = manifest.variants[edition];
  assert.equal(manifest.version, variant.version);
  assert.equal(manifest.releaseVersion, variant.releaseVersion);
  validateVersion(variant);
  assert.equal(variant.filename, variant.releaseVersion + "-" + edition + ".zip");
  assert.equal(variant.filesSha256, sha256(JSON.stringify(variant.files)), "File manifest digest differs");
  assert.ok(!Object.hasOwn(manifest, "core") && !Object.hasOwn(manifest, "coreSha256"));
  return variant;
}

export async function packageRelease(output) {
  const directory = await releaseDirectory(ROOT, output ?? defaultReleaseOutput());
  await mkdir(path.dirname(directory), { recursive: true });
  await mkdir(directory); // EEXIST keeps earlier releases and unrelated files intact.
  const work = await mkdtemp(path.join(directory, ".package-"));
  try {
    const stage = path.join(work, edition);
    for (const [file, sourceFile] of Object.entries(await releaseInputs(ROOT))) {
      const bytes = await readReleaseInput(ROOT, sourceFile);
      await mkdir(path.dirname(path.join(stage, file)), { recursive: true });
      const content =
        file === "package.json" ? JSON.stringify(runtimePackage(JSON.parse(bytes)), null, 2) + "\n" : bytes;
      await writeFile(path.join(stage, file), content);
    }
    await nativeCheck(stage);
    const files = await fileHashes(stage);
    assert.deepEqual(
      Object.keys(files).sort(),
      Object.keys(await releaseInputs(stage)).sort(),
      "Packaged dependency closure differs",
    );
    const variant = {
      ...(await releaseMetadata(stage)),
      files,
      filesSha256: sha256(JSON.stringify(files)),
    };
    const { version, releaseVersion } = variant;
    const manifest = { version, releaseVersion, createdAt: new Date().toISOString(), variants: { [edition]: variant } };
    validateManifest(manifest);
    const zip = path.join(directory, variant.filename);
    await exec(
      "pwsh",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        '$ErrorActionPreference = "Stop"; Get-ChildItem -LiteralPath $env:WAIFU_USAGE_PACKAGE_STAGE | Compress-Archive -DestinationPath $env:WAIFU_USAGE_PACKAGE_ZIP',
      ],
      { env: { ...process.env, WAIFU_USAGE_PACKAGE_STAGE: stage, WAIFU_USAGE_PACKAGE_ZIP: zip } },
    );
    await extractChecked(zip, path.join(work, `verify-${edition}`), variant.files);
    variant.sha256 = sha256(await readFile(zip));
    await writeFile(path.join(directory, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return {
      directory,
      version,
      releaseVersion,
      archives: [variant.filename],
    };
  } finally {
    await removeTemporary(work, directory, ".package-");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = releaseOptions(process.argv.slice(2));
  console.log(JSON.stringify(await packageRelease(options.output, options), null, 2));
}
