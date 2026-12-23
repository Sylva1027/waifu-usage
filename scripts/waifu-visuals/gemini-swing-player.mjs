import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

function review({ cues, fps, count, detail, native, focus, follow }) {
  const el = (id) => document.getElementById(id);
  const stage = el("stage");
  const seek = el("seek");
  const play = el("play");
  const pair = el("movie");
  const home = el("home");
  const sources = home ? [pair, home] : [pair];
  const screens = [el("dark"), el("light")];
  const views = el("view").querySelectorAll("button");
  const jumps = cues.map(({ label, frame }) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.frame = frame;
    b.textContent = label;
    b.title = `第 ${frame + 1} 帧`;
    b.onclick = () => go(frame);
    el("chapters").append(b);
    return b;
  });
  // Each stream contains both themes side by side. Only one decoder advances at a time.
  const whole = [0, 0, 1920, 1080];
  let video = pair;
  let crop = detail;
  let frame = 0;

  function paint() {
    if (video.seeking || video.readyState < 2) return;
    const [, , w, h] = crop;
    // For a single recording each camera cut can have its own close-up.
    // Both canvases still draw the exact same decoded frame.
    const shot = crop === detail && focus?.findLast((cue) => cue.frame <= frame);
    for (const [i, screen] of screens.entries()) {
      if (screen.hidden) continue;
      const [x, y] = shot?.[screen.id] ?? shot?.both ?? crop;
      screen.getContext("2d").drawImage(video, x + (i * video.videoWidth) / 2, y, w, h, 0, 0, w, h);
    }
  }
  function position(index) {
    frame = Math.min(count - 1, Math.max(0, index));
    const seconds = ((video.ended ? count : frame) / fps).toFixed(2);
    stage.dataset.frame = frame;
    el("number").textContent = String(frame + 1).padStart(3, "0");
    el("time").textContent = seconds;
    seek.value = frame;
    seek.setAttribute("aria-valuetext", `${seconds} 秒，第 ${frame + 1} 帧`);
    const current = cues.findLastIndex((cue) => frame >= cue.frame);
    for (const [i, b] of jumps.entries()) {
      if (i === current) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    }
  }
  function playback() {
    const running = !video.paused && !video.ended;
    play.classList.toggle("playing", running);
    play.setAttribute("aria-label", running ? "暂停" : "播放");
  }
  function update() {
    if (video.seeking) return;
    position(Math.floor(video.currentTime * fps));
    paint();
  }
  function go(index) {
    video.pause();
    // Seek slightly inside an exposure so the decoder resolves the intended frame.
    const n = Math.max(0, Math.min(count - 1, index));
    video.currentTime = (n + 0.25) / fps;
    position(n);
  }
  function resume() {
    video.play().catch(playback);
  }
  function replay() {
    video.currentTime = 0;
    position(0);
    resume();
  }
  function toggle() {
    if (video.ended) replay();
    else if (video.paused) resume();
    else video.pause();
  }
  function layout(name) {
    const next = name === "pair" || !home ? pair : home;
    const changed = next !== video;
    const running = !video.paused && !video.ended;
    const ended = video.ended;
    const pinned = frame;
    if (changed) {
      video.pause();
      video = next;
      video.currentTime = ended ? video.duration : (pinned + 0.25) / fps;
    }
    crop =
      name === "pair" || (name === "real" && follow) ? detail : name === "real" || name === "both" ? native : whole;
    for (const b of views) b.setAttribute("aria-pressed", b.dataset.id === name);
    stage.className = crop === whole ? "whole" : name === "both" ? "pair" : name;
    stage.dataset.source = video.id;
    stage.dataset.view = name;
    for (const screen of screens) {
      screen.hidden = crop === whole && screen.id !== name;
      screen.width = crop[2];
      screen.height = crop[3];
    }
    paint();
    if (changed && running) resume();
    playback();
  }
  function connect(source) {
    function tick(_now, info) {
      if (video === source && !source.seeking && !source.paused) {
        position(Math.round(info.mediaTime * fps));
        paint();
      }
      source.requestVideoFrameCallback(tick);
    }
    source.onplay = () => {
      if (video === source) playback();
    };
    source.onpause = () => {
      if (video !== source) return;
      playback();
      update();
    };
    source.onended = source.onseeked = () => {
      if (video === source) update();
    };
    source.requestVideoFrameCallback(tick);
  }
  play.onclick = toggle;
  el("replay").onclick = replay;
  el("prev").onclick = () => go(frame - 1);
  el("next").onclick = () => go(frame + 1);
  el("speed").onclick = () => {
    const rate = video.playbackRate === 1 ? 0.5 : 1;
    for (const source of sources) source.playbackRate = rate;
    el("speed").setAttribute("aria-pressed", rate === 0.5);
    el("speed").textContent = `${rate}×`;
  };
  el("loop").onclick = () => {
    const loop = !video.loop;
    for (const source of sources) source.loop = loop;
    el("loop").setAttribute("aria-pressed", loop);
  };
  for (const b of views) b.onclick = () => layout(b.dataset.id);
  for (const s of screens) s.onclick = toggle;
  seek.oninput = () => go(seek.valueAsNumber);
  document.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) toggle();
    } else if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
      e.preventDefault();
      go(frame + (e.code === "ArrowLeft" ? -1 : 1));
    } else if (e.code === "KeyR" && !e.repeat) replay();
  });
  function loaded(source) {
    if (source.readyState >= 2) return Promise.resolve();
    return new Promise((resolve) => source.addEventListener("loadeddata", resolve, { once: true }));
  }
  // Share a precise review position without adding permanent chapter buttons.
  function seekLink() {
    const match = /^#t=(\d+(?:\.\d+)?)$/.exec(location.hash);
    if (!match) return false;
    go(Math.round(Number(match[1]) * fps));
    return true;
  }
  Promise.all(sources.map(loaded)).then(() => {
    layout("pair");
    for (const source of sources) connect(source);
    update();
    el("player").inert = false;
    stage.dataset.ready = "true";
    window.addEventListener("hashchange", seekLink);
    if (!seekLink() && !matchMedia("(prefers-reduced-motion: reduce)").matches) resume();
  });
}

export async function writePlayer({
  dir,
  timing,
  title = "星链轻摆",
  detail = [0, 0, 666, 636],
  native = [0, 140, 326, 316],
  recording,
}) {
  const series = recording?.series ?? "Gemini";
  const { fps = 12, count = 108, cues = [] } = timing;
  const [, , w, h] = detail;
  const files = recording ? [recording.file] : ["Gemini-close.mp4", "Gemini-duo.mp4"];
  const [close, home] = await Promise.all(files.map((name) => readFile(join(dir, name), "base64")));
  const data = JSON.stringify({
    fps,
    count,
    cues,
    detail,
    native,
    focus: recording?.focus,
    follow: recording?.follow,
  }).replaceAll("<", "\\u003c");
  const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="data:,">
<title>${series} · ${title}</title>
<style>
:root{color-scheme:dark;--paper:#19161f;--ink:#f8f1f7;--soft:#c4b6ca;--accent:#e0c1fa;--plum:#30283c;--rim:#574760;font:14px/1.4 "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;color:var(--ink);background:var(--paper);font-variant-numeric:tabular-nums}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center}
main{width:clamp(760px,min(94vw,(100dvh - 226px)*${(2 * w) / h} + 12px),${2 * w + 12}px);padding:18px 0}
main:has(.pair,.whole){display:grid;grid-template-rows:auto minmax(0,1fr) auto auto auto;max-height:100dvh}
main:has(.whole){width:clamp(760px,min(94vw,(100dvh - 226px)*16/9),1920px)}
${recording ? `main:has([data-view="both"]){width:clamp(760px,min(94vw,(100dvh - 226px)*${(2 * native[2]) / native[3]} + 12px),${2 * native[2] + 12}px)}` : ""}
header,nav,h1,button,#stage,.seek{display:flex;align-items:center}
header{justify-content:space-between;margin-bottom:15px}
h1{margin:0;font-size:19px;gap:12px;font-weight:600;letter-spacing:.03em}
h1 b{font:28px Georgia,serif;color:var(--accent)}
h1::before{content:"";width:23px;aspect-ratio:1;clip-path:polygon(50% 0,66% 34%,100% 50%,66% 66%,50% 100%,34% 66%,0 50%,34% 34%);background:conic-gradient(from 45deg,#e3c6ff,#e59bfa,#8fa0ff,#8bd9ef,#eee8ff)}
button{border:1px solid transparent;border-radius:7px;cursor:pointer;background:none;font:inherit;color:var(--soft);justify-content:center;height:34px;padding:0 12px;white-space:nowrap}
button:hover{background:var(--plum);color:var(--ink)}
button:focus-visible,input:focus-visible{outline:2px solid #ffdb9e;outline-offset:2px}
button[aria-pressed=true]{color:var(--accent);background:var(--plum);border-color:var(--rim)}
#view{padding:3px;background:#110f16;border-radius:10px;gap:2px}
#view button{font-size:13px;height:31px}
#stage{gap:12px;justify-content:center}
canvas{display:block;cursor:pointer;height:auto;border-radius:9px;box-shadow:0 0 0 1px #57476077}
canvas[hidden]{display:none}
.pair canvas,.whole canvas{max-height:100%;min-width:0;max-width:100%}
.pair canvas{max-width:calc((100% - 12px)/2)}
.real{min-height:clamp(316px,48dvh,480px)}
.real canvas{flex-shrink:0;${recording ? `width:${(recording.follow ? detail : native)[2] / recording.scale}px` : ""}}
.seek{height:41px}
input{margin:0;cursor:pointer;width:100%;height:5px;accent-color:var(--accent)}
footer{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;font-size:13px;color:var(--soft)}
#frames{justify-self:end}
footer b{font-size:15px;color:var(--ink);font-weight:550}
#transport{gap:7px}
#transport button{padding:0;width:36px}
#transport #speed{width:50px;font-size:14px;font-weight:600}
#transport #play{width:42px;height:42px;border-radius:50%;background:var(--accent);color:#281831;margin:0 3px}
#transport #play:hover{background:#f0deff}
svg{width:20px;height:20px;fill:currentColor}
#play.playing .start,#play:not(.playing) .pause{display:none}
#chapters{margin-top:14px;justify-content:center;gap:4px;flex-wrap:wrap}
#chapters:empty{display:none}
#chapters button{height:32px;font-size:13px}
#chapters button[aria-current]{color:var(--accent);background:var(--plum)}
@media(max-height:760px){
  main{padding:9px 0}
  header{margin-bottom:9px}
  .seek{height:34px}
  #chapters{margin-top:7px}
}
</style>
<main id="player" inert>
<header>
  <h1><b>${series}</b>${title}</h1>
  <nav id="view" aria-label="画幅">
    <button type="button" data-id="pair" aria-pressed="true">${recording ? "动作近景" : "深浅对照"}</button>
    ${recording ? `<button type="button" data-id="both">${recording.overview ?? "双星同框"}</button>` : ""}
    <button type="button" data-id="real">实寸</button>
    ${
      home
        ? `<button type="button" data-id="dark">深色全景</button>
    <button type="button" data-id="light">浅色全景</button>`
        : ""
    }
  </nav>
</header>
<div id="stage" class="pair">
  <canvas id="dark" width="${w}" height="${h}" aria-label="深色首页的 ${series}"></canvas>
  <canvas id="light" width="${w}" height="${h}" aria-label="浅色首页的 ${series}"></canvas>
</div>
<div class="seek"><input id="seek" aria-label="播放位置" type="range" min="0" max="${count - 1}" value="0"></div>
<footer>
  <span><b id="time">0.00</b> / ${(count / fps).toFixed(2)} 秒</span>
  <nav id="transport" aria-label="播放控制">
    <button type="button" id="replay" title="从头看（R）" aria-label="重播"><svg viewBox="0 0 24 24"><path d="M4 3v5a9.5 9.5 0 1 1-1 8h2.2A7.5 7.5 0 1 0 6 9h5v2H2V3Z"/></svg></button>
    <button type="button" id="prev" title="上一帧（←）" aria-label="上一帧"><svg viewBox="0 0 24 24"><path d="M5 5h2v14H5zM19 5 8 12l11 7Z"/></svg></button>
    <button type="button" id="play" title="播放或暂停（空格）" aria-label="播放"><svg viewBox="0 0 24 24"><path class="start" d="M7 4.5 20 12 7 19.5Z"/><path class="pause" d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg></button>
    <button type="button" id="next" title="下一帧（→）" aria-label="下一帧"><svg viewBox="0 0 24 24"><path d="M17 5h2v14h-2zM5 5l11 7-11 7Z"/></svg></button>
    <button type="button" id="speed" title="切换原速和半速" aria-label="半速播放" aria-pressed="false">1×</button>
    <button type="button" id="loop" title="循环播放" aria-label="循环播放" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M18 2l4 4-4 4V7H7a3 3 0 0 0-3 3v3H2v-3a5 5 0 0 1 5-5h11V2ZM6 22l-4-4 4-4v3h11a3 3 0 0 0 3-3v-3h2v3a5 5 0 0 1-5 5H6v3Z"/></svg></button>
  </nav>
  <span id="frames"><b id="number">001</b> / ${count} 帧</span>
</footer>
<nav id="chapters" aria-label="关键动作"></nav>
</main>
<video id="movie" hidden muted playsinline preload="auto" src="data:video/mp4;base64,${close}"></video>
${home ? `<video id="home" hidden muted playsinline preload="auto" src="data:video/mp4;base64,${home}"></video>` : ""}
<script>(${review.toString()})(${data})</script>
</html>`;
  await writeFile(join(dir, recording?.output ?? "Gemini.html"), html);
}
