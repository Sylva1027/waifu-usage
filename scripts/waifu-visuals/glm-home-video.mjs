import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const fps = 24;
const themes = ["dark", "light"];

// Each pair of adjacent PNGs is one exposure. Use one timeline for the
// actual-size comparison and both full-size videos, including long holds.
async function* pairs(dir, take) {
  for (const { key, hold } of take) {
    const [dark, light] = await Promise.all(
      themes.map((theme) => readFile(join(dir, ".capture", theme, `${key}.png`))),
    );
    for (const png of [dark, light]) {
      assert.equal(png.readUInt32BE(16), 432);
      assert.equal(png.readUInt32BE(20), 220);
    }
    for (let i = 0; i < hold; i++) {
      yield dark;
      yield light;
    }
  }
}

// The scene is already composited through the glass by the browser. Paste
// each crop at its native location in RGB before the final video conversion.
const filters = [
  "[0:v]format=rgb24,split[full][close]",
  "[full]tile=2x1:nb_frames=2,split[dark][light]",
  "[close]crop=360:190:30:27,tile=2x1:nb_frames=2,split[colors][raw]",
  ...themes.flatMap((theme, i) => [
    `[${i + 1}:v]format=rgb24,loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB)[${theme}Base]`,
    `[${theme}]crop=432:220:${432 * i}:0[${theme}Crop]`,
    `[${theme}Base][${theme}Crop]overlay=x=0:y=H-h:shortest=1:format=rgb,` +
      `scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[${theme}Video]`,
  ]),
  "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
  "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
].join(";");

export async function encodeHome({ take, dir }) {
  assert.ok(take.length && take.every(({ hold }) => Number.isInteger(hold) && hold > 0));
  const total = take.reduce((sum, { hold }) => sum + hold, 0);
  const centiseconds = (frames) => Math.round((100 * frames) / fps);
  const args = [
    "-v",
    "error",
    "-xerror",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    String(fps * 2),
    "-vcodec",
    "png",
    "-i",
    "pipe:0",
    ...themes.flatMap((theme) => ["-framerate", String(fps), "-i", `.capture/${theme}/base.png`]),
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
    "GLM-home.gif",
  ];
  const child = spawn("ffmpeg", args, { cwd: dir, windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
  const [[code]] = await Promise.all([once(child, "close"), pipeline(pairs(dir, take), child.stdin)]);
  assert.equal(code, 0, "FFmpeg GLM home export failed");
}
