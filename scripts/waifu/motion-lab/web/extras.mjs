import { make, pose, now } from "./tools.mjs";
export async function test({ q, log }) {
  const s = await make({ use: q.get("use") || "plus" });
  const { E, rig } = s;
  const total = {},
    g = E.g;
  const t = now();
  const thumb = document.createElement("canvas");
  thumb.width = 3 * 224;
  thumb.height = 6 * 224;
  thumb.style.maxWidth = "100%";
  const ctx = thumb.getContext("2d");
  document.querySelector("section").prepend(thumb);
  let row = 0,
    n = 0;
  for (const key of rig.schedule.additional) {
    const steps = rig.schedule.clips[key].length;
    const frames = Math.round(steps * 1.25);
    total[key] = frames;
    for (let i = 0; i < frames; i++, n++) {
      const a = Math.floor(i * 0.8) + 1;
      await s.show(pose(key, a, a < steps ? ((i * 4) % 5) / 5 : 0));
      for (let j = 0; j < 3; j++)
        if (i === Math.floor(((j + 0.45) * frames) / 3)) {
          ctx.drawImage(E.canvas, 224 * j, 224 * row, 224, 224);
        }
      if (i % 48 === 0) {
        log(key, i, frames);
        if (g.getError() || g.isContextLost()) throw Error("WebGL " + key + " " + i);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    row++;
  }
  const ms = now() - t;
  const before = E.meter.snapshot(),
    cache = rig.stats();
  rig.dispose();
  E.free();
  E.canvas.hidden = true;
  return { summary: { total, n, ms, error: g.getError() }, before, cache, after: E.meter.snapshot() };
}
