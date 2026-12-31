import { author } from "./kit/props.mjs";
import { accept } from "./kit/spec.mjs";
import { studio } from "./kit/render.mjs";
import { performanceTrack } from "./kit/movement.mjs";
import { instrumentWebGL } from "./webgl.mjs";

// Specific to the historical kit's 40-byte layout. Keep the original shaders,
// index path, guide evaluation and draw calls. Refuse any static-field drift.
function partition(gl) {
  const material = gl.createBuffer();
  let vertex, constant, moving;
  function upload(source, usage) {
    const count = source.byteLength / 40;
    const input = new Uint32Array(source.buffer, source.byteOffset, source.byteLength / 4);
    if (!Number.isInteger(count) || (constant && constant.length !== count * 4)) throw new Error("Layout changed");
    const initial = !constant;
    constant ??= new Uint32Array(count * 4);
    moving ??= new Uint32Array(count * 6);
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 6; j++) moving[i * 6 + j] = input[i * 10 + j];
      for (let j = 0; j < 4; j++) {
        const value = input[i * 10 + 6 + j];
        if (initial) constant[i * 4 + j] = value;
        else if (constant[i * 4 + j] !== value) throw new Error("Material changed");
      }
    }
    if (initial) {
      gl.bindBuffer(gl.ARRAY_BUFFER, material);
      gl.bufferData(gl.ARRAY_BUFFER, constant, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
    }
    gl.bufferData(gl.ARRAY_BUFFER, moving, usage);
  }
  const overrides = {
    bindBuffer(target, buffer) {
      if (target === gl.ARRAY_BUFFER) vertex = buffer;
      gl.bindBuffer(target, buffer);
    },
    vertexAttribPointer(slot, size, type, norm, stride, offset) {
      if (stride !== 40 || offset !== [0, 12, 24][slot]) throw new Error("Unexpected layout");
      if (slot !== 2) return gl.vertexAttribPointer(slot, size, type, norm, 24, offset);
      gl.bindBuffer(gl.ARRAY_BUFFER, material);
      gl.vertexAttribPointer(slot, size, type, norm, 16, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertex);
    },
    bufferData(target, source, usage) {
      if (target === gl.ARRAY_BUFFER) upload(source, usage);
      else gl.bufferData(target, source, usage);
    },
  };
  return {
    gl: new Proxy(gl, { get: (target, key) => (Object.hasOwn(overrides, key) ? overrides[key] : target[key]) }),
    dispose: () => gl.deleteBuffer(material),
  };
}

function viewer(canvas, split) {
  let monitor, adapter;
  const { width, height } = canvas;
  const player = studio({
    width,
    height,
    getContext(type, opts) {
      const native = canvas.getContext(type, opts);
      if (!native) throw new Error("WebGL 2 unavailable");
      monitor = instrumentWebGL(native);
      if (split) adapter = partition(monitor.gl);
      return adapter?.gl ?? monitor.gl;
    },
  });
  const { gl } = monitor;
  const pixels = new Uint8Array(width * height * 4);
  const words = new Uint32Array(pixels.buffer);
  return {
    draw(pose) {
      monitor.begin();
      const reference = player.render(pose);
      const sample = monitor.end();
      if ((!split && sample.uploadBytes !== reference.sizeUploaded) || sample.drawCalls !== 1)
        throw new Error("Probe disagrees with renderer");
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error("WebGL error");
      return words;
    },
    finish() {
      player.dispose();
      adapter?.dispose();
      const result = monitor.totals();
      if (result.trackedGpuBytes) throw new Error("Remaining buffers");
      return result;
    },
  };
}

const log = document.querySelector("pre");
async function main() {
  const spec = accept(await author());
  const [left, right] = document.querySelectorAll("canvas");
  const report = {
    kind: "kit-webgl-readback",
    width: left.width,
    height: left.height,
    parts: [],
    original: 0,
    split: 0,
    compared: 0,
    changedPixels: 0,
  };
  for (const p of spec.props) {
    const track = performanceTrack(p, spec);
    const original = viewer(left, false);
    // Fan color varies. Leave it interleaved to retain its full expression.
    const variant = viewer(right, p.id !== "fan");
    const frames = spec.Hz * spec.duration;
    let visible = 0,
      changed = 0;
    for (let i = 0; i < frames; i++) {
      if (i % 24 === 0) {
        log.textContent = `${p.id} · ${i}/${frames} · 已比对 ${report.compared} 帧`;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const pose = track.display(i);
      const a = original.draw(pose),
        b = variant.draw(pose);
      for (let j = 0; j < a.length; j++) {
        if (a[j] !== b[j]) changed++;
        if (a[j]) visible++;
      }
      report.compared++;
    }
    const before = original.finish(),
      after = variant.finish();
    if (!visible || before.drawCalls !== frames || after.drawCalls !== frames)
      throw new Error(`Blank or missing: ${p.id}`);
    report.parts.push({ id: p.id, frames, visible, changed, before, after });
    report.original += before.uploadBytes;
    report.split += after.uploadBytes;
    report.changedPixels += changed;
  }
  report.status = report.changedPixels === 0 && report.split < report.original ? "pass" : "fail";
  log.textContent = JSON.stringify(report, null, 2);
}
main().catch((error) => {
  log.textContent = String(error.stack || error);
});
