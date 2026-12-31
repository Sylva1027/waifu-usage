// Throughput only. The integrated dashboard test separately observes real presentation cadence.
import { make, now, pose, readback } from "./tools.mjs";
export function metrics(s) {
  const a = s.slice().sort((a, b) => a - b);
  return {
    n: a.length,
    median: a[Math.floor(0.5 * a.length)],
    p95: a[Math.floor(0.95 * a.length)],
    p99: a[Math.floor(0.99 * a.length)],
    max: a.at(-1),
    mean: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null,
  };
}
const frame = () => new Promise(requestAnimationFrame);
export async function test({ q, log, post, run }) {
  const start = now();
  const use = q.get("use") || "pulse";
  const s = await make({ use });
  const { E, rig } = s,
    g = E.g;
  const ext = g.getExtension("EXT_disjoint_timer_query_webgl2");
  const work = [],
    gpu = [];
  function scan() {
    if (!ext) return;
    if (g.getParameter(ext.GPU_DISJOINT_EXT)) {
      work.splice(0).forEach((k) => {
        g.deleteQuery(k);
      });
      return;
    }
    while (work.length && g.getQueryParameter(work[0], g.QUERY_RESULT_AVAILABLE)) {
      const k = work.shift();
      gpu.push(g.getQueryParameter(k, g.QUERY_RESULT) / 1e6);
      g.deleteQuery(k);
    }
  }
  const steps = [];
  for (const [a, b, n] of [
    ["watch", 261, 64],
    ["stride", 2, 64],
    ["mount", 1, 200],
    ["swing", 5, 151],
    ["exit", 1, 82],
    ["rest", 1, 88],
    ["join", 217, 61],
    ["pointer", 907, 140],
    ["release", 160, 78],
    ["dream", 278, 194],
    ["lean", 1, 60],
  ]) {
    for (let i = 0; i < Math.min(n, rig.schedule.clips[a].length - b) * 5; i += 4)
      steps.push(pose(a, b + Math.floor(i / 5), (i % 5) / 5));
  }
  const items = steps.slice(0, Number(q.get("n") || steps.length));
  let t0 = now(),
    last = null,
    changes = [],
    rows = [],
    shown = 0;
  const report = { use, count: items.length, boot: s.boot, rows, changes, hidden: document.hidden, extension: !!ext };
  document.addEventListener("visibilitychange", () => (report.hidden ||= document.hidden));
  const upcoming = new Set();
  const warm = (item) => {
    const tag = rig.schedule.clips[item.a][item.b - 1][0];
    if (!upcoming.has(tag)) {
      upcoming.add(tag);
      rig.warm(item).catch((e) => (report.error = String(e)));
    }
  };
  for (const [i, item] of items.entries()) {
    if (i + 15 < items.length && !q.has("plain")) warm(items[i + 15]);
    const v = now(),
      c = await rig.load(item);
    const t = now();
    if (ext) {
      const q = g.createQuery();
      work.push(q);
      g.beginQuery(ext.TIME_ELAPSED_EXT, q);
    }
    E.render(c, 1, [0, 0], 0, 0, true, 800);
    if (ext) g.endQuery(ext.TIME_ELAPSED_EXT);
    const after = now(),
      sample = rig.stats();
    if (!i) {
      readback(E);
      report.first = now() - start;
      t0 = now();
    } else if (i % 8 === 0 || i === items.length - 1) {
      log("吞吐测试", i, items.length, sample.frame.tag, Math.round(now() - t0));
      if (g.getError()) throw Error("draw " + i);
      const pixels = new Uint8Array(4);
      g.readPixels(2, 2, 1, 1, g.RGBA, g.UNSIGNED_BYTE, pixels);
      scan();
      await new Promise((r) => setTimeout(r, 0));
    }
    if (sample.frame.tag !== last) {
      changes.push([i, sample.frame.tag, t - v, after - t]);
      last = sample.frame.tag;
    }
    rows.push([t - v, after - t, now() - after]);
    shown++;
  }
  const elapsed = now() - t0;
  await frame();
  scan();
  const stable = rows.filter((v, i) => !changes.some((c) => c[0] === i));
  const details = {
    load: metrics(stable.map((d) => d[0])),
    draw: metrics(stable.map((d) => d[1])),
    switch: metrics(changes.slice(1).map((d) => d[2])),
    gpu: metrics(gpu),
    combined: metrics(stable.map((d) => d[0] + d[1])),
  };
  report.summary = { fps: (1000 * (shown - 1)) / elapsed, elapsed, first: report.first, ...details };
  report.stats = rig.stats();
  report.before = E.meter.snapshot();
  report.assets = s.info;
  rig.dispose();
  E.free();
  report.release = E.meter.snapshot();
  return report;
}
