import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const themes = ["dark", "light"];

// Each screenshot already represents one exposure. The lighting can move
// during a held drawing, so never repeat the PNG from the start of a hold.
export async function encodePounce({ dir, timing }) {
  const { fps, frames } = timing;
  assert.equal(fps, 24);
  let total = 0;
  for (const { firstFrame, hold } of frames) {
    assert.equal(firstFrame, total);
    assert.ok(Number.isInteger(hold) && hold > 0);
    total += hold;
  }
  assert.ok(total > 0);
  // The image2 demuxer interprets the first missing file as end of input.
  // Check for gaps before exporting and trim any leftovers from longer takes.
  for (const theme of themes) {
    const files = new Set(await readdir(join(dir, "shots", theme)));
    for (let n = 1; n <= total; n++) {
      const file = `${String(n).padStart(3, "0")}.png`;
      assert.ok(files.has(file), `Missing shots/${theme}/${file}`);
    }
  }

  const video = "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p";
  const filters = [
    `[0:v]trim=end_frame=${total},split[dark][preview]`,
    `[dark]${video}[darkVideo]`,
    `[1:v]trim=end_frame=${total},${video}[lightVideo]`,
    "[preview]scale=540:315:flags=lanczos,split[colors][raw]",
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
  ].join(";");
  // GIF delays are hundredths of a second. Derive the last delay from
  // the cumulative duration instead of copying the previous rounded delay.
  const centiseconds = (n) => Math.round((100 * n) / fps);
  const args = [
    "-v",
    "error",
    "-xerror",
    "-y",
    ...themes.flatMap((theme) => ["-framerate", String(fps), "-start_number", "1", "-i", `shots/${theme}/%03d.png`]),
    "-filter_complex",
    filters,
    ...themes.flatMap((theme) => [
      "-map",
      `[${theme}Video]`,
      "-c:v",
      "libx264",
      "-crf",
      "13",
      "-preset",
      "fast",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-colorspace",
      "bt709",
      "-movflags",
      "+faststart",
      `GLM-${theme}.mp4`,
    ]),
    "-map",
    "[gif]",
    "-loop",
    "0",
    "-final_delay",
    String(centiseconds(total) - centiseconds(total - 1)),
    "GLM.gif",
  ];
  await run("ffmpeg", args, { cwd: dir, windowsHide: true });
}
