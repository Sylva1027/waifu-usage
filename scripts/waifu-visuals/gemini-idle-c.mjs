// C point idle between the end of the descent and the first drawing of the climb.
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { poses, timing as descent } from "./gemini-slide-cels.mjs";
import { points, scales, timing as ascent } from "./gemini-climb-cels.mjs";
import { offsets, timing } from "./gemini-idle-c-cels.mjs";
import { renderIdleCMedia } from "./gemini-idle-c-media.mjs";
const dir = "output/gemini-idle-c";
const proof = process.argv.includes("--proof");
const close = { x: 24, y: 184, width: 220, height: 480 };
const end = descent.frames.at(-1),
  start = ascent.frames[0];
assert.deepEqual([end.cel, end.y, end.angle], [start.cel, start.y, start.angle]);
assert.deepEqual(poses.seat6, [...points.seat6.slice(0, 2), scales.seat]);
assert.equal(start.cel, "seat6");

async function mount({ timing, offsets, urls, theme, close, proof, anchor, gripY }) {
  const { paint, art, frameDuration } = window.probeGems;
  paint(0);
  const strand = document.querySelector('#gemini-ambient .gemini-ambient-scene--left [data-strand="long"]');
  const spec = art.long;
  const flat = strand.getBoundingClientRect();
  const unit = flat.width / spec.width;
  const edge = document.querySelector(".chart-panel").getBoundingClientRect().left;
  const images = {};
  await Promise.all(
    Object.entries(urls).map(async ([name, src]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      if (img.width !== 1536 || img.height !== 1024) throw new Error(name);
      images[name] = img;
    }),
  );

  const dpr = devicePixelRatio,
    hi = dpr === 1 ? 4 : 3;
  const { width: W, height: H, x: left, y: top } = close;
  function canvas(w, h) {
    const layer = document.createElement("canvas");
    layer.width = w;
    layer.height = h;
    return layer;
  }
  function layer(id) {
    const c = canvas(W * dpr, H * dpr);
    c.setAttribute("aria-hidden", "true");
    Object.assign(c.style, {
      position: "absolute",
      pointerEvents: "none",
      left: `${left}px`,
      top: `${top}px`,
      width: `${W}px`,
      height: `${H}px`,
    });
    document.getElementById(id).append(c);
    return c;
  }
  const actor = layer("gemini-ambient");
  const wall = layer("gemini-ambient-wall");
  Object.assign(wall.style, {
    transform: "translate(9px,12px)",
    filter: "brightness(0) blur(4.5px)",
    opacity: theme === "dark" ? "0.29" : "0.135",
    mixBlendMode: "multiply",
  });
  const artboard = canvas(W * hi, H * hi),
    half = canvas(W * 2, H * 2);
  const g = artboard.getContext("2d", { willReadFrequently: true });
  function show(to, from) {
    const c = to.getContext("2d");
    c.clearRect(0, 0, to.width, to.height);
    c.drawImage(from, 0, 0, to.width, to.height);
  }
  const present = (to) => {
    if (dpr === 1) {
      show(half, artboard);
      show(to, half);
    } else show(to, artboard);
  };

  // At rest both strand segments have identity transform. Use the same two pixel centers as the moving takes.
  const rail = (x, y) => [flat.x - left + (x + 0.5 - spec.left) * unit, flat.y - top + (y + 0.5) * unit];
  const grip = rail(417, gripY),
    seat = rail(388, 608);
  const [x0, y0, scale] = anchor;
  const pose = new DOMMatrix()
    .translate(...grip)
    .scale(scale)
    .translate(-x0, -y0);
  const spot = (x, y) => [pose.a * x + pose.e, pose.d * y + pose.f];
  const pix = ([x, y]) => [Math.round(x * hi), Math.round(y * hi)];
  const css = ([x, y]) => [x + left, y + top].map((n) => Math.round(n * 100) / 100);
  const alpha = (p) => g.getImageData(...pix(p), 1, 1).data[3];
  // Replacement cels overlap in the interior of the hair, collar and cuff.
  const cuts = {
    face: "M50 -24 H458 V140 L410 167 L375 186 L356 190 L330 210 Q313 225 290 224 Q262 222 250 225 Q224 228 204 206 L178 182 L157 152 L81 144 Z",
    nod: "M50 -24 H458 V140 L406 166 L366 190 L345 205 L333 214 Q316 230 294 229 Q271 228 260 225 L257 229 L236 225 Q204 207 188 181 L160 151 L81 144 Z",
    ear: "M76 48 H189 Q195 68 218 77 L201 103 L189 147 L146 148 L78 134Z",
    hand: "M163 277 L213 263 L245 237 Q274 255 293 255 L324 270 L334 309 L310 361 L266 363 L235 348 L181 348 L165 340 L164 324 L155 311Z",
    tail: "M-10 194 H101 L104 204 L151 215 L152 251 L139 282 L145 298 L163 316 L169 332 L149 371 L138 400 H-10Z",
  };
  function drawPart(name, part) {
    const key = name.slice(0, -1),
      i = Number(name.at(-1)) - 1;
    const [x, y, side = 512] = offsets[name] ?? offsets[key] ?? [0, 0];
    g.save();
    if (part) {
      const cut =
        key === "watch"
          ? "M208 156 L277 136 L337 120 L357 142 L347 172 L302 187 L286 201 L237 204 L218 188Z"
          : (key === "brace" || key === "relax" || key === "ruffle") && part === "tail"
            ? // These takes share one drawing across the raised tip and hair bun.
              "M-18 80 H178 L175 155 L154 180 L152 251 L139 282 L145 298 L163 316 L169 332 L149 371 L138 400 H-18Z"
            : (key === "glance" && i >= 2) || key === "snooze"
              ? cuts.nod
              : cuts[part];
      g.clip(new Path2D(cut));
      if (part !== "hand") g.globalCompositeOperation = "copy";
    }
    g.drawImage(images[key], (i % 3) * 512, Math.floor(i / 3) * 512, 512, 512, x, y, side, side);
    g.restore();
  }
  const order = [...new Set(timing.frames.map((f) => f.cel))];
  const grid = proof ? canvas(5 * 216, Math.ceil(order.length / 5) * 218) : null;
  const details = [];
  const draw = (n, check = false) => {
    const frame = timing.frames[n];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, artboard.width, artboard.height);
    g.save();
    g.scale(hi, hi);
    g.transform(pose.a, pose.b, pose.c, pose.d, pose.e, pose.f);
    drawPart("seat6");
    for (const part of ["tail", "hand", "face", "ear"]) if (frame[part]) drawPart(frame[part], part);
    g.restore();
    if (check) {
      const key = frame.cel;
      const toes = [spot(150, 455), spot(188, 464)];
      const px = g.getImageData(0, 0, artboard.width, artboard.height).data;
      let xMin = artboard.width,
        yMin = artboard.height,
        xMax = 0,
        yMax = 0;
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] < 90) continue;
        const ix = (i - 3) / 4,
          x = ix % artboard.width,
          y = Math.floor(ix / artboard.width);
        xMin = Math.min(xMin, x);
        yMin = Math.min(yMin, y);
        xMax = Math.max(xMax, x);
        yMax = Math.max(yMax, y);
      }
      const bounds = [...css([xMin / hi, yMin / hi]), ...css([xMax / hi, yMax / hi])];
      details.push({
        n,
        cel: key,
        bounds,
        grip: css(grip),
        seat: css(seat),
        contact: [alpha(grip), alpha(seat), ...toes.map(alpha)],
      });
      if (grid) {
        const p = grid.getContext("2d"),
          i = order.indexOf(key);
        p.save();
        p.translate((i % 5) * 216, Math.floor(i / 5) * 218);
        p.fillStyle = theme === "dark" ? "#2e2232" : "#f6e5ef";
        p.fillRect(0, 0, 216, 218);
        p.drawImage(artboard, 78 * hi, 286 * hi, 142 * hi, 154 * hi, 12, 0, 188, 204);
        p.fillStyle = theme === "dark" ? "white" : "#292131";
        p.font = "11px Arial";
        p.fillText(`${n} ${key}`, 8, 210);
        p.restore();
      }
    } else {
      present(wall);
      present(actor);
    }
  };
  for (const key of order)
    draw(
      timing.frames.findIndex((f) => f.cel === key),
      true,
    );
  window.drawIdleC = (n) => draw(n);
  draw(0);
  return { theme: document.documentElement.dataset.theme, edge, frameDuration, details, proofUrl: grid?.toDataURL() };
}
export async function mountIdleC(page, theme, sheet = timing) {
  const names = new Set(["seat"]);
  for (const f of sheet.frames)
    for (const key of ["tail", "hand", "face", "ear"]) if (f[key]) names.add(f[key].slice(0, -1));
  const urls = Object.fromEntries(
    await Promise.all(
      [...names].map(async (name) => {
        const folder = sheet.responses?.keys.includes(name)
          ? sheet.responses.folder
          : name === "seat"
            ? "gemini-slide-v1"
            : "gemini-idle-c-v1";
        const path = `docs/plans/2026-12-15-waifu-diorama/concepts/${folder}/${name}.png`;
        return [name, `data:image/png;base64,${await readFile(path, "base64")}`];
      }),
    ),
  );
  return page.evaluate(mount, {
    timing: sheet,
    offsets: { ...offsets, ...sheet.responses?.offsets },
    urls,
    theme,
    close,
    proof,
    anchor: poses.seat6,
    gripY: start.y,
  });
}

export async function captureIdleC(page, theme, dpr) {
  const folder = join(dir, ".capture", theme + (dpr === 3 ? "-close" : ""));
  await mkdir(folder, { recursive: true });
  const { proofUrl, ...stats } = await mountIdleC(page, theme);
  if (proofUrl) await writeFile(join(folder, "proof.png"), Buffer.from(proofUrl.split(",")[1], "base64"));
  await writeFile(join(folder, "contact.json"), JSON.stringify(stats, null, 2));
  assert.equal(stats.theme, theme);
  assert(Math.abs(stats.frameDuration - 1000 / timing.fps) < 0.001);
  const misses = stats.details.filter(
    (f) =>
      f.contact.some((v) => v < 127) ||
      f.bounds[2] >= stats.edge ||
      f.bounds[0] < 96 ||
      f.bounds[1] < 462 ||
      f.bounds[3] >= 646,
  );
  console.log(
    theme,
    dpr,
    "cels",
    stats.details.length,
    "misses",
    misses.map((f) => f.n),
  );
  assert.deepEqual(misses, []);
  assert.equal(timing.frames[0].cel, "seat6");
  assert.equal(timing.frames.at(-1).cel, "seat6");
  const files = new Map();
  for (let n = 0; n < timing.count; n++) {
    const { cel } = timing.frames[n];
    const file = join(folder, `${(proof ? "sample-" : "") + String(n).padStart(3, "0")}.png`);
    if (proof && (dpr === 1 || files.has(cel))) continue;
    if (files.has(cel)) await copyFile(files.get(cel), file);
    else {
      await page.evaluate((i) => window.drawIdleC(i), n);
      await page.screenshot({ path: file, clip: dpr === 3 ? close : undefined });
      files.set(cel, file);
    }
  }
}
export async function finishIdleC() {
  if (proof) return;
  if (process.argv.includes("--page-only"))
    assert.deepEqual(JSON.parse(await readFile(join(dir, "timing.json"), "utf8")), timing);
  else await writeFile(join(dir, "timing.json"), JSON.stringify(timing, null, 2));
  await renderIdleCMedia({ dir, timing });
}
