// Serialized into the offline viewer and used unchanged for both videos.
// The light travels independently of cel holds and always clears the hand.
export function render(ctx, image, background, timing, frame, pale, home) {
  const { contact, reveal, perk } = timing;
  const w = 360,
    h = 210;
  ctx.save();
  ctx.scale(ctx.canvas.width / w, ctx.canvas.height / h);
  ctx.imageSmoothingQuality = "high";
  if (background) ctx.drawImage(background, 0, 0, w, h);
  const point = frame - contact;
  // The traveling point passes beneath her gaze between the two wrists.
  // From there it runs to the fingertip on the original exposure sheet.
  const target = home?.target ?? 296;
  const speed = timing.focus == null ? 7.1 : (target - 145) / (contact - timing.focus);
  const x =
    frame < timing.focus
      ? 145 + (frame - timing.focus) * 5.6
      : target + point * speed + (Math.max(0, point - 2) ** 2 * Math.max(0, 7.1 - speed)) / 25;
  // Sampled from the actual lower thread in the GLM ambient pass.
  const rail = [
    168.5, 170.5, 168, 166, 167, 166.5, 166, 165.5, 165, 164, 162, 160.5, 160.5, 162, 164, 164, 168, 166, 163,
  ];
  function height(u) {
    if (home) return home.height(u);
    const a = Math.max(0, Math.min(u / 20, 17.999)),
      i = Math.floor(a);
    return rail[i] + (a - i) * (rail[i + 1] - rail[i]);
  }
  function bloom(cx, cy, rx, ry, color, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, `rgba(${color},${alpha})`);
    glow.addColorStop(0.39, `rgba(${color},${alpha * 0.47})`);
    glow.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const y = height(x),
    moving = x > -60 && x < 470;
  // A faint passing reflection from each offscreen upper band.
  for (const f of home ? [] : [perk, reveal]) {
    const dx = frame - f;
    if (Math.abs(dx) < 18) bloom(135 + dx * 18, 75, 111, 122, pale ? "125,167,229" : "111,159,243", pale ? 0.2 : 0.27);
  }
  if (moving) {
    bloom(x, y, 51, 23, pale ? "77,132,216" : "39,141,255", pale ? 0.37 : 0.65);
    bloom(x, y, 19, 14, "107,216,255", 0.63);
    ctx.lineCap = "round";
    for (let i = 0; i < 48; i++) {
      const a = 1 - i / 48;
      ctx.beginPath();
      ctx.moveTo(x - i, height(x - i));
      ctx.lineTo(x - i - 1, height(x - i - 1));
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = `rgba(${pale ? "55,108,197" : "164,218,255"},${a * a * 0.92})`;
      ctx.stroke();
    }
  }
  // The core disappears behind her skirt as the light crosses the book.
  if (moving && x <= 145) sparkle();
  // Keep the ground shadow separate. No ripple, deformation or stop on a miss.
  const cel = home?.cel ?? timing.frames.findLast((c) => c.firstFrame <= frame);
  const [cx, width, opacity] = cel.shadow;
  bloom(cx + (home?.dx ?? 0), 180, width, 4.7, "21,20,44", opacity);
  if (home ? home.onGround : frame < timing.bookLift) bloom(150, 187.1, 17, 2.4, "14,20,36", 0.43);
  ctx.drawImage(image, 0, 0, w, h);
  // A soft bounce off the cover under the chin. Keep the sharp point
  // occluded by her hair until it emerges on the far side of the face.
  if (timing.focus != null && x > 98 && x < 185) {
    const strength = Math.sin(((x - 98) * Math.PI) / 87);
    bloom(x, 178, 24, 11, pale ? "65,146,233" : "79,177,255", strength * 0.58);
    bloom(x, 177.6, 9, 3.4, "158,231,255", strength * 0.81);
  }
  if (moving && x > 145) sparkle();
  ctx.restore();
  function sparkle() {
    // The glint emerges from behind her, follows the seam in front of her
    // reach, then continues at the same rate beyond the untouched hand.
    const exposure =
      x <= 145
        ? Math.max(0, Math.min(1, (124 - x) / 52))
        : Math.max(0, Math.min(1, (x - (timing.focus ? 161 : 145)) / (timing.focus ? 20 : 37)));
    if (exposure) {
      ctx.save();
      ctx.globalAlpha = exposure;
      bloom(x, y, 12, 10, "58,161,255", 0.75);
      bloom(x, y, 8.5, 7, "145,233,255", 0.99);
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.moveTo(0, -6.2);
      ctx.quadraticCurveTo(0.7, -1, 7.6, 0);
      ctx.quadraticCurveTo(1.1, 0.7, 0, 5.9);
      ctx.quadraticCurveTo(-0.9, 0.8, -8.4, 0);
      ctx.quadraticCurveTo(-1, -0.8, 0, -6.2);
      ctx.closePath();
      ctx.fillStyle = "#fcffff";
      ctx.fill();
      ctx.restore();
      for (const [d, v, r] of [
        [6, 3, 1.05],
        [13, -2, 0.85],
        [21, 2, 0.55],
      ]) {
        ctx.beginPath();
        ctx.arc(x - d, height(x - d) + v, r, 0, 2 * Math.PI);
        ctx.fillStyle = pale ? "#4680dd" : "#c2f8ff";
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
