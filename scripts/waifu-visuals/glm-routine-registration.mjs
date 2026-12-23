// Offline verification of the two-pixel atlases, independent of source
// sheet bounds. Run after glm-routine-art and optionally the desktop film.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { clip, decode, measure } from "./diorama-registration.mjs";
import { rightFacing } from "./glm-routine-poses.mjs";
import { response } from "./glm-routine-cels.mjs";

const root = fileURLToPath(new URL("../../output/", import.meta.url));
const refs = fileURLToPath(
  new URL("../../docs/plans/2026-12-15-waifu-diorama/concepts/glm-routine-v1/", import.meta.url),
);
const base = `${root}glm-routine/art/`;
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const { poses, story } = read(`${base}manifest.json`);

function checkPounce() {
  const dir = `${root}glm-pounce-home/art/`;
  const original = read(`${dir}manifest.json`);
  assert.equal(original.frames.length, story.frames.length);
  const a = decode(dir + original.sheet),
    b = decode(base + story.sheet);
  let visible = 0;
  for (const [i, frame] of original.frames.entries()) {
    const { x, y, ...rest } = frame;
    const {
      x: u,
      y: v,
      region: [l, t, w, h],
      ...same
    } = story.frames[i];
    assert.deepEqual(rest, same);
    for (let j = 0; j < original.height; j++)
      for (let k = 0; k < original.width; k++) {
        const src = 4 * ((y + j) * a.width + x + k);
        const dst = 4 * ((v + j) * b.width + u + k);
        const inside = k >= l && k < l + w && j >= t && j < t + h;
        if (!a.data[src + 3] && (!inside || !b.data[dst + 3])) continue;
        if (!inside || a.data.readUInt32LE(src) !== b.data.readUInt32LE(dst))
          assert.fail(`Pounce crop changed visible pixels on ${frame.number}`);
        visible++;
      }
  }
  console.log(`${story.frames.length} original drawings, ${visible} visible pixels unchanged`);
}
checkPounce();

// Reference temple, then facial bounds, on a half resolution source.
// Use the occluded reference only after the tail has covered the muzzle.
function face(key, box, pitch) {
  const { data: pixels, width: w, height: h } = decode(`${refs + key}.png`, true);
  return { image: { pixels, w, h, left: -box[0] * pitch, top: -box[1] * pitch, pitch }, box };
}
const left = face("hug", [103, 55, 55, 4, 153, 107], 0.5);
const right = face("right", [153, 49, 110, 3, 195, 98], 0.51);
const curled = face("boots", [144, 62, 86, 8, 209, 103], 0.51 / 1.15);
const hidden = face("ball", [122, 87, 55, 28, 185, 117], 0.5 / 1.14);
const asleep = face("sleep", [220, 100, 169, 45, 266, 140], 0.5);
function ref(name) {
  const key = name.slice(0, -1),
    index = Number(name.at(-1)) - 1;
  if (key === "wary") return curled;
  if (key === "peek") return hidden;
  if (key === "twitch" || key === "cocoon") return asleep;
  return rightFacing(key, index) ? right : left;
}

const cache = new Map(),
  scores = new Map();
const limit = 3.5;
for (const [
  name,
  {
    sheet,
    src,
    dest: [x, y, w, h],
    head: [hx, hy],
  },
] of Object.entries(poses)) {
  if (!cache.has(sheet)) cache.set(sheet, decode(base + sheet));
  const { image, box } = ref(name);
  const pitch = w / src[2];
  assert(Math.abs(pitch - h / src[3]) < 0.001, `Stretched drawing ${name}`);
  const { loss, pct } = measure(image, clip(cache.get(sheet), src, x - hx, y - hy, pitch), box);
  assert(
    loss < 45 && Math.abs(pct - 100) < limit,
    `${name} needs a visual check, fit ${pct.toFixed(1)}%, error ${loss.toFixed(1)}`,
  );
  scores.set(name, pct);
}
const values = [...scores.values()];
console.log(`${scores.size} heads, ${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)}%`);

function stepSize(seq) {
  let prior,
    peak = 0;
  for (const id of seq) {
    if (!scores.has(id)) {
      assert(/^(H|P[0-9]+)$/.test(id), `Missing drawing ${id}`);
      prior = null;
      continue;
    }
    if (prior) {
      const step = Math.abs(scores.get(id) - scores.get(prior));
      peak = Math.max(peak, step);
      assert(step < limit, `${prior} -> ${id} ${step.toFixed(1)}pp`);
    }
    prior = id;
  }
  return peak;
}

let peak = 0;
for (const [site, mode] of [
  ["floor", "hug"],
  ["floor", "read"],
  ["floor", "nod"],
  ["model", "read"],
  ["chart", "nod"],
  ["pillow", "sleep"],
]) {
  for (const kind of ["head", "ear", "curl"])
    for (const right of [false, true]) peak = Math.max(peak, stepSize(response(site, mode, kind, right)));
}
console.log(`Contact takes, peak step ${peak.toFixed(1)}pp`);
if (process.argv.includes("--review"))
  for (const theme of ["dark", "light"]) {
    let peak = 0;
    for (const name of ["tour", "bed", "wake", "ground", "rim"]) {
      const records = read(`${base}../.film/${theme}/${name}.json`);
      assert(records.length > 0);
      peak = Math.max(peak, stepSize(records.map((r) => r.cel)));
    }
    console.log(`${theme} film, peak within-shot step ${peak.toFixed(1)}pp`);
  }
