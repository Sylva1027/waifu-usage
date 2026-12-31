// Probe the production vertex shader with original mesh indices retained. No surrogate skin solver.
import { make, now } from "./tools.mjs";
async function verify({ E, rig }, entry) {
  const g = E.g,
    { take, indices, times } = entry;
  const n = indices.length;
  const X = { xyz: new Int16Array(n * 4), w: new Uint16Array(n * 2) };
  const at = await rig.probe(take, indices, X);
  const vao = g.createVertexArray();
  g.bindVertexArray(vao);
  const buffers = [];
  function input(id, data, type, size, normalized = false) {
    const b = g.createBuffer();
    buffers.push(b);
    g.bindBuffer(g.ARRAY_BUFFER, b);
    g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
    if (normalized) g.vertexAttribPointer(id, size, type, true, 0, 0);
    else g.vertexAttribIPointer(id, size, type, 0, 0);
    g.enableVertexAttribArray(id);
  }
  input(0, X.xyz, g.SHORT, 4);
  input(1, X.w, g.UNSIGNED_SHORT, 2, true);
  input(4, new Int32Array(indices), g.INT, 1);
  const fb = g.createTransformFeedback();
  g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, fb);
  const output = g.createBuffer(),
    target = g.TRANSFORM_FEEDBACK_BUFFER;
  g.bindBuffer(target, output);
  const length = n * 3 * times.length;
  if (length * 4 > 23000000) throw Error("Output too large");
  g.bufferData(target, 4 * length, g.STREAM_READ);
  const result = new Float32Array(length + 10 * times.length);
  g.bindBufferBase(target, 0, output);
  g.enable(g.RASTERIZER_DISCARD);
  let camoff = length;
  for (let i = 0; i < times.length; i++) {
    const t = times[i],
      cam = at(Math.floor(t / 5), (t % 5) / 5);
    if (!i) g.beginTransformFeedback(g.POINTS);
    g.drawArrays(g.POINTS, 0, n);
    for (const v of [cam.R, cam.U, cam.center]) {
      result.set(v, camoff);
      camoff += 3;
    }
    result[camoff++] = cam.span;
  }
  g.endTransformFeedback();
  g.disable(g.RASTERIZER_DISCARD);
  g.getBufferSubData(target, 0, result, 0, length);
  g.bindBufferBase(target, 0, null);
  g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null);
  g.deleteTransformFeedback(fb);
  g.deleteBuffer(output);
  g.bindVertexArray(null);
  g.deleteVertexArray(vao);
  buffers.forEach((b) => {
    g.deleteBuffer(b);
  });
  const error = g.getError();
  if (error || g.isContextLost()) throw Error(take + " WebGL probe " + error);
  if (!result[0] || !result[length - 1]) throw Error(take + " No probe data");
  return result;
}
export async function test({ q, log, post, run }) {
  const plan = await (await fetch(q.has("extra") ? "/other/witness-extra.json" : "/other/witness.json")).json();
  const summary = {},
    start = now();
  for (const mode of (q.get("modes") || "hi,linear,eco").split(",")) {
    const [use, flag] = mode.split("_");
    const s = await make({
      size: 32,
      use: use === "linear" ? "hi" : use,
      capture: "sample",
      linear: use === "linear" || flag === "linear",
    });
    const rows = [];
    for (const entry of plan) {
      const t = entry.take;
      if (q.has("tags") && !q.get("tags").split(",").includes(t)) continue;
      const time = now();
      let size = 0;
      for (let k = 0; k < entry.times.length; k += 512) {
        const results = await verify(s, { ...entry, times: entry.times.slice(k, k + 512) });
        await post(results, run + "-" + mode + "-" + t.toLowerCase() + "-" + k, true);
        size += results.byteLength;
      }
      rows.push([t, size, now() - time]);
      log(mode, t, rows.length, plan.length, Math.round(now() - start));
    }
    summary[mode] = { count: rows.length, elapsed: now() - start, bytes: rows.reduce((a, b) => a + b[1], 0) };
    s.rig.dispose();
    s.E.free();
  }
  return { summary };
}
