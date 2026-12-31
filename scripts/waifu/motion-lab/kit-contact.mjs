// Test independent emitted triangle soups, after interpolation/twist/width.
// Proper transverse intersections only. Adjacent coplanar contact is not counted.
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accept } from "./web/kit/spec.mjs";
import { chain, pose, performanceTrack } from "./web/kit/movement.mjs";
import { model } from "./web/kit/props.mjs";
import { Form } from "./web/kit/mesh.mjs";
import { dot, sub, cross, norm } from "./web/kit/space.mjs";
const design = accept(JSON.parse(readFileSync(join(process.env.MOTION_OUT, "other/author.json"), "utf8")));
const m = new Form(),
  p = design.props.find((v) => v.id === "skirt");
function box(v) {
  const l = [1e9, 1e9, 1e9],
    h = [-1e9, -1e9, -1e9];
  for (const q of v)
    for (let i = 0; i < 3; i++) {
      l[i] = Math.min(l[i], q[i]);
      h[i] = Math.max(h[i], q[i]);
    }
  return { l, h, v };
}
function overlap(a, b) {
  for (let k = 0; k < 3; k++) if (a.l[k] > b.h[k] || a.h[k] < b.l[k]) return false;
  return true;
}
function hit([a, b, c], s, t) {
  const e = sub(b, a),
    f = sub(c, a),
    d = sub(t, s),
    p = cross(d, f);
  const scale = dot(e, p);
  if (Math.abs(scale) < 1e-13) return false;
  const r = sub(s, a),
    u = dot(r, p) / scale;
  if (u < 0 || u > 1) return false;
  const q = cross(r, e),
    v = dot(d, q) / scale;
  if (v < 0 || u + v > 1) return false;
  const w = dot(f, q) / scale;
  return w > 1e-6 && w < 1 - 1e-6;
}
function any(a, b) {
  for (let k = 0; k < 3; k++) {
    const l = (k + 1) % 3;
    if (hit(a, b[k], b[l]) || hit(b, a[k], a[l])) return true;
  }
  return false;
}
function count(q) {
  const { v, i } = model(m, q);
  function slice([lo, hi]) {
    const points = [];
    for (let k = lo; k < hi; k++) {
      const j = i[k] * 10;
      points.push([v[j], v[j + 1], v[j + 2]]);
    }
    return box(points);
  }
  function triangles(o) {
    const out = [];
    for (let k = 0; k < o.v.length; k += 3) out.push(box(o.v.slice(k, k + 3)));
    return out;
  }
  const cloth = m.panels.map(slice);
  const ribbon = slice(m.ribbonSpan);
  const silk = triangles(ribbon);
  let intersections = 0;
  for (const a of cloth) {
    if (!overlap(a, ribbon)) continue;
    const faces = triangles(a),
      subset = silk.filter((t) => overlap(t, a));
    for (const t of faces) {
      if (!overlap(t, ribbon)) continue;
      for (const s of subset) if (overlap(t, s) && any(t.v, s.v)) intersections++;
    }
  }
  return intersections;
}
const loose = { ...p, mount: [0.215, -0.11, 0.322] };
const raw = chain(design, loose);
const player = performanceTrack(p, design);
function tick(k) {
  raw.tick(pose(design, loose, k / design.steps));
}
const total = design.duration * design.Hz;
for (let k = 1; k <= total * 4; k++) tick(k);
const kinds = { before: [], after: [], min: [], max: [] };
let lengthError = 0;
for (let k = 0; k < total; k++) {
  if (k) for (let j = k * 4 - 3; j <= k * 4; j++) tick(j);
  const v = pose(design, loose, k / design.Hz);
  kinds.before.push(count({ ...v, guide: raw.save()[0] }));
  for (const [label, u] of [
    ["after", null],
    ["min", 0],
    ["max", 1],
  ]) {
    const s = player.display(k, u);
    kinds[label].push(count(s));
    for (let i = 1; i < s.guide.length; i++) {
      lengthError = Math.max(lengthError, Math.abs(norm(sub(s.guide[i], s.guide[i - 1])) - player.length[i]));
    }
  }
}
const summary = { lengthError };
for (const [k, v] of Object.entries(kinds)) {
  summary[k] = {
    frames: v.length,
    intersect: v.filter(Boolean).length,
    peak: Math.max(...v),
    total: v.reduce((a, b) => a + b),
  };
}
console.log(summary);
writeFileSync(join(process.env.MOTION_OUT, "kit-contact.json"), JSON.stringify({ summary, kinds }));
assert.ok(![...kinds.after, ...kinds.min, ...kinds.max].some(Boolean) && lengthError < 1e-7);
