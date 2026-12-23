// Render the paired frames at a single magnification in both rows.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserRuntime } from "../../skin-palette/capture.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../../output/glm-head/profile");
const angles = [-90, -45, 45, 90];
const cells = [
  "<header>GLM</header>",
  ...angles.map((a) => `<header>${a < 0 ? "向左" : "向右"} <b>${Math.abs(a)}°</b></header>`),
];
for (const pass of ["before", "after"]) {
  cells.push(`<aside>${pass === "before" ? "原版" : "新版"}</aside>`);
  for (const a of angles) {
    const src = join(out, pass, `${String(30 + a / 3).padStart(3, "0")}.png`);
    const data = (await readFile(src)).toString("base64");
    cells.push(`<div><img alt="" src="data:image/png;base64,${data}"></div>`);
  }
}

const runtime = await resolveBrowserRuntime();
const browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1860, height: 784 }, locale: "zh-CN", offline: true });
  await page.setContent(`<!doctype html><html lang="zh"><meta charset="utf-8"><style>
    body{margin:0;display:grid;grid-template-columns:96px repeat(4,1fr);grid-template-rows:62px repeat(2,360px);
      gap:1px;background:#cabfd3;color:#423451;font:600 23px "Microsoft YaHei UI",sans-serif}
    header,aside,div{display:grid;place-content:center;overflow:hidden}
    header{display:flex;align-items:baseline;gap:13px;line-height:62px;background:#f8f6fa;letter-spacing:1px}
    header:first-child{font:600 22px/62px Georgia,serif;letter-spacing:2px}
    b{font:500 27px Georgia,serif;color:#705684}
    aside{background:#f8f6fa}aside:last-of-type{color:#faf8fc;background:#49395b}
    img{height:360px}
    </style><body>${cells.join("")}</body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((im) => im.decode())));
  await page.screenshot({ path: join(out, "GLM-Sides.png") });
} finally {
  await browser.close();
}
