// Embed paired, individually seekable renders. Run after both camera passes.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "output/glm-head/profile");
const file = join(dir, "GLM-Profile.html");
const stops = [-90, -60, -45, 0, 45, 60, 90];
const labels = ["左侧 90°", "左转 60°", "左斜 45°", "正面", "右斜 45°", "右转 60°", "右侧 90°"];

function encode(pass, quality) {
  const stream = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-threads",
      "3",
      "-start_number",
      "0",
      "-start_number_range",
      "1",
      "-i",
      join(dir, pass, "%03d.png"),
      "-frames:v",
      "61",
      "-an",
      "-vcodec",
      "libwebp",
      "-quality",
      String(quality),
      "-compression_level",
      "4",
      "-threads",
      "3",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { maxBuffer: 48_000_000, windowsHide: true },
  );
  // RIFF's declared size excludes the first eight bytes. Encoded frames
  // can contain the magic bytes, so never split by searching for "RIFF".
  const frames = [];
  let start = 0;
  while (start < stream.length) {
    const end = start + 8 + stream.readUInt32LE(start + 4);
    if (
      end > stream.length ||
      stream.toString("ascii", start, start + 4) !== "RIFF" ||
      stream.toString("ascii", start + 8, start + 12) !== "WEBP"
    )
      throw Error(`Invalid WebP in ${pass}`);
    frames.push(stream.toString("base64", start, end));
    start = end;
  }
  if (frames.length !== 61) throw Error(`Expected 61 frames in ${pass}, found ${frames.length}`);
  return frames;
}

function init(frames) {
  const el = (id) => document.getElementById(id);
  const range = el("angle");
  const stage = el("stage");
  const contexts = [el("before"), el("after")].map((canvas) => canvas.getContext("2d", { alpha: false }));
  const stops = [...el("stops").children];
  const presets = [...el("modes").children];
  const play = el("play");
  const cache = new Map();
  const url = (pass, index) => `data:image/webp;base64,${frames[pass][index]}`;
  let degrees = 60;
  let revision = 0;
  let direction = -1;
  let interval;
  let drag;
  let detail = false;
  const index = (angle) => (angle + 90) / 3;
  const cap = (n) => Math.max(-90, Math.min(90, Math.round(n / 3) * 3));
  const clampIndex = (n) => Math.max(0, Math.min(60, n));
  function decode(id) {
    if (!cache.has(id)) {
      cache.set(
        id,
        Promise.all(
          [0, 1].map(async (pass) => {
            const image = new Image();
            image.src = url(pass, id);
            await image.decode();
            return image;
          }),
        ),
      );
    }
    return cache.get(id);
  }
  // Keep the nearby frames warm without pinning 122 full-size bitmaps.
  // Commit the pair only once both files are decoded and still current.
  async function draw() {
    const current = ++revision;
    const id = index(degrees);
    const request = decode(id);
    for (const key of cache.keys()) if (Math.abs(id - key) > 4) cache.delete(key);
    const images = await request;
    if (current !== revision) return;
    for (const [pass, image] of images.entries()) {
      const ctx = contexts[pass];
      const scale = detail ? 1.65 : 1;
      const width = 1086 / scale;
      const height = 720 / scale;
      const x = detail ? 543 - width / 2 + 100 * Math.sin((degrees * Math.PI) / 180) : 0;
      const y = detail ? 455 - height / 2 : 0;
      ctx.drawImage(image, x, y, width, height, 0, 0, 1086, 720);
    }
    stage.dataset.angle = String(degrees);
    for (const step of [-1, 1, 2 * direction]) decode(clampIndex(id + step));
  }
  function show(n) {
    const next = cap(n);
    if (next !== degrees) direction = Math.sign(next - degrees);
    degrees = next;
    const label = degrees === 0 ? "正面" : `${degrees < 0 ? "向左" : "向右"} ${Math.abs(degrees)}°`;
    range.value = degrees;
    range.setAttribute("aria-valuetext", label);
    el("degree").textContent = `${degrees < 0 ? "−" : degrees > 0 ? "+" : ""}${Math.abs(degrees)}°`;
    for (const button of stops) button.setAttribute("aria-pressed", Number(button.value) === degrees);
    el("back").disabled = degrees === -90;
    el("next").disabled = degrees === 90;
    draw();
  }
  function autoplay(on) {
    clearInterval(interval);
    interval = undefined;
    if (on)
      interval = setInterval(() => {
        if (Math.abs(degrees) === 90) direction = -Math.sign(degrees);
        show(degrees + 3 * direction);
      }, 80);
    play.setAttribute("aria-label", on ? "暂停" : "自动转动");
    play.title = on ? "暂停（空格）" : "自动转动（空格）";
    play.classList.toggle("running", on);
  }
  function manual(angle) {
    if (interval) autoplay(false);
    show(angle);
  }
  function mode(button) {
    for (const preset of presets) preset.setAttribute("aria-pressed", preset === button);
    stage.dataset.mode = button.value;
  }
  function zoom() {
    detail = !detail;
    el("zoom").setAttribute("aria-pressed", detail);
    draw();
  }
  for (const button of stops) {
    button.querySelector("img").src = url(1, index(Number(button.value)));
    button.onclick = () => manual(Number(button.value));
  }
  for (const button of presets) button.onclick = () => mode(button);
  range.onpointerdown = () => autoplay(false);
  range.oninput = () => manual(range.valueAsNumber);
  el("zoom").onclick = zoom;
  stage.ondblclick = zoom;
  play.onclick = () => autoplay(!interval);
  el("back").onclick = () => manual(degrees - 3);
  el("next").onclick = () => manual(degrees + 3);
  stage.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    autoplay(false);
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, start: e.clientX, origin: degrees };
  };
  stage.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    const width = el("after").getBoundingClientRect().width;
    const angle = cap(drag.origin + (180 * (e.clientX - drag.start)) / width);
    if (degrees !== angle) show(angle);
  };
  stage.onlostpointercapture = () => {
    drag = undefined;
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) autoplay(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
    switch (e.key) {
      case "ArrowLeft":
        manual(degrees - (e.shiftKey ? 15 : 3));
        break;
      case "ArrowRight":
        manual(degrees + (e.shiftKey ? 15 : 3));
        break;
      case "Home":
        manual(-90);
        break;
      case "End":
        manual(90);
        break;
      case "0":
        manual(0);
        break;
      case " ":
        if (!e.repeat) autoplay(!interval);
        break;
      case "Escape":
        autoplay(false);
        if (detail) zoom();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
  function openAngle() {
    const n = Number(location.hash.slice(1));
    manual(location.hash && Number.isFinite(n) ? n : 60);
  }
  window.onhashchange = openAngle;
  openAngle();
}
const shell = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM 侧脸对照</title>
<style>
:root{color-scheme:dark;--ink:#f6f4fc;--muted:#b9b4c7;--accent:#bacaff;--paper:#ece8f1}
*{box-sizing:border-box}
body{background:#17151e;color:var(--ink);font:15px/1.45 "Segoe UI","Microsoft YaHei UI",sans-serif;
height:100dvh;margin:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;
padding:clamp(15px,2.5vh,30px) clamp(18px,3vw,72px);gap:clamp(12px,2vh,24px);
font-variant-numeric:tabular-nums;user-select:none}
button,input{appearance:none;border:0;cursor:pointer;margin:0;padding:0;color:inherit;background:none;font:inherit}
button{color:var(--muted);min-height:36px;border-radius:6px;display:flex;align-items:center;justify-content:center;gap:9px;white-space:nowrap}
button:not(:disabled):hover{color:white;background:#ffffff13}
button[aria-pressed=true]{color:var(--ink);background:#423e53}
button:disabled{opacity:.35;cursor:default}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
header,#tools{display:grid;align-items:center;grid-template-columns:1fr auto 1fr;gap:20px}
h1{display:flex;align-items:center;gap:14px;font-size:19px;font-weight:600;letter-spacing:.05em;margin:0}
h1 svg{width:36px;height:36px;transform:rotate(-17deg)}
#modes,#stops,#transport{display:flex;align-items:center}
#modes{background:#262331;gap:3px;padding:3px;border-radius:8px}
#modes button{padding:0 17px}
#zoom{justify-self:end;padding:0 13px}
main{min-height:0;display:grid;place-items:center;container-type:size}
#stage{width:min(100cqw,301.66cqh);display:flex;border-radius:8px;overflow:hidden;
touch-action:none;cursor:grab;background:var(--paper)}
#stage:active{cursor:grabbing}
figure{flex:1;min-width:0;margin:0;position:relative}
figure+figure::before{content:"";position:absolute;inset:0 auto 0 0;width:1px;background:#43395930}
figure canvas{display:block;width:100%;height:auto}
figcaption{position:absolute;left:18px;top:15px;font-size:14px;font-weight:500;
background:#efebf6eb;color:#514766;padding:4px 11px;border-radius:5px;border:1px solid #57497140;pointer-events:none}
#stage[data-mode=single]{width:min(100cqw,150.83cqh)}
#stage[data-mode=single] figure:first-child,#stage[data-mode=single] figcaption,#stage[data-mode=single] figure::before{display:none}
footer{display:grid;gap:clamp(10px,1.9vh,21px)}
#scrub{display:flex;align-items:center;gap:16px;color:var(--muted);font-size:14px}
#track{flex:1;position:relative;height:30px;display:grid;align-items:center}
#track::before,#track::after{content:"";position:absolute;inset:10px -1px;
background:repeating-linear-gradient(to right,#777188 0 1px,transparent 1px calc(100% / 60));pointer-events:none}
#track::after{inset-block:6px;background:repeating-linear-gradient(to right,#a8a3b9 0 1px,transparent 1px calc(100% / 12))}
input{width:calc(100% + 14px);margin:0 -7px;height:30px;cursor:ew-resize;z-index:1;outline-offset:0;touch-action:none}
input::-webkit-slider-thumb{appearance:none;width:14px;height:14px;transform:rotate(45deg);
border-radius:2px;background:var(--accent);box-shadow:0 0 0 3px #17151e}
input::-moz-range-thumb{width:14px;height:14px;transform:rotate(45deg);border:none;
border-radius:2px;background:var(--accent);box-shadow:0 0 0 3px #17151e}
input::-moz-range-track{background:none}
#degree{font-size:30px;letter-spacing:.015em;font-weight:500}
#stops{gap:clamp(6px,.72vw,14px)}
#stops button{width:clamp(75px,7vw,114px);font-size:13px;padding-bottom:5px;flex-direction:column;overflow:hidden;gap:5px}
#stops img{width:100%;display:block;aspect-ratio:1086/720;background:var(--paper);pointer-events:none}
#stops button[aria-pressed=true]{outline:2px solid var(--accent);background:#36354c}
#transport{justify-content:flex-end;gap:clamp(6px,1vw,18px)}
#transport button{width:40px;height:40px;color:white}
#transport #play{background:#e5e3ff;color:#211d32;border-radius:50%;width:46px;height:46px}
#transport #play:hover{background:white}
#play svg{fill:currentColor;stroke-width:1}
#play.running .triangle,#play:not(.running) .bars{display:none}
@media(max-height:810px){body{padding-block:14px;gap:10px}footer{gap:8px}#stops button{width:clamp(75px,6vw,88px)}}
@media(max-width:990px){#tools{gap:10px}#stops button{width:7.6vw;font-size:12px}#transport{gap:3px}#transport button{width:32px}
h1{font-size:17px}figcaption{top:8px;left:8px;font-size:13px}#degree{font-size:25px}}
</style>
</head>
<body>
<header>
<h1><svg viewBox="0 0 40 40" aria-hidden="true">
  <rect x="2" y="2" width="36" height="36" rx="2.5" fill="#282333" stroke="#c5bbd9"/>
  <rect x="6" y="6" width="28" height="28" rx="1" stroke="#d5c9db" stroke-width="1.2"/>
  <path d="M13 12H27L15 28H28" stroke-width="4" stroke="#fffaff" stroke-linecap="butt" stroke-linejoin="bevel"/>
</svg>GLM 侧脸对照</h1>
<div id="modes" role="group" aria-label="对照方式">
<button value="pair" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="8" height="16" rx="1.5"/><rect x="14" y="4" width="8" height="16" rx="1.5"/></svg>并排对照</button>
<button value="single" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="1.5"/></svg>只看新版</button>
</div>
<button id="zoom" aria-pressed="false" title="双击画面切换五官特写"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15L21 21M10 7V13M7 10H13"/></svg>五官特写</button>
</header>
<main>
<div id="stage" data-mode="pair" title="左右拖动转头，双击切换五官特写">
<figure><canvas id="before" width="1086" height="720" role="img" aria-label="GLM 原版"></canvas><figcaption>修整前</figcaption></figure>
<figure><canvas id="after" width="1086" height="720" role="img" aria-label="GLM 新版"></canvas><figcaption>修整后</figcaption></figure>
</div>
</main>
<footer>
<div id="scrub">
<span>−90°</span>
<div id="track"><input id="angle" type="range" min="-90" max="90" value="60" step="3" aria-label="转头角度" title="方向键每次 3°，Shift 加方向键每次 15°"></div>
<span>+90°</span>
</div>
<div id="tools">
<div id="degree">+60°</div>
<div id="stops" role="group" aria-label="常用角度">${stops.map((angle, i) => `<button value="${angle}" aria-pressed="${angle === 60}"><img alt="" draggable="false">${labels[i]}</button>`).join("")}</div>
<div id="transport">
<button id="back" aria-label="向左转 3 度" title="向左转 3°（←）"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5V19 M19 4 8 12 19 20Z"/></svg></button>
<button id="play" aria-label="自动转动" title="自动转动（空格）"><svg viewBox="0 0 24 24" aria-hidden="true">
<path class="triangle" d="M7 4 20 12 7 20Z"/><path class="bars" d="M6 5H10V19H6Z M14 5H18V19H14Z"/></svg></button>
<button id="next" aria-label="向右转 3 度" title="向右转 3°（→）"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5V19 M5 4 16 12 5 20Z"/></svg></button>
</div>
</div>
</footer>
`;

for (const quality of [98, 94, 88, 80]) {
  const frames = [encode("before", quality), encode("after", quality)];
  const html = `${shell}<script>(${init.toString()})(${JSON.stringify(frames)})</script></body></html>`;
  if (Buffer.byteLength(html) < 30_000_000) {
    await writeFile(file, html);
    console.log(file, Buffer.byteLength(html), "bytes, WebP", quality);
    break;
  }
  if (quality === 80) throw Error("The profile comparison exceeds 30 MB.");
}
