import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const dir = "output/gemini-swing";
const takes = ["../gemini-swing-v1/.capture/dark-close", ".capture/dark-close"];
const fps = 12;
const frames = 9 * fps;
const centiseconds = (n) => Math.round((100 * n) / fps);

export async function compare() {
  // A gap in either image sequence would silently freeze one side of hstack.
  for (const folder of takes) {
    const files = new Set(await readdir(join(dir, folder)));
    for (let n = 0; n < frames; n++) {
      const name = `${String(n).padStart(3, "0")}.png`;
      assert.ok(files.has(name), `Missing ${join(dir, folder, name)}`);
    }
  }

  // Keep the previous take on the left. Filter each half before joining so
  // downsampling the GIF cannot mix pixels across the midline.
  const filters = [
    ...takes.flatMap((_, i) => [
      `[${i}:v]trim=end_frame=${frames},format=rgb24,split[full${i}][small${i}]`,
      `[full${i}]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[clip${i}]`,
      `[small${i}]scale=360:344:flags=lanczos,setsar=1[preview${i}]`,
    ]),
    "[clip0][clip1]hstack[movie]",
    "[preview0][preview1]hstack,split[colors][raw]",
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
  ].join(";");
  const args = [
    "-v",
    "error",
    "-xerror",
    "-y",
    ...takes.flatMap((folder) => ["-framerate", String(fps), "-start_number", "0", "-i", `${folder}/%03d.png`]),
    "-filter_complex",
    filters,
    "-map",
    "[movie]",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "13",
    "-g",
    String(fps),
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-colorspace",
    "bt709",
    "-movflags",
    "+faststart",
    "Gemini-compare.mp4",
    "-map",
    "[gif]",
    "-loop",
    "0",
    "-final_delay",
    String(centiseconds(frames) - centiseconds(frames - 1)),
    "Gemini-compare.gif",
  ];
  await run("ffmpeg", args, { cwd: dir, windowsHide: true });
}
