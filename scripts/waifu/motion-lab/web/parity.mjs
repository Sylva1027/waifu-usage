// Detect accidental drift between the portable viewer and the actual T1.8 post-process.
import { make, readback } from "./tools.mjs";
import { stage, fetcher } from "./stage.mjs";
import { sourcePose, sets } from "./sets.mjs";
const canvas = () => document.createElement("canvas");
export async function test({ q, log }) {
  const use = q.get("use") || "plus";
  const original = await make({ canvas: canvas(), use, exact: true });
  const visitor = await stage(canvas(), fetcher(use));
  const db = visitor.rig.schedule,
    items = [];
  for (const [a, clip] of Object.entries(db.clips)) {
    if (a in db.eyes) continue;
    for (const fraction of [0.11, 0.39, 0.88]) {
      const b = Math.floor(clip.length * fraction) + 1;
      items.push(sourcePose(db, a, b, fraction === 0.11 ? 0 : 0.6, fraction === 0.88, clip.length));
    }
  }
  for (const [, a, b, end, mark, closed] of Object.values(sets).flat()) {
    if (db.clips[a]) items.push(sourcePose(db, a, mark, 0, closed, end));
  }
  const x = new Uint8Array(800 * 800 * 4),
    y = new Uint8Array(x.length);
  let bad = 0,
    count = 0,
    peak = 0,
    pixels = 0;
  const cases = [];
  for (const item of items) {
    await original.show(item);
    await visitor.show(item);
    readback(original.E, x);
    readback({ g: visitor.g, w: 800, h: 800 }, y);
    let miss = 0,
      top = 0,
      n = 0;
    for (let i = 0; i < x.length; i++) {
      if (i % 4 === 3 && x[i]) n++;
      if (x[i] !== y[i]) {
        miss++;
        top = Math.max(top, Math.abs(x[i] - y[i]));
      }
    }
    if (!n) throw Error("Empty frame " + JSON.stringify(item));
    if (miss) {
      cases.push({ item, miss, top });
      bad += miss;
      peak = Math.max(peak, top);
    }
    count++;
    pixels += n;
    if (count % 20 === 0) log("核对", count, items.length, bad, peak);
  }
  visitor.dispose();
  original.rig.dispose();
  original.E.free();
  return { summary: { use, count, pixels, bad, peak, exceptions: cases.length }, cases };
}
