import { strict as assert } from "node:assert";
import { actor } from "./art.mjs";
import { head } from "./heads.mjs";
import { place, svg } from "./ink.mjs";
import { blouse } from "./shirts.mjs";
import { skirt } from "./skirts.mjs";
import { sleeves } from "./sleeves.mjs";
import { boots } from "./boots.mjs";

// Test the painted outlines at five samples per CSS px. Hiding the long
// hair, arms and skirt here keeps them from passing as a neck or a waist.
async function inkProof(drawings) {
  const W = 1080,
    H = 760;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  async function pixels(xml) {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    await image.decode();
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, W, H).data;
  }
  const rows = [];
  for (const { n, x, y, body, face, clothes, figure, arm, feet } of drawings) {
    const jaw = await pixels(face);
    const shirt = await pixels(body);
    const dress = await pixels(clothes);
    const ink = await pixels(figure);
    let left = W,
      right = 0,
      top = H,
      bottom = 0,
      neck = 0,
      waist = 0,
      minWidth = W;
    for (let py = 0; py < H; py++) {
      let width = 0;
      for (let px = 0; px < W; px++) {
        const i = (py * W + px) * 4 + 3;
        if (ink[i] > 63) {
          left = Math.min(left, px);
          right = Math.max(right, px);
          top = Math.min(top, py);
          bottom = Math.max(bottom, py);
        }
        if (shirt[i] < 128) continue;
        width++;
        if (jaw[i] >= 128) neck++;
        if (dress[i] >= 128) waist++;
      }
      if (py >= (y - 17) * 5 && py < y * 5) minWidth = Math.min(minWidth, width);
    }
    let palm = 0,
      sole = 0;
    if (arm) {
      const hand = await pixels(arm);
      for (let px = 101 * 5; px <= 112 * 5; px++) if (hand[624 * W * 4 + px * 4 + 3] >= 64) palm++;
    }
    if (feet) {
      const soles = await pixels(feet);
      for (let px = 0; px < W; px++) if (soles[679 * W * 4 + px * 4 + 3] >= 64) sole++;
    }
    rows.push({
      n,
      neck: neck / 25,
      waist: waist / 25,
      trunk: minWidth / 5,
      palm: palm / 5,
      sole: sole / 5,
      height: (bottom - top + 1) / 5,
      margin: Math.min(left, W - 1 - right, top, H - 1 - bottom) / 5,
      centered: shirt[4 * (y * 5 * W + x * 5) + 3] >= 128,
    });
  }
  return rows;
}

export async function check(page, cels) {
  const results = await page.evaluate(
    inkProof,
    cels.map((s) => ({
      n: s.number,
      x: s.x,
      y: s.y,
      face: svg(head(s.head, true)),
      body: svg(place(s.x, s.y, blouse(s.blouse, true))),
      clothes: svg(place(s.x, s.y, skirt(s.skirt))),
      figure: svg(actor(s)),
      arm: s.number >= 6 && s.number <= 9 ? svg(place(s.x, s.y, sleeves(s.arms)[0])) : null,
      feet: s.number >= 9 ? svg(boots(s.number)) : null,
    })),
  );
  const walk = cels.slice(15, 29);
  const range = (values) => Math.max(...values) - Math.min(...values);
  const spread = range(walk.map(({ x, y, head: [u, v] }) => Math.hypot(u - x, v - y)));
  const bounce = range(walk.map((s) => s.y));
  console.log(
    "Standing height",
    results[14].height,
    "CSS px; walk waist range",
    bounce,
    "px; waist-to-head distance range",
    spread.toFixed(2),
    "px",
  );
  for (const name of ["neck", "waist", "trunk", "margin", "palm", "sole"]) {
    const start = name === "palm" ? results.slice(5, 9) : name === "sole" ? results.slice(8) : results;
    const min = start.reduce((a, b) => (a[name] < b[name] ? a : b));
    console.log(name, min[name], "(drawing", `${min.n})`);
  }
  assert.equal(cels.length, 40);
  assert.equal(
    cels.reduce((t, s) => t + s.hold, 0),
    96,
  );
  for (const r of results) {
    const label = `Drawing ${r.n}`;
    assert.ok(
      r.centered && r.waist > 40 && r.neck > 30 && r.trunk > 11,
      `${label} — check throat, trunk and waistband`,
    );
    assert.ok(r.margin >= 1, `${label} — cropping`);
    if (r.n >= 6 && r.n <= 9) assert.ok(r.palm >= 2, `${label} — palm off the book`);
    if (r.n >= 9) assert.ok(r.sole > 0, `${label} — no sole on the ground`);
  }
  assert.ok(spread < 2 && bounce <= 2, "Check vertical travel on the walk");
}
