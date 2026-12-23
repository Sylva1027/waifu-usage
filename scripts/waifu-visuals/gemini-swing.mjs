// Draw the complete cels into the real Gemini fixture. Both themes use one exposure sheet.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sheets, timing } from "./gemini-swing-cels.mjs";
import { encode } from "./gemini-swing-video.mjs";
import { writePlayer } from "./gemini-swing-player.mjs";

const dir = "output/gemini-swing";
const artDir = "docs/plans/2026-12-15-waifu-diorama/concepts/gemini-swing-v1";
const proof = process.argv.includes("--proof");
const close = { x: 44, y: 183, width: 222, height: 212 };

async function mount({ sheets, timing, urls, theme, proof }) {
  const { paint, lastFrame, frameDuration } = window.probeGems;
  paint(0);
  const shaft = document.querySelector('#gemini-ambient .gemini-ambient-scene--left [data-strand="long"]');
  const wall = document.querySelector('#gemini-ambient-wall .gemini-ambient-scene--left [data-shadow="long"]');
  const star = shaft.querySelector("img");
  const edge = document.querySelector(".chart-panel").getBoundingClientRect().left;
  const { width, height } = shaft.getBoundingClientRect();
  const unit = width / star.naturalWidth;
  const W = 180,
    H = 144,
    sx = 124,
    sy = 94,
    zoom = 0.0997;
  const gx = sx + 84 * zoom,
    gy = sy - 371 * zoom;
  const left = 59 * unit - sx,
    top = 347 * unit - sy;
  // Give the rotating compositor enough pixels for subpixel positions even at 1x.
  const scale = Math.max(2, devicePixelRatio);
  const canvas = (m) => {
    const c = document.createElement("canvas");
    c.width = W * m;
    c.height = H * m;
    return c;
  };
  const place = (parent) => {
    const layer = canvas(scale);
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, {
      pointerEvents: "none",
      position: "absolute",
      width: `${W}px`,
      height: `${H}px`,
      left: `${left}px`,
      top: `${top}px`,
    });
    parent.append(layer);
    return layer;
  };
  const actor = place(shaft);
  const shadow = place(wall);
  Object.assign(shadow.style, {
    transform: "translate(9px,12px)",
    filter: "brightness(0) blur(4.5px)",
    opacity: theme === "dark" ? "0.29" : "0.135",
    mixBlendMode: "multiply",
  });
  const sheetImages = {};
  await Promise.all(
    Object.entries(urls).map(async ([name, src]) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      if (image.width !== 1536 || image.height !== 1024) throw new Error(`${name} must have 6 square cells`);
      sheetImages[name] = image;
    }),
  );
  // The star passes in front of the back hair and behind fingers, sleeve and skirt.
  const hi = scale === 2 ? 4 : 3;
  const arc = canvas(hi);
  const m = arc.getContext("2d");
  m.scale(hi, hi);
  m.drawImage(star, -left, -top, width, height);
  const opaque = (ctx, x, y) => ctx.getImageData(Math.round(x * hi), Math.round(y * hi), 1, 1).data[3];
  // The perch is the leading corner of native pixel (59,347) on a diagonal. Sample its center.
  const metal = [opaque(m, sx + unit / 2, sy + unit / 2), opaque(m, gx, gy)];
  m.globalCompositeOperation = "source-atop";
  for (const [x, y, r] of [
    [gx, gy, 7],
    [gx - 1, gy + 16, 9],
    [sx + 2, sy - 4, 8],
  ]) {
    const grad = m.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, "#27142d96");
    grad.addColorStop(1, "#27142d00");
    m.fillStyle = grad;
    m.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const down = (from) => {
    for (let k = hi / 2; k >= scale; k /= 2) {
      const next = canvas(k);
      next.getContext("2d").drawImage(from, 0, 0, next.width, next.height);
      from = next;
    }
    return from;
  };
  const cels = new Map();
  const checks = {};
  const order = [...new Set(timing.cels)];
  let contact;
  if (proof) {
    contact = document.createElement("canvas");
    contact.width = W * 5 * scale;
    contact.height = (H + 12) * Math.ceil(order.length / 5) * scale;
  }
  // The registration line follows the neckline, hair and the edge of the skirt.
  // All paths use the 3x inspection canvas. Each exposure contains an intact
  // pair of painted legs, the skirt, the resting hand and both boots.
  const draw = (g, name) => {
    const key = name.slice(0, -1);
    const i = Number(name.at(-1)) - 1;
    const [x, y, s] = sheets[key][i];
    g.drawImage(
      sheetImages[key],
      (i % 3) * 512,
      Math.floor(i / 3) * 512,
      512,
      512,
      gx - x * s,
      gy - y * s,
      512 * s,
      512 * s,
    );
  };
  const forward =
    "M0 275 H212 L245 248 L261 223 L295 199 Q300 185 292 167 Q320 184 353 175 L370 171 L388 158 L413 142 L427 201 L414 229 L400 261 L449 283 V432 H0 Z";
  const back =
    "M266 230 L298 206 Q311 189 299 170 Q333 184 361 170 L382 153 L410 142 L430 218 L415 237 L400 252 L457 280 V432 H244 V317 L263 291 L268 253 Z";
  const cover = (g, name, path, outside = false) => {
    const cut = new Path2D(path);
    if (outside) cut.rect(-2, -2, W * 3 + 4, H * 3 + 4);
    g.save();
    g.scale(1 / 3, 1 / 3);
    g.clip(cut, "evenodd");
    g.scale(3, 3);
    draw(g, name);
    g.restore();
  };
  const frontCut = "M0 275 H214 L238 257 L272 239 L381 245 L434 282 V432 H0 Z";
  const rearCut = (name) => {
    const edge = name === "unfold4" ? 231 : name === "tuck6" || name === "tuck5" ? 322 : 281;
    return `M275 255 L336 243 L395 256 L462 282 V432 H${edge} V315 Z`;
  };
  function response(g, name, key) {
    const { offsets, portraits, cuts } = timing.responses;
    const rect = offsets[name] ?? offsets[key];
    draw(g, "lift1");
    g.save();
    const [x, y, s] = sheets.lift[0];
    g.translate(gx - x * s, gy - y * s);
    g.scale(s, s);
    const i = Number(name.at(-1)) - 1;
    const repaint = (cut, [ox, oy, side], blend = "copy") => {
      g.save();
      g.clip(new Path2D(cut));
      g.globalCompositeOperation = blend;
      g.drawImage(sheetImages[key], (i % 3) * 512, Math.floor(i / 3) * 512, 512, 512, ox, oy, side, side);
      g.restore();
    };
    if (key === "counter" || key === "alert" || key === "recover" || key === "prickle") {
      repaint(cuts.balance + (name === "counter5" ? cuts.trailing : cuts.raised), rect);
      if (name === "counter6") {
        // At full extension the tail drops behind the boot instead of
        // crossing in front of it. Let the actual ankle mask the root.
        const [x, y, side] = rect;
        repaint(cuts.lowTail, [x + 7, y, side], "destination-over");
      }
      if (portraits[name]) repaint(cuts.face, portraits[name]);
    } else repaint(key === "notice" ? cuts.gaze : cuts.face, rect);
    g.restore();
  }
  for (const [index, name] of order.entries()) {
    const key = name.slice(0, -1);
    const raw = canvas(hi);
    const g = raw.getContext("2d", { willReadFrequently: true });
    g.scale(hi, hi);
    if (timing.responses?.keys.includes(key)) response(g, name, key);
    else if (name === "lift4" || name === "lift5") {
      if (name === "lift5") {
        cover(g, "lift4", "M0 145 H225 Q241 185 281 180 L316 208 L285 225 L238 257 L214 275 H0 Z");
        cover(g, "lift5", "M0 0 H540 V292 H445 L417 265 L385 233 L271 218 L253 180 L210 145 H0 Z");
      } else cover(g, name, frontCut, true);
      cover(g, "lift3", forward);
    } else if (name === "lean") {
      // The second forward pass has just a small follow-through of the tail.
      cover(g, "lift3", "M136 159 H242 V203 L225 220 L225 239 L251 245 L240 269 L220 275 H136 Z");
      cover(g, "lift2", "M130 165 H252 V203 L229 208 L231 231 L248 239 L240 264 L220 275 H130 Z", true);
    } else if (key === "tuck" || key === "fold" || name === "unfold4") {
      cover(g, name, rearCut(name), true);
      cover(g, "unfold3", back);
    } else draw(g, name);
    checks[name] = [opaque(g, sx, sy), opaque(g, gx, gy)];
    const cast = canvas(hi);
    cast.getContext("2d").drawImage(raw, 0, 0);
    g.save();
    // Local coordinates at 3x let the front of the star follow the silhouette
    // under the elbow. With knees raised the skirt overlaps the inner branch.
    const wide = key === "tuck" || key === "fold" || key === "unfold";
    const cuff = wide ? "M 398 235 Q 412 233 426 219" : "M 390 235 Q 404 232 420 218";
    const hem = wide ? "L 445 292 Q 420 271 407 269 L 397 234" : "L 435 291 Q 414 270 395 267 L 388 232";
    const grip = "M 389 158 Q 394 154 407 159 L 409 141 L 395 147 Z";
    g.scale(1 / 3, 1 / 3);
    g.clip(new Path2D(`${cuff} L 490 161 L 523 322 L 451 323 ${hem} Z ${grip}`));
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.shadowColor = "#23173552";
    g.shadowBlur = hi;
    g.shadowOffsetY = hi;
    g.drawImage(arc, 0, 0);
    g.restore();
    const ink = down(raw);
    cels.set(name, [ink, down(cast)]);
    if (proof) {
      const p = contact.getContext("2d");
      p.save();
      p.scale(scale, scale);
      p.translate((index % 5) * W, Math.floor(index / 5) * (H + 12));
      p.fillStyle = theme === "dark" ? "#281e2d" : "#f4e6ef";
      p.fillRect(0, 0, W, H + 12);
      p.drawImage(arc, 0, 0, W, H);
      p.drawImage(ink, 0, 0, W, H);
      p.fillStyle = theme === "dark" ? "#fff" : "#211828";
      p.font = "11px sans-serif";
      p.fillText(name, 4, H + 7);
      p.restore();
    }
  }
  const swap = (layer, source) => {
    const g = layer.getContext("2d");
    g.clearRect(0, 0, layer.width, layer.height);
    g.drawImage(source, 0, 0);
  };
  let previous;
  window.drawSwing = (frame) => {
    paint(frame < timing.count ? frame : 0);
    const key = timing.cels[frame];
    if (previous !== key) {
      const [ink, cast] = cels.get(key);
      swap(actor, ink);
      swap(shadow, cast);
      previous = key;
    }
    const bounds = actor.getBoundingClientRect();
    return Math.min(bounds.left, edge - bounds.right);
  };
  const clearance = Math.min(...timing.cels.map((_, i) => window.drawSwing(i)));
  window.drawSwing(0);
  return {
    lastFrame,
    frameDuration,
    theme: document.documentElement.dataset.theme,
    metal,
    checks,
    clearance,
    proofUrl: contact?.toDataURL(),
  };
}

export async function mountSwing(page, theme, track = timing) {
  const extra = track.responses?.keys ?? [];
  const urls = Object.fromEntries(
    await Promise.all(
      [...Object.keys(sheets), ...extra].map(async (key) => {
        const folder = extra.includes(key) ? join(artDir, "..", track.responses.folder) : artDir;
        return [key, `data:image/png;base64,${await readFile(join(folder, `${key}.png`), "base64")}`];
      }),
    ),
  );
  return page.evaluate(mount, { sheets, timing: track, urls, theme, proof });
}

export async function captureSwing(page, theme, dpr) {
  const folder = join(dir, ".capture", theme + (dpr === 3 ? "-close" : ""));
  await mkdir(folder, { recursive: true });
  const { proofUrl, ...stats } = await mountSwing(page, theme);
  if (proofUrl) await writeFile(join(folder, "proof.png"), Buffer.from(proofUrl.split(",")[1], "base64"));
  await writeFile(join(folder, "contact.json"), JSON.stringify(stats, null, 2));
  const missed = Object.entries(stats.checks).filter(([, a]) => Math.min(...a) < 127);
  console.log(
    theme,
    dpr,
    Object.keys(stats.checks).length,
    "drawings; metal",
    stats.metal,
    "clearance",
    stats.clearance,
    "missed",
    missed,
  );
  assert.equal(stats.theme, theme);
  assert.equal(stats.lastFrame, timing.count);
  assert(Math.abs(stats.frameDuration - 1000 / timing.fps) < 0.001);
  assert(stats.clearance > 0 && Math.min(...stats.metal) > 127);
  assert.deepEqual(missed, []);
  if (proof) return;
  for (let n = 0; n < timing.count; n++) {
    await page.evaluate((n) => window.drawSwing(n), n);
    await page.screenshot({
      path: join(folder, `${String(n).padStart(3, "0")}.png`),
      clip: dpr === 3 ? close : undefined,
    });
    if (n % 36 === 0) console.log(theme, dpr, n);
  }
}
export async function finishSwing() {
  if (proof) return;
  if (!process.argv.includes("--page-only")) {
    await encode({ dir });
    await writeFile(join(dir, "timing.json"), JSON.stringify(timing, null, 2));
  } else {
    assert.deepEqual(timing, JSON.parse(await readFile(join(dir, "timing.json"), "utf8")));
  }
  await writePlayer({ dir, timing });
}
