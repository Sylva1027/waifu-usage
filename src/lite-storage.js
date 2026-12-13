import { randomUUID } from "node:crypto";
import { lstat, link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Only the product's default profile opts into rolling retention. Explicit files
// are also used for imports, frozen readers, interchange and older tools.
/** @param {any} [options] */
export function liteStorageOptions(options = {}) {
  const home = path.resolve(options.homeDir || os.homedir(), ".codex-usage");
  const directory = path.join(home, "agent");
  const active = path.join(directory, "active.sqlite");
  const explicitActive =
    options.databaseFile &&
    path.resolve(options.databaseFile).endsWith(path.sep + path.join(".codex-usage", "agent", "active.sqlite"));
  if (
    options.importContext ||
    (options.databaseFile &&
      !explicitActive &&
      options.liteActive !== true &&
      path.relative(options.databaseFile, active))
  )
    return { ...options, liteActive: false };
  const databaseFile = options.databaseFile || active;
  const standard = !path.relative(databaseFile, active);
  return {
    ...options,
    databaseFile,
    liteActive: true,
    ...(standard
      ? {
          liteLegacyFile: path.join(home, "usage-index.sqlite"),
          importStoreFile: options.importStoreFile || path.join(directory, "imports.json"),
          codexQuotaFile: options.codexQuotaFile || path.join(directory, "codex-quota.json"),
        }
      : {}),
  };
}

export async function fileInfo(file) {
  try {
    return await lstat(file, { bigint: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function seedSetting(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const staged = `${file}.${randomUUID()}.tmp`;
  await writeFile(staged, data, { flag: "wx", mode: 0o600 });
  try {
    await link(staged, file);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    await unlink(staged);
  }
}

// Existing settings always win. For a database migration keep the copies
// private until the database and the confirmed-source bindings both verify.
export async function initialSettings(options, stagingDirectory = null) {
  const previous = path.dirname(options.liteLegacyFile);
  const directory = path.dirname(options.databaseFile);
  const profile = { ...options };
  const files = [];
  for (const [field, name] of [
    ["importStoreFile", "imports.json"],
    ["codexQuotaFile", "codex-quota.json"],
  ]) {
    const file = options[field];
    if (path.relative(file, path.join(directory, name)) || (await fileInfo(file))) continue;
    const source = path.join(previous, name);
    const original = await readFile(source).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    // Never grant scanning permission based solely on old indexed identities.
    const data = original ?? (name === "imports.json" && stagingDirectory ? '{"version":2,"imports":[]}\n' : null);
    if (!data) continue;
    if (!stagingDirectory) {
      await seedSetting(file, data);
      continue;
    }
    const staged = path.join(stagingDirectory, name);
    await writeFile(staged, data, { flag: "wx", mode: 0o600 });
    profile[field] = staged;
    files.push({ source, original, staged, file });
  }
  return { profile, files };
}

// An HTTP published read checks the manifest and file *before* starting the
// executor. Prepare settings first, and only start a worker if migration is due.
export async function prepareLiteProfile(options) {
  if (!options.liteActive || !options.liteLegacyFile) return false;
  const directory = path.dirname(options.databaseFile);
  if ((await fileInfo(directory))?.isSymbolicLink()) throw new Error("Agent Usage storage cannot be a directory link");
  if (await fileInfo(options.databaseFile)) return false;
  if (await fileInfo(options.liteLegacyFile)) return true;
  await initialSettings(options);
  return false;
}
