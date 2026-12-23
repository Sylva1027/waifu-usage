// Local fixture only. Sample the two articulated segments after each scene clock tick.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { route } from "./gemini-slide-route.mjs";
import { points, scales, timing } from "./gemini-climb-cels.mjs";
import { renderClimbMedia } from "./gemini-climb-media.mjs";

const dir = "output/gemini-climb";
const proof = process.argv.includes("--proof");
const close = { x: 24, y: 184, width: 220, height: 480 };

async function mount({ route, points, scales, timing, urls, theme, close, proof }) {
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
  // Reject the low-opacity wash outside three sheets during compositing.
  // Keep the original alpha for the other artwork.
  for (const name of ["look", "hoist", "lock"]) {
    if (!images[name]) continue;
    const c = canvas(1536, 1024),
      ctx = c.getContext("2d");
    ctx.drawImage(images[name], 0, 0);
    const raw = ctx.getImageData(0, 0, c.width, c.height);
    const base = { lock: 211, look: 175, hoist: 165 }[name];
    for (let i = 3; i < raw.data.length; i += 4) raw.data[i] = ((raw.data[i] - base) * 255) / (230 - base);
    ctx.putImageData(raw, 0, 0);
    images[name] = c;
  }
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
    if (i < 0) return route.at(-1)[0];
    if (i === 0) return route[0][0];
    const [ax, ay] = route[i - 1],
      [bx, by] = route[i];
    return ax + ((bx - ax) * (y - ay)) / (by - ay);
  };
  const round = (n) => Math.round(n * 100) / 100;
  const order = [...new Set(timing.frames.map((f) => f.cel))];
  const grid = proof ? canvas(5 * 220, Math.ceil(order.length / 5) * 159) : null;
  const details = [];
  const draw = (n, inspect = false) => {
    // Delay the single 9 s gust until she clears the narrow space beside C.
    paint(Math.min(Math.max(n - 64, 0), lastFrame));
    const { cel, y, angle, hand } = timing.frames[n],
      key = cel.slice(0, -1),
      k = +cel.at(-1) - 1;
    const [dx, dy, wx, wy, fx, fy, ex, ey] = points[cel],
      s = scales[key];
    const ivory = hand.toLowerCase() === "w";
    const [x0, y0, x1, y1] = ivory ? [wx, wy, dx, dy] : [dx, dy, wx, wy];
    const carrier = new DOMMatrix().translate(flat.x - left, flat.y - top).multiply(matrix(strand));
    const tail = carrier.multiply(matrix(lower));
    const joint = spec.joints[0].y;
    const rail = (x, y) => local(x, y).matrixTransform(y < joint ? carrier : tail);
    const grip = cel === "hold1" ? rail(363.08, 311.36) : rail(onRoute(y) + 0.5, y + 0.5);
    const spin = angle + (Math.atan2((y < joint ? carrier : tail).b, (y < joint ? carrier : tail).a) * 180) / Math.PI;
    const pose = new DOMMatrix().translate(grip.x, grip.y).rotate(spin).scale(s).translate(-x0, -y0);
    const point = (a, b) => new DOMPoint(a, b).matrixTransform(pose);
    // At a double grip the chain must pass through both palms. Share the
    // horizontal discrepancy between them, inside the width of each fist.
    if (hand === hand.toUpperCase()) {
      const p = point(x1, y1);
      const m = p.y >= rail(382, joint).y ? tail : carrier;
      const q = p.matrixTransform(m.inverse());
      const offset = (onRoute(q.y / unit - 0.5) + 0.5 - spec.left) * unit - q.x;
      const shift = Math.max(-3, Math.min(3, offset / 2));
      pose.e += shift * m.a;
      pose.f += shift * m.b;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, artboard.width, artboard.height);
    g.save();
    g.scale(hi, hi);
    g.transform(pose.a, pose.b, pose.c, pose.d, pose.e, pose.f);

    // The lower row's stray curl extends a few pixels above the gutter on two sheets.
    const seam = { drive: 494, press: 500 }[key] ?? 512;
    const row = k < 3 ? 0 : seam;
    const height = k < 3 ? seam : 1024 - seam;
    g.drawImage(images[key], (k % 3) * 512, row, 512, height, 0, row - (k < 3 ? 0 : 512), 512, height);
    g.restore();
    const alpha = (pt) => g.getImageData(Math.round(pt.x * hi), Math.round(pt.y * hi), 1, 1).data[3];
    const pair = (pt) => [round(pt.x + left), round(pt.y + top)];
    let stats;
    if (inspect) {
      const A = rail(355.5, 347.5),
        C = rail(388.5, 608.5);
      const seat = n <= 20 ? C : n >= 140 ? A : null;
      const probe = (pt) => {
        const inv = (pt.y >= rail(382, joint).y ? tail : carrier).inverse(),
          p = pt.matrixTransform(inv);
        const Y = p.y / unit - 0.5,
          X = p.x / unit + spec.left - 0.5;
        return { x: round(X), y: round(Y), gap: round(X - onRoute(Y)), cover: alpha(rail(onRoute(Y) + 0.5, Y + 0.5)) };
      };
      const other = probe(point(x1, y1)),
        foot = probe(point(fx, fy));
      const shoeTrace = [];
      for (let y = Math.max(365, Math.floor(foot.y) - 14); y <= Math.min(608, Math.ceil(foot.y) + 14); y++) {
        const pt = rail(onRoute(y) + 0.5, y + 0.5);
        if (Math.abs(pt.y - point(fx, fy).y) < 13 && alpha(pt) > 127) shoeTrace.push(y);
      }
      stats = {
        shoeTrace,
        n,
        cel,
        hand,
        grip: pair(grip),
        visible: alpha(grip),
        gap: other.gap,
        other: hand === hand.toUpperCase() ? other.cover : null,
        second: other,
        foot,
        shoe: pair(point(fx, fy)),
        eyes: pair(point(ex, ey)),
        seat: seat ? alpha(seat) : null,
        tip: alpha(C),
        C: pair(C),
        A: pair(A),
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

    if (n >= 144) {
      g.save();
      g.scale(hi, hi);
      g.translate(grip.x, grip.y);
      const cut =
        n >= 148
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
      const dy = 55 - point(ex, ey).y;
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
  window.drawClimb = (n) => draw(n);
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

export async function mountClimb(page, theme) {
  const names = [...new Set(timing.frames.map((f) => f.cel.slice(0, -1)))];
  const urls = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => {
        const leaf =
          name === "hold"
            ? "gemini-swing-v1/lift"
            : ["seat", "pivot", "reach"].includes(name)
              ? `gemini-slide-v1/${name}`
              : `gemini-climb-v1/${name}`;
        const source = `docs/plans/2026-12-15-waifu-diorama/concepts/${leaf}.png`;
        return [name, `data:image/png;base64,${await readFile(source, "base64")}`];
      }),
    ),
  );
  return page.evaluate(mount, {
    route,
    points,
    scales,
    timing,
    urls,
    theme,
    close,
    proof,
  });
}

export async function captureClimb(page, theme, dpr) {
  const folder = join(dir, ".capture", theme + (dpr === 3 ? "-close" : ""));
  await mkdir(folder, { recursive: true });
  const { proofUrl, ...stats } = await mountClimb(page, theme);
  await writeFile(join(folder, "contact.json"), JSON.stringify(stats, null, 2));
  if (proofUrl) await writeFile(join(folder, "proof.png"), Buffer.from(proofUrl.split(",")[1], "base64"));
  assert.equal(stats.theme, theme);
  assert.equal(stats.lastFrame, 108);
  assert(Math.abs(stats.frameDuration - 1000 / timing.fps) < 0.001);
  const misses = stats.details.filter(
    (f) =>
      f.visible < 127 ||
      (f.seat !== null && f.seat < 127) ||
      (f.other !== null && f.other < 127) ||
      f.bounds[2] >= stats.edge ||
      f.bounds[3] >= close.y + close.height ||
      f.bounds[0] <= close.x ||
      f.bounds[1] <= close.y,
  );
  console.log(
    theme,
    dpr,
    "misses",
    misses.map((f) => f.n),
  );
  // A stationary point on the metal must still be under a shoe across the
  // entire push, including the brief rests. Hands and toes can move between holds.
  const plants = [
    [25, 34, 608],
    [39, 47, 554],
    [53, 62, 521],
    [63, 85, 490],
    [92, 105, 463],
    [110, 117, 433],
    [121, 131, 402],
  ];
  const slips = plants.flatMap(([first, last, y]) =>
    stats.details
      .slice(first, last + 1)
      .filter((f) => !f.shoeTrace.includes(y))
      .map((f) => f.n),
  );
  console.log(theme, dpr, "feet", slips);
  assert.deepEqual(misses, []);
  assert.deepEqual(slips, []);
  assert.equal(stats.details.length, timing.count);
  if (proof && dpr === 1) return;
  for (let n = 0; n < timing.count; n++) {
    if (
      proof &&
      ![
        0, 10, 25, 27, 31, 33, 35, 37, 38, 39, 40, 41, 42, 44, 47, 48, 53, 56, 59, 61, 64, 73, 86, 98, 102, 105, 110,
        112, 114, 116, 119, 122, 128, 134, 140, 144, 150, 169,
      ].includes(n)
    )
      continue;
    await page.evaluate((i) => window.drawClimb(i), n);
    await page.screenshot({
      path: join(folder, `${(proof ? "sample-" : "") + String(n).padStart(3, "0")}.png`),
      clip: dpr === 3 ? close : undefined,
    });
    if (n % 36 === 0) console.log(theme, dpr, n);
  }
}
export async function finishClimb() {
  if (proof) return;
  if (!process.argv.includes("--page-only")) await writeFile(join(dir, "timing.json"), JSON.stringify(timing, null, 2));
  else assert.deepEqual(JSON.parse(await readFile(join(dir, "timing.json"), "utf8")), timing);
  await renderClimbMedia({ dir, timing });
}
