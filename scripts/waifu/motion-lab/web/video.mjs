// WebCodecs has to reconstruct prediction dependencies even when a reaction interrupts playback.
import { make, now, pose } from "./tools.mjs";
import { metrics } from "./speed.mjs";
import { compare } from "./quality.mjs";
import { readFilm, compositor } from "./ivf.mjs";
import { takes } from "./record.mjs";
import { paintHomeActor } from "/probe/draw.js";
function background(a, b, l) {
  let n = 0,
    sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const x = a[i + 3],
      y = b[i + 3];
    if (x < 10 && y < 10) continue;
    n++;
    for (let j = i; j < i + 3; j++) sum += Math.abs((a[j] - l) * x - (b[j] - l) * y);
  }
  return sum / (255 * 3 * n);
}
const canvas = () => {
  const c = document.createElement("canvas");
  c.width = c.height = 800;
  return c;
};
const ctx = (c) => c.getContext("2d", { willReadFrequently: true });
const pixels = (c) => ctx(c).getImageData(0, 0, c.width, c.height).data;
function capture(c) {
  const home = canvas();
  paintHomeActor(home, c, { z: 0.1543, x: 400, bottom: 620, theta: 0 });
  return { full: pixels(c), home: pixels(home), w: home.width };
}
function delta(a, b) {
  return {
    full: compare(a.full, b.full, 800),
    home: compare(a.home, b.home, b.w),
    light: background(a.home, b.home, 241),
    dark: background(a.home, b.home, 24),
  };
}
async function bench(key, refs, sw) {
  const t0 = now();
  const { info, config, packets } = await readFilm(key);
  const fetchMs = now() - t0;
  if (!window.VideoDecoder) return { key, available: false };
  if (sw) config.hardwareAcceleration = "prefer-software";
  const available = (await VideoDecoder.isConfigSupported(config)).supported;
  if (!available) return { key, available };
  const compose = compositor(info),
    target = ctx(canvas());
  const costs = [],
    items = [],
    times = [],
    seek = [],
    depth = [];
  let error,
    first,
    last,
    output = 0,
    kind = "speed",
    start = now();
  const decoder = new VideoDecoder({
    output(frame) {
      try {
        const i = Math.round((frame.timestamp * 30) / 1e6);
        first ??= now() - start;
        if (kind === "quality") {
          const t = now();
          compose(frame, target);
          costs.push(now() - t);
          if (refs.has(i)) items.push({ i, ...delta(capture(target.canvas), refs.get(i)) });
        }
        output++;
        last = i;
      } finally {
        frame.close();
      }
    },
    error(e) {
      error = e;
    },
  });
  const decode = async (from, to) => {
    const t = now();
    const initial = output;
    for (let i = from; i <= to; i++) decoder.decode(new EncodedVideoChunk(packets[i]));
    await decoder.flush();
    if (error) throw error;
    if (last !== to || output - initial !== to - from + 1)
      throw Error("Output order or count " + key + " " + from + " to " + to);
    return now() - t;
  };
  decoder.configure(config);
  try {
    const throughput = await decode(0, packets.length - 1);
    kind = "seek";
    for (let j = 0; j < 27; j++) {
      const i = (13 + j * 113) % packets.length;
      const from = info.keys.findLast((n) => n <= i);
      seek.push(await decode(from, i));
      depth.push(i - from + 1);
    }
    kind = "quality";
    // Run the actual per-frame canvas reconstruction. Pixel comparisons are timed separately.
    for (let j = 0; j < info.keys.length; j++) {
      const end = (info.keys[j + 1] || packets.length) - 1;
      times.push(await decode(info.keys[j], end));
    }
    if (items.length !== refs.size) throw Error("Missing comparison samples");
    return {
      key,
      available,
      bytes: info.bytes,
      fetchMs,
      first,
      throughput,
      fps: (1000 * packets.length) / throughput,
      frames: info.frames,
      compose: metrics(costs),
      seek: metrics(seek),
      depth: metrics(depth),
      items,
    };
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
}
export async function test({ q, log, post, run }) {
  const result = { rows: [], summary: {}, dpr: devicePixelRatio };
  const s = await make({ use: q.get("use") || "mint" });
  const c = canvas(),
    g = ctx(c);
  for (const reel of q.get("reels").split(",")) {
    const [tag, begin, n] = takes[reel];
    const refs = new Map();
    const count = Number(q.get("count") || 13);
    for (let k = 0; k < count; k++) {
      const i = Math.round(((n - 1) * (k + 0.5)) / count);
      await s.show(pose(tag, begin + Math.floor((i * 4) / 5), ((i * 4) % 5) / 5));
      g.clearRect(0, 0, 800, 800);
      g.drawImage(s.E.canvas, 0, 0);
      refs.set(i, capture(c));
    }
    for (const opt of q.get("opts").split(",")) {
      const next = "films-" + reel + "-" + opt;
      log("解码与跳播", next);
      try {
        const row = await bench(next, refs, q.has("sw"));
        result.rows.push(row);
        result.summary[next] = row.available
          ? [
              Math.round(row.fps),
              Math.round(row.seek.p95 * 10) / 10,
              +(row.items.reduce((a, v) => a + v.home[2], 0) / row.items.length).toFixed(3),
            ]
          : "unavailable";
      } catch (e) {
        result.rows.push({ key: next, error: String(e), stack: e.stack });
        result.summary[next] = "error";
      }
      await post(result, run + "-partial");
    }
  }
  s.rig.dispose();
  s.E.free();
  return result;
}
