// One 3 x 2 painted sprite sheet. The exposure times are in 24 fps frames.
// Pass a local atlas path if the untracked project concepts are elsewhere.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { player } from "./glm-cels/player.mjs";

const dir = new URL("../../output/glm-portrait/", import.meta.url);
const atlas =
  process.argv[2] ??
  new URL("../../docs/plans/2026-12-15-waifu-diorama/concepts/glm-empty-palm-cels-v1.png", import.meta.url);
const source = await readFile(atlas);
const holds = [16, 2, 3, 3, 3, 21];
const runtime = await resolveBrowserRuntime();
const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
let frames;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  frames = await page.evaluate(
    async ({ src, holds }) => {
      const painting = new Image();
      painting.src = src;
      await painting.decode();
      if (painting.naturalWidth !== 1536 || painting.naturalHeight !== 1024)
        throw new Error("Expected a 3 by 2 sheet of 512 px cels.");
      const stage = document.createElement("canvas");
      stage.width = 864;
      stage.height = 608;
      const ctx = stage.getContext("2d");
      // All six drawings share one registration. One sprite pixel is 0.25 CSS px at actual size.
      return holds.map((hold, i) => {
        ctx.fillStyle = "#f6f4ef";
        ctx.fillRect(0, 0, 864, 608);
        ctx.drawImage(painting, (i % 3) * 512, Math.floor(i / 3) * 512, 512, 512, 183, 80, 512, 512);
        return { number: i + 1, hold, image: stage.toDataURL() };
      });
    },
    { src: `data:image/png;base64,${source.toString("base64")}`, holds },
  );
  await mkdir(dir, { recursive: true });
  const url = new URL("GLM.html", dir);
  await writeFile(url, player(frames).replace("GLM · 逐帧试拍", "GLM · 扑空以后"));
  await page.goto(url.href);
  await page.locator("#paper img").waitFor();
  await page.locator("#seek").evaluate((el) => {
    el.value = "0";
    el.dispatchEvent(new Event("input"));
  });
  await page.locator("#size").click();
  const box = await page.locator("#paper img").boundingBox();
  assert.equal(box.width, 216);
  assert.equal(box.height, 152);
  let t = 0;
  for (const frame of frames) {
    assert.equal(Number(await page.locator("#number").textContent()), frame.number);
    assert.equal(Number(await page.locator("#seek").inputValue()), t);
    assert.equal(await page.locator("#hold").textContent(), `${frame.hold} 帧`);
    t += frame.hold;
    await page.keyboard.press("ArrowRight");
  }
  assert.equal(t, 48);
  await page.locator("#speed").click();
  assert.equal(await page.locator("#speed").getAttribute("aria-pressed"), "true");
} finally {
  await browser.close();
}

async function* expose() {
  for (const frame of frames) {
    const data = Buffer.from(frame.image.split(",")[1], "base64");
    for (let i = 0; i < frame.hold; i++) yield data;
  }
}
const encode = spawn(
  "ffmpeg",
  [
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
    "[0:v]split[video][small];[small]crop=608:608,scale=448:448:flags=lanczos,split[colors][raw];[colors]palettegen=reserve_transparent=1[pal];[raw][pal]paletteuse=dither=sierra2_4a:diff_mode=rectangle[loop]",
    "-map",
    "[video]",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-movflags",
    "+faststart",
    "GLM.mp4",
    "-map",
    "[loop]",
    "-loop",
    "0",
    "GLM.gif",
  ],
  { cwd: dir, stdio: ["pipe", "ignore", "inherit"], windowsHide: true },
);
const [[exitCode]] = await Promise.all([once(encode, "close"), pipeline(expose(), encode.stdin)]);
assert.equal(exitCode, 0);
console.log("Verified 6 drawings, 48 frames, 24 fps, half speed and actual size", dir.href);
