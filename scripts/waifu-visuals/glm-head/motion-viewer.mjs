// Standalone inspection reel. An alternate directory may be supplied for a draft MP4.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = process.argv[2] ? resolve(process.argv[2]) : join(repo, "output/glm-head");
const file = join(dir, "GLM-Motion.html");
const movie = await readFile(join(dir, "GLM-Motion.mp4"), "base64");
const drawing = await readFile(join(repo, "docs/plans/2026-12-15-waifu-diorama/concepts/glm-chibi-v1.png"), "base64");

function init() {
  const el = (id) => document.getElementById(id);
  const clip = el("clip");
  const stage = el("stage");
  const transport = el("transport");
  const toggle = el("toggle");
  const seek = el("seek");
  const fps = 30;
  let count = 1;
  let index = 0;
  let started = false;
  const preview = el("preview").getContext("2d");
  const reductions = [];

  function paintNative() {
    if (stage.dataset.view !== "native" || clip.readyState < 2) return;
    // A single bilinear sample skips eyelashes at the 12:1 reduction.
    // Preserve an extra sample on each axis for the composited CSS pixel grid.
    const w = Math.round(((1086 * 128) / 1420) * devicePixelRatio * 2);
    if (!reductions.length || preview.canvas.width !== w) {
      preview.canvas.width = w;
      preview.canvas.height = Math.round((w * clip.videoHeight) / clip.videoWidth);
      reductions.length = 0;
      for (let width = clip.videoWidth / 2; width > w; width /= 2) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(width);
        canvas.height = Math.round((width * clip.videoHeight) / clip.videoWidth);
        reductions.push(canvas.getContext("2d"));
      }
      reductions.push(preview);
    }
    let source = clip;
    for (const context of reductions) {
      context.drawImage(source, 0, 0, context.canvas.width, context.canvas.height);
      source = context.canvas;
    }
  }

  function label(frame) {
    index = Math.min(count - 1, Math.max(0, frame));
    seek.value = index;
    seek.setAttribute("aria-valuetext", `第 ${index + 1} 帧`);
    el("track").style.setProperty("--position", `${(100 * index) / Math.max(1, count - 1)}%`);
    el("number").textContent = String(index + 1).padStart(3, "0");
    el("clock").textContent = (index / fps).toFixed(2);
  }

  function step(frame) {
    clip.pause();
    if (clip.loop) frame = (frame + count) % count;
    label(frame);
    // Seek into the exposure, clear of adjacent sample boundaries.
    clip.currentTime = (index + 0.5) / fps;
  }

  function play() {
    if (!clip.paused) {
      step(Math.min(count - 1, Math.floor(clip.currentTime * fps)));
      return;
    }
    if (clip.ended) clip.currentTime = 0;
    clip.play().catch((error) => {
      if (error.name !== "AbortError") state();
    });
  }

  function state() {
    const paused = clip.paused;
    toggle.setAttribute("aria-label", paused ? "播放" : "暂停");
    toggle.title = paused ? "播放（空格）" : "暂停（空格）";
    toggle.classList.toggle("playing", !paused);
  }

  function update(_, info) {
    if (!clip.paused && !clip.seeking) label(Math.round(info.mediaTime * fps));
    paintNative();
    clip.requestVideoFrameCallback(update);
  }

  function setup() {
    if (started) return;
    started = true;
    count = Math.round(clip.duration * fps);
    seek.max = count - 1;
    el("length").textContent = count;
    el("total").textContent = clip.duration.toFixed(2);
    el("track").style.setProperty("--second", `${(100 * fps) / (count - 1)}%`);
    // The opening corner is empty paper. Sample the player's decoded shade
    // so the stage extends to the sides of the picture on wide displays.
    const sample = document.createElement("canvas").getContext("2d");
    sample.drawImage(clip, 0, 0, 1, 1, 0, 0, 1, 1);
    const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
    document.body.style.setProperty("--paper", `rgb(${r} ${g} ${b})`);
    transport.disabled = false;
    label(0);
    paintNative();
    if (clip.requestVideoFrameCallback) clip.requestVideoFrameCallback(update);
    else
      clip.addEventListener("timeupdate", () => {
        if (!clip.paused) label(Math.floor(clip.currentTime * fps));
        paintNative();
      });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) play();
  }

  function choose(group, callback) {
    for (const button of el(group).children) {
      button.addEventListener("click", () => {
        for (const item of el(group).children) item.setAttribute("aria-pressed", item === button);
        callback(button.value);
      });
    }
  }

  choose("views", (view) => {
    stage.dataset.view = view;
    el("reference").hidden = view !== "native";
    el("caption").hidden = view !== "native";
    paintNative();
  });
  choose("rates", (speed) => {
    clip.playbackRate = Number(speed);
  });
  el("loop").onclick = () => {
    clip.loop = !clip.loop;
    el("loop").setAttribute("aria-pressed", clip.loop);
  };
  toggle.onclick = play;
  el("back").onclick = () => step(index - 1);
  el("next").onclick = () => step(index + 1);
  clip.onclick = play;
  seek.addEventListener("pointerdown", () => clip.pause());
  seek.addEventListener("input", () => step(seek.valueAsNumber));
  clip.addEventListener("play", state);
  clip.addEventListener("pause", state);
  clip.addEventListener("seeked", paintNative);
  window.addEventListener("resize", paintNative);
  clip.addEventListener("ended", () => label(count - 1));
  document.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || transport.disabled) return;
    switch (e.key) {
      case "ArrowLeft":
        step(index - 1);
        break;
      case "ArrowRight":
        step(index + 1);
        break;
      case "Home":
        step(0);
        break;
      case "End":
        step(count - 1);
        break;
      case " ":
        if (!e.repeat) play();
        break;
      default:
        return;
    }
    e.preventDefault();
  });
  if (clip.readyState >= 2) setup();
  else clip.addEventListener("loadeddata", setup, { once: true });
}

await writeFile(
  file,
  `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GLM 头部试演</title>
<style>
*{box-sizing:border-box}
body{--ink:#282236;--accent:#c1cfff;--paper:#ece8f1;--bar:#201b2c;--muted:#b8b2c8;--inset:clamp(20px,3.4vw,78px);
  color:var(--ink);font:15px/1.4 "Segoe UI","Microsoft YaHei UI",sans-serif;
  font-variant-numeric:tabular-nums;margin:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100dvh;
  background:var(--paper);user-select:none}
button,input{font:inherit;color:inherit;cursor:pointer;appearance:none;border:0;background:none;padding:0;margin:0}
button{border-radius:6px;min-height:36px;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
button:hover{color:white;background:#ffffff14}
button[aria-pressed=true]{color:var(--accent);background:#38354c}
svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round}
header{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:clamp(12px,2.5vh,24px) var(--inset) 13px}
h1{display:flex;align-items:center;gap:15px;margin:0;font-size:19px;font-weight:600;letter-spacing:.04em}
h1 svg{width:36px;height:36px;transform:rotate(-17deg)}
#views,#rates,#options,#playbar,#time{display:flex;align-items:center}
#views{--accent:#493b7b;gap:3px}
#views button{padding:0 18px;color:#584d68}
#views button:hover{background:#33264b11}
#views button[aria-pressed=true]{background:var(--ink);color:#fff}
#stage{position:relative;min-height:0;overflow:hidden;container-type:size}
video{display:block;cursor:pointer;position:absolute;left:50%;bottom:0;width:min(100cqw,150cqh);transform:translateX(-50%);aspect-ratio:3/2}
#stage[data-view=face] video{bottom:auto;top:50%;width:min(224cqw,336cqh);transform:translate(-55%,-70%)}
#stage[data-view=native]{display:flex;align-items:center;justify-content:center;gap:66px}
#stage[data-view=native] video,#reference{width:calc(1086px * 128 / 1420);position:static;transform:none}
#stage[data-view=native] video{opacity:0}
#stage:not([data-view=native]) canvas{display:none}
#preview{position:absolute;inset:-2px auto auto -5px;width:100%;height:50%;pointer-events:none}
#reference,.show{position:relative;height:calc(1448px * 128 / 1420)}
#reference img{display:block;width:100%}
#caption,#reference span{position:absolute;top:calc(100% + 14px);width:100%;text-align:center;font-size:14px;color:#605572}
#stage:not([data-view=native]) .show{position:static;height:auto}
footer{color:var(--muted);background:var(--bar);padding:10px var(--inset) clamp(14px,2.4vh,25px)}
fieldset{border:none;padding:0;margin:0;min-inline-size:0}
#track{--position:0%;--second:12.55%;position:relative;height:32px;display:grid;align-items:center;margin-bottom:6px}
#track::before{content:"";position:absolute;inset:calc(50% - 2px) 0 auto;height:4px;border-radius:2px;
 background:linear-gradient(to right,var(--accent) var(--position),#565066 var(--position))}
#track::after{content:"";position:absolute;inset:calc(50% - 5px) 0 auto;height:10px;pointer-events:none;
 background:repeating-linear-gradient(to right,#bfb8d577 0 1px,transparent 1px var(--second))}
input{position:relative;z-index:1;display:block;width:calc(100% + 12px);margin:0 -6px;height:32px;touch-action:none;cursor:ew-resize}
input::-webkit-slider-thumb{appearance:none;width:12px;height:12px;transform:rotate(45deg);background:white;box-shadow:0 0 0 2px var(--bar);border-radius:2px}
input::-moz-range-thumb{width:12px;height:12px;transform:rotate(45deg);background:white;box-shadow:0 0 0 2px var(--bar);border:none;border-radius:2px}
input::-moz-range-track{background:none}
#strip{display:grid;align-items:center;grid-template-columns:1fr auto 1fr;gap:20px}
#time{gap:22px;font-size:15px}
#time strong{color:white;font-size:18px;font-weight:600}
#frames{padding-left:22px;border-left:1px solid #4e485e}
#number{color:#e1dbea}
#playbar{gap:18px}
#playbar button{width:40px;height:40px;color:#eae7fb}
#playbar #toggle{width:48px;height:48px;border-radius:50%;color:#211d32;background:#e3e4ff}
#playbar #toggle:hover{background:white}
#toggle svg{width:24px;height:24px;fill:currentColor;stroke-width:1.2}
#toggle.playing .play,#toggle:not(.playing) .pause{display:none}
#options{gap:22px;justify-content:flex-end}
#loop{gap:7px;padding:0 12px}
#rates{gap:4px}
#rates button{width:58px;font-size:16px;font-weight:500}
@media(max-height:760px){footer{padding-block:5px 11px}#track{margin:0}#playbar #toggle{width:42px;height:42px}header{padding-top:11px}}
@media(max-width:870px){#time{gap:8px;flex-direction:column;align-items:start;font-size:14px}#frames{padding:0;border:0}#options,#playbar{gap:6px}#rates button{width:47px}}
@media(max-width:650px){h1{font-size:15px;gap:7px}h1 svg{width:25px;height:25px}#views button{padding:0 9px;font-size:13px}
#strip{grid-template-columns:1fr 1fr;gap:8px}#playbar{grid-column:1/-1;grid-row:1;justify-content:center}header{flex-wrap:wrap}
#time{gap:0}#time strong{font-size:15px}#loop{padding:0 7px}#loop span{display:none}}
</style>
</head>
<body>
<header>
  <h1><svg viewBox="0 0 40 40" aria-hidden="true">
    <rect x="2" y="2" width="36" height="36" rx="2.5" fill="#231d30" stroke="#231d30"/>
    <rect x="6" y="6" width="28" height="28" rx="1" stroke="#d5c9db" stroke-width="1.2"/>
    <path d="M13 12H27L15 28H28" stroke-width="4" stroke="#fffaff" stroke-linecap="butt" stroke-linejoin="bevel"/>
  </svg>GLM 头部试演</h1>
  <div id="views" role="group" aria-label="视图">
    <button value="fit" aria-pressed="true">整体</button>
    <button value="face" aria-pressed="false">五官</button>
    <button value="native" aria-pressed="false" title="按全身站高 128 CSS 像素与原画并排">首页实寸</button>
  </div>
</header>
<main id="stage" data-view="fit">
  <div id="reference" hidden><img src="data:image/png;base64,${drawing}" alt="GLM 抱书站姿"><span>原画</span></div>
  <div class="show">
    <video id="clip" muted loop playsinline preload="auto" aria-label="GLM 眨眼、移视、转耳和转头试演" src="data:video/mp4;base64,${movie}"></video>
    <canvas id="preview" aria-hidden="true"></canvas><div id="caption" hidden>试演</div>
  </div>
</main>
<footer>
  <fieldset disabled id="transport" aria-label="播放控制">
    <div id="track"><input type="range" min="0" max="239" value="0" step="1" id="seek" aria-label="按帧定位"></div>
    <div id="strip">
      <div id="time">
        <span><strong id="clock">0.00</strong> / <span id="total">8.00</span> 秒</span>
        <span id="frames"><span id="number">001</span> / <span id="length">240</span> 帧</span>
      </div>
      <div id="playbar">
        <button id="back" aria-label="上一帧" title="上一帧（←）"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 5V19 M19 4 8 12 19 20Z"/></svg></button>
        <button id="toggle" aria-label="播放" title="播放（空格）"><svg aria-hidden="true" viewBox="0 0 24 24"><path class="play" d="M7 4 20 12 7 20Z"/><path class="pause" d="M6 5H10V19H6Z M14 5H18V19H14Z"/></svg></button>
        <button id="next" aria-label="下一帧" title="下一帧（→）"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M19 5V19 M5 4 16 12 5 20Z"/></svg></button>
      </div>
      <div id="options">
        <button id="loop" aria-label="循环" aria-pressed="true" title="循环播放"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 11V10Q3 6 7 6H20 M17 3 20 6 17 9 M21 13V14Q21 18 17 18H4 M7 15 4 18 7 21"/></svg><span>循环</span></button>
        <div id="rates" role="group" aria-label="播放速度">
          <button value="0.5" aria-pressed="false">0.5×</button>
          <button value="1" aria-pressed="true">1×</button>
        </div>
      </div>
    </div>
  </fieldset>
</footer>
<script>(${init.toString()})()</script>
</body>
</html>`,
);
console.log(file);
