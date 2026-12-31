import { reader, now, query } from "./reader.mjs";
import { frameId } from "./cadence.mjs";
import { atPose, pair } from "./motion.mjs";
// A lost context also invalidates every texture and vertex binding. Rebuild
// with a separate surface, keep the presentation clock and retry the request
// that failed, including its fractional time. Never post a blank bitmap.
const standalone = (typeof MOTION_STANDALONE !== "undefined" && MOTION_STANDALONE) || query.has("compact");
const api = standalone ? Promise.all([import("./stage.mjs"), import("/t17/memory.mjs")]) : import("./tools.mjs");
const use = query.get("variant") || "opal";
const boot = async () => {
  const marks = [];
  const note = (k) => marks.push([k, +performance.now().toFixed(2)]);
  note("worker");
  const canvas = new OffscreenCanvas(1, 1);
  if (!standalone) return (await api).make({ canvas, use });
  const info = {},
    read = reader(use, info);
  // Overlap the six common resources and module graph, without keeping a
  // second complete copy in the heap after the initial decode.
  const pending = new Map();
  for (const name of ["schedule.json", "rig.bin", "materials.bin", "shapes.bin", "face.bin", "tail.bin"]) {
    const task = read(name);
    task.catch(() => {});
    pending.set(name, task);
  }
  const [{ stage }, { account }] = await api;
  note("modules");
  const E = await stage(
    canvas,
    (name, signal) => {
      const result = pending.get(name);
      if (!result) return read(name, signal);
      pending.delete(name);
      return result;
    },
    { account, exact: query.has("exact"), note },
  );
  note("ready");
  info.timeOrigin = performance.timeOrigin;
  info.marks = marks;
  return { E, rig: E.rig, info };
};
let ready = boot();
ready.catch(() => {});
let complete = Promise.resolve(),
  last = "",
  changes = 0,
  count = 0,
  forecast = "",
  stopped = false;
const losses = new Set((query.get("testLoss") || "").split(",").filter(Boolean).map(Number));
let attempts = 0,
  traffic = 0;
async function recoverable(data) {
  const request = data.item ? ++attempts : 0;
  const start = now();
  let retries = 0;
  for (;;) {
    const state = await ready;
    const g = state.E.g;
    if (losses.delete(request)) {
      const ext = g.getExtension("WEBGL_lose_context");
      if (!ext) throw Error("Missing WEBGL_lose_context for test");
      ext.loseContext();
    }
    try {
      if (!data.release && g.isContextLost()) throw Error("Lost WebGL context");
      await run(data, state);
      return;
    } catch (err) {
      if (data.release || stopped || !g.isContextLost() || retries >= 2) throw err;
      traffic += state.info.bytes || 0;
      state.rig.dispose();
      state.E.free();
      forecast = last = "";
      const retry = ++retries;
      ready = (async () => {
        if (retry > 1) await new Promise((resolve) => setTimeout(resolve, 380));
        return boot();
      })();
      await ready;
      postMessage({ restart: { at: data.item.id, request, retry, ms: now() - start } });
    }
  }
}
self.onmessage = ({ data }) => {
  complete = complete
    .then(() => recoverable(data))
    .catch((e) => postMessage({ error: String(e) + " " + e.stack?.slice(0, 360) }));
};
async function run({ item, upcoming, release }, { E, rig, info }) {
  const g = E.g;
  if (release) {
    stopped = true;
    rig.dispose();
    E.free();
    postMessage({
      free: { ...E.meter.snapshot(), cache: rig.stats().used, error: g.getError(), traffic: traffic + info.bytes },
    });
    return;
  }
  if (stopped) return;
  const id = frameId(item);
  if (id !== item.id) throw Error("Requested pose identity mismatch");
  const point = pair(rig.schedule, item);
  const tag = point.a.tag;
  const change = tag !== last;
  const t = now();
  const c = await rig.load(item);
  const loaded = now();
  E.render(c, 1, [0, 0], 0, 0, true, 800);
  const bmp = E.canvas.transferToImageBitmap();
  if (g.isContextLost()) {
    bmp.close();
    throw Error("Lost context during transfer");
  }
  const end = now();
  if (info.marks && info.marks.at(-1)[0] === "ready") info.marks.push(["begin", t], ["loaded", loaded], ["first", end]);
  if (change) {
    changes++;
    last = tag;
  }
  if (change || ++count % 30 === 0) {
    const code = g.getError();
    if (code || g.isContextLost()) {
      bmp.close();
      throw Error("WebGL error " + code + " " + tag);
    }
    const m = E.meter.snapshot(),
      s = rig.stats();
    postMessage({
      status: {
        changes,
        tag,
        change,
        current: m.current,
        peak: m.peak,
        objects: m.objects,
        cache: s.used + s.fixed + s.scratch,
        control: s.scratch,
        traffic: traffic + info.bytes,
        requestCount: info.files,
        packed: info.files,
        load: loaded - t,
        draw: end - loaded,
        samples: E.spp,
        evictions: s.evictions,
        stage: s.graphics,
        marks: info.marks,
        timeOrigin: info.timeOrigin,
      },
    });
  }
  postMessage({ id, bmp, renderMs: end - t, used: point.u, held: !!point.held }, [bmp]);
  const first = upcoming.find((v) => atPose(rig.schedule, v).tag !== tag);
  if (first) {
    const target = atPose(rig.schedule, first).tag;
    if (target !== forecast || change) {
      forecast = target;
      rig.warm(first).catch(() => {
        if (forecast === target) forecast = "";
      });
    }
  }
}
