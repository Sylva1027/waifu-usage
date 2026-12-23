import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writePlayer } from "./gemini-swing-player.mjs";
import { encode } from "./gemini-swing-video.mjs";

// Both takes use the same two portrait crops. Keep the original frames at the join.
export function joinReturnTrip(dir) {
  if (!existsSync(join(dir, "../gemini-slide/Gemini-close.mp4"))) return;
  const list = ".capture/roundtrip.txt";
  writeFileSync(join(dir, list), "file '../../gemini-slide/Gemini-close.mp4'\nfile '../Gemini-close.mp4'\n");
  execFileSync(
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
      "Gemini-roundtrip.mp4",
    ],
    { cwd: dir, windowsHide: true },
  );
}

export async function renderClimbMedia({ dir, timing }) {
  if (process.argv.includes("--proof")) return;
  if (!process.argv.includes("--page-only")) {
    await encode({ dir, timing, nativeCrop: [300, 496, 0, 184], closeSize: [330, 720] });
    joinReturnTrip(dir);
  }
  await writePlayer({
    dir,
    timing,
    title: "星链攀爬 · C → A",
    detail: [0, 0, 660, 1440],
    native: [0, 184, 300, 496],
  });
}
