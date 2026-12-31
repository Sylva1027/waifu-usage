// Read-only census. Set WAIFU_T1 to the existing waifu-t1 folder.
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const root = resolve(process.env.WAIFU_T1);
const read = (path) => JSON.parse(readFileSync(join(root, path + ".json")));
const files = {};
for (const [key, dir] of Object.entries({
  p9: "../waifu-p9/packs/dist",
  gemini: "study18/dist-fast",
  glm: "study17/dist/home",
})) {
  for (const [role, m] of Object.entries(read(dir + "/current").roles)) {
    const file = join(root, dir, role + "-" + m.version + ".wpack");
    const h = createHash("sha256");
    for await (const chunk of createReadStream(file)) h.update(chunk);
    assert.equal(statSync(file).size, m.bytes);
    assert.equal(h.digest("hex"), m.sha256);
    files[key + "-" + role] = m;
  }
}
const life = [];
for (const role of ["gemini", "glm"])
  for (const theme of ["light", "dark"]) {
    const k = role === "glm" ? "final" : "stable";
    const d = read("study18/checks/perf-" + k + "-" + role + "-" + theme + "-realtime");
    life.push({
      role,
      theme,
      frames: d.frames,
      seconds: d.elapsed / 1000,
      hz: (1000 * (d.frames - 1)) / d.elapsed,
      ...d.stats,
      over100: d.over100,
      poseErrors: d.poseErrors,
      traffic: d.after.traffic,
      maxGPU: Math.max(...d.times.map((t) => t.rt?.peakGpu ?? 0)),
      requests: d.after.requestCount,
    });
  }
const plan = read("gem18/plan"),
  clips = read("gem18/clips");
const byObject = new Map(),
  segments = [];
let v = 0,
  rigid = 0,
  total = 0,
  controls = 0,
  nframes = 0;
for (const [id, info] of Object.entries(plan)) {
  const rows = read("gem18/work/" + id + "-stats");
  const cost = read("gem18/costs/" + id);
  let byteCount = 0;
  for (const { name, n, rank } of rows) {
    const b = n * rank * 8;
    byteCount += b;
    v += n * info.frames;
    if (!rank) rigid += n * info.frames;
    byObject.set(name, (byObject.get(name) || 0) + b);
  }
  assert.equal(byteCount, statSync(join(root, "gem18/work/" + id + ".modes")).size);
  nframes += info.frames;
  controls += cost.track;
  total += byteCount;
  segments.push({
    id,
    frames: info.frames,
    bytes: cost.bytes,
    bytesPerSample: Math.round(cost.bytes / info.frames),
    modes: byteCount,
    track: cost.track,
  });
}
const parts = [...byObject]
  .sort((a, b) => b[1] - a[1])
  .map(([name, bytes]) => ({ name, bytes, fraction: bytes / total }));
const qa = ["gem18-axis", "glm18-confirm"].map((k) => {
  const s = read("study18/checks/qa-" + k).scenes.map((e) => e.small);
  return {
    k,
    samples: s.length,
    min: Math.min(...s.map((q) => q.iou)),
    mean: s.reduce((a, q) => a + q.iou, 0) / s.length,
  };
});
const result = {
  files,
  life,
  qa,
  summary: { nframes, indexes: Object.values(clips).flat().length, v, rigidFraction: rigid / v, total, controls },
  parts,
  segments: segments.sort((a, b) => b.bytesPerSample - a.bytesPerSample),
};
console.log(JSON.stringify(result, null, 2));
