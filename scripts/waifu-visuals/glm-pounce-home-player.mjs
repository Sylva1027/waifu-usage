import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { actionCues } from "./glm-pounce-player.mjs";

// Both views come from the same decoded frame, including while seeking.
// Switching view changes the crop without restarting the movie.
function review({ frames, fps, count }) {
  const el = (id) => document.getElementById(id);
  const video = el("movie");
  const stage = el("stage");
  const seek = el("seek");
  const play = el("play");
  const screens = [el("dark"), el("light")];
  const views = el("view").querySelectorAll("button");
  const jumps = el("chapters").querySelectorAll("button");
  const near = [0, 852, 388, 228];
  const whole = [0, 0, 1920, 1080];
  let crop = near;
  let drawing = 0;

  function paint() {
    const [x, y, w, h] = crop;
    for (const [i, canvas] of screens.entries()) {
      if (canvas.hidden) continue;
      canvas.getContext("2d").drawImage(video, x + i * whole[2], y, w, h, 0, 0, w, h);
    }
  }

  function layout(name) {
    const full = name === "dark" || name === "light";
    crop = full ? whole : near;
    for (const b of views) b.setAttribute("aria-pressed", b.dataset.id === name);
    stage.className = full ? "whole" : name;
    for (const canvas of screens) {
      canvas.hidden = full && canvas.id !== name;
      canvas.width = crop[2];
      canvas.height = crop[3];
    }
    if (video.readyState >= 2) paint();
  }

  function position(index) {
    const frame = Math.min(count - 1, index);
    drawing = frames.findLastIndex((item) => item.firstFrame <= frame);
    const { number, section } = frames[drawing];
    stage.dataset.frame = frame;
    stage.dataset.number = number;
    el("phase").textContent = section;
    el("number").textContent = String(number).padStart(2, "0");
    seek.value = frame;
    const seconds = ((video.ended ? count : frame) / fps).toFixed(2);
    el("time").textContent = seconds;
    seek.setAttribute("aria-valuetext", `${seconds} 秒，第 ${number} 画`);
    for (const b of jumps) {
      if (Number(b.dataset.frame) === frames[drawing].firstFrame) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    }
  }

  function update() {
    if (video.readyState < 2 || video.seeking) return;
    position(Math.floor(video.currentTime * fps));
    paint();
  }
  function tick(_time, info) {
    if (!video.seeking && !video.paused) {
      position(Math.round(info.mediaTime * fps));
      paint();
    }
    video.requestVideoFrameCallback(tick);
  }
  function go(frame) {
    video.pause();
    // Aim inside the desired exposure, not exactly on a decoder boundary.
    video.currentTime = (frame + 0.25) / fps;
    position(frame);
  }
  function step(delta) {
    go(frames[Math.max(0, Math.min(frames.length - 1, drawing + delta))].firstFrame);
  }
  function playback() {
    const running = !video.paused && !video.ended;
    play.classList.toggle("playing", running);
    play.setAttribute("aria-label", running ? "暂停" : "播放");
  }
  function replay() {
    video.currentTime = 0;
    video.play();
  }
  function toggle() {
    if (video.ended) replay();
    else if (video.paused) video.play();
    else video.pause();
  }
  video.onplay = playback;
  video.onpause = playback;
  video.onseeked = update;
  video.onended = update;
  play.onclick = toggle;
  el("replay").onclick = replay;
  el("prev").onclick = () => step(-1);
  el("next").onclick = () => step(1);
  el("speed").onclick = () => {
    video.playbackRate = video.playbackRate === 1 ? 0.5 : 1;
    el("speed").setAttribute("aria-pressed", video.playbackRate === 0.5);
    el("speed").textContent = `${video.playbackRate}×`;
  };
  for (const b of views) b.onclick = () => layout(b.dataset.id);
  for (const b of jumps) b.onclick = () => go(Number(b.dataset.frame));
  for (const canvas of screens) canvas.onclick = toggle;
  seek.oninput = () => go(seek.valueAsNumber);
  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) toggle();
    } else if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
      event.preventDefault();
      step(event.code === "ArrowLeft" ? -1 : 1);
    } else if (event.code === "KeyR" && !event.repeat) replay();
  });
  layout("pair");
  function ready() {
    update();
    el("player").inert = false;
    stage.dataset.ready = "true";
    video.requestVideoFrameCallback(tick);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) video.play().catch(playback);
  }
  if (video.readyState >= 2) ready();
  else video.onloadeddata = ready;
}

export async function writePlayer({ dir, manifest }) {
  const { frames, fps, count, joinsAt } = manifest;
  const chapters = [
    ...actionCues(frames).filter(([id]) => id !== "prepare"),
    ["join", "接点", frames.find((frame) => frame.firstFrame === joinsAt)],
    ["book", "拾书", frames.find((frame) => frame.section === "拾书")],
  ]
    .filter(([, , cel]) => cel)
    .map(
      ([id, label, { firstFrame, number }]) =>
        `<button id="jump-${id}" data-frame="${firstFrame}" title="第 ${number} 画">${label}</button>`,
    )
    .join("");
  const data = JSON.stringify({ frames, fps, count }).replaceAll("<", "\\u003c");
  // A short GOP keeps stepping backwards fast. Use a single muxed stream
  // with zero frame reordering so the first exposure starts at zero.
  const { stdout } = await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-i",
      "GLM-dark.mp4",
      "-i",
      "GLM-light.mp4",
      "-filter_complex",
      "[0:v][1:v]hstack=inputs=2",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "11",
      "-g",
      String(fps * 3),
      "-bf",
      "0",
      "-pix_fmt",
      "yuv420p",
      "-colorspace",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_primaries",
      "bt709",
      "-movflags",
      "frag_keyframe+empty_moov+default_base_moof",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { cwd: dir, windowsHide: true, encoding: "buffer", maxBuffer: 96 << 20 },
  );
  const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM · 扑光 · 首页深浅对照</title>
<style>
:root{font:14px/1.4 "Segoe UI","Microsoft Yahei UI","PingFang SC",sans-serif;color:#292b40;background:#eeedea;font-variant-numeric:tabular-nums;--soft:#5d6273;--active:#35394f;--line:#c3c5cb}
*{box-sizing:border-box}
body{display:grid;place-items:center;margin:0;min-height:100dvh}
main{width:clamp(800px,min(94vw,(100dvh - 184px)*3.4),1568px)}
main:has(.whole){width:clamp(800px,min(94vw,(100dvh - 184px)*16/9),1920px)}
header,nav,h1,button,.row,#stage{display:flex;align-items:center}
header{justify-content:space-between;margin-bottom:16px}
h1{font-size:20px;letter-spacing:.05em;margin:0;gap:12px}
h1 span{font-size:16px;font-weight:600;border-left:1px solid var(--line);padding-left:12px}
button{appearance:none;cursor:pointer;justify-content:center;border:none;background:transparent;font:inherit;color:var(--soft);border-radius:7px;padding:0 11px;height:34px;white-space:nowrap}
button:hover{background:#393c5710;color:var(--active)}
button:focus-visible,input:focus-visible{outline:2px solid #86516e;outline-offset:2px}
nav{gap:3px}
#view button{position:relative}
#view [aria-pressed=true]{font-weight:650;color:var(--active)}
#view [aria-pressed=true]::after{content:"";position:absolute;bottom:0;left:11px;right:11px;height:2px;background:currentColor}
#stage{justify-content:center;gap:16px}
canvas{display:block;cursor:pointer;box-shadow:0 1px 3px #1d25301a,0 10px 24px #232f4214;border-radius:3px}
canvas[hidden]{display:none}
.pair canvas{width:calc((100% - 16px)/2)}
.real{min-height:min(29vw,425px)}
.real canvas{width:388px}
.whole canvas{width:100%}
.seek{height:46px;display:flex;align-items:center}
input{appearance:auto;cursor:pointer;margin:0;width:100%;height:5px;accent-color:#4a506b}
footer{display:grid;align-items:center;grid-template-columns:1fr auto 1fr;column-gap:14px}
#times{gap:10px;color:var(--soft);font-size:13px;white-space:nowrap}
#times b{font-size:14px;color:var(--active)}
#phase{border-left:1px solid var(--line);padding-left:10px}
#transport{gap:5px}
#transport button{width:34px;padding:0}
#transport #speed{width:44px}
#transport #play{width:40px;height:40px;border-radius:50%;background:var(--active);color:white}
#play:hover{opacity:.85}
svg{fill:currentColor;width:20px;height:20px}
#play.playing .start,#play:not(.playing) .pause{display:none}
#speed[aria-pressed=true],#chapters [aria-current]{background:var(--active);color:white}
#chapters{justify-self:end;gap:2px}
#chapters button{padding:0 7px}
</style>
<main id="player" inert>
<header>
<h1>GLM <span>扑光</span></h1>
<nav id="view" aria-label="画幅"><button data-id="pair" aria-pressed="true">深浅对照</button><button data-id="real">实寸</button><button data-id="dark">深色全景</button><button data-id="light">浅色全景</button></nav>
</header>
<div id="stage" class="pair">
<canvas id="dark" width="388" height="228" aria-label="深色首页中的 GLM"></canvas>
<canvas id="light" width="388" height="228" aria-label="浅色首页中的 GLM"></canvas>
</div>
<div class="seek"><input id="seek" type="range" value="0" min="0" max="${count - 1}" aria-label="播放位置"></div>
<footer>
<div id="times" class="row"><span><b id="time">0.00</b> / ${(count / fps).toFixed(2)} 秒</span><span id="phase"></span><span><b id="number">01</b> / ${frames.length} 画</span></div>
<div id="transport" class="row">
<button id="replay" title="从头看（R）" aria-label="重播"><svg viewBox="0 0 24 24"><path d="M4 3v5a9.5 9.5 0 1 1-1 8h2.2A7.5 7.5 0 1 0 6 9h5v2H2V3Z"/></svg></button>
<button id="prev" title="上一画（←）" aria-label="上一画"><svg viewBox="0 0 24 24"><path d="M5 5h2v14H5zM19 5 8 12l11 7Z"/></svg></button>
<button id="play" title="播放或暂停（空格）" aria-label="播放"><svg viewBox="0 0 24 24"><path class="start" d="M7 4.5 20 12 7 19.5Z"/><path class="pause" d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg></button>
<button id="next" title="下一画（→）" aria-label="下一画"><svg viewBox="0 0 24 24"><path d="M17 5h2v14h-2zM5 5l11 7-11 7Z"/></svg></button>
<button id="speed" title="半速播放" aria-pressed="false">1×</button>
</div>
<nav id="chapters" aria-label="关键画">${chapters}</nav>
</footer>
</main>
<video id="movie" hidden playsinline muted preload="auto" src="data:video/mp4;base64,${stdout.toString("base64")}"></video>
<script>(${review.toString()})(${data})</script>
</html>`;
  await writeFile(join(dir, "GLM.html"), html);
}
