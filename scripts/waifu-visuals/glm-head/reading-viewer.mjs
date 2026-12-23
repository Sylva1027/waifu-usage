// Self-contained 30 fps inspection page, with a small rolling decode cache.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const dir = join(repo, "output/glm-head/reading/v2");
const all = execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-threads",
    "3",
    "-start_number",
    "1",
    "-i",
    join(dir, "listen/%04d.png"),
    "-frames:v",
    "180",
    "-c:v",
    "libwebp",
    "-quality",
    "94",
    "-compression_level",
    "4",
    "-f",
    "image2pipe",
    "pipe:1",
  ],
  { maxBuffer: 64 * 1024 * 1024 },
);
const frames = [];
for (let i = 0; i < all.length; ) {
  if (all.toString("ascii", i, i + 4) !== "RIFF") throw Error("Missing WebP frame");
  const end = i + 8 + all.readUInt32LE(i + 4);
  if (end > all.length) throw Error("Truncated input");
  frames.push(all.subarray(i, end).toString("base64"));
  i = end;
}
if (frames.length !== 180) throw Error("Expected 180 rendered poses");
const stills = await Promise.all(
  ["dark", "light"].map(async (theme) =>
    (await readFile(join(repo, `output/glm-routine/qa/combo-glm${theme}.png`))).toString("base64"),
  ),
);

function player(frames) {
  const el = (id) => document.getElementById(id);
  const stage = el("stage");
  const cache = new Map();
  const native = [el("night"), el("day")];
  const clip = el("clip");
  const small = document.createElement("canvas");
  small.width = 314;
  small.height = 291;
  const slider = el("seek");
  const count = frames.length;
  let index = 0,
    playing = false,
    rate = 1,
    epoch = 0,
    start = 0,
    request = 0;
  const cues = [1, 31, 43, 56, 81, 101, 120, 155];
  const fetchPose = (k) => {
    if (!cache.has(k)) {
      const img = new Image();
      img.src = `data:image/webp;base64,${frames[k]}`;
      cache.set(
        k,
        img.decode().then(() => img),
      );
    }
    return cache.get(k);
  };
  function render(ctx, im, ...args) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(im, ...args);
  }
  async function paint() {
    const local = ++request;
    const pose = index;
    const pending = fetchPose(pose);
    for (let j = 1; j < 8; j++) fetchPose((pose + j) % count);
    for (const k of cache.keys()) if ((k - pose + count) % count > 9 && (pose - k + count) % count > 4) cache.delete(k);
    const img = await pending;
    if (local !== request) return;
    const view = stage.dataset.view;
    if (view === "size") {
      render(small.getContext("2d"), img, 0, 0, small.width, small.height);
      for (const c of native) render(c.getContext("2d"), small, 0, 0, c.width, c.height);
    } else {
      const face = view === "face";
      const w = face ? 722 : 1080,
        h = face ? 400 : 1000;
      if (clip.width !== w) {
        clip.width = w;
        clip.height = h;
      }
      render(clip.getContext("2d"), img, face ? 169 : 0, face ? 259 : 0, w, h, 0, 0, w, h);
    }
    slider.value = pose;
    slider.style.setProperty("--pct", `${(pose / (count - 1)) * 100}%`);
    el("index").textContent = String(pose + 1).padStart(3, "0");
    el("clock").textContent = `${(pose / 30).toFixed(2)} s`;
    for (const [i, b] of [...el("marks").children].entries())
      b.setAttribute("aria-pressed", pose + 1 >= cues[i] && pose + 1 < (cues[i + 1] || 181));
  }
  function play(flag) {
    playing = flag;
    epoch = performance.now();
    start = index;
    el("play").setAttribute("aria-label", playing ? "暂停" : "播放");
    el("play").dataset.state = playing ? "on" : "off";
  }
  function step(k) {
    play(false);
    index = (k + count) % count;
    paint();
  }
  function tick(t) {
    if (playing) {
      const next = (start + Math.floor(Math.max(0, t - epoch) * rate * 0.03)) % count;
      if (index !== next) {
        index = next;
        paint();
      }
    }
    requestAnimationFrame(tick);
  }
  function select(id, fn) {
    for (const b of el(id).children)
      b.onclick = () => {
        for (const o of el(id).children) o.setAttribute("aria-pressed", o === b);
        fn(b.value);
      };
  }
  select("views", (v) => {
    stage.dataset.view = v;
    paint();
  });
  select("rates", (v) => {
    rate = Number(v);
    play(playing);
  });
  for (const [i, b] of [...el("marks").children].entries()) b.onclick = () => step(cues[i] - 1);
  el("prev").onclick = () => step(index - 1);
  el("next").onclick = () => step(index + 1);
  el("play").onclick = stage.onclick = () => play(!playing);
  slider.onpointerdown = () => play(false);
  slider.oninput = () => step(slider.valueAsNumber);
  window.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Space") {
      if (!e.repeat) play(!playing);
    } else if (e.key === "ArrowLeft") step(index - 1);
    else if (e.key === "ArrowRight") step(index + 1);
    else if (e.key === "Home") step(0);
    else if (e.key === "End") step(count - 1);
    else return;
    e.preventDefault();
  };
  document.onvisibilitychange = () => {
    if (document.hidden) play(false);
  };
  paint().then(() => {
    play(!matchMedia("(prefers-reduced-motion: reduce)").matches);
    requestAnimationFrame(tick);
  });
}

const labels = ["读书", "耳动", "移视", "转头", "侧听", "眨眼", "回看", "续读"];
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>书页外的声音 · GLM</title>
<style>
*{box-sizing:border-box}
:root{--accent:#dbd0ff;--ink:#1d1b27;--chalk:#bdb6cc;color:#f7f5fe;background:var(--ink);font:15px/1.4 "Segoe UI","Microsoft YaHei UI",sans-serif;font-variant-numeric:tabular-nums}
body{margin:0;height:100vh;display:grid;grid-template-rows:auto minmax(0,1fr) auto;overflow:hidden}
header,footer{padding:16px clamp(28px,4vw,80px)}
header,section,nav,main,article,#scrub{display:flex;align-items:center}
header,section{justify-content:space-between}
h1{display:flex;gap:22px;align-items:center;margin:0;font-size:19px;letter-spacing:.06em;font-weight:600}
b{display:inline-grid;place-items:center;width:31px;height:31px;font:bold 23px Georgia;color:#fff;outline:1px solid #968da9;outline-offset:3px;border:1px solid #f7ecff;transform:rotate(-12deg)}
small{font-size:13px;color:var(--chalk);font-weight:400}
nav{gap:5px}
button{cursor:pointer;appearance:none;border:0;color:var(--chalk);font:inherit;background:none;padding:9px 17px;border-radius:8px;white-space:nowrap}
button[aria-pressed=true]{background:#3d374e;color:var(--accent)}
button:hover{background:#ffffff14;color:#fff}
button:focus-visible,input:focus-visible{outline:2px solid #c9bdff;outline-offset:3px}
main{justify-content:center;background:radial-gradient(ellipse at 50% 56%,#fcf9fd 0%,#efebf3 47%,#e3dfeb 100%);cursor:pointer;overflow:hidden}
#clip{height:100%;max-width:100%;object-fit:contain}
article{display:none;gap:18px}
main[data-view=size] article{display:flex}
main[data-view=size] #clip{display:none}
figure{margin:0;position:relative;border-radius:12px;overflow:hidden;box-shadow:0 10px 28px #21182e23}
figure>div{width:480px;height:318px;background-repeat:no-repeat;background-position:-960px -536px;position:relative}
figure canvas{position:absolute;bottom:0;right:36px;width:104.56px;height:96.82px}
figcaption{padding:13px 18px;color:#433851;font-size:14px;background:#fbfaff}
#scrub{gap:24px;margin:0 0 12px}
#seek{appearance:none;cursor:pointer;margin:0;width:100%;height:26px;background:transparent}
#seek::-webkit-slider-runnable-track{height:4px;border-radius:8px;background:linear-gradient(90deg,var(--accent) var(--pct),#5b5569 var(--pct))}
#seek::-webkit-slider-thumb{appearance:none;width:15px;height:15px;border-radius:50%;margin-top:-5.5px;background:#e9e3ff;box-shadow:0 0 0 3px #dccfff22}
#scrub span{white-space:nowrap}
#clock{min-width:4em;text-align:right}
#play{width:44px;height:44px;background:var(--accent);color:#211b2d;display:grid;place-content:center;border-radius:50%}
#play[data-state=on] .triangle,#play[data-state=off] .bars{display:none}
svg{width:21px;height:21px;fill:currentColor;display:block}
#marks button{padding:8px clamp(6px,1vw,16px);font-size:14px}
#marks button[aria-pressed=true]{background:transparent;color:#fff;border-radius:0;box-shadow:inset 0 -2px var(--accent)}
#rates button{padding:8px 12px}
@media(max-height:760px){header,footer{padding-block:10px}#scrub{margin-bottom:6px}}
</style>
<header><h1><b>Z</b>书页外的声音<small>GLM　/　30 fps</small></h1><nav id="views"><button aria-pressed="true" value="pose">半身</button><button aria-pressed="false" value="face">五官特写</button><button aria-pressed="false" value="size">首页实寸</button></nav></header>
<main id="stage" data-view="pose"><canvas id="clip" width="1080" height="1000"></canvas><article>
${stills.map((im, i) => `<figure><div style="background-image:url(data:image/png;base64,${im})"><canvas id="${i ? "day" : "night"}" width="314" height="291"></canvas></div><figcaption>${i ? "浅色" : "深色"}　·　全身基准站高 128 CSS px</figcaption></figure>`).join("")}
</article></main>
<footer><div id="scrub"><span><strong id="index">001</strong> <small>/ 180</small></span><input aria-label="当前帧" id="seek" type="range" min="0" max="179" step="1" value="0"><span id="clock"></span></div>
<section><nav><button id="prev" aria-label="上一帧" title="上一帧（←）"><svg viewBox="0 0 24 24"><path d="M4 4h2v16H4zM20 4 8 12l12 8z"/></svg></button><button id="play" title="播放或暂停（空格）"><svg viewBox="0 0 24 24"><path class="triangle" d="M6 3v18l15-9z"/><path class="bars" d="M5 4h5v16H5zM14 4h5v16h-5z"/></svg></button><button id="next" aria-label="下一帧" title="下一帧（→）"><svg viewBox="0 0 24 24"><path d="M18 4h2v16h-2zM4 4l12 8-12 8z"/></svg></button></nav>
<nav id="marks">${labels.map((s) => `<button>${s}</button>`).join("")}</nav>
<nav id="rates"><button value="0.25" aria-pressed="false">¼×</button><button value="0.5" aria-pressed="false">½×</button><button value="1" aria-pressed="true">1×</button></nav>
</section></footer><script>(${player.toString()})(${JSON.stringify(frames)})</script></html>`;
await writeFile(join(dir, "GLM-Reading.html"), page);
console.log(frames.length, "frames ·", Buffer.byteLength(page), "bytes");
