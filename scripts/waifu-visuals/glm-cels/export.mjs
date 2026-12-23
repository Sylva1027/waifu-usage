import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveBrowserRuntime } from "../../skin-palette/capture.mjs";
import { draw } from "./art.mjs";
import { cels } from "./sheet.mjs";
import { player } from "./player.mjs";
import { check } from "./proof.mjs";

const output = new URL("../../../output/glm-cels/", import.meta.url);

// Render from the SVG at each target size so fine lines survive on the sheet.
async function rasterize(drawings) {
  const paper = document.createElement("canvas");
  paper.width = 1080;
  paper.height = 760;
  const ink = paper.getContext("2d");
  const sheet = document.createElement("canvas");
  const cols = 5;
  const w = 324;
  const h = 228;
  sheet.width = cols * w;
  sheet.height = Math.ceil(drawings.length / cols) * h;
  const grid = sheet.getContext("2d");
  grid.imageSmoothingQuality = "high";
  const frames = [];
  for (const [i, { number, hold, svg }] of drawings.entries()) {
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    ink.clearRect(0, 0, paper.width, paper.height);
    ink.drawImage(img, 0, 0);
    frames.push({ number, hold, image: paper.toDataURL("image/png") });

    const x = (i % cols) * w;
    const y = Math.floor(i / cols) * h;
    grid.drawImage(img, x, y, w, h);
    grid.font = '600 13px "Segoe UI", sans-serif';
    grid.fillStyle = "#777489";
    grid.fillText(String(number).padStart(2, "0"), x + 12, y + 22);
    grid.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    grid.fillStyle = "#918c98";
    grid.fillText(`${hold} 帧`, x + 36, y + 22);
  }
  return { frames, sheet: sheet.toDataURL("image/png") };
}

const png = (data) => Buffer.from(data.slice(data.indexOf(",") + 1), "base64");

async function* exposures(frames) {
  for (const { image, hold } of frames) {
    const drawing = png(image);
    for (let i = 0; i < hold; i++) yield drawing;
  }
}

async function encode(frames) {
  // Both encoders consume the same 24 fps stream of repeated PNGs.
  const filters = [
    "[0:v]split[full][small]",
    "[full]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[movie]",
    "[small]scale=648:456:flags=lanczos,split[colors][pixels]",
    "[colors]palettegen=stats_mode=diff:reserve_transparent=1[palette]",
    "[pixels][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle[loop]",
  ];
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    "24",
    "-vcodec",
    "png",
    "-i",
    "pipe:0",
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[movie]",
    "-c:v",
    "libx264",
    "-crf",
    "13",
    "-pix_fmt",
    "yuv420p",
    "-color_primaries",
    "bt709",
    "-colorspace",
    "bt709",
    "-color_trc",
    "bt709",
    "-movflags",
    "+faststart",
    "GLM.render.mp4",
    "-map",
    "[loop]",
    "-loop",
    "0",
    "GLM.render.gif",
  ];
  const ffmpeg = spawn("ffmpeg", args, { cwd: output, windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
  const [[code]] = await Promise.all([once(ffmpeg, "close"), pipeline(exposures(frames), ffmpeg.stdin)]);
  if (code !== 0) throw new Error(`FFmpeg exited with status ${code}`);
  for (const ext of ["mp4", "gif"]) {
    await rename(new URL(`GLM.render.${ext}`, output), new URL(`GLM.${ext}`, output));
  }
}

async function render() {
  const drawings = cels.map((s) => ({ number: s.number, hold: s.hold, svg: draw(s) }));
  const runtime = await resolveBrowserRuntime();
  if (!runtime) throw new Error("未找到 Playwright 和 Edge 运行环境");
  const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
  let result;
  try {
    const page = await browser.newPage();
    await check(page, cels);
    result = await page.evaluate(rasterize, drawings);
  } finally {
    await browser.close();
  }
  const { frames, sheet } = result;
  await mkdir(new URL("frames/", output), { recursive: true });
  for (const { number, svg } of drawings) {
    await writeFile(new URL(`frames/${String(number).padStart(2, "0")}.svg`, output), svg);
  }
  await writeFile(new URL("sheet.png", output), png(sheet));
  await writeFile(new URL("GLM.html", output), player(frames));
  await encode(frames);
  console.log(fileURLToPath(output), `${frames.length} 画，${frames.reduce((n, f) => n + f.hold, 0)} 帧`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await render();
