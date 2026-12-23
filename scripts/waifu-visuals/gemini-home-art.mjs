// Reuse the approved fixture renderers. Export transparent two-times cels,
// without a dashboard bitmap, a duplicate star chain, or a video playhead.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mountSwing } from "./gemini-swing.mjs";
import { mountSlide } from "./gemini-slide.mjs";
import { mountIdleC } from "./gemini-idle-c.mjs";
import { mountClimb } from "./gemini-climb.mjs";
import { timing as swing } from "./gemini-swing-cels.mjs";
import { timing as slide } from "./gemini-slide-cels.mjs";
import { timing as idle } from "./gemini-idle-c-cels.mjs";
import { timing as climb } from "./gemini-climb-cels.mjs";
import { timing as ledge } from "./gemini-ledge-cels.mjs";
import { timing as wake } from "./gemini-wake-cels.mjs";
import { prepare } from "./gemini-rim.mjs";
import { upper, lower, sleeping } from "./gemini-touch-art.mjs";
const dir = "output/gemini-home/art";
export const scales = [2];
const themes = {};
const rim = new Set();

// One 256 px cell covers the largest pose at twice the CSS display size.
// Keep the individual pivots, crop and contact shadows live, including the
// two sheets reused at the transition from sleeping to waking up.
async function packRim(page) {
  const prepareSheet = await page.evaluateHandle(`(${prepare.toString()})`);
  for (const [route, timing] of [
    ["ledge", ledge],
    ["wake", wake],
    ["touch", { frames: sleeping.keys.map((sheet) => ({ sheet })) }],
  ]) {
    for (const { sheet } of timing.frames) {
      if (!sheet || rim.has(sheet)) continue;
      const file = new URL(
        `../../docs/plans/2026-12-15-waifu-diorama/concepts/gemini-${route}-v1/${sheet}.png`,
        import.meta.url,
      );
      const bytes = await readFile(file);
      const data = await page.evaluate(
        async ([prepare, key, base64, portraits]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();
          if (image.width !== 1536 || image.height !== 1024) throw Error(`Wrong cel size ${key}`);
          const out = document.createElement("canvas");
          out.width = 768;
          out.height = 512;
          const ctx = out.getContext("2d");
          ctx.imageSmoothingQuality = "high";
          // On the hiss sheet the forearms sit 13 source pixels higher.
          const offset = key === "sputter" ? 13 : 0;
          if (offset) {
            for (let i = 0; i < 2; i++) ctx.drawImage(image, 0, i * 512, 1536, 512, 0, i * 256 + offset / 2, 768, 256);
          } else ctx.drawImage(prepare(image, key), 0, 0, out.width, out.height);
          // Only the sleeping reaction sheet needs a second registration.
          // Leave the arms, knees and feet exactly where they touch the rim.
          if (portraits) {
            const hair = new Path2D("M0 0H330V304L305 324L275 337L250 349L205 365L158 370L122 372L94 416H0Z");
            for (const [i, k] of portraits.entries()) {
              const x = (i % 3) * 512,
                y = Math.floor(i / 3) * 512;
              ctx.save();
              ctx.scale(0.5, 0.5);
              ctx.translate(x, y);
              ctx.clip(hair);
              ctx.globalCompositeOperation = "copy";
              ctx.drawImage(image, x, y, 512, 512, 202 * (1 - k) - 3, 363 * (1 - k) + offset, 512 * k, 512 * k);
              ctx.restore();
            }
          }
          return out.toDataURL("image/webp", 0.975).split(",")[1];
        },
        [prepareSheet, sheet, bytes.toString("base64"), sleeping.portraits[sheet]],
      );
      await writeFile(join(dir, `rim-${sheet}.webp`), Buffer.from(data, "base64"));
      rim.add(sheet);
    }
  }
  await prepareSheet.dispose();
  console.log("ledge and wake", rim.size, "shared sheets");
}

// A slow blink, a small nod, a long sleep with occasional movements at the
// very end of the tail. The hand stays on her knee for the entire nap.
function makeNap() {
  const track = (keys, n) => keys.findLast(([first]) => first <= n)[1];
  const eyes = [
    [0, ""],
    [11, "blink2"],
    [14, "blink3"],
    [20, "blink6"],
    [23, ""],
    [32, "glance1"],
    [36, "glance2"],
    [40, "glance3"],
    [45, "glance4"],
    [51, "glance5"],
    [55, "glance6"],
    [178, "glance5"],
    [182, "glance6"],
    [196, "glance5"],
    [201, "glance4"],
    [207, "glance2"],
    [211, "glance1"],
    [215, ""],
    [222, "blink2"],
    [224, "blink3"],
    [228, "blink6"],
    [230, ""],
  ];
  const tail = [
    [0, ""],
    [7, "tip1"],
    [14, "tip2"],
    [22, "tip1"],
    [30, ""],
    [44, "tip1"],
    [48, "tip6"],
    [55, "tip1"],
    [61, ""],
    [93, "tip1"],
    [98, "tip6"],
    [103, "tip1"],
    [109, ""],
    [153, "tip1"],
    [159, "tip2"],
    [164, "tip1"],
    [172, ""],
    [199, "tip1"],
    [205, "tip2"],
    [212, "tip5"],
    [217, "tip2"],
    [223, "tip1"],
    [231, ""],
  ];
  return Array.from({ length: 240 }, (_, n) => {
    const parts = [track(eyes, n), "", track(tail, n), ""];
    return {
      cel: parts.some(Boolean) ? parts.map((v) => v || "_").join("-") : "seat6",
      face: parts[0],
      ear: "",
      tail: parts[2],
      hand: "",
    };
  });
}
const upperSheet = { ...swing, responses: upper, cels: swing.cels.concat(upper.cels) };
const nightAndDay = { ...idle, responses: lower, frames: idle.frames.concat(makeNap(), lower.frames) };
nightAndDay.count = nightAndDay.frames.length;
const shots = [
  ["swing", mountSwing, upperSheet, "drawSwing"],
  ["slide", mountSlide, slide, "drawSlide"],
  ["idle-c", mountIdleC, nightAndDay, "drawIdleC"],
  ["climb", mountClimb, climb, "drawClimb"],
];

function pack({ name, theme, exposures, draw }) {
  const actor = document.querySelector("#gemini-ambient canvas");
  const shadow = document.querySelector("#gemini-ambient-wall canvas");
  const swing = name === "swing";
  const scene = swing ? actor.parentElement : document.querySelector("#gemini-ambient .gemini-ambient-scene--left");
  window.probeGems.paint(0);
  const { width, height, left, top } = scene.getBoundingClientRect();
  const rect = actor.getBoundingClientRect();
  const ratio = devicePixelRatio;
  const pads = [];
  // Store the unoccluded silhouette once. Only the small patch where the
  // metal passes in front of hair needs a separate drawing for each theme.
  function atlas(id, size) {
    let sheet,
      pen,
      x = 0,
      y = 0,
      h = 0,
      no = 0;
    return (source, box) => {
      const [left, top, w, height] = box;
      if (x + w > size) {
        x = 0;
        y += h + 4;
        h = 0;
      }
      if (!sheet || y + height > size) {
        x = y = h = 0;
        const c = document.createElement("canvas");
        c.width = c.height = size;
        sheet = { id: `${id}-${no++}`, c };
        pads.push(sheet);
        pen = c.getContext("2d");
      }
      pen.drawImage(source, left, top, w, height, x, y, w, height);
      sheet.bottom = Math.max(sheet.bottom || 0, y + height);
      const placed = [sheet.id, x, y, w, height];
      x += w + 4;
      h = Math.max(h, height);
      return placed;
    };
  }
  const add = atlas(name, 2048),
    addPatch = atlas(`${name}-${theme}`, 1024);
  const images = [],
    used = new Map();
  const painted = actor.getContext("2d"),
    raw = shadow.getContext("2d");
  const w = actor.width,
    h = actor.height;
  const frames = exposures.map((key, n) => {
    if (used.has(key)) return used.get(key);
    window[draw](n);
    const a = raw.getImageData(0, 0, w, h).data,
      b = painted.getImageData(0, 0, w, h).data;
    let x0 = w,
      x1 = 0,
      y0 = h,
      y1 = 0,
      px0 = w,
      px1 = 0,
      py0 = h,
      py1 = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 3] < 8 && b[i + 3] < 8) continue;
      const x = (i / 4) % w,
        y = Math.floor(i / 4 / w);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      if (
        Math.abs(a[i + 3] - b[i + 3]) > 3 ||
        (Math.max(a[i + 3], b[i + 3]) > 60 &&
          (Math.abs(a[i] - b[i]) > 9 || Math.abs(a[i + 1] - b[i + 1]) > 9 || Math.abs(a[i + 2] - b[i + 2]) > 9))
      ) {
        px0 = Math.min(px0, x);
        py0 = Math.min(py0, y);
        px1 = Math.max(px1, x);
        py1 = Math.max(py1, y);
      }
    }
    if (x0 >= x1 || y0 >= y1) throw Error(`Empty drawing ${key}`);
    x0 = Math.max(0, (x0 - 5) & ~1);
    y0 = Math.max(0, (y0 - 5) & ~1);
    const cw = Math.min(w, (x1 + 7) & ~1) - x0,
      ch = Math.min(h, (y1 + 7) & ~1) - y0;
    px0 = Math.max(x0, px0 - 2);
    py0 = Math.max(y0, py0 - 2);
    px1 = Math.min(w - 1, px1 + 2);
    py1 = Math.min(h - 1, py1 + 2);
    const patch =
      px0 <= px1 ? [...addPatch(actor, [px0, py0, px1 - px0 + 1, py1 - py0 + 1]), px0 - x0, py0 - y0] : null;
    const pos = [
      (rect.x - left + x0 / ratio) / width,
      (rect.y - top + y0 / ratio) / height,
      cw / ratio / width,
      ch / ratio / height,
    ].map((v) => +v.toFixed(8));
    const entry = { pos, patch };
    if (theme === "dark") entry.art = add(shadow, [x0, y0, cw, ch]);
    const id = images.push(entry) - 1;
    used.set(key, id);
    return id;
  });
  const atlases = pads.map(({ id, c, bottom }) => {
    const out = document.createElement("canvas");
    out.width = c.width;
    out.height = bottom;
    out.getContext("2d").drawImage(c, 0, 0);
    return [id, out.toDataURL("image/webp", 0.965).split(",")[1]];
  });
  actor.remove();
  shadow.remove();
  delete window[draw];
  return { images, frames, atlases };
}

export async function capture(page, theme) {
  await mkdir(dir, { recursive: true });
  const takes = {};
  themes[theme] = takes;
  for (const [name, mount, sheet, draw] of shots) {
    if (theme === "light" && name === "idle-c") continue;
    const marks = await mount(page, theme, sheet);
    assert.equal(marks.theme, theme);
    assert(Math.abs(marks.frameDuration - 1000 / 12) < 0.001);
    if (marks.proofUrl)
      await writeFile(
        join(dir, "..", `proof-${name}-${theme}.png`),
        Buffer.from(marks.proofUrl.split(",")[1], "base64"),
      );
    if (marks.checks)
      for (const [cel, contact] of Object.entries(marks.checks))
        assert(Math.min(...contact) > 127, `${cel} lost contact with A: ${contact}`);
    if (marks.details)
      assert(
        marks.details.every(
          (f) => f.bounds[2] < marks.edge && (f.contact ? f.contact.every((v) => v > 127) : f.visible > 127),
        ),
      );
    const exposures =
      sheet.cels ??
      sheet.frames.map((f, i) =>
        name === "idle-c" ? f.cel : name === "climb" && (i <= 64 || i >= 172) ? JSON.stringify(f) : i,
      );
    const { atlases, ...take } = await page.evaluate(pack, { name, theme, exposures, draw });
    console.log(name, theme, take.images.length, "sprites", atlases.length, "sheets");
    for (const [file, base64] of atlases) await writeFile(join(dir, `${file}.webp`), Buffer.from(base64, "base64"));
    takes[name] = take;
  }
  if (theme === "dark") await packRim(page);
}

export async function finish() {
  const takes = {},
    sprites = [];
  for (const [name] of shots) {
    const { images, frames } = themes.dark[name];
    const start = sprites.length;
    for (const [i, { art, pos, patch }] of images.entries()) {
      const light = themes.light[name]?.images[i];
      if (light) assert.deepEqual(light.pos, pos);
      const extra = patch ? { dark: patch, light: light.patch } : {};
      sprites.push({ art, pos, ...extra });
    }
    takes[name] = frames.map((id) => id + start);
  }
  const reactions = {};
  function collect(track, keys) {
    const ids = track.splice(-keys.length);
    for (const [n, name] of keys.entries()) reactions[name] = ids[n];
  }
  collect(takes.swing, upper.cels);
  collect(
    takes["idle-c"],
    lower.frames.map((f) => f.cel),
  );
  takes["nap-c"] = takes["idle-c"].splice(idle.count);
  reactions.narrow = takes["nap-c"][11];
  assert.equal(takes["nap-c"].length, 240);
  assert.equal(takes.swing.length, swing.count);
  // The same A drawing and occlusion mask cover the starts and landings
  // regardless of which action the policy picks next.
  for (const [name, sheet] of [
    ["slide", slide],
    ["climb", climb],
  ]) {
    sheet.frames.forEach(({ cel }, n) => {
      if (cel === "hold1") takes[name][n] = takes.swing[0];
      if (cel === "seat6" && (name === "climb" || n === sheet.count - 1)) takes[name][n] = takes["idle-c"][0];
    });
  }
  assert.equal(takes["nap-c"].at(-1), takes["idle-c"][0]);
  assert.equal(takes.swing.at(-1), takes.swing[0]);
  const manifest = { fps: 12, takes, reactions, sprites, swingCount: themes.dark.swing.images.length, rim: [...rim] };
  await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
  console.log("Wrote", dir, sprites.length, "sprites");
}
