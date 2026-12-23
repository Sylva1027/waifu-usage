import assert from "node:assert/strict";
import { encode } from "./glm-diorama-media.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveBrowserRuntime } from "../skin-palette/capture.mjs";
import { drawings } from "../../public/dev/waifu-visuals/glm-diorama/roughs.js";
import { exposures, frames } from "./glm-diorama-timing.mjs";

const dest = new URL("../../output/glm-diorama/", import.meta.url);
const lead = "#303753",
  pale = "#f7f6f1",
  wash = "#c5ccdf",
  hair = "#a8b2ce",
  accent = "#b15348";
const path = (d, fill = "none", stroke = lead, weight = 0.82, extra = "") =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${weight}" ${extra}/>`;
const line = (d) => path(d, "none", "#535d7a", 0.49);
const group = (tr, src) => `<g transform="${tr}">${src}</g>`;

function ear(x, y, sign, turn) {
  return group(
    `translate(${x} ${y}) rotate(${turn}) scale(${sign} 1)`,
    path("M-9 -2Q0 -5 16 -15Q17 -2 11 6L12 3Q9 11 3 12L-5 11Z", hair) +
      path("M-3 2Q6 -2 14 -12Q13 -2 10 3L9 1L5 8L4 5L-1 8", pale, lead, 0.58) +
      line("M1 -1L13 -10M10 -1L7 2M12 -5L9 -2"),
  );
}

function head([x, y, roll, side, left, right], pass) {
  const face = side === 0 ? "M-20 -7C-23 12 -17 22 0 23Q22 22 21 -6Z" : "M-21 -6Q-26 19 -7 22C8 25 22 17 22 -7Z";
  const mirror = side > 0 ? -1 : 1;
  const hairline =
    side === 0
      ? "M-22 -7Q-24 -16 -12 -20Q5 -28 18 -12Q24 -7 20 9Q16 5 14 1L13 8Q6 3 5 -2Q4 1 4 4L0 3L-3 -1L-4 5L-12 7L-11 1Q-14 7 -20 10Z"
      : "M-22 10C-26 -13 -13 -23 6 -20Q28 -13 20 9Q16 4 13 -1L14 8Q7 4 5 -3L5 2L-6 5L-8 0L-9 5L-17 6L-16 1Q-17 6 -22 10Z";
  let part = path(face, pale, lead, 0.93);
  if (pass === "full") {
    part =
      path(
        "M-22 17C-29 10 -29 -9 -18 -18Q-10 -27 5 -24Q26 -21 27 1Q26 14 17 21L18 17L11 20L7 16L-15 15L-18 20Z",
        hair,
      ) +
      part +
      line(side === 0 ? "M-19 10Q-1 13 19 10M0 3Q2 11 0 21" : "M-21 10Q-7 13 18 9M-9 1Q-12 14 -8 21") +
      path(hairline, hair, lead, 0.68) +
      path("M13 -9Q25 -3 9 20Q15 19 19 13L18 18Q29 10 23 -8", hair, lead, 0.79) +
      line("M13 16Q22 7 20 -4M-14 -5L-16 4M-3 -5L-4 1M2 -8L3 0");
    part = ear(-17, -16, -1, left) + ear(17, -16, 1, right) + group(`scale(${mirror} 1)`, part);
    const offset = 5 * side;
    part += group(
      `translate(${offset} -12) rotate(${-6 * side})`,
      path("M-17 1Q-16 -9 0 -9Q15 -10 17 1Q17 9 9 6L0 3L-10 7Q-18 8 -17 1Z", "#727e9f") +
        path("M-13 0Q-10 4 -5 0M4 0Q9 4 13 -1", "none", pale, 0.9),
    );
    part +=
      path("M20 -10L24 -5L20 0L16 -5Z", pale) +
      line("M20 0L21 12M22 -1L26 10") +
      '<circle cx="21" cy="13" r="2.1" fill="#f3f1ed"/><circle cx="26" cy="11" r="1.9" fill="#f3f1ed"/>';
  }
  return group(`translate(${x} ${y}) rotate(${roll})`, part);
}

function art(s, pass = "full") {
  if (pass === "jaw") return head(s.head, pass);
  if (pass === "spine") return path(s.bodice, pale);
  const book =
    path("M91 136H116", "none", "#c1bcc1", 1.1) +
    path("M92 125L115 125L115 136L92 136Z", wash) +
    path("M92 125L115 125L115 132L92 132Z", "#727e9f") +
    path("M95 133V139L97 137L99 139V133", accent, accent, 0.45);
  const floor = s.number >= 37 ? 140 : 136;
  const sole = [128, 130, 137, 141, 141, 134, 114, 96, 76, 76, 67, 68][drawings.indexOf(s)];
  return (
    path(`M8 ${floor}H208`, "none", "#c9c7ba", 0.45) +
    `<ellipse cx="${sole}" cy="${floor}" rx="${s.number < 11 ? 29 : 17}" ry="1.4" stroke="none" fill="#e2dfd9"/>` +
    path(s.brush, hair) +
    path(s.white, pale, lead, 0.59) +
    path(s.tuft, "none", "#808ca9", 0.46) +
    path(s.locks, "#919ec0") +
    line(s.tresses) +
    path(s.feet[0], wash) +
    path(s.feet[1], pale) +
    path(s.far, "#e1e6f1") +
    path(s.bodice, pale) +
    path(s.skirt, wash) +
    line(s.folds) +
    path(s.near, pale) +
    line(s.ink) +
    line(s.accents) +
    head(s.head, pass) +
    `<g opacity=".88">${book}</g>`
  );
}

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" stroke="${lead}" stroke-width=".75" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const tag = (x, y, t, size, color) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="600" font-family="Segoe UI, Microsoft YaHei, sans-serif" stroke="none">${t}</text>`;
function board() {
  return svg(
    216 * 4,
    Math.ceil(drawings.length / 4) * 164 + 46,
    `<rect width="100%" height="100%" fill="${pale}" stroke="none"/>` +
      tag(14, 24, "GLM    /    起身与折返", 13, lead) +
      tag(704, 23, "KEY DRAWINGS    ·    12", 9, accent) +
      drawings
        .map((s, i) =>
          group(
            `translate(${(i % 4) * 216} ${Math.floor(i / 4) * 164 + 35})`,
            art(s) +
              tag(13, 152, String(s.number).padStart(2, "0"), 8, accent) +
              tag(31, 152, exposures[s.number - 1].action, 8, lead),
          ),
        )
        .join(""),
  );
}
// Check the *actual outlines* of the face and blouse on transparent layers.
// Hair, ornaments and sleeves cannot fill a gap in either layer.
async function inspect({ jaw, spine, full }) {
  const scale = 4;
  const c = document.createElement("canvas");
  c.width = 216 * scale;
  c.height = 152 * scale;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  async function paint(source) {
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await img.decode();
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
  }
  const pixels = () => ctx.getImageData(0, 0, c.width, c.height).data;
  await paint(jaw);
  const face = pixels();
  await paint(spine);
  const body = pixels();
  let widest = 0;
  let area = 0;
  for (let y = 0; y < c.height; y++) {
    let span = 0;
    for (let x = 0; x < c.width; x++) {
      const j = (y * c.width + x) * 4 + 3;
      if (face[j] > 225 && body[j] > 225) {
        area++;
        widest = Math.max(widest, ++span);
      } else span = 0;
    }
  }
  await paint(full);
  return { width: widest / scale, area: area / scale ** 2, png: c.toDataURL("image/png").split(",")[1] };
}

async function animate(page) {
  const cels = [];
  const keys = exposures.filter((pose) => pose.key);
  assert.deepEqual(
    drawings.map((s) => exposures[s.number - 1]),
    keys,
  );
  for (const [i, s] of drawings.entries()) {
    const { width, area, png } = await page.evaluate(inspect, {
      jaw: svg(216, 152, art(s, "jaw")),
      spine: svg(216, 152, art(s, "spine")),
      full: svg(
        216,
        152,
        `<rect width="100%" height="100%" fill="${pale}" stroke="none"/>` +
          art(s) +
          tag(9, 14, String(s.number).padStart(2, "0"), 6, accent) +
          tag(20, 14, keys[i].action, 6, lead),
      ),
    });
    console.log("Drawing", s.number, "jaw overlap in artwork units", width, area);
    assert.ok(width >= 6 && area >= 25, `Check the neckline of drawing ${s.number}`);
    const count = (keys[i + 1]?.start ?? frames) - keys[i].start;
    cels.push(...Array(count).fill(Buffer.from(png, "base64")));
  }
  assert.equal(cels.length, frames);
  await encode(dest, "GLM-roughs", "gif", 24, (t) => cels[Math.round(t * 24)], frames);
}
async function render() {
  await mkdir(dest, { recursive: true });
  const { chromium, executablePath } = await resolveBrowserRuntime();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1728, height: Math.ceil(drawings.length / 4) * 328 + 92 },
    });
    await page.setContent(`<style>body {margin:0}svg {width:100%;height:100%;display:block}</style>${board()}`);
    await page.screenshot({ path: fileURLToPath(new URL("GLM-roughs.png", dest)) });
    await writeFile(new URL("GLM-roughs.svg", dest), board());
    await animate(page);
  } finally {
    await browser.close();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await render();
