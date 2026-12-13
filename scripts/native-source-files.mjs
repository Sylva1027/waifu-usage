import assert from "node:assert/strict";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";

async function checkedPath(root, file) {
  assert.ok(
    file &&
      !file.includes("\\") &&
      !file.includes(":") &&
      !path.posix.isAbsolute(file) &&
      !file.split("/").some((part) => !part || part === "." || part === ".."),
    `Unsafe release input: ${file}`,
  );
  const source = path.resolve(root, file);
  for (let item = source; item !== path.resolve(root); item = path.dirname(item)) {
    assert.ok(!(await lstat(item)).isSymbolicLink(), `Refusing linked release input: ${item}`);
  }
  return source;
}

export async function readReleaseInput(root, file) {
  return readFile(await checkedPath(root, file));
}

export const nativeRoot = "native/windows-source-proof";

// Keep the same fixed inputs and recursively discovered Rust sources as build.ps1.
// This also works in a source checkout without a helper binary or build receipt.
export async function nativeSourceFiles(root) {
  const files = ["build.ps1", "Cargo.lock", "Cargo.toml"];
  async function rustSources(directory) {
    const dir = await checkedPath(root, `${nativeRoot}/${directory}`);
    for (const item of await readdir(dir, { withFileTypes: true })) {
      assert.ok(!item.isSymbolicLink(), `Refusing linked native source: ${item.name}`);
      const file = `${directory}/${item.name}`;
      if (item.isDirectory()) await rustSources(file);
      else if (item.isFile() && /\.rs$/i.test(item.name)) files.push(file);
    }
  }
  await rustSources("src");
  return files.sort().map((name) => `${nativeRoot}/${name}`);
}
