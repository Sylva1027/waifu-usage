// Real page, real input. Only skip the uneventful waits *between* shots.
// Run after gemini-star-map.mjs --home-art, from the repository root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { startGeminiHome } from "../gemini-home-preview.mjs";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { writePlayer } from "./gemini-swing-player.mjs";
import { cursor } from "./diorama-cursor.mjs";

const dir = "output/gemini-home";
const recordsDir = resolve(dir, ".touch");
const themes = ["dark", "light"];
const probe = process.argv.includes("--probe");
const keepFrames = process.argv.includes("--keep-frames");
const clip = { x: 28, y: 120, width: 426, height: 544 };
const fps = 24;
const name = (n) => `${String(n).padStart(4, "0")}.png`;
const errors = [];
const seconds = (frame) => Math.round((frame * 1000) / fps);
const runtime = await resolveBrowserRuntime();

// Event positions on the 1920 x 1080 dashboard. Times in 12 fps cels.
// Each straight section eases into the next. No calls into the actor.
const shots = [
  {
    start: [
      ["swing", 75],
      ["swing", 75],
    ],
    count: 156,
    points: [
      [0, 51, 247],
      [10, 127, 247],
      [12, 142, 250, 1],
      [19, 159, 251],
      [27, 137, 250, 0],
      [36, 102, 218],
      [47, 109, 221],
      [51, 128, 243, 1],
      [53, 128, 243, 0],
      [58, 105, 214],
      [63, 135, 201],
      [68, 166, 236, 1],
      [70, 166, 236, 0],
      [76, 199, 219],
      [84, 202, 313, 1],
      [94, 171, 318],
      [100, 171, 318],
      [113, 222, 312],
      [117, 222, 312],
      [121, 182, 320, 0],
      [133, 212, 367],
      [155, 212, 367],
    ],
  },
  {
    start: [
      ["idle-c", 0],
      ["nap-c", 61],
    ],
    count: 101,
    points: [
      [0, 106, 478],
      [6, 175, 517, 1],
      [11, 194, 518],
      [14, 192, 518, 0],
      [20, 216, 481],
      [32, 213, 477],
      [36, 190, 501, 1],
      [38, 190, 501, 0],
      [43, 214, 478],
      [54, 193, 315, 1],
      [60, 163, 321],
      [65, 163, 321, 0],
      [76, 118, 351],
      [100, 118, 351],
    ],
  },
  {
    start: [
      ["swing", 75],
      ["sleep", 0],
    ],
    count: 73,
    points: [
      [0, 97, 203],
      [5, 128, 243, 1],
      [7, 128, 243, 0],
      [15, 103, 214],
      [23, 146, 251, 1],
      [31, 160, 252],
      [38, 138, 252, 0],
      [48, 104, 218],
      [55, 104, 218],
    ],
    light: [
      [0, 189, 185],
      [5, 234, 224, 1],
      [13, 247, 224],
      [18, 230, 225, 0],
      [28, 238, 182],
      [42, 214, 223, 1],
      [44, 214, 223, 0],
      [52, 189, 187],
      [72, 189, 187],
    ],
  },
  {
    // The same wind on both desks. Hold for four seconds on the left,
    // make a short tap on the right, then let the metal find its own arc.
    start: [
      ["swing", 0],
      ["swing", 0],
    ],
    count: 84,
    points: [
      [0, 217, 362],
      [4, 193, 317, 1],
      [52, 193, 317, 0],
      [64, 218, 364],
      [83, 218, 364],
    ],
    light: [
      [0, 217, 362],
      [4, 193, 317, 1],
      [6, 193, 317, 0],
      [18, 218, 364],
      [83, 218, 364],
    ],
  },
];

function point(keys, t) {
  const [n, x, y, button] = keys.findLast((k) => k[0] <= t);
  const [end, tx, ty] = keys.find((k) => k[0] > t) ?? [t + 1, x, y];
  const k = (1 - Math.cos((Math.PI * (t - n)) / (end - n))) / 2;
  return { x: x + (tx - x) * k, y: y + (ty - y) * k, button: n === t ? button : undefined };
}

async function open(browser, url, theme, capture) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const time = Date.now();
  await page.clock.install({ time });
  await page.addInitScript(() => {
    let seed = 41;
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  });
  await page.goto(`${url}?theme=${theme}`);
  const cat = page.locator("#gemini-home");
  await cat.waitFor();
  await page.locator("#detailList .bar-row").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  await page.clock.pauseAt(time + 30000);
  await page.evaluate(cursor);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator('#gemini-home[data-running="true"]').waitFor();
  if (!probe) await mkdir(join(capture, theme));
  const state = () =>
    page.evaluate(() => {
      const stage = document.getElementById("gemini-home");
      const { take, frame, reaction, interaction, sprite } = stage.dataset;
      return { take, frame: +frame, sprite, interaction, reaction };
    });
  const records = [];
  async function take(shot, index) {
    const [pose, first] = shot.start[themes.indexOf(theme)];
    let found = false;
    // Start the final gesture on the first drawing of the gust on both desks.
    const syncGust = pose === "swing" && first === 0;
    for (let i = 0; i < (syncGust ? 6000 : 1200); i++) {
      const { take, frame } = await state();
      if (take === pose && frame >= first) {
        found = true;
        break;
      }
      await page.clock.runFor(syncGust ? 40 : take === pose ? 82 : 215);
    }
    assert(found, `missed the beginning of ${pose}`);
    const keys = shot[theme] ?? shot.points;
    const actions = [];
    let last = "";
    for (let n = 0; n < shot.count * 2; n++) {
      const { x, y, button } = point(keys, n / 2);
      await page.mouse.move(x, y);
      if (button === 1) await page.mouse.down();
      if (button === 0) await page.mouse.up();
      await page.clock.runFor(seconds(n + 1) - seconds(n));
      const info = await state();
      const key = info.interaction ?? info.take;
      if (key !== last) {
        actions.push(`${n / 2} ${key}`);
        last = key;
      }
      if (!probe) await page.screenshot({ clip, path: join(capture, theme, name(records.length)) });
      records.push({ shot: index, n, x, y, button, ...info });
    }
    console.log(theme, index, actions.join(" / "));
  }
  return { take, theme, records };
}

async function record(capture) {
  let browser;
  const home = await startGeminiHome(0);
  try {
    browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
    const desks = await Promise.all(themes.map((theme) => open(browser, home.url, theme, capture)));
    for (const [index, shot] of shots.entries()) {
      await Promise.all(desks.map((d) => d.take(shot, index)));
      assert.deepEqual(errors, []);
    }
    const count = desks[0].records.length;
    for (const { records, theme } of desks) {
      assert.equal(records.length, count);
      await writeFile(join(recordsDir, `${theme}.json`), JSON.stringify(records));
      const actions = new Set(records.map((r) => r.interaction));
      for (const key of ["head", "star", "ear-left", "ear-right"]) assert(actions.has(key), `${theme} missing ${key}`);
      for (const shot of [0, 1, 3]) assert(records.some((r) => r.shot === shot && r.interaction === "star"));
      const pull = records.filter((r) => r.shot === 0 && r.interaction === "star");
      assert(pull.some((r) => r.reaction?.startsWith("counter")));
      assert(!pull.some((r) => r.reaction === "recover6"));
      const hold = records.filter((r) => r.shot === 3);
      assert(hold[0].frame <= 1, "synchronise the first swing on both desks");
      assert(!hold.some((r) => r.reaction?.startsWith("counter")), "wind compensation is not a drag");
      assert(!records.at(-1).interaction);
      if (theme === "light") assert(records.some((r) => r.take === "sleep" && r.reaction?.startsWith("doze")));
    }
    return count;
  } finally {
    await browser?.close();
    await home.close();
  }
}
function encode(capture, count) {
  const target = join(capture, "Gemini-touch.mp4");
  execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      ...themes.flatMap((t) => ["-framerate", String(fps), "-i", join(capture, t, "%04d.png")]),
      "-filter_complex",
      "[0:v][1:v]hstack,scale=out_color_matrix=bt709,format=yuv420p",
      "-frames:v",
      String(count),
      "-c:v",
      "libx264",
      "-g",
      "48",
      "-crf",
      "14",
      "-preset",
      "fast",
      "-colorspace",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_primaries",
      "bt709",
      "-movflags",
      "+faststart",
      target,
    ],
    { windowsHide: true },
  );
  const result = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height,nb_read_frames,duration,avg_frame_rate",
        "-of",
        "json",
        target,
      ],
      { windowsHide: true },
    ),
  );
  assert.equal(+result.streams[0].nb_read_frames, count);
  console.log("Validated", result.streams[0]);
  // Same instants and framing on both desks. The camera follows the
  // lower seat in the last column, not the point where the hand started.
  const samples = [
    [45, 76, 188],
    [112, 76, 188],
    [437, 52, 718],
  ];
  const crops = themes.flatMap((theme) => samples.map(([n, x, y]) => ({ file: join(capture, theme, name(n)), x, y })));
  const tiles = crops.map(({ x, y }, i) => `[${i}:v]crop=356:310:${x}:${y}[tile${i}]`);
  const row = crops.map((_, i) => `[tile${i}]`).join("");
  execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      ...crops.flatMap(({ file }) => ["-i", file]),
      "-filter_complex",
      [...tiles, `${row}xstack=inputs=6:grid=3x2`].join(";"),
      "-frames:v",
      "1",
      join(capture, "Gemini-touch.png"),
    ],
    { windowsHide: true },
  );
}

async function exportDemo() {
  // Two lossless screenshot sequences are large. Retain them only for a
  // requested frame inspection. Publish the preview after both exports pass.
  await mkdir(recordsDir, { recursive: true });
  const capture = await mkdtemp(join(recordsDir, "frames-"));
  try {
    const count = await record(capture);
    if (!probe) {
      encode(capture, count);
      for (const file of ["Gemini-touch.mp4", "Gemini-touch.png"]) await rename(join(capture, file), join(dir, file));
      console.log("Wrote", join(dir, "Gemini-touch.mp4"));
    }
  } finally {
    if (keepFrames && !probe) console.log("Frames in", capture);
    else if (dirname(capture) === recordsDir) await rm(capture, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (!process.argv.includes("--player-only")) await exportDemo();
if (!probe) {
  const [a, c, rim, hold] = shots.map((_, i) => shots.slice(0, i).reduce((n, shot) => n + 2 * shot.count, 0));
  const count = shots.reduce((n, shot) => n + 2 * shot.count, 0);
  const cues = [
    [a, "靠近"],
    [a + 45, "蹭手"],
    [a + 112, "左耳"],
    [a + 146, "右耳"],
    [a + 188, "拨星"],
    [c + 32, "下星摸头"],
    [c + 125, "下星回摆"],
    [rim + 34, "框沿趴睡"],
    [hold + 24, "按住与轻点"],
  ].map(([frame, label]) => ({ frame, label }));
  // One sensor window across both themes and every cut, including the ledge.
  const upper = [8, 160];
  await writePlayer({
    dir,
    title: "星链互动",
    timing: { fps, count, cues },
    detail: [...upper, 624, 398],
    native: [0, 0, 2 * clip.width, 2 * clip.height],
    recording: {
      file: "Gemini-touch.mp4",
      output: "Gemini-touch.html",
      scale: 2,
      focus: [
        { frame: a, both: upper },
        { frame: c, both: [8, 652] },
        { frame: rim, dark: upper, light: [226, 0] },
        { frame: hold, both: upper },
      ],
    },
  });
  console.log("Wrote", join(dir, "Gemini-touch.html"));
}
