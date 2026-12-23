import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { writePlayer } from "./gemini-swing-player.mjs";
import { encode } from "./gemini-swing-video.mjs";

const run = promisify(execFile);
const [x, y, w, h] = [40, 120, 340, 310];

async function joinSleepAndWake(dir, fps) {
  const sleep = "../gemini-ledge/Gemini-close.mp4";
  if (!existsSync(join(dir, sleep))) return;
  const ffmpeg = (...args) => run("ffmpeg", ["-v", "error", "-xerror", "-y", ...args], { cwd: dir, windowsHide: true });
  // Earlier in the climb she is below this crop. Both themes share the same top edge.
  await ffmpeg(
    "-sseof",
    "-13",
    "-i",
    sleep,
    "-vf",
    `crop=${4 * w}:${2 * h}:0:0`,
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "13",
    "-g",
    String(3 * fps),
    ".capture/sleep.mp4",
  );
  // Only the cropped prelude needs encoding. Copy the entire new take frame for frame.
  const list = ".capture/together.txt";
  await writeFile(join(dir, list), "file 'sleep.mp4'\nfile '../Gemini-close.mp4'\n");
  await ffmpeg(
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "Gemini-together.mp4",
  );
}

export async function renderWakeMedia({ dir, timing }) {
  if (process.argv.includes("--proof")) return;
  if (!process.argv.includes("--page-only")) {
    await encode({
      dir,
      timing,
      nativeCrop: [w, h, x, y],
      closeSize: [1.5 * w, 1.5 * h],
      keyframeSeconds: 3,
    });
    await joinSleepAndWake(dir, timing.fps);
  }
  await writePlayer({
    dir,
    timing,
    title: "睡醒回星 · 框沿 → A 点",
    detail: [0, 0, 2 * w, 2 * h],
    native: [x, y, w, h],
  });
}
