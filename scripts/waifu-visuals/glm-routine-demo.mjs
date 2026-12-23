// Record the real desktop, including the real pointer targets. Cache PNGs
// only on a held exposure. A shot is always played in real time. The two
// cuts in the ground routine omit the waits between autonomous episodes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startGlmHome } from "../glm-home-preview.mjs";
import { startGeminiHome } from "../gemini-home-preview.mjs";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { cursor } from "./diorama-cursor.mjs";
import { writePlayer } from "./gemini-swing-player.mjs";

const dir = "output/glm-routine";
const fps = 60;
const themes = ["dark", "light"];
const clip = { x: 0, y: 0, width: 408, height: 1080 };
const probe = process.argv.includes("--probe");
const films = ["tour", "bed", "wake", "ground", "rim", "stars", "catnap"];
const lengths = [55.5, 8, 17, 8.5, 8, 7.5, 5];
const at = (name) => lengths.slice(0, films.indexOf(name)).reduce((s, t) => s + t, 0);
const routeLength = at("ground");
const seconds = (frame) => Math.round((frame * 1000) / fps);
const folder = (theme) => join(dir, probe ? ".probe" : ".film", theme);
const name = (scene, n) => `${scene}-${String(n).padStart(4, "0")}.png`;
const gestures = {
  ground: [
    ["read", 161, 947, 970],
    ["sleep", 116, 1001, 978],
  ],
  rim: [
    ["model", 237, 586, 603],
    ["chart", 235, 183, 201],
  ],
  stars: [
    ["", 148, 250, 282],
    ["c", 185, 519, 540],
  ],
  catnap: [
    ["c", 183, 518, 540],
    ["sleep", 240, 221, 223],
  ],
};
const errors = [];

async function open(browser, home, theme, start, cat = false) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    locale: "zh-CN",
    deviceScaleFactor: 2,
    timezoneId: "Asia/Shanghai",
    reducedMotion: cat ? "reduce" : "no-preference",
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 30000);
  await page.addInitScript(() => {
    let seed = 41;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  await page.goto(`${home.url}?theme=${theme}&start=${start}`);
  await page.clock.runFor(20);
  await page.locator("#detailList .bar-row").first().waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  const id = cat ? "gemini-home" : "glm-home";
  const stage = page.locator(`#${id}`);
  await stage.waitFor({ state: "attached" });
  if (cat) await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(`#${id}[data-running="true"]`).waitFor({ state: "attached" });
  const lights = await page.evaluateHandle(() => {
    const live = document.getElementById("glm-ambient")?.getAnimations({ subtree: true }) || [];
    for (const a of live) a.pause();
    return live;
  });
  async function read() {
    return page.evaluate((id) => {
      const el = document.getElementById(id);
      const { take, site, frame, cel, interaction, reaction, sprite } = el.dataset;
      const r = el.getBoundingClientRect();
      return {
        take,
        site,
        frame: +frame,
        cel: cel || reaction || sprite,
        interaction,
        x: Math.round(r.x),
        y: Math.round(r.y),
      };
    }, id);
  }
  async function until(target) {
    for (let i = 0; i < 4500; i++) {
      const d = await read();
      if (d.take === target) return;
      await page.clock.runFor(d.take === "hug" || d.take === "dream" ? 36 : 220);
    }
    throw Error(`No ${target} on ${theme}`);
  }
  return { page, lights, read, until };
}

async function record({ page, lights, read }, theme, scene, point) {
  const index = films.indexOf(scene),
    frames = lengths[index] * fps;
  const records = [],
    states = [];
  let prev, stamp, file, mouse;
  const seen = new Set();
  if (point) {
    await page.evaluate(cursor);
    if (scene === "stars" && theme === "dark") await page.clock.runFor(6200);
  }
  const [, x, y, center] = point ?? [];
  const icon = (n) => {
    if (n < 30) return [x - 68 * (1 - n / 30) ** 2, y - 27 * (1 - n / 30) ** 2];
    if (n < 124) return [x + 3 * Math.sin(((n - 30) / 39) * Math.PI), y];
    const k = Math.min(1, (n - 124) / 28);
    return [x - 80 * k, y - 43 * k];
  };
  for (let n = 0; n < frames; n++) {
    if (n) await page.clock.runFor(seconds(n) - seconds(n - 1));
    if (point) {
      const [u, v] = icon(n).map(Math.round);
      if (!mouse || u !== mouse[0] || v !== mouse[1]) await page.mouse.move(u, v);
      mouse = [u, v];
      if ([35, 74, 113].includes(n)) await page.mouse.down();
      if ([42, 81, 120].includes(n)) await page.mouse.up();
    }
    // CSS animations have their own clock. Match the dashboard's opening
    // woven-light pass to the browser clock during the initial shot.
    const opening = scene === "tour" && n <= Math.ceil(5.28 * fps);
    if (opening || (n === 0 && point))
      await lights.evaluate(
        (arr, t) => {
          for (const a of arr) a.currentTime = t;
        },
        point ? 5280 : seconds(n),
      );
    const d = await read();
    const state = d.interaction ?? d.take;
    if (state !== prev) states.push(`${(n / fps).toFixed(2)} ${state} ${d.site ?? ""}`);
    seen.add(state);
    prev = state;
    const key = [
      d.cel,
      d.x,
      d.y,
      d.interaction,
      d.take === "pounce" ? d.frame : "",
      point && n < 155 ? n : "",
      opening ? n : "",
      index >= 5 ? n : "",
    ].join("/");
    if (stamp !== key) {
      file = name(scene, n);
      if (!probe) await page.screenshot({ clip, path: join(folder(theme), file), timeout: 20000 });
      stamp = key;
    }
    const mid = center ?? d.y + (d.take === "pounce" ? 126 : 112);
    records.push({ ...d, mid, file, scene });
  }
  console.log(theme, scene, states.join(" / "));
  await writeFile(join(folder(theme), `${scene}.json`), JSON.stringify(records));
  if (point) {
    const protest = index >= 5 ? "hiss" : "curl";
    const first = records.findIndex((d) => d.interaction === protest);
    assert(first >= 113 && first <= 114, `${scene} ${theme} reacted at ${first} instead of third touch`);
    assert(!records.at(-1).interaction, "response should end on the original surface");
  } else if (scene === "tour") {
    for (const key of ["jump", "drop", "perch", "rise", "sit", "page"]) assert(seen.has(key), key);
  } else if (scene === "bed") assert(seen.has("tuck") && seen.has("sleep"));
  else assert(seen.has(theme === "dark" ? "pounce" : "wake"));
  assert.deepEqual(errors, []);
}

async function run(browser, homes, theme, scope) {
  await mkdir(folder(theme), { recursive: true });
  if (scope !== "pets" && !gestures[scope]) {
    const desk = await open(browser, homes.fox, theme, "jump");
    if (scope !== "sleep") await record(desk, theme, "tour");
    if (scope !== "tour") {
      await desk.until("walk");
      await record(desk, theme, "bed");
      await desk.until(theme === "dark" ? "pounce" : "wake");
      await record(desk, theme, "wake");
    }
    await desk.page.close();
  }
  if (scope === "pets" || !scope || gestures[scope])
    for (const scene of gestures[scope] ? [scope] : films.slice(3)) {
      const point = gestures[scene][themes.indexOf(theme)];
      const cat = films.indexOf(scene) >= 5;
      const desk = await open(browser, cat ? homes.cat : homes.fox, theme, point[0], cat);
      await record(desk, theme, scene, point);
      await desk.page.close();
    }
}

async function capture() {
  const runtime = await resolveBrowserRuntime();
  const fox = await startGlmHome(0, "routine"),
    cat = await startGeminiHome(0);
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  try {
    const scope = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
    const selected = themes.filter((t) => process.argv.includes(`--${t}`));
    for (const theme of selected.length ? selected : themes) await run(browser, { fox, cat }, theme, scope);
  } finally {
    await browser.close();
    await cat.close();
    await fox.close();
  }
}

// The close-up uses a fixed magnification. Smooth the camera trajectory
// through a leap; never rescale the actor or interpolate between drawings.
function camera(records) {
  return records.map((f, i) => {
    let sum = 0,
      weight = 0;
    const radius = 12;
    for (let j = Math.max(0, i - radius); j <= Math.min(records.length - 1, i + radius); j++) {
      if (records[j].scene !== f.scene) continue;
      const k = radius + 1 - Math.abs(i - j);
      sum += k * records[j].mid;
      weight += k;
    }
    const x = Math.round(6 + 40 * Math.max(0, Math.min(1, (924 - sum / weight) / 430)));
    return [x * 2, Math.round(Math.max(0, Math.min(clip.height - 310, sum / weight - 155)) * 2)];
  });
}

async function data(theme) {
  const all = [];
  for (const shot of films) {
    const list = JSON.parse(await readFile(join(folder(theme), `${shot}.json`), "utf8"));
    assert.equal(list.length, fps * lengths[films.indexOf(shot)]);
    all.push(...list);
  }
  return all;
}
async function concat(theme, records, tag) {
  // An exact duration per held PNG. Give the demuxer the real time base
  // rather than accepting the default 25 Hz for single images.
  const lines = ["ffconcat version 1.0"];
  for (let i = 0; i < records.length; ) {
    const { file } = records[i];
    let n = i + 1;
    while (n < records.length && records[n].file === file) n++;
    assert(/^[a-z]+-\d+\.png$/.test(file));
    lines.push(`file ${file}`, `option framerate ${fps}`, `duration ${((n - i) / fps).toFixed(9)}`);
    i = n;
  }
  lines.push(`file ${records.at(-1).file}`, `option framerate ${fps}`);
  const path = join(folder(theme), `${tag}.ffconcat`);
  await writeFile(path, `${lines.join("\n")}\n`);
  return path;
}
function encode(args) {
  execFileSync("ffmpeg", ["-v", "error", "-xerror", "-y", ...args], { windowsHide: true, stdio: "inherit" });
}
async function pair(files, tag, first, count) {
  const inputs = [];
  for (const [index, theme] of themes.entries()) {
    const path = await concat(theme, files[index].slice(first, first + count), tag);
    inputs.push("-f", "concat", "-safe", "0", "-i", path);
  }
  encode([
    ...inputs,
    "-filter_complex",
    `[0:v]fps=${fps}[a];[1:v]fps=${fps}[b];[a][b]hstack,format=yuv420p`,
    "-an",
    "-frames:v",
    String(count),
    "-c:v",
    "libx264",
    "-threads",
    "6",
    "-crf",
    "16",
    "-preset",
    "fast",
    "-g",
    String(fps),
    "-movflags",
    "+faststart",
    join(dir, `${tag}.mp4`),
  ]);
  console.log(tag, count, "frames");
}
// Compare the two ascents at actual desktop scale. Sync the first
// airborne drawing, keeping each recording at its original speed.
async function steps(files) {
  const takeoff = (theme, site) => files[theme].findIndex((r) => r.site === site && r.cel === "leap3");
  const first = takeoff(0, "floor"),
    second = takeoff(1, "model");
  assert(first > 0 && second > first);
  const count = fps * 7.5;
  const inputs = [];
  for (const [i, start] of [0, second - first].entries()) {
    const rows = files[i].slice(start, start + count);
    assert(rows[0].scene === "tour" && rows.at(-1).take === "read");
    const file = await concat(themes[i], rows, "steps");
    inputs.push("-f", "concat", "-safe", "0", "-i", file);
  }
  const movie = join(dir, "Two-steps.mp4");
  encode([
    ...inputs,
    "-filter_complex",
    `[0:v]fps=${fps},crop=644:1312:56:832[a];[1:v]fps=${fps},crop=644:1312:56:112[b];[a][b]hstack,format=yuv420p`,
    "-frames:v",
    String(count),
    "-an",
    "-c:v",
    "libx264",
    "-threads",
    "4",
    "-crf",
    "15",
    "-g",
    String(fps),
    "-movflags",
    "+faststart",
    movie,
  ]);
  loop(movie, "644:-2", "Two-steps.gif");
  console.log("Two-steps.mp4", count, "frames");
}

function loop(movie, size, dest) {
  encode([
    "-i",
    movie,
    "-filter_complex",
    `fps=20,scale=${size}:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`,
    "-loop",
    "0",
    join(dir, dest),
  ]);
}

// A same-time close-up of the four real pointer recordings. Do not
// accelerate, loop individual actors or stop at the protest pose.
async function contacts(files) {
  const inputs = [],
    filters = [];
  const cells = [
    ["ground", 0, 162, 972],
    ["ground", 1, 95, 993],
    ["stars", 0, 145, 282],
    ["stars", 1, 174, 548],
  ];
  const width = 376,
    height = 324;
  const count = fps * lengths[films.indexOf("stars")];
  for (const [i, [scene, index, x, y]] of cells.entries()) {
    const start = at(scene) * fps;
    const records = files[index].slice(start, start + count);
    assert.equal(records.length, count);
    const protest = scene === "stars" ? "hiss" : "curl";
    assert(records.slice(113, 115).some((row) => row.interaction === protest));
    assert(!records.at(-1).interaction);
    const list = await concat(themes[index], records, `contact-${scene}`);
    inputs.push("-f", "concat", "-safe", "0", "-i", list);
    filters.push(`[${i}:v]fps=${fps},crop=${width}:${height}:${2 * x - width / 2}:${2 * y - height / 2}[c${i}]`);
  }
  const stack = `[c0][c1][c2][c3]xstack=inputs=4:layout=0_0|${width + 6}_0|0_${height + 6}|${width + 6}_${height + 6}:fill=0x1b1823`;
  const short = join(dir, "Third-touch.mp4");
  encode([
    ...inputs,
    "-filter_complex",
    [...filters, `${stack},format=yuv420p`].join(";"),
    "-frames:v",
    String(count),
    "-an",
    "-c:v",
    "libx264",
    "-threads",
    "4",
    "-crf",
    "14",
    "-g",
    String(fps),
    "-movflags",
    "+faststart",
    short,
  ]);
  encode(["-ss", "3.35", "-i", short, "-frames:v", "1", join(dir, "Third-touch.png")]);
  loop(short, "584:-2", "Third-touch.gif");
  console.log("Third-touch.mp4", count, "frames");
}
const cues = [
  [0, "蓄力"],
  [4.6, "模型框"],
  [12.1, "再起跳"],
  [17.6, "高处读书"],
  [25.2, "逐级回落"],
  [38, "底部待机"],
  [45, "打盹"],
  [55.5, "放书入眠"],
  [63.5, "扑光与睡醒"],
  [routeLength, "狐狸护身"],
  [at("rim"), "框沿蜷起"],
  [at("stars"), "猫猫哈气"],
  [at("catnap"), "吵醒猫猫"],
].map(([time, label]) => ({ label, frame: Math.round(time * fps) }));
async function review() {
  const files = await Promise.all(themes.map(data));
  const count = files[0].length;
  assert.equal(files[1].length, count);
  const [dark, light] = files.map(camera);
  const focus = [];
  for (let frame = 0; frame < count; frame++) {
    if (frame && dark[frame].join() === dark[frame - 1].join() && light[frame].join() === light[frame - 1].join())
      continue;
    focus.push({ frame, dark: dark[frame], light: light[frame] });
  }
  if (process.argv.includes("--steps")) return steps(files);
  if (process.argv.includes("--contacts")) return contacts(files);
  if (process.argv.includes("--encode")) {
    await contacts(files);
    await steps(files);
    await pair(files, "GLM-route", 0, fps * routeLength);
    await pair(files, "Pets", fps * routeLength, count - fps * routeLength);
    await writeFile(
      join(dir, ".film", "merge.ffconcat"),
      "ffconcat version 1.0\nfile ../GLM-route.mp4\nfile ../Pets.mp4\n",
    );
    encode([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      join(dir, ".film", "merge.ffconcat"),
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      join(dir, "GLM.mp4"),
    ]);
  }
  await writePlayer({
    dir,
    title: "织带与星链",
    timing: { fps, count, cues },
    detail: [0, 0, 708, 620],
    native: [0, 0, 816, 2160],
    recording: {
      series: "GLM × Gemini",
      overview: "整条路线",
      file: "GLM.mp4",
      output: "GLM.html",
      scale: 2,
      focus,
      follow: true,
    },
  });
  console.log("GLM.html", count, "frames,", focus.length, "camera points");
}

if (["--encode", "--player", "--contacts", "--steps"].some((flag) => process.argv.includes(flag))) await review();
else await capture();
