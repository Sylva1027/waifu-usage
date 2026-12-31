import { make, original, readback, pose, now } from "./tools.mjs";
export async function test({ q, log }) {
  const s = await make({ capture: true });
  const a = q.get("clip") || "stride",
    b = Number(q.get("frame") || 31);
  const item = pose(a, b, Number(q.get("u") || 0), q.has("eye") ? ["eyestride", b] : undefined);
  const t = now(),
    c = await s.show(item);
  const left = readback(s.E),
    spent = now() - t;
  const o = { info: s.info, boot: s.boot, spent, stats: s.rig.stats(), meter: s.E.meter.snapshot(), camera: c };
  log("已渲染", o);
  if (!q.has("solo")) {
    const old = await original(s.rig.schedule);
    const ref = await old.show(item);
    const right = readback(old.E);
    let sum = 0,
      mx = 0,
      mae = 0,
      n = 0,
      over = 0;
    for (let i = 0; i < left.length; i += 4) {
      if (!left[i + 3] && !right[i + 3]) continue;
      n++;
      let v = 0;
      for (let j = i; j < i + 4; j++) v = Math.max(v, Math.abs(left[j] - right[j]));
      sum += v * v;
      mx = Math.max(mx, v);
      mae += v;
      if (v > 20) over++;
    }
    Object.assign(o, { ref, active: n, rmse: Math.sqrt(sum / n), mae: mae / n, mx, over });
  }
  return o;
}
