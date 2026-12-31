// Reproducible contact sheets from the actual renderers, without source images.
// Raw pixels in matched panels are sampled with identical maps.
import { original } from "./tools.mjs";
import { stage, fetcher } from "./stage.mjs";
import { sets, sourcePose } from "./sets.mjs";
import { score, people } from "./source/score.mjs";
import { dynamics } from "./source/clock.mjs";
import { paint } from "./source/draw.mjs";
import { booklet, createShelf } from "./source/binding.mjs";
import { author } from "./kit/props.mjs";
const surface = (w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};
function background(c, light = false) {
  const g = c.getContext("2d"),
    w = c.width,
    h = c.height;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, light ? "#c9d8ff" : "#17182f");
  sky.addColorStop(1, light ? "#faecea" : "#565083");
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let j = 0; j < 315; j++) {
    g.fillStyle = `rgba(${light ? "95,83,180" : "245,240,255"},${0.12 + 0.071 * (j % 5)})`;
    g.beginPath();
    g.arc((j * 7919) % w, (j * 313 + 77 * Math.sin(j * 44)) % h, 0.6 + (j % 9) * 0.14, 0, 7);
    g.fill();
  }
  g.fillStyle = light ? "#332e57" : "#fff2dd";
  g.textAlign = "center";
  g.font = '23px "Microsoft YaHei UI",sans-serif';
  g.imageSmoothingQuality = "high";
  return g;
}
function region(canvas) {
  const copy = surface(800, 800),
    g = copy.getContext("2d");
  g.drawImage(canvas, 0, 0);
  const v = g.getImageData(0, 0, 800, 800).data;
  let a = 800,
    b = 800,
    c = 0,
    d = 0;
  for (let i = 0; i < v.length; i += 4) {
    if (v[i + 3] < 9) continue;
    const x = (i >> 2) % 800,
      y = Math.floor(i / 3200);
    a = Math.min(x, a);
    b = Math.min(y, b);
    c = Math.max(c, x);
    d = Math.max(d, y);
  }
  return [a, b, c, d];
}
export async function test({ run, post, log, q }) {
  const info = {};
  async function save(c, id) {
    const blob = await new Promise((resolve) => c.toBlob(resolve));
    await post(await blob.arrayBuffer(), run + "-" + id, true);
    info[id] = [c.width, c.height, blob.size];
    log(id, blob.size);
  }
  const r = await stage(surface(800, 800), fetcher("opal-plus")),
    db = r.rig.schedule;
  const old = await original(db, surface(800, 800));
  const sheet = surface(1500, 944),
    g = background(sheet);
  const { demo, extra, stress } = sets;
  const chosen = [demo[0], demo[2], demo[4], demo[6], stress[1], extra[2]];
  for (const [k, [name, a, b, end, mark, closed]] of chosen.entries()) {
    const item = sourcePose(db, a, mark, [0.2, 0.4, 0.8, 0.6, 0, 0.8][k], closed, end);
    await r.show(item);
    const [l, t, j, h] = region(r.canvas);
    const s = Math.min(405 / (j - l), 366 / (h - t)),
      x = 250 + 500 * (k % 3),
      y = 217 + 461 * Math.floor(k / 3);
    g.drawImage(r.canvas, x - (s * (j + l)) / 2, y - (s * (h + t)) / 2, 800 * s, 800 * s);
    g.fillText(name, x, y + 222);
  }
  await save(sheet, "gemini");
  // Every pixel from each column is in the same coordinate system. The two
  // exceptional candidates are selected by *independent* full-corpus statistics.
  const pairs = [stress[0], stress[1], stress[2], demo[5]];
  const grid = surface(1410, 1588),
    ctx = background(grid, true);
  const labels = ["T1.8", "Gemini 30", "| Δ RGBA | × 8"];
  for (let j = 0; j < 3; j++) ctx.fillText(labels[j], 235 + j * 470, 43);
  info.cases = [];
  for (const [k, [name, a, b, end, mark, closed]] of pairs.entries()) {
    const item = sourcePose(db, a, mark, 0, closed, end);
    await old.show(item);
    await r.show(item);
    const sets = [old.E.canvas, r.canvas];
    const [l, t, h, z] = region(r.canvas);
    const s = Math.min(405 / (h - l), 305 / (z - t)),
      y = 224 + k * 380;
    const images = sets.map((src) => {
      const proxy = surface(800, 800),
        g = proxy.getContext("2d");
      g.drawImage(src, 0, 0);
      return g.getImageData(0, 0, 800, 800).data;
    });
    const d = surface(800, 800),
      gd = d.getContext("2d"),
      output = gd.createImageData(800, 800);
    const [u, v] = images;
    for (let i = 0; i < u.length; i += 4) {
      const alpha = Math.abs(u[i + 3] - v[i + 3]);
      for (let j = 0; j < 3; j++) {
        const err = Math.abs((u[i + j] * u[i + 3]) / 255 - (v[i + j] * v[i + 3]) / 255);
        output.data[i + j] = Math.min(255, 8 * Math.max(alpha, err));
      }
      output.data[i + 3] = 255;
    }
    gd.putImageData(output, 0, 0);
    sets.push(d);
    for (let j = 0; j < 3; j++) {
      ctx.save();
      const x = 235 + j * 470;
      ctx.beginPath();
      ctx.rect(x - 223, y - 164, 446, 328);
      ctx.clip();
      if (j === 2) {
        ctx.fillStyle = "#000";
        ctx.fillRect(x - 223, y - 164, 446, 328);
      }
      ctx.drawImage(sets[j], x - (s * (l + h)) / 2, y - (s * (t + z)) / 2, 800 * s, 800 * s);
      ctx.restore();
    }
    ctx.fillStyle = "#32294a";
    ctx.fillText(name + " · " + a + " " + mark + (closed ? " · 闭眼" : ""), 705, y + 201);
    info.cases.push(item);
  }
  await save(grid, "errors");
  old.E.current.dispose();
  old.E.free();
  // The old T1.8 clock has no corresponding fractional poses. Compare
  // two actual 30 Hz players, synchronized to the same subframe.
  const prior = await stage(surface(800, 800), fetcher("wax"));
  const examples = [
    ["松手着陆", "land", 81, 0.8, 400, 449],
    ["悬空", "air", 115, 0.4, 400, 336],
    ["松开", "release", 38, 0.6, 406, 359],
    ["眨眼", "join", 125, 0.8, 401, 351],
  ];
  const face = surface(1328, 1268),
    line = background(face);
  for (const [i, t] of ["上一源姿势", "按网格插值", "按曲线重建", "下一源姿势"].entries())
    line.fillText(t, 166 + i * 332, 47);
  info.deltas = [];
  for (const [k, [label, a, b, u, x, y]] of examples.entries()) {
    const top = 79 + 291 * k;
    const rect = [x - 80, y - 59, 160, 118];
    const images = [];
    for (const [j, [player, mark, t]] of [
      [r, b, 0],
      [prior, b, u],
      [r, b, u],
      [r, b + 1, 0],
    ].entries()) {
      const item = sourcePose(db, a, mark, t, false, b + 1);
      await player.show(item);
      const copy = surface(160, 118),
        g = copy.getContext("2d");
      g.drawImage(player.canvas, ...rect, 0, 0, 160, 118);
      images.push(g.getImageData(0, 0, 160, 118).data);
      line.drawImage(copy, 332 * j + 6, top, 320, 236);
    }
    let peak = 0,
      changed = 0;
    for (let i = 0; i < images[1].length; i += 4) {
      let v = 0;
      for (let j = i; j < i + 3; j++) v = Math.max(v, Math.abs(images[1][j] - images[2][j]));
      if (v > 20) changed++;
      peak = Math.max(peak, v);
    }
    line.fillText(`${label}    ${a}   ${b}  →  ${b + u}  →  ${b + 1}`, 664, top + 271);
    info.deltas.push({ a, b, u, rect, peak, changed });
  }
  await save(face, "expressions");
  prior.dispose();
  r.dispose();
  const plate = surface(1536, 1004),
    h = background(plate);
  const prop = createShelf(await author());
  const page = surface(750, 720);
  const pc = page.getContext("2d");
  for (const [i, r] of people.entries()) {
    const sim = dynamics(r);
    for (const [j, [f, read, drag]] of [
      [134, false],
      [289, false],
      [280, true],
      [299, true, [21, 3]],
    ].entries()) {
      const state = sim.advance(f, { prop: read ? booklet(f / 30) : undefined, drag });
      const v = { w: 220, h: 268, x: state.x + (j === 0 ? 15 : drag ? 11 : 0), y: 256 };
      paint(pc, r, state, { viewport: v, drawProp: prop.drawProp });
      const x = 192 + j * 384,
        y = i * 488 + 222;
      h.save();
      h.beginPath();
      h.rect(x - 192, y - 222, 384, 441);
      h.clip();
      h.drawImage(page, x - 231, y - 222, 462, 444);
      h.restore();
      h.fillText([r.name + " · 跃步", "信封", "日光书页", "拖动书册"][j], x, y + 246);
    }
  }
  prop.dispose();
  await save(plate, "messengers");
  return info;
}
