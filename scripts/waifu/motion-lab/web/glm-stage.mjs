import { frameCamera, surface } from "/glm18/home.mjs";
import { staticModel, actionModel, packModes } from "./glm-hierarchy.mjs";
import { prepare } from "./glm-gpu.mjs";
import { pages } from "./glm-pages.mjs";
import { unpack } from "./packet.mjs";
export async function library(E, use = "azure", grouped = true) {
  const abort = new AbortController();
  const packageMode = use.startsWith("glm-");
  const base = packageMode ? "/g30/" : "/other/" + use + "/";
  let moved = 0,
    cpu = 0,
    prepared = 0,
    requests = 0;
  async function get(url, fmt = "arrayBuffer") {
    const uri = new URL(url, location.href);
    if (packageMode) uri.searchParams.set("use", use);
    const r = await fetch(uri, { signal: abort.signal });
    if (!r.ok) throw Error(url + " HTTP " + r.status);
    moved += Number(r.headers.get("Content-Length") || 0);
    requests++;
    return r[fmt]();
  }
  const packet = async (name) => unpack(await get(base + name + ".bin"));
  const db = await get("/glm18/schedule.json", "json");
  const index = packageMode ? { sizes: db.sizes, ids: db.parts } : await get(base + "index.json", "json");
  let signal,
    disposed = false,
    active,
    device;
  const cache = new Map();
  const state = (async () => {
    const [bind, parents, slots] = await Promise.all(["bind", "parent", "patch"].map(packet));
    const model = staticModel(bind, slots.arrays.slot, parents);
    const chunks = [],
      writer = grouped ? pages(model) : null;
    for (let i = 0; i < index.sizes.length; i += 3) {
      const list = await Promise.all(index.sizes.slice(i, i + 3).map((_, j) => packet("mode" + (i + j))));
      if (grouped) for (const entry of list) writer.push(entry);
      else chunks.push(...list);
    }
    if (disposed) throw Error("GLM disposed");
    const packed = grouped ? writer.finish().out : packModes(model, chunks);
    device = prepare(E.g, model, packed, grouped);
    model.input = null;
    model.slotMap = null;
    model.addresses = null;
    return device;
  })();
  state.catch(() => {});
  function prefetch(tag) {
    if (cache.has(tag)) {
      const p = cache.get(tag);
      cache.delete(tag);
      cache.set(tag, p);
      return p;
    }
    if (!index.ids.includes(tag)) throw Error("No GLM source " + tag);
    const p = Promise.all([get(base + tag + ".bin").then(actionModel), state]).then(([data, gpu]) => {
      cpu += data.bytes;
      prepared++;
      p.bytes = data.bytes;
      return (g) => {
        if (g !== E.g || disposed) throw Error("Invalid GLM target");
        return {
          count: gpu.count,
          frames: data.meta.frames,
          first: 0,
          fps: 30,
          apply: (i, buffer) => gpu.apply(data, i, buffer),
          dispose() {},
        };
      };
    });
    p.catch(() => {
      if (cache.get(tag) === p) cache.delete(tag);
    });
    p.tag = tag;
    cache.set(tag, p);
    for (const [k, c] of cache)
      if (cache.size > 3 && c.bytes && k !== active && k !== tag) {
        cpu -= c.bytes;
        cache.delete(k);
      }
    return p;
  }
  const row = (c, f) => db.frames[c + ":" + f];
  const key = (c, f) => db.parts[row(c, f)[0]];
  async function show(c, f, pending) {
    const tag = key(c, f);
    if (active !== tag) {
      await E.load(tag, undefined, pending?.tag === tag ? pending : prefetch(tag));
      active = tag;
    }
  }
  function draw(c, f, m) {
    const [i, t, expression] = row(c, f);
    if (db.parts[i] !== active) throw Error("GLM preparation mismatch");
    const W = Math.max(surface[0], m.sw),
      H = Math.max(surface[1], m.sh);
    E.resize(W, H);
    const view = frameCamera(m, W, H);
    view.home = true;
    view.expression = db.face[expression];
    E.render(view, 1, [0, 0], 0, t, true, 1920);
    return E.canvas;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    abort.abort();
    cache.clear();
    cpu = 0;
    E.current?.dispose();
    E.current = null;
    E.free();
    E.stash.clear();
    device?.dispose();
    device = null;
  }
  function stats() {
    return {
      cacheBytes: cpu,
      prepared,
      pages: cache.size,
      moved,
      requests,
      gpu: device?.bytes || 0,
      grouped,
      uploads: device?.uploads,
    };
  }
  return { key, prepare: show, draw, prefetch, stats, dispose, state, index, db };
}
