// Remove the faint rectangular veil on a few transparent sheets once
// at decode time, keeping the soft antialiased outline on the curls.
export function prepare(image, key) {
  const floor = { lower: 35, ease: 16, reach: 11 }[key];
  const saturation = { regrip: 0.96, perch: 0.88 }[key];
  if (!floor && !saturation) return image;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (saturation) ctx.filter = `saturate(${saturation})`;
  ctx.drawImage(image, 0, 0);
  if (floor) {
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const a = pixels.data;
    for (let i = 3; i < a.length; i += 4) a[i] = ((a[i] - floor) * 255) / (252 - floor);
    ctx.putImageData(pixels, 0, 0);
  }
  return canvas;
}
// At the end of the turn the right edge of the metal passes over the
// back locks. Keep the forearms and the skirt in front, as in the A loop.
function foreground(ctx, plate, f, left, top, scale) {
  const seated = f.sheet === "perch" || f.sheet === "regrip";
  if (!seated && f.sheet !== "pivot") return;
  const metal = plate.querySelector('[data-strand="long"] img');
  const box = metal.getBoundingClientRect();
  const offsetX = plate.getBoundingClientRect().left + 205.828125 * scale;
  const offsetY = plate.getBoundingClientRect().top + 43.1875 * scale;
  ctx.save();
  ctx.scale(2 * scale, 2 * scale);
  ctx.translate((offsetX - left) / scale, (offsetY - top) / scale);
  ctx.globalCompositeOperation = "source-atop";
  const lower = f.sheet === "perch" || f.cel === "regrip5";
  const silhouette = lower
    ? "M170 302 Q180 300 180 294 L185 284 L211 277 V322 H189 L183 318 L171 313 Z"
    : "M182 308 L191 292 H211 V320 H188 Z";
  ctx.clip(new Path2D(silhouette));
  ctx.drawImage(metal, (box.x - offsetX) / scale, (box.y - offsetY) / scale, box.width / scale, box.height / scale);
  ctx.restore();
}

function createLayer(name) {
  const layer = document.createElement("canvas");
  layer.id = `gemini-${name}`;
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:fixed;z-index:3;pointer-events:none;width:280px;height:260px;";
  layer.width = 560;
  layer.height = 520;
  document.body.append(layer);
  return layer;
}

// Both solo previews and the live policy share this overlay. Keep only one
// cat and one shadow visible when switching between the two coordinate systems.
export function makeRimPainter(scene, upper, name) {
  const node = createLayer(name);
  scene.signal.addEventListener("abort", () => node.remove(), { once: true });
  const ctx = node.getContext("2d");
  const panel = document.querySelector(".chart-panel");
  function anchors() {
    const p = panel.getBoundingClientRect();
    const plate = upper.plate.getBoundingClientRect();
    const scale = plate.width / 1036.8;
    // Chart corner expressed in the coordinate system of the chain.
    const dx = p.left - (plate.left + (205.828125 + 240) * scale);
    const dy = p.top - (plate.top + (43.1875 + 247.21875) * scale);
    // About one palm of tolerance on the reference desktop.
    return { scale, dx, dy, cx: p.left, cy: p.top, inReach: Math.hypot(dx, dy) <= 9 * scale };
  }
  function visible(on) {
    upper.stage.style.visibility = upper.shadow.style.visibility = on ? "hidden" : "visible";
    node.style.visibility = on ? "visible" : "hidden";
  }
  visible(false);
  function paint(f, n, image) {
    node.dataset.frame = String(n);
    node.dataset.cel = f.cel;
    visible(!!image);
    if (!image) {
      upper.display(f.take ?? "climb", f.index ?? n, scene.backdrop.dataset.mode);
      return;
    }
    const wind = f.wind ?? Math.min(scene.lastFrame, n - 64);
    if (Number(scene.backdrop.dataset.frame) !== wind) scene.paint(wind);
    const { scale, cx, cy, dx, dy, inReach } = anchors();
    // If the desk moves during a hand-off, keep the load-bearing contact
    // in place. Never leave her floating midway across an enlarged gap.
    const load = inReach ? f.load : Math.round(f.load);
    const x = cx + (f.x - 240) * scale - dx * (1 - load);
    const y = cy + (f.y - 247.21875) * scale - dy * (1 - load);
    const left = Math.round(x - 140 * scale),
      top = Math.round(y - 130 * scale);
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
    node.style.width = `${280 * scale}px`;
    node.style.height = `${260 * scale}px`;
    ctx.clearRect(0, 0, node.width, node.height);
    ctx.save();
    ctx.scale(2, 2);
    const u = (x - left) / scale,
      v = (y - top) / scale;
    // The hand, knee and belly cast separate short shadows at actual contact.
    if (f.contacts) {
      const edge = (cy - top) / scale;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect((cx - left) / scale, edge, 220, 160, 19);
      ctx.clip();
      for (const [at, r, dy = 0] of f.contacts) {
        ctx.save();
        ctx.translate((cx - left) / scale + at - 240, edge + dy);
        ctx.scale(r, 3);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        grad.addColorStop(0, "#30133060");
        grad.addColorStop(1, "#34133d00");
        ctx.fillStyle = grad;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.translate(u, v);
    ctx.rotate((f.angle * Math.PI) / 180);
    ctx.scale(f.s, f.s);
    ctx.translate(-f.ax, -f.ay);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.shadowColor = scene.backdrop.dataset.mode === "dark" ? "#1308185e" : "#38183936";
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 7;
    ctx.shadowBlur = 10;
    // A few locks of hair reach across the nominal cell border.
    const [dx0, dy0, w, h] = f.crop ?? [
      0,
      0,
      ["step5", "tuck4"].includes(f.cel) ? 496 : 512,
      ["press2", "press3"].includes(f.cel) ? 492 : 512,
    ];
    const ratio = image.width / 1536;
    ctx.drawImage(
      image,
      ((f.cell % 3) * 512 + dx0) * ratio,
      (Math.floor(f.cell / 3) * 512 + dy0) * ratio,
      w * ratio,
      h * ratio,
      dx0,
      dy0,
      w,
      h,
    );
    ctx.restore();
    foreground(ctx, upper.plate, f, left, top, scale);
  }
  return { paint, node, reachable: () => anchors().inReach };
}
