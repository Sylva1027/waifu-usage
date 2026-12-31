import { Studio, openGLM } from "/glm18/home.mjs";
import { library } from "./glm-stage.mjs";
import { reconstruction } from "/v23/lib/focus.js";
import { compare } from "./quality.mjs";
const now = () => performance.now();
const pause = () => new Promise((r) => setTimeout(r, 0));
const scratch = document.createElement("canvas");
const ctx = scratch.getContext("2d", { willReadFrequently: true });
function pixels(canvas, m) {
  const image = canvas.transferToImageBitmap();
  if (scratch.width < m.sw || scratch.height < m.sh) {
    scratch.width = 464;
    scratch.height = 544;
  }
  ctx.clearRect(0, 0, 464, 544);
  ctx.drawImage(image, 0, 0);
  image.close();
  return ctx.getImageData(0, 0, m.sw, m.sh).data;
}
function home(a, b, m) {
  const z = 9 * Math.max(0.81, Math.min(1, innerWidth / 1710)) * devicePixelRatio;
  const w = m.w * z,
    h = m.h * z,
    cw = Math.ceil(w) + 5,
    ch = Math.ceil(h) + 8;
  const dx = 2 + m.x * z - Math.floor(m.x * z),
    dy = 2 + m.y * z - Math.floor(m.y * z);
  const down = reconstruction(m.sw, m.sh, { w, h, cw, ch, dx, dy });
  const scale = (u) => down(u, new Uint8ClampedArray(cw * ch * 4));
  return compare(scale(a), scale(b), cw);
}
async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw Error("GLM reference " + url + " " + r.status);
  return r.json();
}
function distribution(rows, field, col) {
  const u = rows.map((a) => a[field][col]).sort((a, b) => a - b);
  return [
    u[0],
    u[Math.floor(u.length / 2)],
    u.reduce((x, y) => x + y, 0) / u.length,
    u[Math.floor(u.length * 0.95)],
    u.at(-1),
  ];
}
export async function test({ q, post, run, log }) {
  const start = now(),
    use = q.get("use") || "azure";
  const actor = () => new Studio(new OffscreenCanvas(1, 1));
  const a = actor(),
    b = actor();
  const [s, v, { version }] = await Promise.all([
    q.has("parity") ? library(a, use, q.has("same")) : openGLM(a),
    library(b, use, !q.has("dense")),
    json("/packs/glm/index.json"),
  ]);
  const meta = await json("/packs/glm/" + version + "/v23/manifest.json");
  const data = {
    use,
    parity: q.has("parity"),
    already: now() - start,
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    hidden: document.hidden,
    rows: [],
  };
  document.addEventListener("visibilitychange", () => (data.hidden ||= document.hidden));
  const id = q.get("only");
  const { frames, parts } = v.db;
  const list = [];
  for (const name of v.index.ids) {
    if (id && !id.split(",").includes(name)) continue;
    const keys = Object.keys(frames).filter((k) => parts[frames[k][0]] === name);
    const sample = q.has("all")
      ? keys
      : q.has("quick")
        ? [keys[keys.length >> 1]]
        : [keys[0], keys[keys.length >> 1], keys.at(-1)];
    if (!q.has("all") && !q.has("quick")) {
      const exp = keys.find((k) => k.startsWith("47:") && frames[k][2] !== 0);
      if (exp && !sample.includes(exp)) sample.push(exp);
    }
    for (const k of sample) list.push([name, ...k.split(":").map(Number)]);
  }
  if (!list.length) throw Error("Empty test set");
  const thumbnails = document.querySelector("section");
  let cold,
    peakA = 0,
    peakB = 0;
  const parity = { pixels: 0, different: 0, frames: 0 };
  for (const [i, [name, c, f]] of list.entries()) {
    const m = meta.frames[c][f];
    await Promise.all([s.prepare(c, f), v.prepare(c, f)]);
    const before = now();
    const x = pixels(s.draw(c, f, m), m);
    const between = now();
    const y = pixels(v.draw(c, f, m), m);
    const after = now();
    if (data.parity) {
      const left = new Uint32Array(x.buffer),
        right = new Uint32Array(y.buffer);
      parity.pixels += left.length;
      let changed = 0;
      for (let r = 0; r < left.length; r++)
        if (left[r] !== right[r]) {
          changed++;
          if (!parity.first) parity.first = [c, f, r, left[r], right[r]];
        }
      parity.different += changed;
      if (changed) parity.frames++;
    }
    if (!i) cold = after - start;
    data.rows.push({
      name,
      c,
      f,
      full: compare(y, x, m.sw),
      home: home(y, x, m),
      ms: [between - before, after - between],
    });
    if (i === 0 || (q.has("quick") && i <= 5)) {
      for (const rgba of [x, y]) {
        const pic = document.createElement("canvas");
        pic.width = m.sw;
        pic.height = m.sh;
        pic.getContext("2d").putImageData(new ImageData(rgba, m.sw, m.sh), 0, 0);
        thumbnails.append(pic);
      }
      thumbnails.append(document.createElement("br"));
    }
    for (const E of [a, b]) {
      const status = E.g.getError();
      if (status || E.g.isContextLost()) throw Error("Draw GLM " + c + " " + f + " " + status);
    }
    peakA = Math.max(peakA, a.meter.snapshot().peak);
    peakB = Math.max(peakB, b.meter.snapshot().peak);
    if (i % 22 === 0) {
      log(i, "/", list.length, name, c, f, Math.round(now() - start));
      await pause();
    }
    if (i % 400 === 399) await post({ i, name, n: list.length, ms: now() - start }, run + "-partial");
  }
  const summary = { ms: now() - start, n: data.rows.length, peakA, peakB, cold };
  if (data.parity) summary.parity = parity;
  for (const k of ["home", "full"])
    summary[k] = {
      iou: distribution(data.rows, k, 1),
      mae: distribution(data.rows, k, 2),
      grad: distribution(data.rows, k, 3),
    };
  data.summary = summary;
  data.status = [s.stats(), v.stats()];
  s.dispose();
  v.dispose();
  data.release = [a.meter.snapshot(), b.meter.snapshot()];
  return data;
}
