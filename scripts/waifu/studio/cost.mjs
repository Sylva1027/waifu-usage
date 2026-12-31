import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { text } from "./observations.mjs";

export const groups = ["shared", "appearance", "motion", "correction", "pack", "installer", "installed", "patch"];
export const json = async (f) => JSON.parse((await readFile(f, "utf8")).replace(/^\uFEFF/, ""));
export const digest = (data) => createHash("sha256").update(data).digest("hex");
export async function fingerprint(file, allowEmpty = false) {
  const h = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length;
    h.update(chunk);
  }
  if (!bytes && !allowEmpty) throw new Error(`Empty file: ${file}`);
  return { bytes, sha256: h.digest("hex") };
}

// Each group is a physical measurement. A release container, its installed
// contents, and an update patch must never be added to the payload again.
export async function inventory(root, files) {
  const seen = new Map(),
    entries = [],
    totals = {};
  const directory = path.resolve(root);
  async function visit(group, file) {
    const stat = await lstat(file);
    if (stat.isSymbolicLink()) throw new Error(`Use the original path instead of a link: ${file}`);
    if (stat.isDirectory()) {
      const names = (await readdir(file)).sort();
      if (!names.length && group !== "installed") throw new Error(`Empty artifact directory: ${file}`);
      for (const name of names) await visit(group, path.join(file, name));
      return;
    }
    if (!stat.isFile()) throw new Error(`Not a file: ${file}`);
    const target = await realpath(file);
    if (seen.has(target)) throw new Error(`Double counting ${file} from ${seen.get(target)}`);
    seen.set(target, group);
    const id = path.relative(directory, file).split(path.sep).join("/");
    const value = await fingerprint(file, group === "installed");
    entries.push({ id, group, ...value });
    totals[group] = (totals[group] ?? 0) + value.bytes;
  }
  for (const [group, items] of Object.entries(files)) {
    if (!groups.includes(group) || !Array.isArray(items)) throw new Error(`Invalid artifact group ${group}`);
    for (const file of items) await visit(group, path.resolve(directory, text(file, group)));
  }
  if (totals.pack && (totals.appearance || totals.motion || totals.correction))
    throw new Error("Use either a single role pack or its loose files");
  if (!totals.pack && (totals.appearance || totals.motion || totals.correction))
    totals.roleBytes = (totals.appearance ?? 0) + (totals.motion ?? 0) + (totals.correction ?? 0);
  if (totals.pack) totals.roleBytes = totals.pack;
  if (totals.roleBytes) totals.payloadBytes = totals.roleBytes + (totals.shared ?? 0);
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const copies = new Map();
  for (const { group, id, bytes, sha256 } of entries) {
    if (["installed", "installer", "patch"].includes(group)) continue;
    if (!copies.has(sha256)) copies.set(sha256, { bytes, paths: [] });
    copies.get(sha256).paths.push(id);
  }
  return { entries, totals, identicalPayloads: [...copies.values()].filter((c) => c.paths.length > 1) };
}

export function compareBuilds(before, after) {
  const delta = {},
    added = [],
    removed = [],
    changed = [];
  for (const [k, v] of Object.entries(after.totals))
    if (Object.hasOwn(before.totals, k)) delta[k] = v - before.totals[k];
  const old = new Map(before.entries.map((e) => [e.id, e]));
  for (const f of after.entries) {
    const prior = old.get(f.id);
    if (!prior) added.push(f.id);
    else if (prior.sha256 !== f.sha256 || prior.group !== f.group) changed.push(f.id);
    old.delete(f.id);
  }
  removed.push(...old.keys());
  return { delta, added, removed, changed };
}

// Same logical shipped path and digest identifies one shared asset.
// Embedded code stays charged to each physical role pack.
export function portfolio(reports) {
  const roles = new Map(),
    shared = new Map();
  let bytes = 0;
  for (const r of reports) {
    if (r.kind !== "studio-audit-v1" || r.status !== "pass" || roles.has(r.role))
      throw new Error("Need one passing report per role");
    if (!Number.isSafeInteger(r.values.roleBytes) || r.values.roleBytes <= 0) throw new Error("Invalid role size");
    roles.set(r.role, {
      revision: r.revision,
      stage: r.stage,
      bytes: r.values.roleBytes,
      authoringHours: r.values.authoringHours,
      reworkHours: r.values.reworkHours,
    });
    bytes += r.values.roleBytes;
    for (const entry of r.artifacts.entries) {
      if (entry.group !== "shared") continue;
      const old = shared.get(entry.id);
      if (old && (old.sha256 !== entry.sha256 || old.bytes !== entry.bytes))
        throw new Error(`Shared version conflict: ${entry.id}`);
      if (!old) shared.set(entry.id, { ...entry, roles: [] });
      shared.get(entry.id).roles.push(r.role);
    }
  }
  if (!roles.size) throw new Error("No reports");
  const sharedBytes = [...shared.values()].reduce((a, f) => a + f.bytes, 0);
  return {
    kind: "portfolio-cost-v1",
    roles: Object.fromEntries(roles),
    shared: [...shared.values()],
    sharedBytes,
    payloadBytes: bytes + sharedBytes,
  };
}
