import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writePlayer } from "./gemini-swing-player.mjs";
import { encode } from "./gemini-swing-video.mjs";

// Keep just the last reach up the chain through the uninterrupted sleep hold.
async function transfer(dir, { fps, count }) {
  const start = 12 * fps;
  const input = ["dark", "light"].flatMap((theme) => [
    "-framerate",
    String(fps),
    "-start_number",
    String(start),
    "-i",
    `.capture/${theme}-close/%03d.png`,
  ]);
  const filters = [
    "[0:v]crop=560:450:52:72[a]",
    "[1:v]crop=560:450:52:72[b]",
    "[a][b]hstack,scale=860:-2:flags=lanczos,split[clip][raw]",
    "[raw]palettegen=stats_mode=diff[palette]",
    "[clip][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
  ];
  await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-y",
      ...input,
      "-filter_complex",
      filters.join(";"),
      "-frames:v",
      String(count - start),
      "-loop",
      "0",
      "-final_delay",
      String(Math.round(100 / fps)),
      "Gemini-transfer.gif",
    ],
    { cwd: dir, windowsHide: true },
  );
}

export async function renderLedgeMedia({ dir, timing }) {
  if (process.argv.includes("--proof")) return;
  const [x, y, w, h] = [40, 120, 340, 530];
  if (!process.argv.includes("--page-only")) {
    await encode({
      dir,
      timing,
      nativeCrop: [w, h, x, y],
      closeSize: [w * 1.5, h * 1.5],
      // The long hold at the end can reuse the same background across several seconds.
      keyframeSeconds: 3,
    });
    await transfer(dir, timing);
  }
  await writePlayer({
    dir,
    timing,
    title: "框边小睡 · C 点 → 时间分布",
    detail: [0, 0, 2 * w, 2 * h],
    native: [x, y, w, h],
  });
}
