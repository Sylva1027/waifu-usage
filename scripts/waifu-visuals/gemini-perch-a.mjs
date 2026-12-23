// Render an isolated seated drawing on the upper star of the dashboard's original long strand.
// The local fixture is at rest, with a 1920 x 1080 CSS pixel viewport.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const perchDir = "output/gemini-perch-a";
const source = "docs/plans/2026-12-15-waifu-diorama/concepts/gemini-perch-a-v1.png";

async function seat({ url, theme }) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const shaft = document.querySelector('#gemini-ambient .gemini-ambient-scene--left [data-strand="long"]');
  const star = shaft.querySelector("img");
  const { width, height, x, y } = shaft.getBoundingClientRect();
  const unit = width / star.naturalWidth;
  // At this scale crown to chin and the eye spacing match the 128 px standing model.
  const zoom = 0.0997;
  const ox = 59 * unit - 755 * zoom;
  const oy = 347 * unit - 921 * zoom;
  const drawing = document.createElement("canvas");
  drawing.width = img.naturalWidth;
  drawing.height = img.naturalHeight;
  const g = drawing.getContext("2d");
  g.drawImage(img, 0, 0);
  // Only the arc passing in front of the back locks is repainted. These boundaries
  // run under the cheek, around the fingers, under the sleeve and behind the hem.
  const clip = new Path2D(
    "M 744 544 Q 764 533 791 504 Q 817 499 840 481 Q 859 477 878 461 L 905 440 L 1020 380 L 1154 1080 L 888 1080 L 891 991 Q 920 979 939 933 Q 908 896 852 881 L 857 847 L 813 804 L 795 771 L 814 773 Q 841 773 910 723 Q 938 715 917 663 L 933 650 Q 934 630 913 620 Q 919 604 890 589 L 880 577 L 872 577 Q 887 540 873 530 Q 856 516 839 515 Q 821 514 825 534 Q 814 540 824 556 L 824 571 L 827 581 Q 809 587 816 611 L 800 612 Q 792 570 759 567 L 747 571 Z",
  );
  g.save();
  g.clip(clip);
  const arc = document.createElement("canvas");
  arc.width = drawing.width;
  arc.height = drawing.height;
  const metal = arc.getContext("2d");
  metal.drawImage(star, -ox / zoom, -oy / zoom, width / zoom, height / zoom);
  // Occlusion from the fingers and the elbow is confined to the actual metal.
  metal.globalCompositeOperation = "source-atop";
  for (const [a, b, r] of [
    [849, 565, 64],
    [828, 711, 96],
    [782, 872, 78],
  ]) {
    const light = metal.createRadialGradient(a, b, r * 0.26, a, b, r);
    light.addColorStop(0, "#2a142a8c");
    light.addColorStop(1, "#28153500");
    metal.fillStyle = light;
    metal.fillRect(a - r, b - r, 2 * r, 2 * r);
  }
  g.shadowBlur = 11;
  g.shadowColor = "#22143657";
  g.shadowOffsetY = 9;
  g.shadowOffsetX = 4;
  g.drawImage(arc, 0, 0);
  g.restore();
  // Resample before display. A compositor-only 10:1 reduction aliases the tiny eyes and star facets.
  const area = document.createElement("canvas");
  area.id = "gemini-perch-a";
  area.setAttribute("aria-hidden", "true");
  area.width = Math.round(drawing.width * zoom * devicePixelRatio);
  area.height = Math.round(drawing.height * zoom * devicePixelRatio);
  let layer = drawing;
  for (let multiple = 2 ** Math.floor(Math.log2(drawing.width / area.width)); multiple >= 1; multiple /= 2) {
    const target = multiple === 1 ? area : document.createElement("canvas");
    target.width = area.width * multiple;
    target.height = area.height * multiple;
    target.getContext("2d").drawImage(layer, 0, 0, target.width, target.height);
    layer = target;
  }
  Object.assign(area.style, {
    position: "absolute",
    width: `${drawing.width * zoom}px`,
    height: `${drawing.height * zoom}px`,
    left: `${ox}px`,
    top: `${oy}px`,
    pointerEvents: "none",
  });
  // The cast shadow belongs with the existing wall shadows, behind all the metal.
  const cast = img.cloneNode();
  cast.alt = "";
  await cast.decode();
  cast.style.cssText = area.style.cssText;
  Object.assign(cast.style, {
    transform: "translate(9px, 12px)",
    filter: "brightness(0) blur(4.5px)",
    opacity: theme === "dark" ? "0.29" : "0.135",
    mixBlendMode: "multiply",
  });
  const wall = document.querySelector('#gemini-ambient-wall .gemini-ambient-scene--left [data-shadow="long"]');
  wall.append(cast);
  shaft.append(area);
  const screen = (a, b) => [x + ox + a * zoom, y + oy + b * zoom];
  const onMetal = (a, b) => {
    const [ax, ay] = screen(a, b);
    const tx = Math.floor((ax - x) / unit),
      ty = Math.floor((ay - y) / unit);
    const check = document.createElement("canvas");
    check.width = check.height = 1;
    const cc = check.getContext("2d");
    cc.drawImage(star, tx, ty, 1, 1, 0, 0, 1, 1);
    return cc.getImageData(0, 0, 1, 1).data[3] > 127;
  };
  const edge = document.querySelector(".chart-panel").getBoundingClientRect().left;
  return {
    theme,
    seat: screen(755, 921),
    grip: screen(839, 550),
    onSeat: onMetal(755, 921),
    onGrip: onMetal(839, 550),
    edge,
    clearance: edge - area.getBoundingClientRect().right,
    mode: document.documentElement.dataset.theme,
  };
}

export async function capturePerch(page, theme) {
  await mkdir(perchDir, { recursive: true });
  const url = `data:image/png;base64,${(await readFile(source)).toString("base64")}`;
  const stats = await page.evaluate(seat, { url, theme });
  assert.equal(stats.mode, theme);
  assert(stats.onSeat && stats.onGrip && stats.clearance > 0);
  console.log(stats);
  const dpr = await page.evaluate(() => devicePixelRatio);
  const save = (name, clip) => page.screenshot({ path: join(perchDir, `${name}-${theme}.png`), clip });
  if (dpr === 1) {
    await save("home");
    await save("native", { x: 0, y: 132, width: 326, height: 316 });
    await writeFile(join(perchDir, `contact-${theme}.json`), JSON.stringify(stats, null, 2));
  } else {
    await save("detail", { x: 44, y: 183, width: 222, height: 212 });
    await save("region", { x: 0, y: 54, width: 512, height: 472 });
  }
}
