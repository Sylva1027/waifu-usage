import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const fps = 24;
const themes = ["dark", "light"];

// Give each capture its actual presentation timestamp. FFmpeg reads and
// decodes a held PNG once. The last, extra entry marks the end of its hold.
function playlist(theme, order) {
  const entry = (key) => `file '${theme}/${key}.png'\noption framerate ${fps}`;
  const lines = order.map(({ key, hold }) => `${entry(key)}\nduration ${(hold / fps).toFixed(9)}`);
  return ["ffconcat version 1.0", ...lines, entry(order.at(-1).key), ""].join("\n");
}

export async function encode({ dir, order }) {
  assert.ok(order.length > 0);
  let total = 0;
  for (const { key, hold } of order) {
    assert.match(key, /^[\w.-]+$/);
    assert.ok(Number.isInteger(hold) && hold > 0);
    total += hold;
  }
  for (const theme of themes) {
    await writeFile(join(dir, ".capture", `${theme}.ffconcat`), playlist(theme, order));
  }

  // Keep the two full desktops separate. Only stack the original RGB corner
  // pixels, before any video chroma subsampling or compression.
  const timing = `fps=${fps},trim=end_frame=${total}`;
  const video = [
    "scale=in_range=full:out_range=tv:out_color_matrix=bt709",
    "format=yuv420p",
    "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
  ].join(",");
  const filters = [
    ...themes.flatMap((theme, i) => [
      `[${i}:v]format=rgb24,split[${theme}Full][${theme}Corner]`,
      `[${theme}Full]${video},${timing}[${theme}Video]`,
      `[${theme}Corner]crop=388:228:0:852[${theme}Crop]`,
    ]),
    `[darkCrop][lightCrop]hstack,${timing},split[colors][raw]`,
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
  ].join(";");
  const centiseconds = (n) => Math.round((100 * n) / fps);
  const args = [
    "-v",
    "error",
    "-xerror",
    "-y",
    ...themes.flatMap((theme) => ["-f", "concat", "-safe", "0", "-i", `.capture/${theme}.ffconcat`]),
    "-filter_complex",
    filters,
    ...themes.flatMap((theme) => [
      "-map",
      `[${theme}Video]`,
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "13",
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
    "GLM-home.gif",
  ];
  await run("ffmpeg", args, { cwd: dir, windowsHide: true });
}
