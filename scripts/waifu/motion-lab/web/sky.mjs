export function drawDots(sky = document.querySelector("#sky")) {
  const w = sky.clientWidth,
    h = sky.clientHeight,
    d = Math.min(2, devicePixelRatio);
  sky.width = w * d;
  sky.height = h * d;
  const g = sky.getContext("2d");
  g.scale(d, d);
  let seed = 410;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--star");
  const star = new Path2D("M0 -9 Q1 -1 7 0 Q1 1 0 9 Q-1 1 -7 0 Q-1 -1 0 -9");
  for (let i = 0; i < (w * h) / 5200; i++) {
    const x = random() * w,
      y = random() * h;
    if (Math.abs(((x / w) % 0.5) - 0.25) < 0.123 || y / h > 0.82) continue;
    g.save();
    g.translate(x, y);
    g.globalAlpha = 0.16 + random() * 0.58;
    if (i % 8 === 0) {
      const s = random() * 0.6 + 0.28;
      g.scale(s, s);
      g.fill(star);
    } else {
      g.beginPath();
      g.arc(0, 0, 0.5 + random() * 0.9, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
}
