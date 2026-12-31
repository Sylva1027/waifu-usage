import { sha, inspect, patch, reconstruct } from "./delta.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync as br, constants } from "node:zlib";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const output = process.env.MOTION_OUT;
const { openPacks } = await import(pathToFileURL(join(process.env.WAIFU_T1, "../waifu-p9/packs/reader.mjs")));
const path = (...args) => join(output, ...args);
const load = (...args) => JSON.parse(readFileSync(path(...args)));
const source = process.argv[2] || "mint",
  target = process.argv[3] || "plus",
  role = "gemini";
const read = (v) => {
  const info = load("dist-" + v, "current.json").roles[role];
  const pack = readFileSync(path("dist-" + v, role + "-" + info.version + ".wpack"));
  assert.equal(sha(pack), info.sha256);
  return pack;
};
const start = read(source),
  finish = read(target),
  active = inspect(start),
  end = inspect(finish);
const db = load("raw-" + target, "schedule.json");
const { additional: order } = db;
const opt = load("bundle-" + target + ".json").quality;
const where = path("updates", target);
mkdirSync(where, { recursive: true });
const owner = new Map();
for (const key of order) {
  const { mesh } = db.segments[key];
  for (const suffix of [key + ".pose.bin", key + ".ink.bin", "mesh" + mesh + ".bin"]) owner.set("/m30/" + suffix, key);
}
let immutable = 0;
for (const obj of active.objects) {
  if (obj.urls.includes("/m30/schedule.json")) continue;
  assert(end.fields.has(obj.wireHash));
  immutable += obj.encoded;
}
function subset(keys) {
  const next = structuredClone(db);
  const visible = (url) => !owner.has(url) || keys.has(owner.get(url));
  const include = order.filter((v) => keys.has(v));
  for (const t of order)
    if (!keys.has(t)) {
      delete next.segments[t];
      delete next.clips[t];
    }
  if (include.length) next.additional = include;
  else delete next.additional;
  const plain = Buffer.from(JSON.stringify(next));
  const schedule = br(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: opt } });
  const objects = [],
    data = [];
  for (const item of end.objects) {
    const urls = item.urls.filter(visible);
    if (!urls.length) continue;
    const x = { ...item, urls };
    let bytes = end.fields.get(item.wireHash);
    if (urls.includes("/m30/schedule.json")) {
      bytes = schedule;
      Object.assign(x, { size: plain.length, hash: sha(plain), encoded: bytes.length, wireHash: sha(bytes) });
    }
    objects.push(x);
    data.push(bytes);
  }
  const index = Buffer.from(JSON.stringify({ role, format: 2, objects }));
  const footer = Buffer.alloc(12);
  footer.write("WAIFU870");
  footer.writeUInt32LE(index.length, 8);
  const out = Buffer.concat([...data, index, footer]);
  const version = sha(index);
  const info = {
    version,
    sha256: sha(out),
    bytes: out.length,
    objects: objects.length,
    urls: objects.reduce((n, v) => n + v.urls.length, 0),
  };
  const folder = join(where, include.join("+") || "start");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, role + "-" + version + ".wpack"), out);
  writeFileSync(join(folder, "current.json"), JSON.stringify({ format: 2, roles: { [role]: info } }, null, 2));
  const probe = openPacks(folder, [role]);
  assert.equal(Object.keys(probe.index[role].files).length, info.urls);
  return out;
}
const totals = [],
  singles = {};
for (const selection of [order, [...order].reverse()]) {
  const keys = new Set();
  const history = [];
  let previous = start;
  for (const t of selection) {
    keys.add(t);
    const bytes = subset(keys);
    const patchData = patch(previous, bytes);
    assert(reconstruct(previous, patchData, sha(bytes)).equals(bytes));
    const payload = patchData.length - inspect(bytes).footer.length;
    const size = bytes.length - previous.length;
    const time = db.segments[t].frames / 24;
    history.push({
      t,
      seconds: time,
      total: bytes.length,
      net: size,
      netPerSecond: size / time,
      update: patchData.length,
      payload,
    });
    previous = bytes;
  }
  assert(previous.equals(finish));
  totals.push(history);
}
for (const t of order) {
  const next = subset(new Set([t]));
  singles[t] = { net: next.length - start.length, update: patch(start, next).length };
}
const full = patch(start, finish);
writeFileSync(join(where, "additional.wpdelta"), full);
assert(reconstruct(start, full, sha(finish)).equals(finish));
const bad = Buffer.from(full);
bad[0] ^= 1;
assert.throws(() => reconstruct(start, bad, sha(finish)));
const report = {
  base: start.length,
  after: finish.length,
  original: sha(start),
  result: sha(finish),
  immutable,
  delta: full.length,
  net: finish.length - start.length,
  seconds: order.reduce((n, k) => n + db.segments[k].frames, 0) / 24,
  singles,
  totals,
};
writeFileSync(path("growth-" + target + ".json"), JSON.stringify(report, null, 2));
console.log(report.net, report.delta, report.immutable, report.seconds);
console.table(totals[0]);
