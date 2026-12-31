import { unpack, library } from "./packet.mjs";
import { layout, prepareFace, updateGeometry } from "./geometry.mjs";
import { expandMaterials, restoreRig, triangleMap, loadClip, sample, pair, bridge, patcher } from "./motion.mjs";
import { program, vertex, faceVertex, fragment } from "./shader.mjs";
import { fiberData } from "./fiber.mjs";
import { lapData } from "./lap.mjs";
import { knee } from "./knee.mjs";

export async function openRig(g, read, { signal, capture = false, linear = false, limit, exact = false, note } = {}) {
  const packet = async (name) => {
    const raw = await read(name, signal);
    note?.("read " + name);
    const value = unpack(raw);
    note?.("parsed " + name);
    return value;
  };
  const [schedule, b, material, bank, ink, tail] = await Promise.all([
    read("schedule.json", signal).then((raw) => JSON.parse(new TextDecoder().decode(raw))),
    ...["rig", "materials", "shapes", "face", "tail"].map((k) => packet(k + ".bin")),
  ]);
  const { meta: rig, arrays: src } = b;
  restoreRig(rig, src);
  const { rank } = tail.meta;
  const { bankO, bankC } = tail.arrays;
  const store = library(read, signal, limit, bankC ? { bankO, bankC, width: 3 * rank } : null);
  const shared = expandMaterials(material);
  const paint = shared.paint;
  const face = prepareFace(ink, paint.constants);
  note?.("layout");
  const resources = [];
  function own(kind, handle = g["create" + kind]()) {
    resources.push(() => g["delete" + kind](handle));
    return handle;
  }
  const fs = fragment(paint);
  const vs = vertex(rig, rank, tail.meta.vmax, exact);
  const v =
    capture === "sample"
      ? vs
          .replace("out vec3 world;", "layout(location=4) in int original;out vec3 world;")
          .replaceAll("gl_VertexID", "original")
      : vs;
  const mesh = program(g, v, fs, capture),
    line = program(g, faceVertex, fs);
  note?.("linked");
  resources.push(
    () => g.deleteProgram(mesh.p),
    () => g.deleteProgram(line.p),
  );
  const arr = g.ARRAY_BUFFER,
    el = g.ELEMENT_ARRAY_BUFFER,
    tex = g.TEXTURE_2D;
  function buf(target, bytes, usage = g.STATIC_DRAW) {
    const b = own("Buffer");
    g.bindBuffer(target, b);
    g.bufferData(target, bytes, usage);
    return b;
  }
  function attr(i, n, t, stride, offset, normalize = false) {
    g.enableVertexAttribArray(i);
    g.vertexAttribPointer(i, n, t, normalize, stride, offset);
  }
  function image(unit, format, width, height, data, kind = g.FLOAT, channel = g.RGBA) {
    const ptr = own("Texture");
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(tex, ptr);
    g.texParameteri(tex, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(tex, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.texParameteri(tex, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(tex, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.texStorage2D(tex, 1, format, width, height);
    if (data) g.texSubImage2D(tex, 0, 0, 0, width, height, channel, kind, data);
    return (pixels, count = height, y = 0) => {
      g.activeTexture(g.TEXTURE0 + unit);
      g.bindTexture(tex, ptr);
      if (pixels) g.texSubImage2D(tex, 0, 0, y, width, count, channel, kind, pixels);
    };
  }
  const main = own("VertexArray");
  g.bindVertexArray(main);
  let interleave = new Int16Array(rig.n * 4);
  for (let k = 0; k < rig.objects.length; k++) {
    const [start, n] = rig.objects[k];
    for (let j = start; j < start + n; j++) {
      interleave[4 * j] = src.p[3 * j];
      interleave[4 * j + 1] = src.p[3 * j + 1];
      interleave[4 * j + 2] = src.p[3 * j + 2];
      interleave[4 * j + 3] = k;
    }
  }
  buf(arr, interleave);
  g.enableVertexAttribArray(0);
  g.vertexAttribIPointer(0, 4, g.SHORT, 8, 0);
  buf(arr, src.w);
  attr(1, 2, g.UNSIGNED_SHORT, 4, 0, true);
  interleave = null;
  const tint = new Uint16Array(6 * rig.n);
  tint.set(shared.color);
  const extra = material.meta.extra || [0, 0, 0, 0, 60494, 0];
  for (let i = shared.color.length; i < tint.length; i += 6) tint.set(extra, i);
  buf(arr, tint);
  attr(2, 3, g.UNSIGNED_SHORT, 12, 0, true);
  attr(3, 3, g.UNSIGNED_SHORT, 12, 6, true);
  // Extra mouth pieces use a constant material in the source. Verify this when packing.
  const index = buf(el, shared.sparse ? shared.indices : 0, g.DYNAMIC_DRAW);
  const patch = shared.sparse ? patcher(shared.indices) : null;
  let indexBytes = shared.sparse ? shared.indices.byteLength : 0;
  const curves = own("VertexArray");
  g.bindVertexArray(curves);
  const lp = buf(arr, 16384 * 24, g.DYNAMIC_DRAW);
  attr(0, 3, g.FLOAT, 24, 0);
  attr(2, 3, g.FLOAT, 24, 12);
  const li = buf(el, 98304 * 2, g.DYNAMIC_DRAW);
  g.bindVertexArray(null);
  const table = image(2, g.RGBA32F, 2048, Math.ceil((3 * rig.objects.length) / 2048));
  note?.("static");
  const movement = image(3, g.RGBA32F, 2048, 80);
  const fiber = tail.meta.stations ? fiberData(tail) : null;
  const wTexture = fiber ? image(4, g.RGBA32F, 2048, fiber.position.length / 8192) : image(4, g.RGBA32F, rank / 4, 3);
  const quantized = fiber?.short || new Int16Array(Math.ceil(tail.arrays.q.length / 8192) * 8192);
  if (!fiber) {
    const size = tail.arrays.q.length / rank;
    for (let k = 0; k < rank; k++) for (let j = 0; j < size; j++) quantized[j * rank + k] = tail.arrays.q[k * size + j];
  }
  const blade = image(
    5,
    g.RG32UI,
    2048,
    quantized.length / 8192,
    new Uint32Array(quantized.buffer),
    g.UNSIGNED_INT,
    g.RG_INTEGER,
  );
  if (fiber) fiber.short = null;
  const lap = rig.lap ? lapData(rig, src.lap) : null;
  const knees = lap && exact ? knee(rig, bank.arrays, lap) : null;
  const lapTexture = lap ? image(6, g.RGBA32F, 2048, (lap.batch.length / 8192) * (knees ? 3 : 1)) : null;
  if (lap) {
    lapTexture(lap.batch, lap.batch.length / 8192);
    lap.batch = null;
  }
  function buildLayout(source) {
    const cfg = layout(rig, source);
    if (lap && source.meta.lap)
      for (const [i, offset] of lap.map) {
        cfg.map[i * 12 + 8] += 524288;
        cfg.map[i * 12 + 10] = offset;
      }
    return cfg;
  }
  let current,
    pose,
    config,
    triangle,
    frame,
    graphics = 0,
    change = 0,
    dead = false;
  function transform(u, cam, aspect, zoom, pan) {
    if (capture !== "sample") g.useProgram(u.p);
    for (const key of ["R", "U", "center"]) g.uniform3fv(u[key], cam[key]);
    g.uniform2f(u.scale, (2 * zoom) / cam.span / aspect, (2 * zoom) / cam.span);
    g.uniform2f(u.pan, pan[0] * cam.span, pan[1] * cam.span);
  }
  function uniforms(cam, aspect, zoom, pan) {
    if (dead) throw Error("Disposed renderer");
    const { out } = current;
    transform(mesh, cam, aspect, zoom, pan);
    g.uniform4fv(mesh.bone, out.bones);
    g.uniform1fv(mesh.params, out.params);
    g.uniform3fv(mesh.tailCenter, out.centre);
    g.uniform4fv(mesh.tailMap, out.offset);
    g.uniform1i(mesh.lookup, 2);
    g.uniform1i(mesh.morph, 3);
    g.uniform1i(mesh.weights, 4);
    g.uniform1i(mesh.blade, 5);
    table(config.map);
    movement(config.surface, config.surface.length / 8192);
    wTexture(fiber ? fiber.apply(out.tail) : out.tail);
    blade();
    if (lap) {
      lapTexture();
      g.uniform1i(mesh.referenceLap, 6);
      if (knees) knees.bind(g, mesh, pose, out.frame, lapTexture);
      else g.uniform4fv(mesh.support, lap.set(pose.meta.lap, out.frame));
    }
  }
  function draw(cam, aspect = 1, zoom = 1, pan = [0, 0]) {
    uniforms(cam, aspect, zoom, pan);
    const { out, lines, material } = current;
    g.disable(g.CULL_FACE);
    g.bindVertexArray(main);
    for (const { label, first, length } of material.batches) {
      const back = label === paint.backface;
      if (back) {
        g.enable(g.CULL_FACE);
        g.cullFace(g.FRONT);
      }
      g.uniform1i(mesh.mode, paint.modes[label] ?? 6);
      const rgb = material.flat?.[label] || paint.constants[label];
      if (rgb) g.uniform3fv(mesh.flatColor, rgb);
      g.drawElements(g.TRIANGLES, length, g.UNSIGNED_INT, first * 4);
      if (back) {
        g.disable(g.CULL_FACE);
        g.cullFace(g.BACK);
      }
    }
    transform(line, cam, aspect, zoom, pan);
    const bone = 8 * rig.bones.indexOf("Head");
    g.uniform4fv(line.headQ, out.bones, bone, 4);
    g.uniform4fv(line.headT, out.bones, bone + 4, 4);
    g.uniform1i(line.mode, 7);
    g.bindVertexArray(curves);
    g.bindBuffer(arr, lp);
    g.bufferSubData(arr, 0, lines.pos, 0, lines.count * 6);
    g.bindBuffer(el, li);
    g.bufferSubData(el, 0, lines.ix, 0, lines.nid);
    g.drawElements(g.TRIANGLES, lines.nid, g.UNSIGNED_SHORT, 0);
    g.bindVertexArray(null);
    g.bindBuffer(arr, null);
  }
  function prepare(point, blobs) {
    const [source, ink1, ink2, geometry] = blobs;
    if (pose !== source) {
      config = buildLayout(source);
      pose = source;
      change++;
      if (config.surface.length > 80 * 8192) throw Error("Morph texture overflow");
    }
    const a = point.a;
    if (triangle !== a.mesh) {
      g.bindVertexArray(main);
      g.bindBuffer(el, index);
      if (patch)
        patch(geometry, (a, b) => {
          g.bufferSubData(el, a * 4, shared.indices, a, b - a);
          indexBytes += 4 * (b - a);
        });
      else {
        const ids = triangleMap(shared, geometry);
        g.bufferData(el, ids, g.DYNAMIC_DRAW);
        indexBytes += ids.byteLength;
      }
      g.bindVertexArray(null);
      triangle = a.mesh;
      graphics++;
    }
    const out = point.bridge
      ? bridge(rig, source, blobs[4], point)
      : sample(rig, source, point.a, point.b, point.u, linear);
    const lines = face.apply(ink1, ink2, point, out);
    updateGeometry(config, bank.arrays, pose, out, lines.closed, ink1.meta.hidden?.[a.index]);
    current = { out, lines, material: geometry.meta };
    frame = { ...a, u: point.u, source: out.frame, held: !!point.held };
    return out.camera;
  }
  const fixed =
    bank.bytes +
    ink.bytes +
    face.bytes +
    shared.indices.byteLength +
    (fiber ? fiber.basis.byteLength + fiber.position.byteLength : 0) +
    (bankC ? bankO.byteLength + bankC.byteLength : 0);
  shared.color = null;
  note?.("setup");
  function stats() {
    return { ...store.stats(), fixed, graphics, indexBytes, change, frame, scratch: config?.surface.byteLength || 0 };
  }
  function dispose() {
    if (dead) return;
    dead = true;
    store.clear();
    for (const drop of resources.reverse()) drop();
    config = pose = current = null;
  }
  function load(item) {
    const point = pair(schedule, item);
    return loadClip(store, point).then((data) => prepare(point, data));
  }
  function warm(item) {
    return loadClip(store, pair(schedule, item));
  }
  const result = { schedule, rig, draw, load, warm, stats, dispose, info: { gemini: true }, program: mesh, vao: main };
  if (capture === "sample")
    result.probe = async (take, ids, data) => {
      const source = await store.get(take + ".pose.bin");
      g.useProgram(mesh.p);
      pose = source;
      config = buildLayout(source);
      const cfg = config;
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k],
          a = 4 * k,
          o = rig.objects.findIndex(([first, n]) => i >= first && i < first + n);
        if (o < 0) throw Error("Sample outside rig");
        data.xyz.set(src.p.subarray(i * 3, i * 3 + 3), a);
        data.xyz[a + 3] = o;
        data.w.set(src.w.subarray(i * 2, i * 2 + 2), k * 2);
      }
      return (n, u) => {
        const out = sample(rig, source, { number: n }, { number: n + (u ? 1 : 0) }, u, linear);
        updateGeometry(cfg, bank.arrays, source, out, false);
        current = { out };
        uniforms(out.camera, 1, 1, [0, 0]);
        return out.camera;
      };
    };
  return result;
}
