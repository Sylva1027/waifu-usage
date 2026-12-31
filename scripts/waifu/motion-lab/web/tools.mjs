import { Studio } from "/t17/render.js";
import { openRig } from "./renderer.mjs";
import { pair } from "./motion.mjs";
import { query, now, reader } from "./reader.mjs";
export { query, now, reader };
export function view(canvas) {
  if (!canvas) {
    canvas = document.createElement("canvas");
    document.querySelector("section").append(canvas);
  }
  return new Studio(canvas);
}
export async function make({ canvas, size = 800, use = query.get("use") || "hi", ...options } = {}) {
  const start = now(),
    info = {};
  const E = view(canvas);
  E.current = await openRig(E.g, reader(use, info), { exact: query.has("exact"), ...options });
  const rig = E.current;
  E.resize(size, size);
  const boot = now() - start;
  const show = async (item) => {
    const camera = await rig.load(item);
    E.render(camera, 1, [0, 0], 0, 0, true, 800);
    return camera;
  };
  return { E, rig, info, show, boot };
}
export async function original(db, canvas, size = 800) {
  const { makeGemini } = await import("/gemlook18/axis-render.mjs");
  const E = view(canvas);
  let tag;
  async function show(item) {
    const { a } = pair(db, item);
    if (tag !== a.tag) {
      E.current?.dispose();
      E.current = await makeGemini(E.g, a.tag);
      E.resize(size, size);
      tag = a.tag;
    }
    const c = E.current.camera(a.index, a.closed);
    E.render(c, 1, [0, 0], 0, a.index, true, 800);
    return c;
  }
  return { E, show };
}
export function readback(E, rgba = new Uint8Array(E.w * E.h * 4)) {
  const g = E.g;
  g.readPixels(0, 0, E.w, E.h, g.RGBA, g.UNSIGNED_BYTE, rgba);
  const code = g.getError();
  if (code || g.isContextLost()) throw Error("WebGL error " + code);
  return rgba;
}
export function pose(a, b, u = 0, e) {
  return { a, b, u, e, next: u ? { a, b: b + 1, e } : undefined };
}
