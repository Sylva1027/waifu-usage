// Accounting for actual exported controls. A high raw vertex count indicates
// runtime cost, never unearned credit for a file we didn't actually ship.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { accept } from "./web/kit/spec.mjs";
const out = process.env.MOTION_OUT;
const get = (base, name) => JSON.parse(readFileSync(join(base, name + ".json"), "utf8"));
const spec = accept(get(out, "other/author"));
const result = get(out, "kit-results");
const baseline = process.argv[2] ? get(process.argv[2], "kit-results") : null;
function length(x) {
  const b = Buffer.from(JSON.stringify(x)),
    compressed = brotliCompressSync(b);
  assert.deepEqual(brotliDecompressSync(compressed), b);
  return compressed.byteLength;
}
const makeRow = (p) => {
  const k = result.parts[p.id];
  assert.equal(k.knots, p.rail.length);
  assert.equal(k.encoded.br, length(p));
  assert.equal(k.dense, k.vertices * 12 * spec.duration * spec.Hz);
  assert.equal(k.changes, spec.duration * spec.Hz);
  const base = baseline?.parts[p.id];
  const without = { ...spec, props: spec.props.filter((v) => v !== p) };
  return {
    id: p.id,
    title: p.title,
    points: k.knots,
    bytes: k.encoded.br,
    marginal: length(spec) - length(without),
    vertices: k.vertices,
    positionsIfBaked: k.dense,
    submitted: k.upload,
    seekBytes: k.checkpointFloatBytes,
    hashes: k.changes,
    maxReplay: k.maxReplay,
    ...(base ? { changed: k.surfaceHash !== base.surfaceHash, extra: k.encoded.br - base.encoded.br } : {}),
  };
};
const rows = spec.props.map(makeRow);
const sum = (key) => rows.reduce((a, k) => a + k[key], 0);
const budget = {
  duration: spec.duration,
  hz: spec.Hz,
  steps: spec.steps,
  points: sum("points"),
  channels: spec.channels.length,
  keys: spec.motion.flat().length,
  complete: length(spec),
  independent: sum("bytes"),
  controls: length(spec.motion),
  solver: result.code,
  seekBytes: sum("seekBytes"),
  vertices: sum("vertices"),
  positionsIfBaked: sum("positionsIfBaked"),
  submitted: sum("submitted"),
  rows,
};
assert.equal(budget.complete, result.bytes.br);
assert.equal(budget.controls, result.motionOnly.br);
assert.equal(budget.keys, result.origin.keyframes);
assert.equal(budget.points, result.origin.points);
const contacts = get(out, "kit-contact").summary;
for (const key of ["after", "min", "max"]) {
  assert.equal(contacts[key].frames, spec.duration * spec.Hz);
  assert.equal(contacts[key].intersect, 0);
}
assert.ok(get(out, "original/binding").checks.every((k) => k.slip < 1e-5));
const md = [
  "# 部件制作成本表",
  "",
  "本轮导出了 " +
    budget.points +
    " 个引导点，" +
    budget.channels +
    " 个通道，" +
    budget.keys +
    " 个关键帧。表演长度为 " +
    budget.duration +
    " 秒，展示频率 " +
    budget.hz +
    " Hz。",
  "",
  "所有规格共用一份表演。参数合并后 " +
    budget.complete +
    " B，其中表演独立压缩为 " +
    budget.controls +
    " B。另计生成和渲染模块，精简后 " +
    result.code.plain +
    " B，Brotli 后 " +
    result.code.br +
    " B。模块不含试演页面。",
  "",
  "|部件|引导点|参数 B|移除节省 B|顶点|检查点 B|独特帧数|较母版表面|",
  "|---|---:|---:|---:|---:|---:|---:|---|",
  ...rows.map((k) =>
    [
      "",
      k.title,
      k.points,
      k.bytes,
      k.marginal,
      k.vertices,
      k.seekBytes,
      k.hashes,
      k.changed === undefined ? "基准" : k.changed ? "改变" : "一致",
      "",
    ].join("|"),
  ),
  "",
  "参数 B 使用各部件独立压缩。移除节省 B 是去掉一项后重新压缩的实际差，受其余项目的共享字典影响，不能直接求和。表面比较使用全部姿势的顶点字节。检查点为运行时的浮点数，不含 JS 对象。",
  "",
  "六件分开播放一次共产生 " +
    budget.submitted +
    " B 顶点和索引提交。若逐帧烘焙全部位置，未压缩 Float32 需 " +
    budget.positionsIfBaked +
    " B。此值只描述顶点规模，不参与成品压缩率。",
  "",
  "修改后仍要检查轮廓、遮挡、表情节奏和道具碰撞。裙带横穿与书页握点已在此版数据上检查。",
  "",
];
writeFileSync(join(out, "author-budget.json"), JSON.stringify(budget, null, 2) + "\n");
writeFileSync(join(out, "author-budget.md"), md.join("\n"));
console.log(join(out, "author-budget.md"));
