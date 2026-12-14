// Decode the same lossless ray field once for all skins, tiers and poses.
// Its channels are defined by scripts/waifu-visuals/bake-award-ribbon.mjs.
let field;

async function decodeField() {
  const image = new Image();
  image.src = "/assets/glass/award-ribbon.webp";
  await image.decode();
  const surface = document.createElement("canvas");
  surface.width = image.naturalWidth;
  surface.height = image.naturalHeight;
  const ctx = surface.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, surface.width, surface.height);
}

export function ribbonField() {
  field ??= decodeField().catch((error) => {
    field = null;
    throw error;
  });
  return field;
}

// Only sample the wallpaper under the ribbon. Paint the actual medal afterwards
// so its rim occludes the gathers even when the badge has been turned by hand.
export function paintRibbon(ctx, map, center, light) {
  const { width, height, data: rays } = map;
  const left = Math.round(center - width / 2);
  const tile = ctx.getImageData(left, 0, width, height);
  const wall = tile.data.slice();
  const stride = width * 4;
  const tint = [1, 3, 5].map((i) => 204 + Number.parseInt(light.slice(i, i + 2), 16) * 0.2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * stride + x * 4;
      const shine = rays[i + 2] / 255;
      const transmission = rays[i + 3] / 255;
      if (transmission === 1 && shine === 0) continue;
      // Bilinear sampling keeps fine lines continuous across the folds.
      const u = Math.max(0, Math.min(width - 1, x + (rays[i] - 128) / 8));
      const v = Math.max(0, Math.min(height - 1, y + (rays[i + 1] - 128) / 8));
      const px = Math.min(width - 2, Math.floor(u));
      const py = Math.min(height - 2, Math.floor(v));
      const fx = u - px;
      const fy = v - py;
      for (let c = 0; c < 3; c++) {
        const j = py * stride + px * 4 + c;
        const near = wall[j] * (1 - fx) + wall[j + 4] * fx;
        const far = wall[j + stride] * (1 - fx) + wall[j + stride + 4] * fx;
        const scene = (near * (1 - fy) + far * fy) * transmission;
        tile.data[i + c] = scene * (1 - shine) + tint[c] * shine;
      }
    }
  }
  ctx.putImageData(tile, left, 0);
}
