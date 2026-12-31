// Standalone colour pass for the native rig. The same 4x MSAA resolve and
// directional edge filter as the T1.8 Gemini branch, without the GLM pipeline.
import { program } from "./shader.mjs";
import { openRig } from "./renderer.mjs";
const header = `#version 300 es
precision highp float;
precision highp int;
`;
const vertex =
  header +
  `out vec2 uv;
void main(){
 vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 uv=v;
 gl_Position=vec4(2.*v-1.,0.,1.);
}`;
const filter =
  header +
  `in vec2 uv;
uniform highp sampler2D ink;
uniform vec2 stepUV;
out vec4 result;
void main(){
 vec2 v=vec2(0.,stepUV.y),h=vec2(stepUV.x,0.);
 vec4 p=texture(ink,uv);
 vec4 n=texture(ink,uv+v),s=texture(ink,uv-v);
 vec4 e=texture(ink,uv+h),w=texture(ink,uv-h);
 vec4 a=max(max(abs(p-n),abs(p-s)),max(abs(p-e),abs(p-w)));
 float f=smoothstep(.04,.2,max(dot(a.rgb,vec3(.2126,.7152,.0722)),a.a));
 result=p+f*.125*(n+s+e+w-4.*p);
}`;
export function device(canvas) {
  const g = canvas.getContext("webgl2", {
    depth: false,
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: true,
    powerPreference: "default",
  });
  if (!g) throw Error("需要支持 WebGL 2 的浏览器");
  return g;
}
export function surface(g, w = 800, h = 800) {
  g.canvas.width = w;
  g.canvas.height = h;
  const close = [];
  const samples = Math.min(4, g.getParameter(g.MAX_SAMPLES));
  const full = g.FRAMEBUFFER,
    colour = g.COLOR_ATTACHMENT0,
    rb = g.RENDERBUFFER,
    tex = g.TEXTURE_2D;
  const pipe = program(g, vertex, filter);
  const quad = g.createVertexArray();
  function framebuffer() {
    const f = g.createFramebuffer();
    g.bindFramebuffer(full, f);
    close.push(() => g.deleteFramebuffer(f));
    return f;
  }
  function verify() {
    if (g.checkFramebufferStatus(full) !== g.FRAMEBUFFER_COMPLETE) throw Error("显卡无法分配多重采样缓冲");
  }
  const pass = framebuffer();
  for (const [fmt, slot] of [
    [g.RGBA8, colour],
    [g.DEPTH_COMPONENT24, g.DEPTH_ATTACHMENT],
  ]) {
    const buf = g.createRenderbuffer();
    g.bindRenderbuffer(rb, buf);
    g.renderbufferStorageMultisample(rb, samples, fmt, w, h);
    g.framebufferRenderbuffer(full, slot, rb, buf);
    close.push(() => g.deleteRenderbuffer(buf));
  }
  verify();
  const resolved = framebuffer(),
    t = g.createTexture();
  g.activeTexture(g.TEXTURE0);
  g.bindTexture(tex, t);
  g.texStorage2D(tex, 1, g.RGBA8, w, h);
  for (const wrap of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(tex, wrap, g.CLAMP_TO_EDGE);
  for (const key of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(tex, key, g.LINEAR);
  g.framebufferTexture2D(full, colour, tex, t, 0);
  verify();
  g.bindFramebuffer(full, null);
  function render(scene, camera, zoom = 1, pan = [0, 0]) {
    g.activeTexture(g.TEXTURE0);
    g.bindFramebuffer(full, pass);
    g.viewport(0, 0, w, h);
    g.enable(g.DEPTH_TEST);
    g.depthFunc(g.LEQUAL);
    g.depthMask(true);
    g.disable(g.BLEND);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    scene.draw(camera, w / h, zoom, pan);
    g.bindFramebuffer(g.READ_FRAMEBUFFER, pass);
    g.bindFramebuffer(g.DRAW_FRAMEBUFFER, resolved);
    g.blitFramebuffer(0, 0, w, h, 0, 0, w, h, g.COLOR_BUFFER_BIT, g.NEAREST);
    g.bindFramebuffer(full, null);
    g.disable(g.DEPTH_TEST);
    g.disable(g.CULL_FACE);
    g.useProgram(pipe.p);
    g.bindVertexArray(quad);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(tex, t);
    g.uniform2f(pipe.stepUV, 1 / w, 1 / h);
    g.uniform1i(pipe.ink, 0);
    g.drawArrays(g.TRIANGLES, 0, 3);
    g.bindVertexArray(null);
  }
  function dispose() {
    for (const f of close.splice(0)) f();
    g.deleteVertexArray(quad);
    g.deleteProgram(pipe.p);
    g.deleteTexture(t);
  }
  return { render, dispose, samples };
}
export function fetcher(variant) {
  return async (name, signal) => {
    const res = await fetch("/m30/" + name + "?use=" + encodeURIComponent(variant), { signal });
    if (!res.ok) throw Error(name + " · HTTP " + res.status);
    return res.arrayBuffer();
  };
}
export async function stage(canvas, read, options = {}) {
  const g = device(canvas);
  const meter = options.account?.(g);
  const rig = await openRig(g, read, { exact: true, ...options });
  const display = surface(g);
  let disposed = false;
  async function show(item) {
    const camera = await rig.load(item);
    if (disposed) return;
    display.render(rig, camera);
    if (g.isContextLost()) throw Error("显卡上下文已释放，请重新载入");
    return rig.stats().frame;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    rig.dispose();
    display.dispose();
  }
  return {
    g,
    canvas,
    rig,
    show,
    dispose,
    meter,
    render: (camera) => display.render(rig, camera),
    free: display.dispose,
    spp: display.samples,
    samples: display.samples,
  };
}
