import { accept } from "./kit/spec.mjs";
import { performanceTrack } from "./kit/movement.mjs";
import { studio } from "./kit/render.mjs";
import { author } from "./kit/props.mjs";

const pause = () => new Promise((r) => setTimeout(r, 0));
const summary = (arr) => {
  const a = arr.slice().sort((x, y) => x - y);
  const get = (f) => +a[Math.floor(a.length * f)].toFixed(4);
  return { p50: get(0.5), p95: get(0.95), p99: get(0.99), max: a.at(-1) };
};
export async function test({ log, q, post, run }) {
  const spec = accept(await author()),
    total = spec.duration * spec.Hz;
  const canvas = document.createElement("canvas");
  document.querySelector("section").append(canvas);
  const d = Number(q.get("dim") || 432);
  canvas.width = d;
  canvas.height = d;
  const { gl, render, dispose } = studio(canvas);
  const bytes = new Uint8Array(d * d * 4);
  const pixels = new Uint32Array(bytes.buffer);
  const now = () => performance.now();
  const report = { parts: {}, dim: d, samples: gl.getParameter(gl.SAMPLES) };
  const extent = () => {
    gl.readPixels(0, 0, d, d, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.getError() || gl.isContextLost()) throw Error("GPU frame failed");
    let maxX = 0,
      maxY = 0,
      minX = d,
      minY = d,
      count = 0,
      h = 567;
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      if (p >>> 24 < 42) continue;
      const x = i % d,
        y = (i / d) | 0;
      count++;
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      h = Math.imul(16777619, h ^ (p + i));
    }
    return { count, h, edge: Math.min(minX, minY, d - 1 - maxX, d - 1 - maxY) };
  };
  let unique = 0,
    worst = d,
    seeks = 0,
    mismatch = 0,
    checks = 0;
  const tracks = spec.props.map((p) => performanceTrack(p, spec));
  for (const [n, p] of spec.props.entries()) {
    const player = tracks[n];
    const seq = [],
      sizes = [],
      distances = [],
      cpu = [],
      submit = [];
    let transfer = 0;
    for (let f = 0; f < total; f++) {
      const t = now();
      const a = render(player.display(f));
      cpu.push(a.elapsed);
      submit.push(now() - t);
      const { count, h, edge } = extent();
      if (!count) throw Error("No " + p.id);
      seq.push(h);
      sizes.push(count);
      distances.push(edge);
      transfer += a.sizeUploaded;
      if (f % 40 === 0) {
        log(p.title, f, "/", total);
        await pause();
      }
    }
    let diff = 0;
    for (let i = 0; i < 29; i++) {
      const f = (13 + i * 97) % total;
      render(player.display(f));
      const a = extent();
      diff += +(a.h !== seq[f]);
      seeks++;
    }
    const loop = player.display(total);
    render(loop);
    const repeat = extent();
    for (let i = 0; i < 42; i++) {
      const pose = player.display((i * 97) % total, i % 2);
      render(pose, 0.31 * i, 0.59 * Math.sin(0.22 * i));
      const { count, edge } = extent();
      if (!count) throw Error("Empty orbit");
      distances.push(edge);
      checks++;
    }
    const num = new Set(seq).size;
    unique += num;
    worst = Math.min(worst, ...distances);
    mismatch += diff;
    report.parts[p.id] = {
      unique: num,
      repeat: repeat.h === seq[0],
      minPixels: Math.min(...sizes),
      maxPixels: Math.max(...sizes),
      minEdge: Math.min(...distances),
      transfer,
      meshMs: summary(cpu),
      submitMs: summary(submit),
      seekDrift: diff,
    };
  }
  if (q.has("poster")) {
    const poster = document.createElement("canvas");
    poster.width = 1560;
    poster.height = 976;
    const w = poster.width,
      h = poster.height,
      g = poster.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#15172d");
    sky.addColorStop(1, "#3a345e");
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (let j = 0; j < 210; j++) {
      g.fillStyle = "rgba(255,235,255," + (0.22 + 0.1 * (j % 5)) + ")";
      g.beginPath();
      g.arc((j * 7919) % w, (j * 313 + Math.sin(j * 44) * 83) % h, 0.6 + (j % 9) * 0.12, 0, 7);
      g.fill();
    }
    canvas.width = canvas.height = 840;
    for (let i = 0; i < 6; i++) {
      const x = 260 + (i % 3) * 520,
        y = 213 + Math.floor(i / 3) * 474;
      const glow = g.createRadialGradient(x, y, 0, x, y, 240);
      glow.addColorStop(0, "#b1baff36");
      glow.addColorStop(1, "#c8beff00");
      g.fillStyle = glow;
      g.fillRect(x - 246, y - 230, 492, 460);
      render(tracks[i].display([17, 111, 20, 2, 18, 112][i]));
      g.drawImage(canvas, x - 221, y - 209, 442, 442);
      g.fillStyle = "#fff0de";
      g.textAlign = "center";
      g.font = '24px "Microsoft YaHei UI",sans-serif';
      g.fillText(spec.props[i].title, x, y + 243);
    }
    const blob = await new Promise((r) => poster.toBlob(r));
    await post(await blob.arrayBuffer(), run + "-poster", true);
  }
  if (q.has("play")) {
    canvas.width = canvas.height = 960;
    const timings = [],
      submits = [];
    let start,
      prev = -1;
    await new Promise((resolve, reject) => {
      function tick(t) {
        try {
          start ??= t;
          const f = Math.floor(((t - start) * spec.Hz) / 1000 + 0.000001);
          if (f >= total * 6) {
            resolve();
            return;
          }
          if (f !== prev) {
            const before = now();
            render(tracks[Math.floor(f / total)].display(f % total));
            const end = now();
            submits.push(end - before);
            timings.push([f, end]);
            prev = f;
          }
          requestAnimationFrame(tick);
        } catch (e) {
          reject(e);
        }
      }
      requestAnimationFrame(tick);
    });
    const rate = ((timings.length - 1) * 1000) / (timings.at(-1)[1] - timings[0][1]);
    report.play = {
      dim: canvas.width,
      rate,
      count: timings.length,
      misses: total * 6 - timings.length,
      interval: summary(timings.slice(1).map(([f, t], i) => t - timings[i][1])),
      submit: summary(submits),
    };
  }
  dispose();
  report.summary = { unique, total: total * 6, seeks, mismatch, checks, worst, rate: report.play?.rate };
  return report;
}
