import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const cwd = resolve(dirname(fileURLToPath(import.meta.url)), "../../../output/glm-head/reading/v2");
const names = ["listen", "other", "hesitate"];
function encode(name, take, filter) {
  const sources = take.flatMap((dir) => [
    "-framerate",
    "30",
    "-threads",
    "3",
    "-start_number",
    "1",
    "-i",
    `${dir}/%04d.png`,
  ]);
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      ...sources,
      "-filter_complex",
      `${filter},scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[final]`,
      "-map",
      "[final]",
      "-frames:v",
      "180",
      "-c:v",
      "libx264",
      "-g",
      "30",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-crf",
      "14",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      `${name}.mp4`,
    ],
    { cwd, stdio: "inherit" },
  );
}
const bg = "color=c=0xede9f2:r=30:d=6:s=";
encode("GLM-Reading", ["listen"], `${bg}1080x1000,format=rgb24[bg];[bg][0:v]overlay=format=rgb:shortest=1`);
const panes = names.map(
  (_, i) =>
    `[${i}:v]scale=648:600:flags=lanczos,format=rgba[t${i}];${bg}648x600,format=rgb24[d${i}];[d${i}][t${i}]overlay=format=rgb:shortest=1[p${i}]`,
);
const labels = ["循声左转", "循声右转", "中途回头"].map(
  (txt, i) =>
    `drawtext=fontfile='C\\:/Windows/Fonts/msyh.ttc':text='${txt}':fontsize=25:fontcolor=0x41354c:x=${324 + 648 * i}-tw/2:y=16`,
);
encode(
  "GLM-Takes",
  names,
  `${panes.join(";")};[p0][p1][p2]hstack=inputs=3,pad=1944:656:0:56:color=0xf8f6fa,drawbox=x=647:y=0:w=2:h=656:color=0xd6cfdf:t=fill,drawbox=x=1295:y=0:w=2:h=656:color=0xd6cfdf:t=fill,${labels.join(",")}`,
);

// Half speed retains all 180 drawings. The master stays at native speed.
execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-y",
    "-i",
    "GLM-Reading.mp4",
    "-vf",
    "setpts=2*PTS",
    "-r",
    "15",
    "-fps_mode",
    "cfr",
    "-c:v",
    "libx264",
    "-crf",
    "14",
    "-preset",
    "medium",
    "-movflags",
    "+faststart",
    "GLM-Slow.mp4",
  ],
  { cwd, stdio: "inherit" },
);

if (existsSync(resolve(cwd, "../listen/0001.png"))) {
  // Pair corresponding source frames before encoding. Fixed crop, no tracking,
  // retiming, rescaling or differing backgrounds between the columns.
  const comparison = ["初版", "修正后"].map(
    (label, i) =>
      `[${i}:v]crop=660:420:175:270,format=rgba[c${i}];${bg}660x420,format=rgb24[b${i}];[b${i}][c${i}]overlay=format=rgb:shortest=1,pad=660:480:0:60:color=0xf8f6fa,drawtext=fontfile='C\\:/Windows/Fonts/msyh.ttc':text='${label}':fontsize=24:fontcolor=0x41354c:x=(w-tw)/2:y=17[col${i}]`,
  );
  encode(
    "GLM-Face-Compare",
    ["../listen", "listen"],
    `${comparison.join(";")};[col0][col1]hstack=inputs=2,drawbox=x=659:y=0:w=2:h=480:color=0xd6cfdf:t=fill`,
  );
  // One fixed, pixel-for-pixel proof for the book, turn and held profile.
  const selected = [1, 63, 81];
  const cells = selected.flatMap((n) =>
    ["../listen", "listen"].map((dir) => `${dir}/${String(n).padStart(4, "0")}.png`),
  );
  const grid = cells.map((_, i) => `[${i}:v]crop=540:286:256:374,format=rgba[f${i}]`);
  const stack = cells.map((_, i) => `[f${i}]`).join("");
  const proof = [
    ...grid,
    `${stack}xstack=inputs=6:layout=0_0|540_0|0_286|540_286|0_572|540_572[stack]`,
    "color=c=0xede9f2:s=1080x858,format=rgb24[canvas]",
    "[canvas][stack]overlay=format=rgb,pad=1080:916:0:58:color=0xf8f6fa,drawbox=x=539:y=0:w=2:h=916:color=0xd6cfdf:t=fill," +
      ["初版", "修正后"]
        .map(
          (txt, i) =>
            `drawtext=fontfile='C\\:/Windows/Fonts/msyh.ttc':text='${txt}':fontsize=24:fontcolor=0x41354c:x=${270 + i * 540}-tw/2:y=17`,
        )
        .join(","),
  ].join(";");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      ...cells.flatMap((file) => ["-i", file]),
      "-filter_complex",
      proof,
      "-frames:v",
      "1",
      "GLM-Face.png",
    ],
    { cwd, stdio: "inherit" },
  );
}
