import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const themes = ["dark", "light"];

const movie = (name, keyframeInterval) => [
  "-map",
  `[${name}]`,
  "-c:v",
  "libx264",
  "-preset",
  "fast",
  "-crf",
  "13",
  "-g",
  String(keyframeInterval),
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-colorspace",
  "bt709",
  "-movflags",
  "+faststart",
  `Gemini-${name}.mp4`,
];

async function encodePair(dir, close, preview, frames, fps, keyframeInterval) {
  const centiseconds = (n) => Math.round((100 * n) / fps);
  const folders = themes.map((theme) => `.capture/${theme}${close ? "-close" : ""}`);
  const pair = close ? "close" : "duo";
  // Make the GIF from RGB before video subsampling. Downsample each close-up
  // separately so the two backgrounds never bleed across the center seam.
  const video = "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p";
  const filters = [
    ...themes.flatMap((theme, i) => [
      `[${i}:v]trim=end_frame=${frames},format=rgb24,split[${theme}RGB][${theme}Full]`,
      `[${theme}RGB]${preview}[${theme}Crop]`,
      `[${theme}Full]${video}${close ? "" : `,split[${theme}]`}[${theme}Half]`,
    ]),
    `[darkHalf][lightHalf]hstack[${pair}]`,
    "[darkCrop][lightCrop]hstack,split[colors][raw]",
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
  ].join(";");
  const args = [
    "-v",
    "error",
    "-xerror",
    "-y",
    ...folders.flatMap((folder) => ["-framerate", String(fps), "-start_number", "0", "-i", `${folder}/%03d.png`]),
    "-filter_complex",
    filters,
    ...(close ? [] : themes.flatMap((theme) => movie(theme, keyframeInterval))),
    ...movie(pair, keyframeInterval),
    "-map",
    "[gif]",
    "-loop",
    "0",
    // GIF rounds timestamps to 1/100 s. Finish at the rounded duration of the whole take.
    "-final_delay",
    String(centiseconds(frames) - centiseconds(frames - 1)),
    close ? "Gemini.gif" : "Gemini-native.gif",
  ];
  await run("ffmpeg", args, { cwd: dir, windowsHide: true });
}

export async function encode({
  dir,
  timing = {},
  nativeCrop = [326, 316, 0, 140],
  closeSize = [444, 424],
  closeCrop,
  keyframeSeconds = 1,
}) {
  const { count: frames = 108, fps = 12 } = timing;
  const keyframeInterval = Math.round(fps * keyframeSeconds);
  // image2 treats the first missing number as EOF. Check both takes before exporting either.
  for (const folder of ["dark", "light", "dark-close", "light-close"]) {
    const files = new Set(await readdir(join(dir, ".capture", folder)));
    for (let n = 0; n < frames; n++) {
      const name = `${String(n).padStart(3, "0")}.png`;
      assert.ok(files.has(name), `Missing .capture/${folder}/${name}`);
    }
  }
  await encodePair(dir, false, `crop=${nativeCrop.join(":")}`, frames, fps, keyframeInterval);
  const preview = closeCrop ? `crop=${closeCrop.join(":")}` : `scale=${closeSize.join(":")}:flags=lanczos`;
  await encodePair(dir, true, preview, frames, fps, keyframeInterval);
}
