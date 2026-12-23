// Exposure sheet for the painted continuation. Units are pixels at 4x display
// resolution. All entries register a complete cel, never individual body parts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { player } from "./glm-recovery-player.mjs";

const out = new URL("../../output/glm-recovery/", import.meta.url);
const concepts = new URL("../../docs/plans/2026-12-15-waifu-diorama/concepts/", import.meta.url);
const names = ["empty-palm-cels", "brace", "rise", "steps", "reach-book", "hug-book", "grip", "gather", "afterglow"];
// Each entry gives 1-based cell, duration at 24 fps, stage x, local ground y,
// and the uniform camera scale. Feet take precedence over the crop center.
// First six exposures match the approved shot exactly.
const poses = [
  [
    "收手",
    0,
    [
      [1, 16, 320, 464, 1],
      [2, 2, 320, 464, 1],
      [3, 3, 320, 464, 1],
      [4, 3, 320, 464, 1],
      [5, 3, 320, 464, 1],
      [6, 21, 320, 464, 1],
    ],
  ],
  [
    "借力",
    1,
    [
      [1, 2, 320, 464, 1],
      [2, 3, 320, 464, 1],
      [3, 3, 320, 462, 1],
      [4, 2, 320, 475, 1],
      [5, 3, 323, 476, 1],
      [6, 3, 333, 475, 1],
    ],
  ],
  [
    "起身",
    2,
    [
      [2, 2, 294, 447, 1.06],
      [3, 2, 315, 447, 1.052],
      [4, 2, 292, 479, 1.04],
      [5, 2, 318, 480, 1.025],
      [6, 7, 342, 481, 1.014],
    ],
  ],
  [
    "小步",
    3,
    [
      [1, 3, 257, 468, 1.12],
      [2, 2, 251, 471, 1.12],
      [3, 3, 230, 471, 1.12],
      [4, 2, 190, 474, 1.12],
      [5, 3, 180, 474, 1.12],
      [6, 5, 183, 475, 1.12],
    ],
  ],
  [
    "俯身",
    4,
    [
      [1, 4, 184, 497, 1.05],
      [2, 3, 184, 497, 1.05],
      [3, 2, 183, 497, 1.05],
      [4, 2, 174, 469, 1.045],
    ],
  ],
  [
    "拾书",
    7,
    [
      [1, 3, 187, 433, 1],
      [2, 3, 187, 433, 1],
      [3, 2, 187, 433, 1],
      [4, 2, 187, 433, 1],
      [5, 3, 187, 433, 1],
    ],
  ],
  [
    "抱书",
    5,
    [
      [2, 3, 196, 450, 1.02],
      [3, 2, 207, 452, 1.01],
    ],
  ],
  [
    "抱书",
    6,
    [
      [5, 2, 200, 487, 1],
      [6, 2, 215, 489, 0.995],
    ],
  ],
  [
    "抱书",
    5,
    [
      [4, 2, 203, 484, 0.975],
      [5, 3, 228, 484, 0.97],
      [6, 4, 251, 489, 0.95],
    ],
  ],
  [
    "停留",
    8,
    [
      [1, 8, 199, 500, 1.026],
      [2, 3, 225, 500, 1.026],
      [3, 4, 221, 500, 1.026],
      [4, 5, 197, 500, 1.026],
      [5, 3, 225, 501, 1.026],
      [6, 30, 220, 500, 1.026],
    ],
  ],
];
const chapters = [...new Set(poses.map((p) => p[0]))];
// Page gutters vary between the two rows. Keep the tips of the ears
// above the nominal cell and protect them from the neighboring sprites.
const rects = [
  [
    [8, 0, 503, 500],
    [511, 0, 1017, 500],
    [1027, 0, 1525, 500],
    [7, 506, 507, 1009],
    [517, 506, 1017, 1009],
    [1029, 506, 1526, 1009],
  ],
  [
    [9, 0, 498, 500],
    [517, 0, 1019, 500],
    [1025, 0, 1533, 500],
    [1, 556, 510, 1009],
    [510, 559, 1016, 1009],
    [1016, 559, 1536, 1009],
  ],
  [
    [50, 50, 528, 460],
    [538, 27, 1022, 460],
    [1044, 0, 1528, 460],
    [49, 497, 536, 1010],
    [546, 481, 1026, 1010],
    [1053, 470, 1520, 1010],
  ],
  [
    [55, 0, 501, 491],
    [565, 0, 1010, 491],
    [1070, 0, 1527, 491],
    [55, 510, 506, 1009],
    [559, 510, 1010, 1009],
    [1070, 510, 1517, 1009],
  ],
  [
    [37, 0, 502, 506],
    [551, 0, 1017, 506],
    [1065, 0, 1530, 506],
    [37, 549, 522, 1002],
    [537, 562, 1018, 1002],
    [1043, 565, 1535, 1002],
  ],
  [
    null,
    [546, 10, 1024, 462],
    [1046, 0, 1519, 458],
    [45, 469, 520, 1012],
    [547, 464, 1013, 1012],
    [1047, 458, 1518, 1012],
  ],
  [null, null, null, null, [528, 507, 1019, 1015], [1040, 506, 1528, 1015]],
  [[12, 15, 510, 475], [528, 15, 1020, 475], [1040, 15, 1536, 475], [12, 524, 510, 968], [528, 524, 1020, 968], null],
  [
    [56, 0, 509, 508],
    [544, 0, 1001, 508],
    [1054, 0, 1516, 508],
    [61, 523, 510, 1024],
    [554, 523, 1006, 1024],
    [1073, 523, 1511, 1024],
  ],
];

function renderFilm({ sprites, poses, rects }) {
  const W = 864,
    H = 608;
  const canvas = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };
  const stage = canvas(W, H);
  const ctx = stage.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  const size = 324,
    height = (size * H) / W;
  const count = poses.reduce((t, p) => t + p[2].length, 0);
  const cols = 5;
  const sheet = canvas(cols * size, Math.ceil(count / cols) * height);
  const grid = sheet.getContext("2d");
  grid.imageSmoothingQuality = "high";
  grid.fillStyle = "#f6f4ef";
  grid.fillRect(0, 0, sheet.width, sheet.height);
  const timeline = [];
  const line = 544;
  const camera = -52;
  return Promise.all(
    sprites.map(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      if (img.width !== 1536 || img.height !== 1024) throw Error("Expected 3 by 2 art");
      return img;
    }),
  ).then((imgs) => {
    for (const [section, index, chapter] of poses) {
      for (const [id, hold, x, floor, k] of chapter) {
        const i = id - 1;
        const [l, t, r, b] = rects[index][i];
        const n = timeline.length + 1;
        const originX = camera + x,
          originY = line - floor * k;
        ctx.clearRect(0, 0, W, H);
        if (index <= 4) {
          // The book is a held cel until contact. Keep it in front of the foot
          // line, regardless of how the individual sheets registered the prop.
          ctx.drawImage(
            imgs[4],
            48,
            452,
            104,
            58,
            camera + 171 + 48 * 1.12,
            line + 28 - 50 * 1.12,
            104 * 1.12,
            58 * 1.12,
          );
        }
        ctx.save();
        if (index === 4) {
          // Exclude the atlas's separately painted copy of the prop.
          const edge = i < 3 ? 450 : 430;
          ctx.beginPath();
          ctx.rect(0, 0, W, H);
          ctx.rect(originX + 35 * k, originY + edge * k, 116 * k, (511 - edge) * k);
          ctx.clip("evenodd");
        }
        ctx.drawImage(
          imgs[index],
          l,
          t,
          r - l,
          b - t,
          originX + (l - (i % 3) * 512) * k,
          originY + (t - Math.floor(i / 3) * 512) * k,
          (r - l) * k,
          (b - t) * k,
        );
        ctx.restore();
        const surface = ctx.getImageData(0, 0, W, H);
        const pixels = surface.data;
        let left = W,
          top = H,
          right = 0,
          bottom = 0;
        // Alpha test at playback resolution keeps the low-opacity haze of an
        // atlas gutter off both backgrounds. Preserve soft antialiased edges.
        for (let j = 3; j < pixels.length; j += 4) {
          const a = pixels[j];
          if (a < 58) {
            pixels[j] = 0;
            continue;
          }
          if (a < 152) pixels[j] = (a * (a - 58)) / 94;
          if (a < 128) continue;
          const u = (j >> 2) % W,
            v = Math.floor((j >> 2) / W);
          left = Math.min(u, left);
          top = Math.min(v, top);
          right = Math.max(right, u);
          bottom = Math.max(bottom, v);
        }
        ctx.putImageData(surface, 0, 0);
        const tileX = size * ((n - 1) % cols),
          tileY = height * Math.floor((n - 1) / cols);
        grid.fillStyle = "#f6f4ef";
        grid.fillRect(tileX, tileY, size, height);
        grid.drawImage(stage, tileX, tileY, size, height);
        grid.fillStyle = "#68667a";
        grid.font = "13px Segoe UI";
        grid.fillText(String(n).padStart(2, "0"), tileX + 11, tileY + 23);
        timeline.push({ number: n, hold, section, image: stage.toDataURL(), bounds: [left, top, right, bottom] });
      }
    }
    return { timeline, sheet: sheet.toDataURL() };
  });
}
const png = (src) => Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
const prefix = process.argv[2];
const sprites = await Promise.all(
  names.map(async (name) => {
    const file = `glm-${name}-v1.png`;
    return `data:image/png;base64,${(await readFile(prefix ? `${prefix}/${file}` : new URL(file, concepts))).toString("base64")}`;
  }),
);
const runtime = await resolveBrowserRuntime();
const br = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
let timeline;
try {
  const page = await br.newPage({ viewport: { width: 1344, height: 864 } });
  const result = await page.evaluate(renderFilm, { sprites, poses, rects });
  timeline = result.timeline;
  await mkdir(new URL("frames/", out), { recursive: true });
  await writeFile(new URL("sheet.png", out), png(result.sheet));
  for (const cel of timeline) {
    const [x, y, x2, y2] = cel.bounds;
    await writeFile(new URL(`frames/${String(cel.number).padStart(2, "0")}.png`, out), png(cel.image));
    assert.ok(x > 1 && y > 1 && x2 < 862 && y2 < 606, `Clipped drawing ${cel.number}`);
  }
  console.log(
    timeline.length,
    "cels",
    timeline.reduce((s, d) => s + d.hold, 0),
    "exposures",
  );
  const url = new URL("GLM.html", out);
  await writeFile(url, player(timeline).replace("GLM · 逐帧试拍", "GLM · 扑空以后"));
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
  const exposure = [];
  for (const frame of timeline) {
    assert.equal(Number(await page.locator("#number").textContent()), frame.number);
    assert.equal(Number(await page.locator("#seek").inputValue()), t);
    assert.equal(await page.locator("#hold").textContent(), `${frame.hold} 帧`);
    exposure.push({
      number: frame.number,
      section: frame.section,
      file: `frames/${String(frame.number).padStart(2, "0")}.png`,
      firstFrame: t,
      hold: frame.hold,
    });
    t += frame.hold;
    await page.keyboard.press("ArrowRight");
  }
  assert.equal(t, 192);
  assert.equal(timeline.length, 45);
  for (const number of [17, 39, 40]) {
    const top = timeline[number - 1].bounds[1];
    // The held book may extend below the boot line, so measure to the soles.
    assert.ok(Math.abs(544 - top - 512) <= 3, `Unexpected standing height in ${number}`);
  }
  assert.equal(Number(await page.locator("#number").textContent()), 1);
  await writeFile(
    new URL("timing.json", out),
    JSON.stringify({ fps: 24, width: 864, height: 608, frames: exposure }, null, 2),
  );
  await page.locator("#speed").click();
  assert.equal(await page.locator("#speed").getAttribute("aria-pressed"), "true");
  await page.locator("#size").click();
  await page.locator("#theme").click();
  for (const section of chapters) {
    await page.getByRole("button", { name: section, exact: true }).click();
    assert.equal(
      Number(await page.locator("#number").textContent()),
      timeline.find((c) => c.section === section).number,
    );
  }
  await page.keyboard.press("ArrowLeft");
  await writeFile(new URL("review.png", out), await page.screenshot());
  await page.locator("#theme").click();
  await page.locator("#seek").evaluate((el) => {
    el.value = "0";
    el.dispatchEvent(new Event("input"));
  });
  await page.keyboard.press("Space");
  await page.waitForFunction(() => Number(document.querySelector("#number").textContent) > 1);
  await page.keyboard.press("Space");
} finally {
  await br.close();
}

async function* playback() {
  for (const { image, hold } of timeline) {
    const drawing = png(image);
    for (let i = 0; i < hold; i++) yield drawing;
  }
}
const movie = (label) => [
  "-map",
  `[${label}]`,
  "-c:v",
  "libx264",
  "-crf",
  "13",
  "-preset",
  "fast",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  label === "light" ? "GLM.mp4" : "GLM-dark.mp4",
];
const filters = [
  "[0:v]split[actor1][actor2]",
  "color=c=0xf6f4ef:s=864x608:r=24,format=rgb24[paper]",
  "color=c=0x242634:s=864x608:r=24,format=rgb24[night]",
  "[paper][actor1]overlay=shortest=1:format=rgb,split[light][small]",
  "[night][actor2]overlay=shortest=1:format=rgb[dark]",
  "[small]scale=648:456:flags=lanczos,split[colors][raw]",
  "[colors]palettegen=stats_mode=diff:reserve_transparent=1[pal]",
  "[raw][pal]paletteuse=dither=sierra2_4a:diff_mode=rectangle[loop]",
].join(";");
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
    filters,
    ...movie("light"),
    ...movie("dark"),
    "-map",
    "[loop]",
    "-loop",
    "0",
    "GLM.gif",
  ],
  { cwd: out, stdio: ["pipe", "ignore", "inherit"], windowsHide: true },
);
const [[status]] = await Promise.all([once(encode, "close"), pipeline(playback(), encode.stdin)]);
assert.equal(status, 0);
console.log("Verified exposure times, section jumps, wrap, playback, half speed and actual size", out.href);
