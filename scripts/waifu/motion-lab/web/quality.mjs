import { make, original, now, pose } from "./tools.mjs";
import { connect } from "/runtime/resources.js";
import { paintHomeActor } from "/probe/draw.js";
const canvas = () => document.createElement("canvas");
export function compare(a, b, w) {
  let n = 0,
    union = 0,
    inter = 0,
    mae = 0,
    grad = 0,
    base = 0,
    alpha = 0,
    pm = 0,
    hot = 0,
    worst = 0;
  const row = w * 4;
  if (a.length !== b.length) throw Error("Dimensions differ");
  for (let i = 0; i < a.length; i += 4) {
    const u = a[i + 3],
      v = b[i + 3];
    if (!u && !v) continue;
    let peak = Math.abs(u - v);
    for (let j = i; j < i + 3; j++) {
      const p = Math.abs(a[j] * u - b[j] * v) / 255;
      peak = Math.max(peak, p);
      pm += p;
    }
    if (peak > 20) hot++;
    worst = Math.max(worst, peak);
    if (Math.max(u, v) < 128) continue;
    union++;
    alpha += u - v;
    if (Math.min(u, v) >= 128) inter++;
    if (Math.min(u, v) < 250) continue;
    n++;
    for (let j = i; j < i + 3; j++) mae += Math.abs(a[j] - b[j]);
    if (i < row || i >= a.length - row || i % row < 4 || i % row >= row - 4) continue;
    for (const d of [row, 4])
      if (Math.min(a[i - d + 3], a[i + d + 3], b[i - d + 3], b[i + d + 3]) >= 250) {
        grad += Math.abs(a[i - d + 1] - a[i + d + 1]);
        base += Math.abs(b[i - d + 1] - b[i + d + 1]);
      }
  }
  if (!n || !base) throw Error("No actor");
  return [
    n,
    inter / union,
    mae / (3 * n),
    grad / base,
    alpha / (255 * union),
    pm / (3 * union),
    hot / union,
    worst,
  ].map((x) => +x.toFixed(7));
}
const columns = ["opaque", "iou", "mae", "gradient", "alpha", "premul", "over20", "max"];
function report(rows) {
  const fields = Object.keys(rows[0].pairs).filter((k) => rows.every((v) => v.pairs[k]));
  const stats = {};
  for (const key of fields) {
    const values = rows.map((r) => r.pairs[key]);
    stats[key] = Object.fromEntries(
      columns.map((k, i) => {
        const d = values.map((v) => v[i]).sort((a, b) => a - b);
        return [
          k,
          [d[0], d[~~(d.length * 0.5)], d.reduce((a, b) => a + b) / d.length, d[~~(d.length * 0.95)], d.at(-1)].map(
            (x) => +x.toFixed(7),
          ),
        ];
      }),
    );
  }
  return stats;
}
function select(db, q) {
  const groups = new Map();
  for (const [a, items] of Object.entries(db.clips)) {
    if (Object.hasOwn(db.eyes, a)) continue;
    const eye = "eye" + a,
      off = db.eyes[eye];
    for (let i = 0; i < items.length; i++) {
      const [tag, f] = items[i];
      if (!groups.has(tag)) groups.set(tag, []);
      const lid = off != null && i >= off && i < off + db.clips[eye].length ? [eye, i - off + 1] : null;
      groups.get(tag).push({ a, b: i + 1, tag, f, lid });
    }
  }
  const poses = [];
  for (const [tag, list] of groups) {
    if (q.has("tags") && !q.get("tags").split(",").includes(tag)) continue;
    list.sort((a, b) => a.f - b.f);
    const selected = new Map();
    for (const closed of [false, true]) {
      const valid = closed ? list.filter((s) => s.lid) : list;
      if (!valid.length) continue;
      const picks = q.has("all")
        ? valid
        : q.has("quick")
          ? [valid[valid.length >> 1]]
          : [valid[0], valid[valid.length >> 1], valid.at(-1)];
      for (const s of picks) selected.set(s.f + ":" + closed, { ...s, e: closed ? s.lid : null });
    }
    if (!q.has("quick"))
      for (const s of list) {
        if ((s.a === "air" && [115, 116].includes(s.b)) || (s.a === "land" && [81, 82].includes(s.b)))
          selected.set(s.f + ":false", { ...s, e: null });
      }
    poses.push(...[...selected.values()].sort((a, b) => a.f - b.f));
  }
  return poses;
}
async function atlas() {
  const owner = new AbortController();
  const pack = await connect("gemini", owner.signal);
  const [meta, path] = await Promise.all(
    ["/probe/manifest.json", "/probe/path.json"].map(async (key) => (await pack.read(key)).json()),
  );
  const pages = new Map();
  async function page(c, n) {
    const item = meta.clips[c].pages[Math.floor((n - 1) / meta.pageSize)];
    const [x, y, w, h, u, v] = item.frames[(n - 1) % meta.pageSize];
    if (!pages.has(item.key)) {
      if (pages.size >= 3) {
        const oldest = pages.keys().next().value;
        pages.get(oldest).close();
        pages.delete(oldest);
      }
      const r = await pack.read("/probe/art/" + item.key + ".webp");
      const src = r.atlasBitmap
        ? await r.atlasBitmap()
        : await createImageBitmap(await r.blob(), { premultiplyAlpha: "premultiply" });
      if (src.width !== item.w || src.height !== item.h) throw Error("Atlas dimensions");
      pages.set(item.key, src);
    }
    return [pages.get(item.key), x, y, w, h, u, v, w, h];
  }
  const c = canvas();
  c.height = c.width = 800;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  async function show({ a, b, e }) {
    ctx.clearRect(0, 0, 800, 800);
    ctx.drawImage(...(await page(a, b)));
    if (e) {
      const [x, y] = path[a][b].reflex;
      ctx.save();
      ctx.translate(x, y);
      ctx.clearRect(0, 0, 256, 144);
      ctx.drawImage(...(await page(...e)));
      ctx.restore();
    }
    return c;
  }
  return {
    show,
    path,
    close: () => {
      for (const v of pages.values()) v.close();
      owner.abort();
    },
  };
}
export async function test({ q, run, log, post }) {
  const start = now(),
    rows = [];
  const use = (q.get("uses") || "hi").split(",");
  const views = {};
  for (const key of use) views[key] = await make({ use: key });
  const db = views[use[0]].rig.schedule;
  if (!q.has("skipold")) views.axis = await original(db);
  const paper = q.has("p9") ? await atlas() : null;
  const poses = select(db, q);
  const W = canvas(),
    H = canvas();
  W.width = W.height = 800;
  const ctx = W.getContext("2d", { willReadFrequently: true });
  const z = Number(q.get("z") || 0.1543);
  function read(src, rect) {
    ctx.clearRect(0, 0, 800, 800);
    ctx.drawImage(src, 0, 0);
    const full = ctx.getImageData(0, 0, 800, 800).data;
    const face = rect ? ctx.getImageData(rect[0], rect[1], 256, 144).data : null;
    paintHomeActor(H, W, { z, x: 400, bottom: 620, theta: 0 });
    const home = H.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, H.width, H.height).data;
    return { full, home, face };
  }
  const result = {
    run,
    columns,
    rows,
    dpr: devicePixelRatio,
    z,
    msaa: views[use[0]].E.spp,
    hidden: document.hidden,
    total: poses.length,
  };
  result.bounds = {};
  const frameBounds = result.bounds;
  function grow(name, pixels) {
    let l = 800,
      r = 0,
      top = 800,
      bottom = 0;
    for (let y = 0; y < 800; y++) {
      const step = y * 3200 + 3;
      let first = 0,
        last = 799;
      while (first < 800 && pixels[step + 4 * first] <= 4) first++;
      if (first === 800) continue;
      while (last > first && pixels[step + 4 * last] <= 4) last--;
      if (first < l) l = first;
      if (last > r) r = last;
      if (y < top) top = y;
      bottom = y;
    }
    frameBounds[name] ??= [800, 800, 0, 0];
    const m = frameBounds[name];
    m[0] = Math.min(m[0], l);
    m[1] = Math.min(m[1], top);
    m[2] = Math.max(m[2], r);
    m[3] = Math.max(m[3], bottom);
  }
  document.addEventListener("visibilitychange", () => {
    result.hidden ||= document.hidden;
  });
  for (const item of poses) {
    const { a, b, e, tag, f } = item;
    const samples = {},
      pairs = {};
    const rect = paper && e ? paper.path[a][b].reflex : null;
    if (paper) samples.p9 = read(await paper.show(item), rect);
    for (const [key, v] of Object.entries(views)) {
      await v.show(item);
      samples[key] = read(v.E.canvas, rect);
      if (v.E.g.getError()) throw Error("WebGL " + key + " " + tag + " " + f);
    }
    const keys = Object.keys(samples);
    if (q.has("bounds")) grow(a, samples[use[0]].full);
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const l = keys[i],
          r = keys[j],
          basis = samples[l],
          newer = samples[r];
        const name = r + "-" + l;
        pairs[name] = compare(newer.full, basis.full, 800);
        pairs[name + "-home"] = compare(newer.home, basis.home, H.width);
        if (rect) pairs[name + "-eye"] = compare(newer.face, basis.face, 256);
      }
    rows.push({ a, b, eye: !!e, tag, f, pairs });
    if (rows.length % 8 === 1) {
      log(rows.length, "/", poses.length, tag, b, Math.round(now() - start) + "ms");
      await new Promise((r) => setTimeout(r, 0));
    }
    if (rows.length % (q.has("all") ? 400 : 50) === 0)
      await post(
        q.has("all") ? { completed: rows.length, total: poses.length, ms: now() - start } : result,
        run + "-partial",
      );
  }
  paper?.close();
  result.stats = report(rows);
  if (paper && rows.some((r) => r.eye)) result.closed = report(rows.filter((r) => r.eye));
  result.summary = {
    count: rows.length,
    eyes: rows.filter((r) => r.eye).length,
    parts: new Set(rows.map((r) => r.tag)).size,
    ms: Math.round(now() - start),
    home: Object.fromEntries(
      Object.entries(result.stats)
        .filter(([k]) => k.endsWith("home"))
        .map(([k, v]) => [k, v.mae[2]]),
    ),
  };
  result.release = {};
  for (const [k, v] of Object.entries(views)) {
    const before = v.E.meter.snapshot();
    const stats = v.rig?.stats();
    v.E.current.dispose();
    v.E.free();
    result.release[k] = { before, stats, after: v.E.meter.snapshot() };
  }
  return result;
}
