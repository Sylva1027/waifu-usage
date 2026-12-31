import { people, score } from "./source/score.mjs";
import { dynamics } from "./source/clock.mjs";
import { paint } from "./source/draw.mjs";
import { Hz } from "./cadence.mjs";
import { booklet, createShelf } from "./source/binding.mjs";
import { author } from "./kit/props.mjs";

const now = () => performance.now();
function describe(data) {
  const v = data.slice().sort((a, b) => a - b);
  const at = (u) => +v[Math.floor((v.length - 1) * u)].toFixed(3);
  return { n: v.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}
function avatar(r, width = 450, read = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = width * 0.96;
  const g = canvas.getContext("2d", { willReadFrequently: read });
  const begin = now(),
    sim = dynamics(r),
    setup = now() - begin;
  return { canvas, g, sim, r, setup };
}
export async function test({ log, post, run, q }) {
  const book = q.has("book");
  const shelf = book ? createShelf(await author()) : null;
  const sample = (sim, k, input = {}) => sim.advance(k, book ? { ...input, prop: booklet(k / Hz) } : input);
  const frame = (g, r, p) => paint(g, r, p, { drawProp: shelf?.drawProp });
  const frames = score.duration * Hz;
  const peopleData = {},
    report = { people: peopleData };
  for (const r of people) {
    const { canvas, g, sim, setup } = avatar(r);
    const w = canvas.width,
      h = canvas.height;
    const points = [],
      edges = [],
      hashes = [],
      times = [],
      draws = [];
    const wanted = new Set([0, 10, 38, 76, 89, 140, 184, 273, 340, 410]);
    const matched = new Map();
    function measure(frame, read = false) {
      if (!wanted.has(frame)) return;
      const b = g.getImageData(0, 0, w, h).data;
      if (!read) {
        matched.set(frame, b);
        return;
      }
      const a = matched.get(frame);
      let diff = 0,
        abs = 0,
        peak = 0;
      for (let j = 0; j < b.length; j += 4) {
        let d = Math.abs(a[j + 3] - b[j + 3]);
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[j + c] * a[j + 3] - b[j + c] * b[j + 3]) / 255);
        if (d) {
          diff++;
          abs += d;
          peak = Math.max(peak, d);
        }
      }
      points.push({ frame, diff, abs, peak });
    }
    const start = now();
    const late = sim.advance(frames - 3);
    const worstSeek = now() - start;
    const box = [w, h, 0, 0],
      records = new Set();
    let low = 1e9,
      high = 0;
    function snap() {
      const pix = g.getImageData(0, 0, w, h).data;
      let count = 0,
        hash = 2166136261;
      for (let k = 3; k < pix.length; k += 4)
        if (pix[k] > 3) {
          const x = (k >> 2) % w,
            y = Math.floor(k / (4 * w));
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x);
          box[3] = Math.max(box[3], y);
          hash = Math.imul(hash ^ k ^ pix[k] ^ (pix[k - 1] << 8) ^ (pix[k - 2] << 16) ^ (pix[k - 3] << 24), 16777619);
          count++;
        }
      if (!count) throw Error("Empty canvas");
      low = Math.min(low, count);
      high = Math.max(high, count);
      return hash;
    }
    for (let i = 0; i <= frames; i++) {
      const start = now(),
        p = sample(sim, i),
        a = now();
      frame(g, r, p);
      const b = now();
      draws.push(b - a);
      const hash = snap();
      measure(i);
      hashes.push(hash);
      if (i < frames) records.add(hash);
      if (box[0] <= 0 || box[1] <= 0 || box[2] >= w - 1 || box[3] >= h - 1) if (!edges.length) edges.push(i);
      if (i % 40 === 0) {
        log("轮廓", r.name, i);
        await new Promise((done) => setTimeout(done, 0));
      }
    }
    const skew = [];
    for (const f of wanted) {
      frame(g, r, sample(sim, f));
      measure(f, true);
    }
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed % frames;
    };
    let seed = 532;
    for (let j = 0; j < 164; j++) {
      const k = random(),
        start = now(),
        p = sample(sim, k);
      times.push(now() - start);
      frame(g, r, p);
      if (snap() !== hashes[k]) skew.push(k);
    }
    const feedback = [];
    for (const [i, input] of [
      [12, { look: [-1, -1] }],
      [120, { look: [1, 1] }],
      [194, { blink: 1 }],
      [450, { blink: 1 }],
      [200, { drag: [-20, -11] }],
      [288, { drag: [24, 13] }],
    ]) {
      frame(g, r, sample(sim, i, input));
      feedback.push(snap() !== hashes[i]);
    }
    peopleData[r.id] = {
      unique: records.size,
      setup,
      firstSeekMs: worstSeek,
      firstSeekTicks: late.replay,
      warmSeekMs: describe(times),
      paintMs: describe(draws),
      probes: points,
      occupancy: [low, high],
      box,
      wh: [w, h],
      edges,
      loop: hashes[0] === hashes.at(-1),
      mismatch: skew,
      feedback,
      stats: sim.stats(),
    };
  }
  await post(report, run + "-visual");
  const actors = people.map((r) => avatar(r, 750, false));
  const scene = document.querySelector("section");
  for (const a of actors) scene.append(a.canvas);
  const clocks = [],
    ids = [],
    draw = [];
  const starts = now();
  await new Promise((resolve, reject) => {
    const begin = now();
    let last = -1;
    function animate(t) {
      try {
        const k = Math.floor((now() - begin) * 0.001 * Hz);
        if (k >= frames) {
          resolve();
          return;
        }
        if (k !== last) {
          const a = now();
          for (const { r, g, sim } of actors) frame(g, r, sample(sim, k));
          clocks.push(now());
          draw.push(now() - a);
          ids.push(k);
          last = k;
        }
        requestAnimationFrame(animate);
      } catch (err) {
        reject(err);
      }
    }
    requestAnimationFrame(animate);
  });
  const span = clocks.at(-1) - clocks[0];
  shelf?.dispose();
  report.timing = {
    draw: describe(draw),
    interval: describe(clocks.slice(1).map((v, i) => v - clocks[i])),
    rate: (1000 * (ids.length - 1)) / span,
    ids,
    clocks,
  };
  report.summary = {
    rate: report.timing.rate,
    ms: now() - starts,
    present: ids.length,
    pass: Object.values(peopleData).every(
      (r) => !r.edges.length && r.loop && !r.mismatch.length && r.feedback.every(Boolean),
    ),
  };
  return report;
}
