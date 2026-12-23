import { spawn } from "node:child_process";
import { once } from "node:events";
import { rename, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { exposures, frames, timingSheet } from "./glm-diorama-timing.mjs";
import { PERIOD } from "../../public/dev/waifu-visuals/glm-diorama/keys.js";

// Playwright runs this in the development page. Use the same actor and clock
// as the stage, without the light bloom or any cursor-dependent gaze.
async function contactSheet() {
  const { figure } = await import("./figure.js");
  const { story } = await import("./story.js");
  const { painter } = await import("./ink.js");
  const { loadArt } = await import("./portrait.js");
  const art = await loadArt("./glm-chibi-v1.png");
  const frames = [
    [null, "抱书原画"],
    [13.8, "抱书"],
    [7.64, "向左看"],
    [13.64, "眨眼"],
    [3.24, "扑光"],
    [5.34, "扑空后"],
  ];
  const cv = document.createElement("canvas");
  const w = 430,
    h = 374;
  cv.width = 3 * w;
  cv.height = 2 * h;
  const c = cv.getContext("2d");
  const p = { ...painter(c), art };
  for (const [i, [time, label]] of frames.entries()) {
    c.save();
    c.translate((i % 3) * w, Math.floor(i / 3) * h);
    c.fillStyle = i % 2 ? "#becbe2" : "#e1e5f1";
    c.fillRect(0, 0, w, h);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    c.font = '500 14px "Microsoft YaHei", sans-serif';
    c.fillStyle = "#394967";
    c.fillText(time === null ? label : `${label}  ·  ${time.toFixed(2)} s`, 16, 25);
    c.translate(w * 0.542, h * 0.463);
    c.scale(w / 1036, w / 1036);
    c.imageSmoothingQuality = "high";
    if (time === null) c.drawImage(art, -536, -375);
    else {
      const s = story(time);
      c.scale(1448 / 128, 1448 / 128);
      c.translate(-s.head[0], -s.head[1]);
      figure(p, s);
    }
    c.restore();
  }
  return cv.toDataURL().split(",")[1];
}

async function prepareFilm() {
  const { scene } = await import("./camera.js");
  const { loadArt } = await import("./portrait.js");
  const [art, dark, light] = await Promise.all(
    [
      "./glm-chibi-v1.png",
      "../../../skin-ambient/glm/jacquard-dark.webp",
      "../../../skin-ambient/glm/jacquard-light.webp",
    ].map(loadArt),
  );
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const stage = scene(canvas, art, { dark, light });
  window.filmFrame = ({ time, options }) => {
    stage.paint(time, options);
    return canvas.toDataURL("image/jpeg", 0.96).split(",")[1];
  };
}

export async function encode(destination, name, format, fps, sample, count = Math.round(PERIOD * fps)) {
  const gif = format === "gif";
  const output = new URL(`${name}.${format}`, destination);
  const temp = new URL(`${name}.render.${format}`, destination);
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "image2pipe",
    "-framerate",
    String(fps),
    "-vcodec",
    gif ? "png" : "mjpeg",
    "-i",
    "pipe:0",
    "-an",
    ...(gif
      ? [
          "-filter_complex",
          "[0:v]split[a][b];[a]palettegen=stats_mode=diff:reserve_transparent=1[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
          "-loop",
          "0",
        ]
      : [
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "15",
          "-vf",
          "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
          "-movflags",
          "+faststart",
          "-colorspace",
          "bt709",
          "-color_primaries",
          "bt709",
          "-color_trc",
          "bt709",
          "-metadata",
          "title=GLM · 扑光",
        ]),
    "-y",
    fileURLToPath(temp),
  ];
  const encoder = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "inherit"], windowsHide: true });
  async function* frames() {
    for (let i = 0; i < count; i++) {
      yield await sample(i / fps);
    }
  }
  const [[code]] = await Promise.all([once(encoder, "close"), pipeline(frames(), encoder.stdin)]);
  if (code !== 0) throw new Error(`FFmpeg exited with status ${code}`);
  await rename(temp, output);
  console.log(fileURLToPath(output));
}

function film(page, destination, name, options) {
  return encode(destination, name, "mp4", 60, async (time) => {
    const data = await page.evaluate((input) => window.filmFrame(input), { time, options });
    return Buffer.from(data, "base64");
  });
}

// Capture the real lower band and the adjacent totals row, one desktop
// CSS pixel per output pixel. The parent clock controls the iframe lights.
async function dashboardClip(page, destination) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("[data-end=catch]").click();
  await page.locator("[data-mode=home]").click();
  await page.keyboard.press("f");
  await page.waitForFunction(() => !!document.querySelector("iframe")?.contentWindow?.glmClock);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  await frame.waitForSelector("#glm-ambient[data-draped] .glm-lamp", { state: "attached" });
  await frame.evaluate(async () => {
    await document.fonts.ready;
    await (await import("/app.js")).activeUsageLoadDone;
  });
  await encode(destination, "GLM-home", "gif", 25, async (time) => {
    await page.evaluate((t) => {
      const bar = document.getElementById("time");
      bar.value = String(t);
      bar.dispatchEvent(new Event("input"));
    }, time);
    return page.screenshot({ clip: { x: 0, y: 884, width: 400, height: 196 }, type: "png", scale: "css" });
  });
}

// Repeat the complete drawing, including accessories and shadows. Do not
// resample each layer on a different clock in this exposure test.
export async function exposureTest(page, destination) {
  const png = await page.evaluate(timingSheet, exposures);
  await writeFile(new URL("GLM-timing.png", destination), Buffer.from(png, "base64"));
  const csv = [
    "画号,起始帧,停留帧数,原片秒数,动作,阶段",
    ...exposures.map(({ start, time, action, hold, key }, i) =>
      [i + 1, start + 1, hold, time, action, key ? "关键姿势" : "过渡"].join(","),
    ),
  ];
  await writeFile(new URL("GLM-timing.csv", destination), `\ufeff${csv.join("\r\n")}\r\n`);
  await page.evaluate(prepareFilm);
  const options = { catchLight: true, light: false, bookOffset: 0 };
  const times = exposures.flatMap((pose) => Array(pose.hold).fill(pose.time));
  let last, jpeg;
  await encode(
    destination,
    "GLM-timing",
    "mp4",
    24,
    async (t) => {
      const time = times[Math.round(t * 24)];
      if (time !== last) {
        const data = await page.evaluate((input) => window.filmFrame(input), { time, options });
        jpeg = Buffer.from(data, "base64");
        last = time;
      }
      return jpeg;
    },
    frames,
  );
}

export async function exportMedia(page, destination, video) {
  await page.waitForSelector("[data-ready]");
  const png = await page.evaluate(contactSheet);
  await writeFile(new URL("GLM-face.png", destination), Buffer.from(png, "base64"));
  if (!video) return;
  await exposureTest(page, destination);
  await film(page, destination, "GLM-catch", { catchLight: true, light: false, bookOffset: 0 });
  await film(page, destination, "GLM-miss", { catchLight: false, light: true, bookOffset: 16 });
  await dashboardClip(page, destination);
}
