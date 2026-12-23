import { painter, clamp } from "./ink.js";
import { backing, trim, dust } from "./fabric.js";
import { performer } from "./performer.js";
import { story, TRACK } from "./story.js";
import { ANCHOR } from "./keys.js";

export function arrangement(width, height, mode, room = width, strip = false) {
  if (mode === "home") {
    // Project the real fourth stitch, not the raw element center. For a
    // stationary screenshot, keep the hero 128 CSS px tall at any zoom.
    const x = width * 0.08932;
    const y = height * 0.976;
    const visible = room >= 211;
    return {
      x0: clamp(x - ANCHOR, 0, Math.max(0, room - 219)),
      floor: y - TRACK,
      scale: 1,
      visible,
      target: ANCHOR,
      spacing: width / 1920,
    };
  }
  const floor = height * (strip ? 0.787 : 0.821);
  const scale = Math.min(width / 291, height / (strip ? 199 : 184));
  return { x0: width / 2 - 101 * scale, floor, scale, visible: true };
}

export function scene(canvas, art, assets) {
  const c = canvas.getContext("2d");
  const p = painter(c),
    draw = performer(art);
  function compare(s, w, h, dpr, light, portrait, strip) {
    c.save();
    c.scale(dpr, dpr);
    c.fillStyle = light ? "#dfe7f4" : "#202c44";
    c.fillRect(0, 0, w, h);
    for (let index = 0; index < 2; index++) {
      const x = w * (index ? 0.75 : 0.25),
        y = h * (strip ? 0.516 : 0.55);
      const scale = portrait ? Math.min(w / 208, h / (strip ? 82 : 100)) : Math.min(w / 390, h / (strip ? 155 : 191));
      c.save();
      c.beginPath();
      c.rect((index * w) / 2, 0, w / 2, h);
      c.clip();
      c.fillStyle = p.radial(
        x,
        y,
        Math.max(h * 0.58, w * 0.32),
        ...(light ? ["#f5f7fb", "#e0e7f3", "#c2cde1"] : ["#475678", "#2b3954", "#1a2539"]),
      );
      c.fillRect(0, 0, w, h);
      c.translate(x, y);
      c.scale(scale, scale);
      c.imageSmoothingQuality = "high";
      if (!index) {
        c.drawImage(art, (-536 * 128) / 1448, portrait ? (-375 * 128) / 1448 : -64, 96, 128);
      } else {
        const center = portrait ? s.head[0] : s.hip[0] + 0.19 * (s.head[0] - s.hip[0]);
        c.translate(-center, portrait ? -s.head[1] : 64);
        draw(p, s, light);
      }
      c.restore();
    }
    c.fillStyle = light ? "#44567526" : "#b8dbff38";
    c.fillRect(w / 2, 0, 1, h);
    c.restore();
  }
  let background,
    cache = "",
    layout;
  function paint(
    time,
    { light = false, mode = "close", dpr = 1, strip = false, room, portrait = true, backplate, ...options } = {},
  ) {
    const w = canvas.width / dpr,
      h = canvas.height / dpr;
    layout = arrangement(w, h, mode, room ?? w * 0.125, strip);
    if (mode === "home" && backplate) {
      layout = arrangement(backplate.width, backplate.height, mode, backplate.width * 0.125);
      layout.floor += h - backplate.height;
    }
    const { x0, floor, scale, visible, target, spacing } = layout;
    const key = [mode, light, w, h, scale, dpr, floor].join();
    if (key !== cache) {
      background = null;
      if (mode === "close")
        background = backing(
          canvas.width,
          canvas.height,
          scale * dpr,
          floor * dpr,
          x0 * dpr,
          light ? assets.light : assets.dark,
          light,
        );
      cache = key;
    }
    const s = story(time, { target, spacing, ...options });
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.lineJoin = "round";
    c.lineCap = "round";
    if (mode === "compare") {
      compare(s, w, h, dpr, light, portrait, strip);
      return s;
    }
    if (mode === "home") {
      const img = light ? assets.homeLight : assets.homeDark;
      if (img && !backplate) c.drawImage(img, 0, 0, canvas.width, canvas.height);
      else c.clearRect(0, 0, canvas.width, canvas.height);
    } else c.drawImage(background, 0, 0);
    c.save();
    c.scale(dpr, dpr);
    c.translate(x0, floor);
    c.scale(scale, scale);
    if (mode !== "home") {
      const left = -x0 / scale,
        right = (w - x0) / scale;
      dust(p, s, light, left, right, -floor / scale);
      trim(p, s, light, left, right);
    }
    if (visible) draw(p, s, light);
    c.restore();
    return s;
  }
  return {
    paint,
    toWorld(x, y) {
      if (!layout) return [0, 0];
      const { x0, floor, scale } = layout;
      return [(x - x0) / scale, (y - floor) / scale];
    },
  };
}
