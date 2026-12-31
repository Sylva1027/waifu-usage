// Local timings only. No dashboard values, account names, or page text are recorded.
import { subscribe, current, inspect } from "/runtime/core.js";
import { usage } from "/runtime/resources.js";
import { frameId } from "./cadence.mjs";
const st = window.trial18,
  { p } = st;
const now = () => performance.now();
const trace = p.get("trace");
if (trace && /^[a-z0-9_-]{1,42}$/.test(trace)) collect(trace);
function collect(trace) {
  st.trace = trace;
  const off = p.has("off");
  st.report = {
    trace,
    role: st.skin,
    version: st.pack,
    theme: st.theme,
    dpr: devicePixelRatio,
    origin: performance.timeOrigin,
    off,
    edition: st.edition,
    viewport: [innerWidth, innerHeight],
    seed: Number(p.get("seed")) || 24083,
    frames: [],
    segments: [],
    issues: [],
    tasks: [],
    events: [],
    states: [],
    errors: st.errors,
    slow: [],
    first: null,
    rafCount: 0,
    rafMax: 0,
    missedPresent: 0,
    changes: 0,
    holds: 0,
    subframes: 0,
    initiallyHidden: document.hidden,
  };
  const r = st.report;
  const seconds = Number(p.get("seconds") || 60);
  const start = now();
  let done = false,
    writing = false,
    dirty = false,
    since = 0,
    stamp = 0,
    position,
    active = null,
    previous,
    presented,
    events = 0;
  const pending = new Map();
  const marathon = p.has("long");
  const journal = marathon && p.has("journal");
  const spool = { files: [], count: 0 };
  let heartbeat, watch, animation;
  if (journal) {
    r.telemetry = [];
    r.probes = { main: [], worker: [], animation: [], callbacks: [] };
    // Determine whether a stall affected the main event loop, all JS threads,
    // or only delivered animation callbacks. Do not log page text or task URLs.
    let last = now();
    watch = setInterval(() => {
      const t = now(),
        d = t - last;
      if (d > 85) r.probes.main.push([+t.toFixed(2), +d.toFixed(2)]);
      last = t;
    }, 25);
    heartbeat = new Worker(new URL("./heartbeat.mjs", import.meta.url), { type: "module" });
    heartbeat.onmessage = ({ data: [end, span] }) =>
      r.probes.worker.push([+(end - r.origin).toFixed(2), +span.toFixed(2)]);
    if (PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) {
      animation = new PerformanceObserver((list) => {
        for (const row of list.getEntries())
          if (r.probes.animation.length < 400)
            r.probes.animation.push([
              row.startTime,
              row.duration,
              row.blockingDuration,
              row.renderStart,
              row.styleAndLayoutStart,
              row.scripts.reduce((sum, s) => sum + s.duration, 0),
            ]);
      });
      animation.observe({ type: "long-animation-frame", buffered: true });
    }
  }
  if (p.has("real")) {
    r.input = { presses: 0, air: [] };
    const data = r.input;
    st.pressed = () => data.presses++;
    st.lifted = (item, mode) => {
      const k = frameId(item);
      if (data.air.at(-1)?.[2] !== k) data.air.push([+now().toFixed(2), mode, k]);
    };
  }
  const collect = (name, value = "") => r.events.push([+now().toFixed(2), name, value]);
  st.rendered = (id, q) => {
    if (pending.size > 42) pending.delete(pending.keys().next().value);
    pending.set(id, [+q.renderMs?.toFixed(3) || 0, q.used || 0, q.held]);
  };
  st.position = (stats) => {
    position = stats;
  };
  const issue = (type, value) => {
    if (r.issues.length < 32) r.issues.push([now(), type, value]);
  };
  function tick(t) {
    if (done) return;
    if (previous && !document.hidden) {
      const dt = t - previous;
      if (dt > 70) r.slow.push([+t.toFixed(2), +dt.toFixed(2)]);
      if (journal && (dt > 70 || now() - t > 70))
        r.probes.callbacks.push([+t.toFixed(2), +dt.toFixed(2), +(now() - t).toFixed(2)]);
      r.rafCount++;
      r.rafMax = Math.max(dt, r.rafMax);
    }
    if (presented) {
      if (!r.nextPaint) {
        r.nextPaint = t;
        r.nextCallback = now();
      }
      presented = null;
    }
    previous = t;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  const stop = subscribe((what, v) => {
    if (done) return;
    const t = v?.time ?? now();
    const role = current()?.role;
    if (what !== "frame") {
      if (["mount", "unmount", "state"].includes(what)) collect(what, role);
      return;
    }
    if (document.hidden) {
      issue("hidden", role);
      return;
    }
    if (presented) r.missedPresent++;
    presented = true;
    if (!r.first) r.first = t;
    const id = v.id || v.pose;
    const key = st.shown?.();
    if (st.edition !== "original" && id !== key) issue("key", [id, key]);
    const metric = pending.get(id);
    if (metric?.[2]) r.holds++;
    if (metric?.[1] > 1e-7) r.subframes++;
    if (!active || active !== role) {
      active = role;
      r.changes++;
    }
    const xy =
      role === "gemini" && position
        ? [position.x, position.bottom, position.head[0], position.head[1]].map((n) => +n.toFixed(3))
        : [];
    if (xy.length && xy.some((x) => !Number.isFinite(x))) issue("position", xy);
    r.frames.push([
      +t.toFixed(3),
      role,
      v.step,
      v.pose,
      v.part,
      +(v.u || 0).toFixed(6),
      v.sourceRate || v.rate,
      +(v.subframe || 0).toFixed(4),
      metric?.[0],
      metric?.[1],
      ...xy,
    ]);
    if (t - stamp > (marathon ? 3000 : 1000)) {
      stamp = t;
      r.states.push([Math.round(t), st.sample?.(), inspect().map((z) => [z.bytes, z.held, z.peakBytes])]);
      if (journal) {
        const mem = performance.memory;
        r.telemetry.push([
          Math.round(t),
          mem?.usedJSHeapSize ?? null,
          mem?.totalJSHeapSize ?? null,
          document.getElementsByTagName("*").length,
          r.rafCount,
          r.frames.length + spool.count,
          r.rafMax,
        ]);
      }
    }
  });
  document.addEventListener("visibilitychange", () => {
    previous = null;
    collect("visibility", document.visibilityState);
  });
  for (const tag of ["pointerdown", "pointerup", "pointercancel", "blur", "focus"])
    addEventListener(
      tag,
      () => {
        if (!done && events++ < 320) collect(tag);
      },
      true,
    );
  const observer = new MutationObserver((list) => {
    for (const { attributeName: k } of list) collect(k, document.documentElement.getAttribute(k));
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-skin", "data-theme-transition", "data-render18"],
  });
  const task = PerformanceObserver.supportedEntryTypes?.includes("longtask")
    ? new PerformanceObserver((list) => {
        for (const k of list.getEntries()) if (r.tasks.length < 300) r.tasks.push([k.startTime, k.duration]);
      })
    : null;
  task?.observe({ type: "longtask", buffered: true });
  function summary(f = r.frames) {
    const d = f
      .slice(1)
      .map((a, i) => a[0] - f[i][0])
      .sort((a, b) => a - b);
    const span = f.length > 1 ? f.at(-1)[0] - f[0][0] : 0;
    return {
      count: f.length,
      span,
      rate: span ? (1000 * d.length) / span : 0,
      median: d[d.length >> 1],
      p95: d[~~(d.length * 0.95)],
      p99: d[~~(d.length * 0.99)],
      max: d.at(-1),
      over50: d.filter((v) => v > 50.5).length,
      over100: d.filter((v) => v > 100).length,
    };
  }
  async function save() {
    if (writing) {
      dirty = true;
      return;
    }
    writing = true;
    try {
      r.sample = st.sample?.();
      r.elapsed = now() - start;
      r.done = done;
      r.pages = usage();
      // During a long run only write a rolling sample between full checkpoints.
      const checkpoint =
        marathon && !done
          ? { ...r, frames: r.frames.slice(-901), states: r.states.slice(-32), total: r.frames.length }
          : r;
      checkpoint.summary = summary(checkpoint.frames);
      const send = async (name, data) => {
        const response = await fetch("/checks/" + name, { method: "POST", body: data });
        if (!response.ok) throw Error("Trace write " + response.status);
      };
      if (journal) {
        // Keep the per-frame log off the live heap. The full list is rebuilt by
        // sustained.py after the run. Never reschedule, repeat or skip a pose here.
        const live = r.frames;
        const n = done ? live.length : Math.max(0, live.length - 901);
        if (n) {
          const key = trace + "-rows-" + spool.files.length;
          const block = live.splice(0, n);
          spool.first ??= block[0][0];
          spool.last = block.at(-1)[0];
          spool.count += n;
          await send(key, JSON.stringify(block));
          spool.files.push(key);
        }
        checkpoint.chunks = [...spool.files];
        checkpoint.total = spool.count + live.length;
        if (done && spool.count > 1) {
          const span = spool.last - spool.first;
          checkpoint.summary = { count: spool.count, span, rate: (1000 * (spool.count - 1)) / span };
        }
      }
      const data = JSON.stringify(checkpoint);
      if (marathon && done && data.length > 21000000) {
        const chunks = [];
        for (let i = 0; i < r.frames.length; i += 25000) {
          const key = trace + "-chunk-" + chunks.length;
          await send(key, JSON.stringify(r.frames.slice(i, i + 25000)));
          chunks.push(key);
        }
        await send(trace, JSON.stringify({ ...checkpoint, frames: [], chunks, total: r.frames.length }));
      } else await send(trace, data);
    } finally {
      writing = false;
      if (dirty) {
        dirty = false;
        void save();
      }
    }
  }
  async function finish() {
    if (done) return;
    done = true;
    stop();
    observer.disconnect();
    task?.disconnect();
    clearInterval(timer);
    if (journal) {
      clearInterval(watch);
      heartbeat.terminate();
      animation?.disconnect();
    }
    if (p.has("release")) {
      current()?.pause();
      r.release = await st.release?.();
    }
    await save();
    if (p.has("matrix")) await (await import("./matrix.mjs")).advance(p, r);
    if (p.has("launch")) await (await import("./startup.mjs")).advance(p, r);
    if (p.has("flightBatch")) await (await import("./flight.mjs")).advance(p, r);
    if (p.has("sequence")) await (await import("./sequence.mjs")).advance(p, r);
  }
  const timer = setInterval(() => {
    if (
      off
        ? now() - start >= seconds * 1000
        : (r.first && now() - r.first >= seconds * 1000) || (!r.first && now() - start > 30000)
    ) {
      void finish();
      return;
    }
    if (now() - since >= Math.min(30000, 3000 + Math.floor(r.frames.length / 1500) * 3000)) {
      since = now();
      void save();
    }
  }, 250);
  if (p.has("steps"))
    import("./gestures.mjs")
      .then((m) => m.exercise({ p, st, r, collect, read: () => position }))
      .catch((e) => issue("exercise", String(e) + " " + e.stack?.slice(0, 240)));
}
