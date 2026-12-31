// End-to-end round trip, including regenerated topology and random access.
// Performance numbers are CPU-side in Node, separate from the WebGL tests.
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { build } from "esbuild";
import { accept, design } from "./web/kit/spec.mjs";
import { model } from "./web/kit/props.mjs";
import { performanceTrack } from "./web/kit/movement.mjs";
import { Form } from "./web/kit/mesh.mjs";
import { norm, sub } from "./web/kit/space.mjs";
const out = process.env.MOTION_OUT;
const read = (n) => JSON.parse(readFileSync(join(out, "other", n + ".json")));
const spec = accept(read("author")),
  origin = read("author-check");
if (origin.same) assert.deepEqual(spec, design);
const now = () => performance.now();
const m = new Form(),
  total = spec.duration * spec.Hz;
const hash = (v) => createHash("sha256").update(v).digest("hex");
const trial = +process.argv[2] || 61;
const bytes = (s) => ({ plain: s.length, gzip9: gzipSync(s, { level: 9 }).length, br: brotliCompressSync(s).length });
const size = (a) => bytes(Buffer.from(JSON.stringify(a)));
const minified = await build({
  stdin: {
    resolveDir: import.meta.dirname,
    contents: `
export {accept} from './web/kit/spec.mjs'
export {studio} from './web/kit/render.mjs'
export {performanceTrack} from './web/kit/movement.mjs'
`,
  },
  bundle: true,
  minify: true,
  write: false,
  format: "esm",
  target: "es2022",
  platform: "browser",
});
const report = {
  origin,
  bytes: size(spec),
  motionOnly: size(spec.motion),
  code: bytes(minified.outputFiles[0].contents),
  parts: {},
  total,
  trial,
};
const get = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(arr.length * f))];
const summary = (a) => {
  a.sort((a, b) => a - b);
  return { p50: get(a, 0.5), p95: get(a, 0.95), p99: get(a, 0.99), max: a.at(-1) };
};
for (const p of spec.props) {
  const start = now(),
    player = performanceTrack(p, spec);
  const cold = now() - start,
    cpu = [],
    seq = [];
  let worst = 0,
    delta = 0,
    base,
    tri,
    first,
    peak = 0,
    upload = 0,
    dense = 0,
    worstAngle = 0;
  for (let k = 0; k <= total; k++) {
    const before = now();
    const sample = player.display(k),
      data = model(m, sample);
    cpu.push(now() - before);
    const { guide } = sample,
      { vertices, triangles, v, i } = data;
    if (!k) {
      tri = hash(i);
      base = { vertices, triangles };
      first = v.slice();
      assert.ok(i.every((n) => n < vertices));
    }
    assert.equal(hash(i), tri);
    assert.ok(v.every(Number.isFinite));
    for (let j = 0; j < v.length; j += 10) {
      const r = Math.hypot(v[j], v[j + 1], v[j + 2]);
      peak = Math.max(peak, r);
      if (k === total)
        delta = Math.max(delta, Math.hypot(v[j] - first[j], v[j + 1] - first[j + 1], v[j + 2] - first[j + 2]));
    }
    if (k < total) {
      seq.push(hash(v));
      upload += v.byteLength + (k ? 0 : i.byteLength);
      dense += vertices * 3 * 4;
    }
    for (let j = 1; j < p.rail.length; j++) {
      const r = norm(sub(guide[j], guide[j - 1]));
      worst = Math.max(worst, Math.abs(r / player.length[j] - 1));
    }
  }
  const times = [];
  let replay = 0,
    ok = 0;
  for (let j = 0; j < trial; j++) {
    const f = (j * 79 + 37) % total;
    const before = now();
    const pose = player.display(f);
    times.push(now() - before);
    const { v } = model(m, pose);
    assert.equal(hash(v), seq[f], p.id + " seek " + f);
    replay = Math.max(replay, pose.replay);
    ok++;
  }
  // Editing just one endpoint in authoring should affect the shape.
  const edit = structuredClone(p);
  edit.rail.at(-1)[0] += 0.032;
  const edited = hash(model(m, performanceTrack(edit, spec).display(0)).v) !== seq[0];
  const hand = hash(model(m, player.display(0, 0.08)).v) !== seq[0];
  assert.ok(edited && hand && worst < 1e-8 && delta < 0.00001 && replay < spec.steps / 2);
  report.parts[p.id] = {
    ...base,
    surfaceHash: hash(seq.join("")),
    encoded: size(p),
    knots: p.rail.length,
    changes: new Set(seq).size,
    checkpointFloatBytes: player.bytes(),
    sweptRadius: peak,
    half: p.scale,
    segmentError: worst,
    loopMax: delta,
    verifiedSeeks: ok,
    maxReplay: replay,
    edited,
    hand,
    preRollMs: cold,
    cpuMs: summary(cpu),
    seekAdvanceMs: summary(times),
    upload,
    dense,
  };
  const a = report.parts[p.id];
  console.log(
    p.id,
    base.vertices,
    "loop",
    +delta.toPrecision(4),
    "radius",
    peak.toFixed(4),
    "cpu95",
    a.cpuMs.p95.toFixed(3),
    "seeks",
    ok,
    "replay",
    replay,
  );
}
console.log(report.bytes, report.motionOnly, report.code);
writeFileSync(join(out, "kit-results.json"), JSON.stringify(report, null, 2));
