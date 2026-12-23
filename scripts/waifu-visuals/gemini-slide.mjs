// Local fixture only. Sample the two articulated segments after each scene clock tick.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { route } from "./gemini-slide-route.mjs";
import { poses, timing } from "./gemini-slide-cels.mjs";
import { encodeSlide } from "./gemini-slide-video.mjs";
import { writeSlidePlayer } from "./gemini-slide-player.mjs";

const dir = "output/gemini-slide";
const proof = process.argv.includes("--proof");
const close = { x: 24, y: 184, width: 220, height: 480 };

async function mount({ route, poses, timing, urls, theme, close, proof }) {
  const { paint, art, frameDuration, lastFrame } = window.probeGems;
  paint(0);
  const strand = document.querySelector('#gemini-ambient .gemini-ambient-scene--left [data-strand="long"]');
  const lower = strand.querySelector('[data-joint="1"]');
  const star = strand.querySelector("img");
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
  const matrix = (el) => {
    const [x, y] = getComputedStyle(el).transformOrigin.split(" ").map(parseFloat);
    return new DOMMatrix()
      .translate(x, y)
      .multiply(new DOMMatrix(getComputedStyle(el).transform))
      .translate(-x, -y);
  };
  const local = (x, y) => new DOMPoint((x - spec.left) * unit, y * unit);
  const onRoute = (y) => {
    const i = route.findIndex((p) => p[1] >= y);
    if (i === 0) return route[0][0];
    const [ax, ay] = route[i - 1],
      [bx, by] = route[i];
    return ax + ((bx - ax) * (y - ay)) / (by - ay);
  };
  const round = (n) => Math.round(n * 100) / 100;
  const grid = proof ? canvas(5 * 220, Math.ceil(Object.keys(poses).length / 5) * 159) : null;
  const order = [...new Set(timing.frames.map((f) => f.cel))];
  const details = [];
  // Shoulder landmarks on the cels where the arms cross (white sleeve nearest).
  const crosses = {
    pass3: [278, 225],
    transfer5: [297, 223],
    transfer6: [297, 223],
    coast1: [314, 225],
    coast2: [302, 226],
    glide3: [274, 231],
    coast3: [293, 226],
    glide4: [321, 228],
    coast4: [326, 224],
    coast5: [305, 233],
    coast6: [304, 233],
    glide5: [287, 233],
    glide6: [289, 236],
    brake1: [315, 232],
    brake2: [297, 239],
    catch2: [302, 240],
  };
  function crossArms(cel, key, x0, y0) {
    if (crosses[cel]) {
      const [x, y] = crosses[cel];
      // Pass 4 has the near shoulder in front of the dress. Reuse only its overlap.
      // The outline, both hands and the cuffs at the chain stay on the current drawing.
      const front = (path) => {
        g.clip(new Path2D(path));
        g.drawImage(images.pass, 0, 512, 512, 512, 0, 0, 512, 512);
      };
      const mid = key === "glide" || key === "coast";
      g.save();
      g.translate(x, y);
      g.scale(key === "transfer" ? 1.08 : 1.16, 1.04);
      g.translate(-294, -222);
      front(
        mid || key === "transfer"
          ? "M274 221 L325 215 L346 224 Q358 235 356 242 L340 255 L336 258 L329 263 L316 272 L309 282 L297 274 L267 268 L275 263 L276 250Z"
          : "M273 219 L320 215 L330 226 Q321 242 325 254 L329 260 L317 266 L311 274 L301 270 L271 267 L275 258Z",
      );
      g.restore();
      // Register the near sleeve from the drawn shoulder towards the loaded fist.
      g.save();
      g.translate(x, y);
      g.rotate(Math.atan2(y0 - y, x0 - x) - Math.atan2(-71, 90) + (mid ? 0.095 : 0.035));
      const ratio = Math.hypot(y0 - y, x0 - x) / Math.hypot(90, 71);
      g.scale(Math.min(1.1, ratio), Math.min(1.1, ratio));
      g.translate(-294, -222);
      front(
        "M277 217 Q278 210 294 204 Q310 207 330 197 Q351 178 354 198 Q347 223 335 226 L337 231 L327 231 L315 237 L307 231 Q282 253 277 233Z",
      );
      g.restore();
      // During the crossover the free fingers briefly pass in front of the sleeve.
      if (cel === "pass3") {
        g.save();
        g.clip(new Path2D("M255 265 L276 258 L293 234 Q308 217 329 227 L322 276 L283 289 L254 284 Z"));
        g.drawImage(images.pass, 1024, 0, 512, 512, 0, 0, 512, 512);
        g.restore();
      }
    }
  }
  const draw = (n, inspect = false) => {
    paint(n);
    const { cel, y, angle } = timing.frames[n];
    const key = cel.slice(0, -1),
      k = Number(cel.at(-1)) - 1;
    const [x0, y0, s, x1, y1] = poses[cel];
    const carrier = new DOMMatrix().translate(flat.x - left, flat.y - top).multiply(matrix(strand));
    const tail = carrier.multiply(matrix(lower));
    const joint = spec.joints[0].y;
    const rail = (x, y) => local(x, y).matrixTransform(y < joint ? carrier : tail);
    const grip = cel === "hold1" ? rail(363.08, 311.36) : rail(onRoute(y) + 0.5, y + 0.5);
    const spin = angle + (Math.atan2((y < joint ? carrier : tail).b, (y < joint ? carrier : tail).a) * 180) / Math.PI;
    const pose = new DOMMatrix().translate(grip.x, grip.y).rotate(spin).scale(s).translate(-x0, -y0);
    const point = (a, b) => new DOMPoint(a, b).matrixTransform(pose);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, artboard.width, artboard.height);
    g.save();
    g.scale(hi, hi);
    g.transform(pose.a, pose.b, pose.c, pose.d, pose.e, pose.f);
    g.drawImage(images[key], (k % 3) * 512, Math.floor(k / 3) * 512, 512, 512, 0, 0, 512, 512);
    crossArms(cel, key, x0, y0);
    g.restore();
    const alpha = (pt) => g.getImageData(Math.round(pt.x * hi), Math.round(pt.y * hi), 1, 1).data[3];
    let stats;
    if (inspect) {
      const a = rail(355.5, 347.5),
        c = rail(388.5, 608.5),
        anchor = n <= 20 ? a : n >= 81 ? c : null;
      const visible = alpha(grip);
      let gap = 0,
        other = null;
      if (x1) {
        const second = point(x1, y1);
        const inv = (y >= joint || second.y >= rail(382, joint).y ? tail : carrier).inverse();
        const p = second.matrixTransform(inv);
        const trackY = p.y / unit - 0.5;
        const trackX = onRoute(trackY) + 0.5;
        gap = round(p.x / unit + spec.left - trackX);
        other = alpha(rail(trackX, trackY + 0.5));
      }
      const center = point(281, 176),
        feet = point(256, 490);
      stats = {
        n,
        cel,
        grip: [round(grip.x + left), round(grip.y + top)],
        visible,
        gap,
        other,
        seat: anchor ? alpha(anchor) : null,
        center: [round(center.x + left), round(center.y + top)],
        feet: round(feet.y + top),
      };
      {
        const px = g.getImageData(0, 0, artboard.width, artboard.height).data;
        let lo = artboard.width,
          ri = 0,
          up = artboard.height,
          bt = 0;
        for (let i = 3; i < px.length; i += 4) {
          if (px[i] < 90) continue;
          const ix = (i - 3) / 4,
            xx = ix % artboard.width,
            yy = Math.floor(ix / artboard.width);
          lo = Math.min(xx, lo);
          ri = Math.max(xx, ri);
          up = Math.min(up, yy);
          bt = Math.max(bt, yy);
        }
        Object.assign(stats, {
          bounds: [round(left + lo / hi), round(top + up / hi), round(left + ri / hi), round(top + bt / hi)],
        });
      }
    }
    if (!inspect) present(wall);
    // Re-expose the metal in front of back locks, behind the hand and forearm.
    if (n <= 24) {
      g.save();
      g.scale(hi, hi);
      g.translate(grip.x, grip.y);
      const cut =
        n <= 14
          ? "M-2 21 Q4 20 9 15 L13 6 L38 0 V50 H17 L13 39 L2 33 Z"
          : "M3 23 L13 15 L21 1 H35 V50 H18 L10 39 L3 34 Z";
      g.clip(new Path2D(`${cut} M-2 -4 L-1 -9 L4 -10 L4 -4 Z`));
      g.translate(-grip.x, -grip.y);
      g.transform(carrier.a, carrier.b, carrier.c, carrier.d, carrier.e, carrier.f);
      g.drawImage(star, 0, 0, flat.width, flat.height);
      g.restore();
    }
    if (!inspect) present(actor);
    if (grid && inspect && timing.frames[n - 1]?.cel !== cel) {
      const index = order.indexOf(cel);
      const p = grid.getContext("2d");
      p.save();
      p.translate((index % 5) * 220, Math.floor(index / 5) * 159);
      p.fillStyle = theme === "dark" ? "#302437" : "#f7e8f1";
      p.fillRect(0, 0, 220, 159);
      p.beginPath();
      p.rect(0, 0, 220, 144);
      p.clip();
      const dy = 55 - point(281, 176).y;
      p.translate(0, dy);
      for (const mat of [carrier, tail]) {
        p.save();
        p.transform(mat.a, mat.b, mat.c, mat.d, mat.e, mat.f);
        p.beginPath();
        p.rect(
          0,
          mat === carrier ? 0 : joint * unit,
          flat.width,
          (mat === carrier ? joint : spec.height - joint) * unit,
        );
        p.clip();
        p.drawImage(star, 0, 0, flat.width, flat.height);
        p.restore();
      }
      p.drawImage(artboard, 0, 0, W, H);
      p.restore();
      p.fillStyle = theme === "dark" ? "#fff" : "#231b2c";
      p.font = "11px sans-serif";
      p.fillText(`${n}  ${cel}`, (index % 5) * 220 + 8, Math.floor(index / 5) * 159 + 155);
    }
    return stats;
  };
  for (let n = 0; n < timing.count; n++) details.push(draw(n, true));
  window.drawSlide = (n) => draw(n);
  draw(0);
  return {
    details,
    edge,
    frameDuration,
    lastFrame,
    theme: document.documentElement.dataset.theme,
    proofUrl: grid?.toDataURL(),
  };
}

export async function mountSlide(page, theme) {
  const names = [...new Set(Object.keys(poses).map((name) => name.slice(0, -1)))];
  const urls = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => {
        const source = `docs/plans/2026-12-15-waifu-diorama/concepts/${name === "hold" ? "gemini-swing-v1/lift.png" : `gemini-slide-v1/${name}.png`}`;
        return [name, `data:image/png;base64,${await readFile(source, "base64")}`];
      }),
    ),
  );
  return page.evaluate(mount, { route, poses, timing, urls, theme, close, proof });
}

export async function captureSlide(page, theme, dpr) {
  const folder = join(dir, ".capture", theme + (dpr === 3 ? "-close" : ""));
  await mkdir(folder, { recursive: true });
  const { proofUrl, ...stats } = await mountSlide(page, theme);
  if (proofUrl) await writeFile(join(folder, "proof.png"), Buffer.from(proofUrl.split(",")[1], "base64"));
  await writeFile(join(folder, "contact.json"), JSON.stringify(stats, null, 2));
  assert.equal(stats.theme, theme);
  assert.equal(stats.lastFrame, timing.count);
  assert(Math.abs(stats.frameDuration - 1000 / timing.fps) < 0.001);
  const misses = stats.details.filter(
    (f) =>
      f.visible < 127 ||
      (f.seat !== null && f.seat < 127) ||
      (f.other !== null && f.other < 127) ||
      f.bounds[2] >= stats.edge,
  );
  console.log(
    theme,
    dpr,
    "misses",
    misses.map((f) => f.n),
    "second",
    Math.max(...stats.details.map((f) => Math.abs(f.gap))),
  );
  assert.deepEqual(misses, []);
  assert(Math.max(...stats.details.map((f) => Math.abs(f.gap))) < 3);
  if (proof && dpr === 1) return;
  for (let n = 0; n < timing.count; n++) {
    if (proof && ![0, 14, 21, 33, 36, 39, 41, 44, 53, 64, 69, 78, 83, 94].includes(n)) continue;
    await page.evaluate((n) => window.drawSlide(n), n);
    await page.screenshot({
      path: join(folder, `${(proof ? "sample-" : "") + String(n).padStart(3, "0")}.png`),
      clip: dpr === 3 ? close : undefined,
    });
    if (n % 36 === 0) console.log(theme, dpr, n);
  }
}
export async function finishSlide() {
  if (proof) return;
  if (!process.argv.includes("--page-only")) {
    await encodeSlide({ dir });
    await writeFile(join(dir, "timing.json"), JSON.stringify(timing, null, 2));
  } else assert.deepEqual(JSON.parse(await readFile(join(dir, "timing.json"), "utf8")), timing);
  await writeSlidePlayer({ dir, timing });
}
