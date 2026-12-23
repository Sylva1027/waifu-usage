// Run after gemini-star-map.mjs --home-art. This reads the packed WebPs only.
// Fit each seated head to one reference per perch. A raised tail changes the
// crop and a nod rotates the ears, so neither sprite bounds nor width suffice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { timing as swing } from "./gemini-swing-cels.mjs";
import { timing as idle } from "./gemini-idle-c-cels.mjs";
import { timing as ledge } from "./gemini-ledge-cels.mjs";
import { approach, hissTrack, petTrack } from "./gemini-touch-motion.mjs";
import { clip, decode, measure } from "./diorama-registration.mjs";

const dir = fileURLToPath(new URL("../../output/gemini-home/art/", import.meta.url));
const { sprites, takes, reactions, swingCount } = JSON.parse(readFileSync(`${dir}manifest.json`));
const sheets = new Map();
function sheetFor(key) {
  if (!sheets.has(key)) sheets.set(key, decode(`${dir + key}.webp`));
  return sheets.get(key);
}
function crop([key, ...rect], left, top, pitch) {
  return clip(sheetFor(key), rect, left, top, pitch);
}
function sprite(id) {
  const {
    art,
    pos: [x, y, w, h],
  } = sprites[id];
  // The upper perch uses carrier coordinates, C uses the full plate.
  // Convert both to CSS pixels at the 1036.8px reference plate width.
  const W = (id < swingCount ? 214 : 1000) * 1.0368,
    H = (id < swingCount ? 724 : 960) * 1.0368;
  const pitch = (w * W) / art[3];
  assert(Math.abs(pitch - (h * H) / art[4]) < 0.001, `Stretched sprite ${id}`);
  return crop(art, x * W, y * H, pitch);
}
const sleep = ledge.frames.slice(ledge.sleepLoop);
function rim(name) {
  // All sleeping cels share the same forearm anchor and scale, including touches.
  const sheet = `rim-${name.slice(0, -1)}`,
    n = Number(name.at(-1)) - 1;
  const side = sheetFor(sheet).width / 3;
  return crop([sheet, (n % 3) * side, Math.floor(n / 3) * side, side, side], 0, 0, (512 * sleep[0].s) / side);
}

const names = new Map([
  ...takes.swing.map((id, n) => [id, swing.cels[n]]),
  ...takes["idle-c"].map((id, n) => [id, idle.frames[n].cel]),
  ...Object.entries(reactions).map(([name, id]) => [id, name]),
]);
const series = (sheet, order = "123456") => [...order].map((i) => reactions[sheet + i]);
// Review thresholds in percentage points and CSS pixels. Intentional
// changes of viewing angle still need a visual check beside these estimates.
const limit = 3.5;
const registered = new Map();
function change(a, b) {
  const jump = Math.abs(a.pct - b.pct),
    dx = b.x - a.x,
    dy = b.y - a.y;
  const flagged = jump > limit || Math.abs(dx) > 6 || Math.abs(dy) > 2.25;
  return { jump, dx, dy, flagged };
}
function check(site, box, tracks, read) {
  const neutral = tracks[0][0],
    ref = read(neutral);
  const poses = new Map([[neutral, { pct: 100, x: 0, y: 0 }]]);
  const label = (id) => names.get(id) ?? (typeof id === "number" ? `nap@${takes["nap-c"].indexOf(id)}` : id);
  const issues = new Set();
  function add(id) {
    if (poses.has(id)) return;
    const pose = measure(ref, read(id), box);
    poses.set(id, pose);
    // A poor fit cannot establish scale, even if the estimate looks close.
    if (!(pose.loss < 45)) issues.add(`${label(id)} unmatched head (error ${pose.loss.toFixed(1)})`);
    if (Math.abs(pose.pct - 100) > limit) issues.add(`${label(id)} ${pose.pct.toFixed(1)}%`);
  }
  const resolve = (key) => (site === "rim" ? key : reactions[key]);
  tracks.push([neutral, ...hissTrack(site).map(resolve), neutral]);
  if (site !== "rim") {
    for (const id of Object.values(reactions)) {
      const perch = id < swingCount ? "A" : "C";
      if (perch === site) add(id);
    }
  }
  for (const part of ["head", "ear-left", "ear-right"])
    for (const mode of [{}, { day: true }, { day: true, quiet: true }, { asleep: true }])
      for (const right of [false, true]) {
        const track = petTrack({ site, part, right, ...mode });
        const home = site === "C" && mode.asleep ? takes["nap-c"][61] : neutral;
        const loop = track.rub(!right);
        const exit = track.exit(!right);
        tracks.push([home, ...[...track.enter, ...loop, ...exit].map(resolve), home]);
        tracks.push([...track.rub(right), ...loop].map(resolve));
      }
  // Check consecutive drawings as well as absolute size. Allow a bigger
  // lateral arc for balancing than vertical travel on the same seat.
  let peak = 0;
  for (const track of tracks) {
    let prev;
    for (const id of track) {
      add(id);
      if (prev !== undefined && prev !== id) {
        const a = poses.get(prev),
          b = poses.get(id);
        const { jump, dx, dy, flagged } = change(a, b);
        peak = Math.max(peak, jump);
        if (flagged)
          issues.add(
            `${label(prev)} -> ${label(id)} ${jump.toFixed(1)}pp, move (${dx.toFixed(1)}, ${dy.toFixed(1)})px`,
          );
      }
      prev = id;
    }
  }
  for (const [id, pose] of poses) registered.set(String(id), { ...pose, site });
  const values = [...poses.values()].map((p) => p.pct);
  console.log(
    `${site}: ${poses.size} heads ${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)}%, peak step ${peak.toFixed(1)}pp`,
  );
  for (const issue of issues) console.error(`  ${site} ${issue}`);
  if (issues.size) process.exitCode = 1;
}

// [head centre x/y, left, top, right, bottom] on each 2x reference cel.
const a = takes.swing[0],
  c = takes["idle-c"][0];

check(
  "A",
  [109, 65, 32, 0, 179, 116],
  [
    takes.swing,
    ...takes.swing.map((id, n) => [id, ...approach("swing", n, takes.swing), a]),
    [a, ...series("notice"), a],
    [a, ...series("alert"), ...series("recover"), a],
    ...["12321", "45654"].map((order) => [reactions.alert3, ...series("counter", order), a]),
  ],
  sprite,
);
check(
  "C",
  [129, 65, 48, 0, 202, 118],
  [takes["idle-c"], takes["nap-c"], [c, ...series("watch"), c], [c, ...series("brace"), ...series("relax"), c]],
  sprite,
);
check("rim", [79, 137, 6, 78, 152, 187], [sleep.map((f) => f.cel)], rim);

// Replay the actual selections too: the pendulum, gesture duration and
// interruptions can create transitions not present on a single sheet.
function checkFilm(label, log) {
  let peak = 0,
    last;
  assert(log.length > 0);
  for (const [i, { shot, sprite }] of log.entries()) {
    const current = registered.get(sprite);
    assert(current, `${label} frame ${i}: unmeasured drawing ${sprite}`);
    if (last && last.shot === shot) {
      assert.equal(current.site, last.site);
      const { jump, flagged } = change(last, current);
      peak = Math.max(peak, jump);
      if (flagged) {
        console.error(`${label} frame ${i}: ${last.sprite} -> ${sprite}, ${jump.toFixed(1)}pp`);
        process.exitCode = 1;
      }
    }
    last = { ...current, shot, sprite };
  }
  console.log(`${label}: ${log.length} video frames, peak within-shot step ${peak.toFixed(1)}pp`);
}
for (const theme of ["dark", "light"]) {
  if (process.argv.includes("--review")) {
    checkFilm(theme, JSON.parse(readFileSync(`${dir}../.touch/${theme}.json`, "utf8")));
  }
  if (process.argv.includes("--routine-review")) {
    const logs = ["stars", "catnap"].flatMap((shot) => {
      const path = `${dir}../../glm-routine/.film/${theme}/${shot}.json`;
      const rows = JSON.parse(readFileSync(path, "utf8"));
      // Registration uses one resting view per support. The slide after
      // the reaction belongs to a different camera angle and pose.
      return rows
        .filter((row) => row.take !== "slide")
        .map(({ cel }) => ({ shot, sprite: String(reactions[cel] ?? cel) }));
    });
    checkFilm(`${theme} three contacts`, logs);
  }
}
