import { camera, local, tint, glow, path, ell, clip, poly, star, gem, ribbon, stroke } from "./paint.mjs";
import { head, backHair } from "./face.mjs";
import { legs, scarf, outfit, sleeve, mail } from "./costume.mjs";
import { score } from "./score.mjs";
const { sin, cos, abs } = Math;
function stool(g, x, y) {
  const ink = "#392a4c";
  local(g, x, -y, () => {
    ell(g, 0, y, 42, 6, "#16102239");
    for (const d of [-1, 1]) {
      local(
        g,
        d * 22,
        3,
        () => {
          path(
            g,
            `M-3 0 L-2.6 ${y - 4} Q3 ${y + 1} 5 ${y - 5} L3 0Z`,
            tint(g, -3, 0, 4, 0, "#734247", "#d38c65", "#522f4b"),
            ink,
            1.25,
          );
          stroke(g, `M0 6 L0 ${y - 10}`, "#ffc382", 0.94);
          path(g, `M-4 ${y - 10} H4 L5 ${y - 4} H-4Z`, "#dfa95b", ink, 1);
          gem(g, 0, y - 8, 1.8);
        },
        0,
        d,
        1,
      );
    }
    path(g, "M-25 0 H25 V11 Q0 18 -25 11Z", tint(g, -24, 4, 25, 9, "#52314e", "#c48157", "#73344b"), ink, 1.38);
    path(
      g,
      "M-32 -2 Q-32 -6 0 -6 Q32 -6 32 -2 L31 5 Q30 9 0 9 Q-31 9 -31 5Z",
      tint(g, 0, -4, 0, 9, "#ffbd80", "#b86151", "#733951"),
      ink,
      1.53,
    );
    ell(g, 0, -2, 31, 4, "#ebb072", ink, 0.86);
    stroke(g, "M-30 3 Q0 11 30 3", "#ffdb87", 1.32);
    star(g, 0, 10, 4.9, "#ffcd77", ink, 0.9);
    for (const d of [-1, 1]) for (const z of [11, 20]) ell(g, d * z, 9.5 - z * 0.09, 1.45, 1.45, "#ffde8e");
  });
}
function rig(g, p) {
  for (const l of [...p.legs, ...p.arms, { base: p.root, mid: p.neck, end: p.head }]) {
    const pts = [l.base, l.mid, l.end].map(camera);
    poly(g, pts, null, "#1e2039", 2.4, false);
    poly(g, pts, null, "#89ffe6", 1.5, false);
    for (const [i, [x, y]] of pts.entries())
      ell(g, x, y, i === 1 ? 2.56 : 2.1, i === 1 ? "#ffb468" : "#fff5c0", "#291430", 0.86);
  }
}
export function draw(g, r, p, opt = {}) {
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  if (!opt.solo) {
    ell(g, p.x, 2, 45 - 16 * p.air, 6, "#16112e28");
    ell(g, p.x, 2, 29 - 17 * p.air, 4, "#160c313b");
    stool(g, (opt.score ?? score).seatX, p.chair);
  }
  if (opt.bones) g.globalAlpha = 0.4;
  scarf(g, r, p);
  backHair(g, r, p);
  legs(g, r, p);
  for (const a of p.arms) sleeve(g, r, p, a, false);
  outfit(g, r, p);
  head(g, r, p);
  for (const a of p.arms) sleeve(g, r, p, a, true);
  mail(g, r, p, opt.drawProp);
  g.globalAlpha = 1;
  if (opt.bones) rig(g, p);
  g.restore();
}
export const viewport = { w: 300, h: 288, x: 0, y: 258 };
export function paint(g, r, p, opt = {}) {
  const { width: w, height: h } = g.canvas,
    v = opt.viewport || viewport;
  const scale = Math.min(w / v.w, h / v.h);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  g.setTransform(scale, 0, 0, scale, w * 0.5 - v.x * scale, h * 0.5 + (v.y - v.h / 2) * scale);
  draw(g, r, p, opt);
}
