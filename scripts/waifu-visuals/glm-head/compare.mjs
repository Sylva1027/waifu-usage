// Run with no arguments to produce output/glm-head/GLM-Head.html.
// An alternate directory must have its own renders/ subdirectory.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = process.argv[2] ? resolve(process.argv[2]) : join(repo, "output/glm-head");
const art = join(repo, "docs/plans/2026-12-15-waifu-diorama/concepts/glm-chibi-v1.png");
const views = [
  ["portrait", "原画角度"],
  ["front", "正面"],
  ["quarter", "斜侧"],
  ["profile", "侧面"],
  ["rear", "背面"],
  ["clay", "白模"],
];

async function embed(file, h = 720) {
  const data = await readFile(file);
  const scale = data.readUInt32BE(16) / 1086;
  if (
    data.toString("ascii", 1, 4) !== "PNG" ||
    !Number.isInteger(scale) ||
    scale < 1 ||
    data.readUInt32BE(20) !== h * scale
  )
    throw Error(`Expected a 1086 × ${h} PNG or an integer multiple at ${file}`);
  return `data:image/png;base64,${data.toString("base64")}`;
}

function init() {
  const el = (id) => document.getElementById(id);
  const board = el("board");
  const split = el("split");
  const pane = el("left");
  const model = el("model");
  const angles = [...el("angles").children];
  const pressed = (id, target) => {
    for (const button of el(id).children) button.setAttribute("aria-pressed", button === target);
  };
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  let wipe = false;
  let zoom = 1;
  let cx = 0.5;
  let cy = 0.5;
  let angle = 0;
  let drag;
  let preset;

  function redraw() {
    // Pan both images in the identical 1086 x 720 window. The unclipped
    // original extends below that window, so clamp the common coordinates.
    const margin = Math.min(0.5, 0.5 / zoom);
    cx = clamp(cx, margin, 1 - margin);
    cy = clamp(cy, margin, 1 - margin);
    board.style.setProperty("--move", `translate(${50 - 100 * zoom * cx}%, ${50 - 100 * zoom * cy}%) scale(${zoom})`);
    board.classList.toggle("pannable", zoom > 1);
    board.classList.toggle("native", preset?.id === "native");
    el("less").disabled = zoom <= 1;
    el("more").disabled = zoom >= 5;
    pressed("presets", preset);
  }

  function showPreset(button) {
    preset = button;
    const face = button.id === "face";
    cx = face && !angle ? 575 / 1086 : 0.5;
    cy = face ? 505 / 720 : 0.5;
    // The original standing silhouette spans y=14…1433 (alpha > 16).
    zoom = face ? 2.3 : button.id === "native" ? ((128 / 1420) * 1086) / pane.getBoundingClientRect().width : 1;
    redraw();
  }
  function resize() {
    const w = Math.min(board.clientWidth / (wipe ? 1 : 2), (Math.max(1, board.clientHeight - 16) * 1086) / 720);
    board.style.setProperty("--w", `${w}px`);
    if (preset?.id === "native") showPreset(preset);
  }
  function magnify(factor, x = 0.5, y = 0.5) {
    if (zoom < 1) return showPreset(el("fit"));
    const next = clamp(zoom * factor, 1, 5);
    cx += (x - 0.5) * (1 / zoom - 1 / next);
    cy += (y - 0.5) * (1 / zoom - 1 / next);
    zoom = next;
    preset = zoom === 1 ? el("fit") : null;
    redraw();
  }
  function view(i) {
    const selected = angles[i];
    angle = i;
    pressed("angles", selected);
    model.src = selected.firstElementChild.src;
    model.alt = `GLM 头部模型，${selected.textContent}`;
    el("view").textContent = selected.textContent;
    if (preset?.id === "face") showPreset(preset);
  }
  function compare(button) {
    wipe = button.id === "wipe";
    pressed("modes", button);
    board.classList.toggle("wipe", wipe);
    split.hidden = !wipe;
    resize();
  }
  function divider(value) {
    const pct = clamp(Math.round(value), 0, 100);
    board.style.setProperty("--cut", `${pct}%`);
    split.setAttribute("aria-valuenow", pct);
    split.setAttribute("aria-valuetext", `原画占 ${pct}%`);
  }

  for (const button of el("presets").children) button.onclick = () => showPreset(button);
  for (const button of el("modes").children) button.onclick = () => compare(button);
  for (const button of el("colors").children)
    button.onclick = () => {
      pressed("colors", button);
      document.body.style.setProperty("--paper", button.style.backgroundColor);
    };
  angles.forEach((button, i) => {
    button.onclick = () => view(i);
  });
  el("less").onclick = () => magnify(1 / 1.3);
  el("more").onclick = () => magnify(1.3);
  board.ondblclick = () => showPreset(el("fit"));
  board.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || !e.deltaY) return;
      const tile = e.target.closest(".pane");
      if (!tile) return;
      e.preventDefault();
      const { x, y, width, height } = tile.getBoundingClientRect();
      magnify(e.deltaY < 0 ? 1.15 : 1 / 1.15, (e.clientX - x) / width, (e.clientY - y) / height);
    },
    { passive: false },
  );
  split.onkeydown = (e) => {
    const v = Number(split.getAttribute("aria-valuenow"));
    const step = e.shiftKey ? 10 : 1;
    const to = { ArrowLeft: v - step, ArrowRight: v + step, Home: 0, End: 100 }[e.key];
    if (to != null) {
      e.preventDefault();
      divider(to);
    }
  };
  function move(e) {
    if (drag?.id !== e.pointerId) return;
    const box = pane.getBoundingClientRect();
    if (drag.cut) return divider(((e.clientX - box.x) * 100) / box.width);
    preset = null;
    cx = drag.cx - (e.clientX - drag.x) / (box.width * zoom);
    cy = drag.cy - (e.clientY - drag.y) / (box.height * zoom);
    redraw();
  }
  board.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    const cut = wipe && (split.contains(e.target) || (zoom <= 1 && e.target.closest(".pane")));
    if (!cut && zoom <= 1) return;
    board.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, cut, cx, cy, x: e.clientX, y: e.clientY };
    move(e);
  };
  board.onpointermove = move;
  board.onlostpointercapture = () => {
    drag = null;
  };
  window.onkeydown = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft")
      view((angle + (e.key === "ArrowRight" ? 1 : -1) + angles.length) % angles.length);
    if (e.key === "Escape") showPreset(el("fit"));
  };
  compare(el("pair"));
  showPreset(el("fit"));
  window.onhashchange = () =>
    view(
      Math.max(
        0,
        angles.findIndex((b) => b.dataset.view === location.hash.slice(1)),
      ),
    );
  window.onhashchange();
  divider(50);
  new ResizeObserver(resize).observe(board);
}

const buttons = await Promise.all(
  views.map(async ([key, label]) => {
    const image = await embed(join(dir, "renders", `${key}.png`));
    return `<button type="button" data-view="${key}"><img src="${image}" alt="">${label}</button>`;
  }),
);

const file = join(dir, "GLM-Head.html");
await writeFile(
  file,
  `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>GLM 头部对照 · Blender 三渲二</title>
<style>
:root{color-scheme:dark;--ink:#f6f4fc;--muted:#b3afc2;--accent:#b4c6ff;--paper:#e6e3eb}
*{box-sizing:border-box}
body{margin:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:14px;
height:100dvh;min-height:530px;padding:clamp(16px,3vh,36px) clamp(16px,3vw,70px);
color:var(--ink);background:#17151e;font:14px/1.4 "Segoe UI","Microsoft YaHei",sans-serif}
button{appearance:none;background:none;color:var(--muted);font:inherit;border:0;cursor:pointer;border-radius:5px;padding:8px 15px;white-space:nowrap}
button:hover:not(:disabled){color:var(--ink);background:#ffffff0f}
button:disabled{cursor:default;opacity:.36}
button:focus-visible,[role=slider]:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
[aria-pressed=true]{color:var(--ink)}
header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:16px}
h1{margin:0;display:flex;align-items:center;gap:13px;font:600 19px/1.5 "Microsoft YaHei",sans-serif;letter-spacing:.05em}
h1 svg{width:36px;height:36px}
#modes,#colors,#zoom,#presets,#angles,#tools,#captions{display:flex;align-items:center}
#modes{padding:3px;background:#262331;border-radius:7px}
#modes button{display:flex;align-items:center;justify-content:center;gap:8px;padding:7px 17px;min-width:105px}
#modes [aria-pressed=true]{background:#423e53;color:#fff}
#modes svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.45}
#colors{justify-content:flex-end;gap:16px;padding-right:6px}
#colors button{width:19px;height:19px;padding:0;border-radius:50%;box-shadow:0 0 0 1px #ffffff40 inset}
#colors [aria-pressed=true]{outline:2px solid var(--accent);outline-offset:3px}
#colors button:focus-visible{outline:2px dashed white;outline-offset:5px}
section{align-self:center;height:100%;display:grid;grid-template-rows:1fr auto;gap:12px}
section:has(#board:not(.wipe)){max-height:calc(31.16vw + 48px)}
#board{display:grid;place-items:end center;background:var(--paper);position:relative;isolation:isolate;
border-radius:8px;min-height:0;touch-action:none;user-select:none;overflow:hidden}
#surface{position:relative;display:flex;width:calc(2 * var(--w));aspect-ratio:2172/720}
.pane{position:relative;flex:1;overflow:hidden}
.paper{position:absolute;inset:0;transform:var(--move);transform-origin:top left}
.native:not(.wipe) #left .paper{translate:max(0px,50% - 88px) 0}
.native:not(.wipe) #right .paper{translate:min(0px,88px - 50%) 0}
img{display:block;width:100%;pointer-events:none}
#board:not(.wipe) #surface::after{content:"";position:absolute;inset:0 50% 0 auto;width:1px;background:#84809145;pointer-events:none}
.wipe #surface{width:var(--w);aspect-ratio:1086/720;cursor:ew-resize}
.wipe #right{position:absolute;inset:0;background:var(--paper);clip-path:inset(0 0 0 var(--cut))}
#board.pannable{background:transparent}
.pannable #surface{background:var(--paper);border-radius:8px;overflow:hidden}
.pannable .pane{cursor:grab}
.pannable:active .pane{cursor:grabbing}
#split{position:absolute;inset:0 auto 0 var(--cut);width:32px;transform:translateX(-50%);cursor:ew-resize}
#split::before{content:"";position:absolute;inset:0 auto;width:2px;background:#fff;left:calc(50% - 1px);box-shadow:0 0 4px #19112e80}
#split svg{position:absolute;top:18%;transform:translateY(-50%);width:32px;filter:drop-shadow(0 2px 5px #16112260)}
#captions{justify-content:space-around;font-size:14px;line-height:20px}
#captions>div{flex:1;display:flex;align-items:center;justify-content:center;gap:10px}
#captions span{color:var(--muted);font-size:13px}
#tools{justify-content:space-between;gap:18px;border-top:1px solid #393545;padding-top:14px}
#angles{gap:8px}
#angles button{width:clamp(82px,7.2vw,118px);font-size:13px;padding:0 0 5px;border-radius:6px;overflow:hidden}
#angles img{background:var(--paper);aspect-ratio:1086/720;margin-bottom:6px}
#angles [aria-pressed=true]{outline:2px solid var(--accent);background:#343549;color:white}
#zoom{gap:4px}
#zoom button{padding:8px 13px}
#zoom [aria-pressed=true]{color:var(--accent);background:#313143}
#zoom>button{font-size:21px;line-height:20px;min-width:40px;padding:8px}
@media (max-height:820px){body{gap:10px}#tools{padding-top:10px}#angles button{width:80px}}
@media (max-width:1060px){#angles button{width:72px} #zoom button{padding-inline:8px}#tools{gap:8px}}
@media (max-width:800px){body{height:auto;min-height:100dvh;grid-template-rows:auto minmax(255px,1fr) auto}
section:has(#board:not(.wipe)){max-height:calc(31.16vw + 70px)}
header{grid-template-columns:1fr auto}#modes{grid-row:2;grid-column:1/-1;justify-self:center}
#tools{flex-direction:column;gap:16px}#angles{justify-content:center;flex-wrap:wrap}
#captions>div{gap:4px;flex-direction:column}h1{font-size:16px}}
</style></head>
<body>
<header>
<h1><svg viewBox="0 0 40 40" aria-hidden="true">
<path d="M20 1 39 20 20 39 1 20Z" stroke="#c7cded" stroke-width="1.5" fill="#332e40"/>
<path d="M20 5 35 20 20 35 5 20Z" fill="none" stroke="#928ba5"/>
<path d="M15 14H26V16L17 25H26" stroke="#f9f8ff" fill="none" stroke-width="3.2" stroke-linejoin="round"/></svg>GLM 头部对照</h1>
<div id="modes" role="group" aria-label="对照方式">
<button id="pair" type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.6" y="3.7" width="6.1" height="12.6" rx="1.3"/><rect x="12.3" y="3.7" width="6.1" height="12.6" rx="1.3"/></svg>并排</button>
<button id="wipe" type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="4" width="17" height="12" rx="2"/><path d="M10 1V19M6 8 4 10l2 2M14 8l2 2-2 2"/></svg>滑动对照</button>
</div>
<div id="colors" role="group" aria-label="背景颜色">
<button type="button" aria-label="浅色背景" aria-pressed="true" title="浅色" style="background-color:#e6e3eb"></button>
<button type="button" aria-label="中灰背景" aria-pressed="false" title="中灰" style="background-color:#928fa0"></button>
<button type="button" aria-label="深色背景" aria-pressed="false" title="深色" style="background-color:#302e41"></button>
</div>
</header>
<section>
<main id="board" title="滚轮缩放，放大后可拖动。双击还原。">
<div id="surface">
<div class="pane" id="left"><div class="paper"><img alt="GLM 抱书的 Q 版原画" src="${await embed(art, 1448)}"></div></div>
<div class="pane" id="right"><div class="paper"><img id="model" alt=""></div></div>
<div id="split" hidden role="slider" tabindex="0" aria-label="对照分界线" aria-valuemin="0" aria-valuemax="100">
<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" stroke="white" fill="#211d2e"/>
<path d="m12 12-4 4 4 4m8-8 4 4-4 4" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"/></svg></div>
</div>
</main>
<div id="captions"><div>Q 版原画<span>保留衣领与身体</span></div><div>Blender 头部模型<span id="view"></span></div></div>
</section>
<footer id="tools">
<div id="angles" role="group" aria-label="模型角度">${buttons.join("")}</div>
<div id="zoom" role="group" aria-label="同步缩放">
<button type="button" id="less" aria-label="缩小">−</button>
<div id="presets"><button id="fit" type="button">整体</button><button id="face" type="button">五官</button>
<button id="native" type="button" title="按全身站高 128 CSS 像素显示">首页实寸</button></div>
<button type="button" id="more" aria-label="放大">+</button>
</div>
</footer>
<script>(${init.toString()})()</script>
</body></html>`,
);
console.log(file);
