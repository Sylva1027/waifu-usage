// Measure the union of visible pixels over every authored clip, including
// newly reconstructed instants. Keep the stage camera fixed within a clip.
import { stage, fetcher } from "./stage.mjs";
import { sets, atTime, sourcePose } from "./sets.mjs";
export async function test({ log, q }) {
  const v = await stage(document.createElement("canvas"), fetcher(q.get("use") || "jade-plus"));
  const { g, rig } = v,
    db = rig.schedule;
  const rgba = new Uint8Array(800 * 800 * 4);
  const boxes = {},
    thumbs = [],
    edges = [],
    all = [],
    clips = {};
  const bounds = (name, [l, t, r, b]) => {
    boxes[name] ??= [800, 800, 0, 0];
    const m = boxes[name];
    m[0] = Math.min(m[0], l);
    m[1] = Math.min(m[1], t);
    m[2] = Math.max(m[2], r);
    m[3] = Math.max(m[3], b);
  };
  function box() {
    let l = 800,
      t = 800,
      r = -1,
      b = -1;
    for (let k = 3; k < rgba.length; k += 4)
      if (rgba[k] > 4) {
        const y = Math.floor(k / 3200),
          x = (k - y * 3200) >> 2;
        t = Math.min(t, y);
        b = y;
        r = Math.max(r, x);
        l = Math.min(l, x);
      }
    if (t > b) throw Error("Empty pose");
    return [l, 799 - b, r, 799 - t];
  }
  const montage = document.createElement("canvas");
  const w = 192,
    h = 166,
    cols = 6;
  const pages = Object.values(sets).flat();
  montage.width = cols * w;
  montage.height = 8 * h;
  montage.style.maxWidth = "100%";
  const ctx = montage.getContext("2d");
  ctx.font = '14px "Microsoft YaHei"';
  document.querySelector("section").append(montage);
  const cards = q.has("cards");
  let k = 0;
  function thumb(item, tag) {
    const x = (k % cols) * w,
      y = Math.floor(k / cols) * h;
    ctx.fillStyle = k % 2 ? "#262940" : "#323652";
    ctx.fillRect(x, y, w, h);
    ctx.drawImage(v.canvas, x + 14, y - 6, 164, 164);
    ctx.fillStyle = "#f9e6ca";
    ctx.fillText(tag + " " + item.b, x + 8, y + h - 9);
    thumbs.push([k, tag, item.b]);
    k++;
  }
  for (const [tag, a, start, end, mark, closed] of pages) {
    const item = sourcePose(db, a, mark, 0, closed, end);
    await v.show(item);
    thumb(item, tag);
  }
  for (const [a, start, end] of [
    ["pounce", 1, 144],
    ["pointer", 795, 825],
    ["join", 208, 250],
    ["air", 1, 60],
  ]) {
    for (let j = 0; j < 6; j++) {
      const item = sourcePose(db, a, Math.round(start + ((end - start) * j) / 5), 0, false, end);
      await v.show(item);
      thumb(item, a);
    }
  }
  if (!cards)
    for (const [a, track] of Object.entries(db.clips)) {
      if (a in db.eyes || (q.has("only") && !db.additional.includes(a))) continue;
      const n = track.length,
        count = Math.ceil(n * 1.25);
      const reels = pages.filter((clip) => clip[1] === a);
      clips[a] = [];
      const list = clips[a];
      for (let i = 0; i < count; i++) {
        const { b, u } = atTime(i / 30, 30, 1, n);
        const item = sourcePose(db, a, b, u, false, n);
        await v.show(item);
        g.readPixels(0, 0, 800, 800, g.RGBA, g.UNSIGNED_BYTE, rgba);
        if (g.getError()) throw Error("Readback " + a);
        const m = box();
        list.push([b + u, ...m]);
        if (m[0] === 0 || m[1] === 0 || m[2] === 799 || m[3] === 799) edges.push([a, b, u, m]);
        bounds(a, m);
        for (const [key, , l, r] of reels) if (b >= l && b <= r) bounds(key, m);
        if (i % 40 === 0) {
          log(a, i, count);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      all.push([a, count]);
    }
  v.dispose();
  return {
    summary: { clips: all.length, n: all.reduce((n, [, m]) => n + m, 0), edges: edges.length, thumbs: thumbs.length },
    boxes,
    thumbs,
    edges,
    clips,
  };
}
