// Evaluate the actual face packet with production code. Compare projected
// vertices against Blender's independently tessellated curves, before depth
// testing. Incompatible tessellations are reported, never silently dropped.
import { join } from "node:path";
import { readFileSync as read, writeFileSync } from "node:fs";
import { unpack, expandBank } from "./web/packet.mjs";
import { prepareFace } from "./web/geometry.mjs";
import { restoreRig, sample } from "./web/motion.mjs";
import assert from "node:assert/strict";
const [name = "wax", ...take] = process.argv.slice(2);
const out = process.env.MOTION_OUT,
  root = join(out, "raw-" + name),
  references = join(out, "ink-capture");
const asset = (file) => unpack(read(join(root, file + ".bin")));
const info = JSON.parse(read(join(root, "schedule.json")));
const { arrays, meta: rig } = asset("rig");
restoreRig(rig, arrays);
const head = 8 * rig.bones.indexOf("Head");
assert(head >= 0);
const {
  meta: { rank },
  arrays: { bankC, bankO },
} = asset("tail");
const bank = { bankC, bankO, width: rank * 3 };
const strokes = asset("face");
const layout = JSON.parse(read(join(out, "lines-9", "quality.json")));
const generated = !!strokes.meta.pencil;
if (!generated) assert.equal(layout.length, strokes.meta.bank.length);
const face = prepareFace(strokes, asset("materials").meta.pigments.constants);
const list = take.length ? take : [...new Set(Object.values(info.segments).map((v) => v.take))];
const stats = {},
  skipped = [],
  peaks = [],
  partial = [];
const predicted = new Float64Array(4096 * 2);
const cases = {};
function create() {
  return { n: 0, sum: 0, max: 0, exceed: [0, 0, 0, 0, 0, 0] };
}
const levels = [0.05, 0.1, 0.25, 0.5, 1, 2];
function accumulate(group, s) {
  stats[group] ??= create();
  const g = stats[group];
  g.n += s.n;
  g.sum += s.sum;
  g.max = Math.max(g.max, s.max);
  for (let i = 0; i < g.exceed.length; i++) g.exceed[i] += s.exceed[i];
}
function error(vertices, offset, n, truth, source, h, screen, samples, caps) {
  const [a, b, c, d, l, m, k, scale] = h;
  const p = 800 / screen.span;
  const [i, j, o] = screen.center,
    R = screen.R,
    U = screen.U;
  const s = create();
  for (let t = offset; t < offset + n; t++) {
    const x = vertices[6 * t] * scale,
      y = vertices[6 * t + 1] * scale,
      z = vertices[6 * t + 2] * scale;
    const q = b * z - c * y + d * x,
      r = c * x - a * z + d * y,
      v = a * y - b * x + d * z;
    const wx = l + x + 2 * (b * v - c * r) - i,
      wy = m + y + 2 * (c * q - a * v) - j,
      wz = k + z + 2 * (a * r - b * q) - o;
    predicted[2 * (t - offset)] = (wx * R[0] + wy * R[1] + wz * R[2]) * p;
    predicted[2 * (t - offset) + 1] = (wx * U[0] + wy * U[1] + wz * U[2]) * p;
  }
  for (let j = 0; j < 2 * samples; j += 2) {
    const x = truth[source + j],
      y = truth[source + j + 1];
    // Include the original duplicate cap vertices in both populations.
    const w = caps / 2;
    const h = j / 2 < caps ? (j / 2 < w ? n - w + j / 2 : j / 2 - w) : j / 2 - caps;
    const dx = predicted[2 * h] - x;
    const dy = predicted[2 * h + 1] - y;
    let d2 = dx * dx + dy * dy;
    if (samples - caps !== n) {
      d2 = Infinity;
      for (let k = 0; k < 2 * n; k += 2) {
        const ax = predicted[k] - x,
          ay = predicted[k + 1] - y;
        d2 = Math.min(d2, ax * ax + ay * ay);
      }
    }
    s.sum += d2;
    s.n++;
    if (d2 > s.max) s.max = d2;
    if (d2 > 0.0025) for (let a = 0; a < levels.length && d2 > levels[a] ** 2; a++) s.exceed[a]++;
  }
  assert(Number.isFinite(s.sum));
  return s;
}
let compared = 0;
for (const t of list) {
  const data = read(join(references, t + ".bin"));
  const truth = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const { names, rows } = JSON.parse(read(join(references, t + ".json")));
  const pose = expandBank(asset(t + ".pose"), bank);
  const ink = {};
  const fetch = (x) => (ink[x] ??= asset(x + ".ink"));
  let source = 0;
  for (const [q, tag, i, next, j, cl, chunks] of rows) {
    const a = { tag, index: i, closed: cl, number: Math.floor(q / 5) },
      b = { tag: next, index: j, number: Math.ceil(q / 5), closed: cl },
      u = (q % 5) / 5;
    const current = fetch(tag),
      target = fetch(next);
    const motion = sample(rig, pose, a, b, u);
    const observed = [];
    const { count, pos, closed } = face.apply(current, target, { a, b, u }, motion, (label, start, n, width) =>
      observed.push([n, label, observed.length, start, width]),
    );
    const { camera, bones } = motion;
    const h = bones.subarray(head, head + 8);
    const lane = closed ? 1 : 0,
      groups = current.meta.frames?.[lane][0];
    let write = 0;
    const active = generated
      ? observed
      : groups
          .filter((v, k) => current.arrays["i" + lane][i * groups.length + k])
          .map(([id]) => {
            const [order, label, n] = layout[id].key;
            assert.equal(strokes.meta.bank[id][0], n);
            const out = [n, label, order, write];
            write += n;
            return out;
          })
          .sort((v, w) => v[2] - w[2]);
    const mismatch =
      active.length !== chunks.length || active.some(([n, label, order], k) => order !== k || chunks[k][1] !== label);
    if (cl !== closed || mismatch) {
      skipped.push([t, q, cl, chunks.map(([id, label, n]) => [names[id], label, n]), active.map((a) => a.slice(0, 2))]);
      for (const z of chunks) source += 2 * z[2];
      continue;
    }
    compared++;
    let offset = 0;
    const row = create();
    let index = 0;
    for (const [id, label, n] of chunks) {
      const [nActual, , , where, width] = active[index++];
      // Blender duplicates two cap rings. Reuse the surface positions at the ends.
      // On a collapsed taper it may instead omit one or more rings. Match
      // every reference vertex of that curve to its nearest generated point.
      const caps = generated && n === nActual + 2 * width ? 2 * width : 0;
      const r = error(pos, where, nActual, truth, source, h, camera, n, caps);
      const mode = n - caps === nActual ? "corresponding" : "nearest";
      cases[mode] = (cases[mode] || 0) + 1;
      if (mode === "nearest") accumulate("remesh", r);
      offset += nActual;
      source += 2 * n;
      row.sum += r.sum;
      row.n += r.n;
      if (row.max < r.max) {
        row.max = r.max;
        row.name = names[id];
      }
      accumulate(cl ? "closed" : "open", r);
      accumulate("ink/" + label, r);
    }
    assert(offset === count);
    peaks.push({
      take: t,
      time: q / 5,
      closed,
      peak: Math.sqrt(row.max),
      rms: Math.sqrt(row.sum / row.n),
      name: row.name,
    });
  }
  assert(source === truth.length);
}
for (const v of Object.values(stats)) {
  v.rms = Math.sqrt(v.sum / v.n);
  v.max = Math.sqrt(v.max);
  delete v.sum;
}
peaks.sort((a, b) => b.peak - a.peak);
const total = {
  name,
  takes: list.length,
  compared,
  skipped: skipped.length,
  cases,
  levels,
  stats,
  peaks: peaks.slice(0, 100),
};
const label = "ink-" + name + (take.length ? "-subset" : "");
writeFileSync(join(out, label + ".json"), JSON.stringify(total));
writeFileSync(join(out, label + "-changes.json"), JSON.stringify(skipped));
console.log(total.takes, total.compared, total.skipped, stats.open, stats.closed, peaks.slice(0, 3));
