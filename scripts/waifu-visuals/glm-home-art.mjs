import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const layouts = {
  normal: {
    source: new URL("../../output/glm-corrected/", import.meta.url),
    out: new URL("../../output/glm-home/art/", import.meta.url),
    columns: 5,
    width: 432,
    height: 304,
    digits: 2,
    exposures: 192,
  },
  pounce: {
    source: new URL("../../output/glm-pounce/", import.meta.url),
    out: new URL("../../output/glm-pounce-home/art/", import.meta.url),
    width: 720,
    height: 420,
    digits: 3,
  },
};

export async function buildArt(mode = "normal") {
  const { source, out, width, height, digits } = layouts[mode];
  const timing = JSON.parse(await readFile(new URL("timing.json", source), "utf8"));
  const pad = 2;
  const strideX = width + 2 * pad,
    strideY = height + 2 * pad;
  assert.deepEqual([timing.width, timing.height, timing.fps], [2 * width, 2 * height, 24]);
  const size = timing.frames.length;
  if (mode === "normal") assert.equal(size, 45);
  // Use nearly square pixel dimensions as the opening grows. The established
  // 45-cel sheet keeps its five columns and existing sprite coordinates.
  const columns = layouts[mode].columns ?? Math.max(1, Math.round(Math.sqrt((size * strideY) / strideX)));
  const rows = Math.ceil(size / columns);
  let cursor = 0;
  const frames = timing.frames.map(({ file, number, firstFrame, section, hold, shadow, original }, i) => {
    assert.equal(number, i + 1);
    assert.equal(file, `frames/${String(number).padStart(digits, "0")}.png`);
    assert.equal(firstFrame, cursor);
    assert.ok(Number.isInteger(hold) && hold > 0);
    cursor += hold;
    const x = (i % columns) * strideX + pad;
    const y = Math.floor(i / columns) * strideY + pad;
    const frame = { number, section, firstFrame, hold, x, y };
    if (shadow) frame.shadow = shadow;
    if (original) frame.original = original;
    return frame;
  });
  assert.equal(cursor, layouts[mode].exposures ?? timing.count);
  // A missing numbered PNG would make FFmpeg end the sequence early
  // and silently fill the remaining cells with transparent pixels.
  const inputs = new Set((await readdir(new URL("frames/", source))).map((file) => `frames/${file}`));
  for (const { file } of timing.frames) assert.ok(inputs.has(file), `Missing ${file}`);

  // Average premultiplied colors at 2x display resolution. Straight-alpha
  // resizing would mix the RGB of empty pixels into fine hair and lace.
  const filters = [
    "format=gbrap16le,premultiply=inplace=1",
    `scale=${width}:${height}:flags=area+accurate_rnd`,
    "format=gbrap16le,unpremultiply=inplace=1,format=bgra",
    `pad=${strideX}:${strideY}:${pad}:${pad}:color=black@0`,
    `tile=${columns}x${rows}:nb_frames=${frames.length}:color=black@0`,
  ];
  const { stdout: webp } = await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-start_number",
      "1",
      "-i",
      `frames/%0${digits}d.png`,
      "-vf",
      filters.join(","),
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-lossless",
      "1",
      "-quality",
      "75",
      "-f",
      "webp",
      "pipe:1",
    ],
    { cwd: fileURLToPath(source), encoding: "buffer", maxBuffer: 32 << 20, windowsHide: true },
  );
  const manifest = { fps: timing.fps, width, height, sheet: "sheet.webp", frames };
  if (mode === "pounce") {
    const { join, joinsAt, contact, perk, reveal, bookLift, count, offset, lightStart, lightEnd, focus } = timing;
    assert.equal(frames[join - 1].firstFrame, joinsAt);
    // Keep the source's 4x registration offset and CSS-space contact shadows.
    Object.assign(manifest, {
      join,
      joinsAt,
      contact,
      perk,
      reveal,
      bookLift,
      count,
      offset,
      lightStart,
      lightEnd,
      focus,
    });
  }
  await mkdir(out, { recursive: true });
  await writeFile(new URL(manifest.sheet, out), webp);
  await writeFile(new URL("manifest.json", out), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const mode = process.argv.includes("--pounce") ? "pounce" : "normal";
  await buildArt(mode);
  console.log(fileURLToPath(layouts[mode].out));
}
