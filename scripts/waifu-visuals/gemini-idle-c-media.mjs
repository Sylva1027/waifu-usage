import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { writePlayer } from "./gemini-swing-player.mjs";
import { encode } from "./gemini-swing-video.mjs";

// Keep the C close-up confined to the player and GIF. The full 3x captures line
// up with the descent and return without changing the framing at either cut.
const detail = [216, 834, 432, 552];
const native = [0, 410, 300, 280];
const crop = ([x, y, w, h]) => [w, h, x, y];

async function joinTakes(dir) {
  const list = ".capture/together.txt";
  const folders = ["../../gemini-slide", "..", "../../gemini-climb"];
  await writeFile(join(dir, list), folders.map((folder) => `file '${folder}/Gemini-close.mp4'\n`).join(""));
  await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-y",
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
    ],
    { cwd: dir, windowsHide: true },
  );
}

export async function renderIdleCMedia({ dir, timing }) {
  if (process.argv.includes("--proof")) return;
  if (!process.argv.includes("--page-only")) {
    await encode({ dir, timing, nativeCrop: crop(native), closeCrop: crop(detail) });
    await joinTakes(dir);
  }
  await writePlayer({ dir, timing, title: "星链小憩 · C 点", detail, native });
}
