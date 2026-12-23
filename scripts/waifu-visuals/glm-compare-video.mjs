import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

// Every pair is read and exposed together. The tile filter combines adjacent
// PNGs at twice the output frame rate into one frame on the original clock.
async function* pairs(original, corrected, frames) {
  let cursor = 0;
  for (const { firstFrame, file, hold } of frames) {
    assert.equal(firstFrame, cursor);
    assert.ok(Number.isInteger(hold) && hold > 0);
    const [before, after] = await Promise.all([readFile(join(original, file)), readFile(join(corrected, file))]);
    for (let i = 0; i < hold; i++) {
      yield before;
      yield after;
    }
    cursor += hold;
  }
}

const movie = (label, filename) => [
  "-map",
  `[${label}]`,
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
  filename,
];

function filters({ width, height, fps }) {
  const font = process.env.WINDIR
    ? `fontfile='${process.env.WINDIR.replaceAll("\\", "/").replace(":", "\\:")}/Fonts/msyh.ttc'`
    : "font='Noto Sans CJK SC'";
  const label = (text, x) => `drawtext=${font}:text='${text}':x=${x}:y=32:fontsize=28:fontcolor=0x555167`;
  const right = `crop=${width}:${height}:${width}:0`;
  const video = "scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p";
  const titles = [
    `drawbox=x=${width - 1}:y=24:w=2:h=${height - 48}:color=0xd7d3d3:t=fill`,
    label("原版", 32),
    label("校正版", width + 32),
  ].join(",");
  return [
    "[0:v]format=rgba,tile=2x1:nb_frames=2,split[actors][copy]",
    `color=c=0xf6f4ef:s=${2 * width}x${height}:r=${fps},format=rgb24[paper]`,
    `color=c=0x242634:s=${width}x${height}:r=${fps},format=rgb24[night]`,
    "[paper][actors]overlay=shortest=1:format=rgb,split[base][stage]",
    `[base]${right},${video}[light]`,
    `[copy]${right}[actor]`,
    `[night][actor]overlay=shortest=1:format=rgb,${video}[dark]`,
    `[stage]${titles},split[movie][preview]`,
    `[movie]${video}[compare]`,
    "[preview]scale=864:-2:flags=lanczos,split[colors][raw]",
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[raw][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[gif]",
  ].join(";");
}

export async function encode({ original, corrected, out, timing }) {
  await mkdir(out, { recursive: true });
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    String(timing.fps * 2),
    "-vcodec",
    "png",
    "-i",
    "pipe:0",
    "-filter_complex",
    filters(timing),
    ...movie("compare", "GLM-compare.mp4"),
    ...movie("light", "GLM.mp4"),
    ...movie("dark", "GLM-dark.mp4"),
    "-map",
    "[gif]",
    "-loop",
    "0",
    "GLM-compare.gif",
  ];
  const ffmpeg = spawn("ffmpeg", args, { cwd: out, windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
  const [[code]] = await Promise.all([
    once(ffmpeg, "close"),
    pipeline(pairs(original, corrected, timing.frames), ffmpeg.stdin),
  ]);
  assert.equal(code, 0, "FFmpeg comparison export failed");
}
