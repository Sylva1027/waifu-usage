// Short native 30 Hz reference reels, displayed from this same rig. The transfer
// buffer is raw bottom-up, premultiplied sRGB RGBA8 with a fixed 800 px canvas.
import { make, readback, now, pose } from "./tools.mjs";
export const takes = {
  swing: ["swing", 1, 359],
  dream: ["dream", 120, 240],
  jump: ["hopR", 1, 190],
  sit: ["release", 65, 219],
  pet: ["pet", 194, 235],
  lift: ["air", 63, 118],
  mount: ["mount", 1, 267],
  walk: ["stride", 1, 164],
  land: ["land", 1, 133],
};
export async function test({ q, log, post, run }) {
  const begin = now(),
    s = await make({ use: q.get("use") || "mint" });
  const { rig, E } = s,
    g = E.g,
    items = {};
  const block = 8,
    bytes = 800 * 800 * 4;
  const memory = new Uint8Array(bytes * block);
  let n = 0;
  for (const key of q.get("reels").split(",")) {
    const [tag, start, frames] = takes[key];
    if (start + Math.ceil((frames - 1) * 0.8) > rig.schedule.clips[tag].length) throw Error(key + " too long");
  }
  for (const key of q.get("reels").split(",")) {
    const [tag, start, frames] = takes[key],
      list = [];
    const seen = new Set();
    for (let i = 0; i < frames; i++) {
      const b = start + Math.floor((i * 4) / 5),
        item = pose(tag, b, ((i * 4) % 5) / 5);
      seen.add(rig.schedule.clips[tag][b - 1][0]);
      await s.show(item);
      const offset = (i % block) * bytes;
      readback(E, memory.subarray(offset, offset + bytes));
      if (i % block === block - 1 || i === frames - 1) {
        const name = run + "-" + key + "-" + Math.floor(i / block);
        await post(memory.subarray(0, offset + bytes), name, true);
        list.push(name);
        log(key, i + 1, "/", frames, Math.round(now() - begin));
      }
    }
    n += frames;
    items[key] = { tag, start, frames, segments: [...seen], list };
    await post(items[key], run + "-" + key);
  }
  const error = g.getError(),
    before = E.meter.snapshot();
  rig.dispose();
  E.free();
  return {
    items,
    summary: { frames: n, ms: now() - begin, bytes: bytes * n, capture: "RGBA8 premultiplied bottom-up", error },
    before,
    after: E.meter.snapshot(),
  };
}
