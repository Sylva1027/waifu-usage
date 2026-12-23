import { painter } from "./ink.js";
import { shadows, figure } from "./figure.js";
import { lightBehind, lightInFront, rim } from "./glint.js";

export function performer(art) {
  const layer = document.createElement("canvas");
  const ctx = layer.getContext("2d");
  const ink = painter(ctx);
  ink.art = art;
  let scale = 0;
  return (p, s, light = false) => {
    const c = p.c;
    p.art = art;
    lightBehind(p, s, light);
    shadows(p, s);
    const m = c.getTransform();
    // The enlarged control drawing and the original must be sampled at
    // the same resolution. At 1× supersample only the local character.
    if (!s.lamp && m.a >= 2) figure(p, s);
    else {
      const res = m.a < 2 ? 2 : m.a;
      if (scale !== res) {
        scale = res;
        layer.width = Math.ceil(246 * res) + 2;
        layer.height = Math.ceil(166 * res) + 2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
      }
      const rx = (m.e * res) / m.a,
        ry = (m.f * res) / m.a;
      const x = Math.floor(rx - 20 * res),
        y = Math.floor(ry - 148 * res);
      ctx.resetTransform();
      ctx.clearRect(0, 0, layer.width, layer.height);
      ctx.setTransform(res, 0, 0, res, rx - x, ry - y);
      figure(ink, s);
      rim(ink, s, light);
      c.save();
      c.setTransform(m.a / res, 0, 0, m.a / res, 0, 0);
      c.imageSmoothingQuality = "high";
      c.drawImage(layer, x, y);
      c.restore();
    }
    lightInFront(p, s, light);
  };
}
