// Static sheets use the exact same transparent images as the offline viewer.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserRuntime } from "../../skin-palette/capture.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const out = join(root, "output/glm-head");
const drawing = join(root, "docs/plans/2026-12-15-waifu-diorama/concepts/glm-chibi-v1.png");
const runtime = await resolveBrowserRuntime();
const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });

async function sheet(name, panels, cols, width, height) {
  const pair = panels.length === 2;
  const head = pair ? 74 : 58;
  const page = await browser.newPage({
    viewport: { width: width * cols + cols - 1, height: (height + head + 1) * (panels.length / cols) - 1 },
    offline: true,
    locale: "zh-CN",
  });
  const tiles = await Promise.all(
    panels.map(async ([file, label], index) => {
      const path = file === "art" ? drawing : join(out, "renders", `${file}.png`);
      const image = (await readFile(path)).toString("base64");
      return `<article><header><b>0${index + 1}</b><span>${label}</span></header>
    <div><img alt="" src="data:image/png;base64,${image}"></div></article>`;
    }),
  );
  await page.setContent(`<!doctype html><html lang="zh"><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;display:grid;grid-template-columns:repeat(${cols},1fr);gap:1px;background:#c5bfce;
      color:#352d41;font:600 ${pair ? 25 : 20}px "Microsoft YaHei UI",sans-serif}
    article{background:linear-gradient(160deg,#f3f1f6,#e6e2ed)}
    header{height:${head}px;display:flex;align-items:center;gap:18px;padding:0 34px;letter-spacing:1px}
    b{font:500 .85em Georgia,serif;letter-spacing:1px;color:#77678d}
    span{border-left:1px solid #c9bfd5;line-height:1.1;padding-left:18px}
    div{height:${height}px;position:relative;overflow:hidden}
    img{position:absolute;left:0;top:0;width:${(height * 1086) / 720}px}
    </style><body>${tiles.join("")}</body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((im) => im.decode())));
  await page.screenshot({ path: join(out, `${name}.png`) });
  await page.close();
}

try {
  await sheet(
    "GLM-Comparison",
    [
      ["art", "GLM  ·  Q 版原画"],
      ["portrait", "Blender  ·  三渲二"],
    ],
    2,
    922,
    720,
  );
  await sheet(
    "GLM-Views",
    [
      ["portrait", "原画角度"],
      ["front", "正面"],
      ["quarter", "斜侧"],
      ["profile", "侧面"],
      ["rear", "背面"],
      ["clay", "白模"],
    ],
    3,
    724,
    480,
  );
} finally {
  await browser.close();
}
