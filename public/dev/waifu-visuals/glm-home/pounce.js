import { render } from "./light.js";
import { place } from "./route.js";

// Keep the 128 px standing scale. At 1920 px the left margin is 240:
// the tail needs 36 px of blank film at takeoff, and the star needs 296.
// Spend the transparent border first, then shorten the airborne travel.
export function shotLayout(edge, ground, right) {
  const old = place(edge, ground, right);
  const top = Math.round(ground) - 180;
  const room = Math.round(edge);
  if (room < 226) return { ...old, left: old.left - 92, top, compact: true, travel: 0 };
  const left = Math.max(-30, room - 305);
  return { left, top, tail: false, travel: Math.min(0, room - left - 305) };
}

// The scenery has its own real loom, lamps and running thread. Use those
// Animation objects on replay too. No second light pass or achievement.
export function rigLights(layer, signal, defer = false) {
  let lamps = [];
  function collect() {
    const live = layer
      .getAnimations({ subtree: true })
      .filter((a) => a.effect.target.matches(".glm-lamp,.glm-running-thread"));
    if (live.length) lamps = live;
  }
  collect();
  function sync() {
    if (!lamps.length || lamps[0].playState === "idle") collect();
    for (const a of lamps) if (a.playState !== "paused") a.pause();
  }
  if (!defer) sync();
  signal.addEventListener(
    "abort",
    () => {
      for (const a of lamps) a.cancel();
    },
    { once: true },
  );
  return (time) => {
    sync();
    for (const a of lamps) if (a.currentTime !== time) a.currentTime = time;
  };
}

// Shift complete drawings in flight and keep the landing still until
// she pushes up. Use offsets from takeoff, independent of the lead-in.
function travelWeight(index) {
  if (index < 0 || index >= 21) return 0;
  if (index < 10) return [0.08, 0.16, 0.25, 0.34, 0.47, 0.61, 0.71, 0.84, 0.95, 1][index];
  if (index < 16) return 1;
  return [0.88, 0.65, 0.39, 0.18, 0.06][index - 16];
}
export function pounceDraw(ctx, atlas, manifest, lights) {
  const { frames, width, height, fps, contact } = manifest;
  const launch = frames.find((f) => f.section === "扑跃").number;
  const drawing = document.createElement("canvas");
  drawing.width = width;
  drawing.height = height;
  const g = drawing.getContext("2d");
  const clean = frames[launch + 2];
  function draw(cel, x) {
    const [left, top, w, h] = cel.region ?? [0, 0, width, height];
    g.drawImage(atlas, cel.x + left, cel.y + top, w, h, x + left, top, w, h);
  }
  // The book is part of the approved drawings. In flight it is isolated
  // from the figure. Clip along its contour, leaving the boot tips intact.
  const cover = new Path2D("M274 361L290 349L325 351L325 363L313 376L274 374Z");
  return function paint(p, frame, layout, pale) {
    const cel = frames[p.number - 1];
    const dx = p.dx + Math.round(layout.travel * travelWeight(p.number - launch));
    g.clearRect(0, 0, width, height);
    draw(cel, 2 * dx);
    if (dx) {
      g.save();
      g.translate(2 * dx, 0);
      g.clip(cover);
      g.clearRect(273, 348, 54, 30);
      g.restore();
      g.drawImage(atlas, clean.x + 273, clean.y + 348, 54, 30, 273, 348, 54, 30);
    }
    const target = 296 + layout.travel + Math.min(6, -layout.travel * 0.18);
    const { band } = layout;
    // Native lower thread is 23% of a band. Its brightest point is 76%
    // along its length. Match it to the glint until it leaves the pane.
    const timingAt = (x) => 1760 + (1760 * ((x + layout.left - band.left) / band.width + 0.23 * 0.24)) / (0.23 * 5.35);
    const t = frame / fps;
    const start = manifest.perk / fps - 0.22;
    const arrival = timingAt(target);
    const focus = manifest.focus ?? contact;
    const underNose = manifest.focus == null ? arrival : timingAt(145);
    const pass =
      t <= start + 1.76
        ? (t - start) * 1000
        : frame <= focus
          ? 1760 + ((underNose - 1760) * (t - start - 1.76)) / (focus / fps - start - 1.76)
          : frame <= contact
            ? underNose + ((arrival - underNose) * (frame - focus)) / (contact - focus)
            : arrival + (t - contact / fps) * 1000;
    lights(Math.min(5280, Math.max(0, pass)));
    // Follow the upper edge of the bottom ribbon, including the shallow fold
    // where it meets the comparison panel. Sampled in 1920 × 1080 CSS space.
    function railHeight(local) {
      const x = ((local + layout.left - band.left) * 858) / band.width - 58;
      const y = x < 100 ? 22 - (x / 100) * 3 : x < 165 ? 19 + (x - 100) * 0.04 : 21.6 + Math.min(11, (x - 165) * 0.14);
      return 180 - (y * band.width) / 858;
    }
    ctx.clearRect(0, 0, width, height);
    render(ctx, drawing, null, manifest, frame, pale, {
      cel,
      dx,
      target,
      height: railHeight,
      onGround: p.number < manifest.join + 29,
    });
  };
}
