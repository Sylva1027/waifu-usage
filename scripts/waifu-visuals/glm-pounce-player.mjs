// The exported player runs directly from disk. Keep playback and drawing self-contained.
async function review({ timing, art, dark, light }, render) {
  const { frames, fps, join } = timing;
  const el = (id) => document.getElementById(id);
  const paper = el("paper");
  const ctx = paper.getContext("2d");
  const strip = el("strip");
  const seek = el("seek");
  const run = el("play");
  const speed = el("speed");
  const loop = el("loop");
  const theme = el("theme");
  const pad = (v) => String(v).padStart(2, "0");

  const exposures = frames.flatMap(({ hold }, i) => Array(hold).fill(i));
  const count = exposures.length;
  const blocks = frames.map(({ hold, number }) => {
    const block = document.createElement("span");
    block.style.flex = hold;
    if (number === join) block.className = "join";
    strip.append(block);
    return block;
  });
  el("total").textContent = pad(frames.length);
  el("duration").textContent = (count / fps).toFixed(2);
  seek.max = count - 1;

  async function decode(src) {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }
  const [night, day, ...images] = await Promise.all([dark, light, ...art].map(decode));

  let drawing = -1;
  let frame = -1;
  let position = 0;
  let anchor = null;
  let raf = null;
  let rate = 1;
  let pale = false;
  let repeat = true;

  function paint() {
    ctx.clearRect(0, 0, paper.width, paper.height);
    ctx.save();
    render(ctx, images[drawing], pale ? day : night, timing, frame, pale);
    ctx.restore();
  }

  function show() {
    const current = Math.min(count - 1, Math.floor(position));
    if (current === frame) return;
    frame = current;
    const index = exposures[frame];
    const cel = frames[index];
    if (index !== drawing) {
      blocks[drawing]?.removeAttribute("data-current");
      drawing = index;
      blocks[index].setAttribute("data-current", "");
      paper.dataset.number = cel.number;
      el("number").textContent = pad(cel.number);
      el("section").textContent = cel.section;
      el("hold").textContent = `${cel.hold} 帧`;
      for (const button of el("sections").children) {
        if (Number(button.dataset.number) === cel.number) button.setAttribute("aria-current", "step");
        else button.removeAttribute("aria-current");
      }
    }
    // The light can move even on a held drawing.
    paint();
    paper.dataset.frame = frame;
    const seconds = (frame / fps).toFixed(2);
    el("time").textContent = seconds;
    strip.style.setProperty("--head", `${((frame + 0.5) * 100) / count}%`);
    seek.value = frame;
    seek.setAttribute("aria-valuetext", `${seconds} 秒，第 ${cel.number} 画`);
  }

  // Absolute phase keeps the exposure sheet independent of the display refresh rate.
  function tick(now) {
    anchor ??= { time: now, position };
    const next = anchor.position + ((now - anchor.time) * fps * rate) / 1000;
    if (!repeat && next + 1e-8 >= count) {
      position = count;
      show();
      play(false);
      return;
    }
    position = (next + 1e-8) % count;
    show();
    raf = requestAnimationFrame(tick);
  }

  function play(on) {
    if (raf !== null) cancelAnimationFrame(raf);
    anchor = null;
    if (on && position === count) {
      position = 0;
      show();
    }
    raf = on ? requestAnimationFrame(tick) : null;
    const label = on ? "暂停" : "播放";
    run.title = `${label}（空格）`;
    run.setAttribute("aria-label", label);
    run.classList.toggle("playing", on);
  }
  function go(target) {
    play(false);
    position = target;
    show();
  }
  function step(delta) {
    const next = drawing + delta;
    const i = repeat ? (next + frames.length) % frames.length : Math.max(0, Math.min(next, frames.length - 1));
    go(frames[i].firstFrame);
  }
  const toggle = () => play(raf === null);
  function replay() {
    go(0);
    play(true);
  }

  run.onclick = paper.onclick = toggle;
  el("replay").onclick = replay;
  el("prev").onclick = () => step(-1);
  el("next").onclick = () => step(1);
  for (const button of el("sections").children) {
    button.onclick = () => go(Number(button.dataset.start));
  }
  seek.onpointerdown = () => play(false);
  seek.oninput = () => go(seek.valueAsNumber);
  speed.onclick = () => {
    rate = rate === 1 ? 0.5 : 1;
    speed.setAttribute("aria-pressed", rate === 0.5);
    anchor = null;
  };
  loop.onclick = () => {
    repeat = !repeat;
    loop.setAttribute("aria-pressed", repeat);
  };
  for (const id of ["size", "zoom"]) {
    el(id).onclick = () => {
      const mode = el("view").className === id ? "" : id;
      el("view").className = mode;
      paper.width = mode === "zoom" ? timing.width : 720;
      paper.height = mode === "zoom" ? timing.height : 420;
      paint();
      el("size").setAttribute("aria-pressed", mode === "size");
      el("zoom").setAttribute("aria-pressed", mode === "zoom");
    };
  }
  theme.onclick = () => {
    pale = !pale;
    document.documentElement.classList.toggle("dark", !pale);
    theme.textContent = pale ? "深色" : "浅色";
    paint();
  };
  document.addEventListener("visibilitychange", () => {
    anchor = null;
  });
  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) toggle();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    } else if (event.code === "KeyR" && !event.repeat) replay();
  });
  show();
  el("view").inert = false;
  paper.dataset.ready = "true";
  play(true);
}

// Resolve the performance beats by name so an earlier take can omit the
// new listening and gaze drawings without moving the remaining markers.
export function actionCues(frames) {
  const first = (section) => frames.find((cel) => cel.section === section);
  return [
    ["listen", "听左", first("向左听")],
    ["wake", "抬眼罩", first("抬眼罩")],
    ["down", "低头", first("低头看")],
    ["right", "看右", first("向右看")],
    ["prepare", "蓄力", first("蓄力")],
    ["pounce", "起跳", first("扑跃")],
    ["land", "落地", first("落地")],
  ].filter(([, , cel]) => cel);
}

export function player({ timing, art, dark, light, renderer }) {
  const { frames, join } = timing;
  const data = JSON.stringify({ timing, art, dark, light }).replaceAll("<", "\\u003c");
  const jumps = [...actionCues(frames), ["before", "接点前", frames[join - 2]], ["after", "接点后", frames[join - 1]]]
    .filter(([, , cel]) => cel)
    .map(
      ([id, name, { number, firstFrame }]) =>
        `<button id="jump-${id}" data-number="${number}" data-start="${firstFrame}" title="第 ${number} 画">${name}</button>`,
    )
    .join("");
  return `<!doctype html>
<html lang="zh-CN" class="dark">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM · 扑光</title>
<style>
  :root {
    --desk:#ecebe8; --paper:#f6f4ef; --ink:#323346; --soft:#616474;
    --line:#c3c4cc; --mark:#77547e; --cursor:#b04358; --hover:#3837590c;
  }
  :root.dark {
    color-scheme:dark;
    --desk:#181922; --paper:#242634; --ink:#eeedf6; --soft:#b5b6c9;
    --line:#52566c; --mark:#c3b5db; --cursor:#ff959f; --hover:#d6d6fc14;
  }
  body {
    display:grid; place-items:center; min-height:100dvh; margin:0;
    font:14px/1.4 "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;
    font-variant-numeric:tabular-nums; color:var(--ink); background:var(--desk);
  }
  main { width:720px }
  main.zoom { width:clamp(720px, min(100vw - 64px, (100dvh - 188px)*12/7), 1440px) }
  header,nav,h1,button,.transport,.info,.options { display:flex; align-items:center }
  button {
    cursor:pointer; font:inherit; color:inherit; background:transparent; border:none;
    border-radius:6px; padding:0; justify-content:center; height:34px; font-weight:600;
  }
  button:hover { background:var(--hover); color:var(--ink) }
  button:focus-visible,.timeline:has(:focus-visible) { outline:2px solid var(--cursor); outline-offset:2px }
  svg { fill:currentColor; width:20px; height:20px }
  .line { fill:none; stroke:currentColor; stroke-width:1.9; stroke-linecap:round; stroke-linejoin:round }
  header { justify-content:space-between; margin-bottom:15px }
  h1 { font-size:16px; gap:12px; letter-spacing:.05em; margin:0; font-weight:600 }
  h1 b { font-size:19px; letter-spacing:.04em; font-weight:700 }
  h1 span { border-left:1px solid var(--line); padding-left:12px }
  nav { gap:3px; color:var(--soft) }
  nav button { position:relative; padding:0 10px; font-weight:500 }
  nav button[aria-current] { color:var(--ink); font-weight:650 }
  nav button[aria-current]::after {
    content:""; height:2px; background:currentColor; position:absolute; bottom:0; left:10px; right:10px;
  }
  #jump-before { margin-left:14px }
  #jump-before::before {
    content:""; width:1px; height:14px; background:var(--line); position:absolute; left:-9px;
  }
  #stage { aspect-ratio:12/7; display:grid; place-items:center }
  #paper {
    display:block; width:100%; height:auto; cursor:pointer;
    background:var(--paper); box-shadow:0 0 0 1px #35374c0b,0 2px 4px #35374c0a,0 8px 20px #35374c0b;
  }
  .size #paper { width:360px }
  .timeline { position:relative; display:grid; align-items:center; height:38px; margin:10px 0 6px }
  #strip { height:8px; position:relative; display:flex }
  #strip span { background:var(--line); box-shadow:inset -1.5px 0 var(--desk) }
  #strip span[data-current] { background:var(--ink) }
  #strip .join::before { content:""; display:block; height:100%; border-left:2px solid var(--mark) }
  #strip::after {
    content:""; position:absolute; top:-5px; bottom:-5px; left:var(--head);
    margin-left:-1px; width:2px; background:var(--cursor);
  }
  #seek { position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer; appearance:none }
  #seek::-webkit-slider-thumb { appearance:none; width:1px; height:38px }
  #seek::-moz-range-thumb { width:1px; height:38px }
  footer { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center }
  .info { gap:6px; color:var(--soft); font-size:13px; white-space:nowrap }
  .info b { font-size:15px; color:var(--ink) }
  #section { color:var(--ink); font-weight:600 }
  .time { padding-left:7px; border-left:1px solid var(--line) }
  .transport { gap:4px }
  .transport button { border-radius:50%; width:34px; height:34px }
  #play { width:38px; height:38px }
  #loop, #replay { color:var(--soft) }
  #loop[aria-pressed=true] { color:var(--mark); background:var(--hover) }
  .options { justify-content:end; gap:3px }
  .options button { min-width:51px }
  #play,.options button[aria-pressed=true] { background:var(--ink); color:var(--paper) }
  #play:hover,.options button[aria-pressed=true]:hover { opacity:.84 }
  #play.playing .start,#play:not(.playing) .pause { display:none }
</style>
<main id="view" inert>
  <header>
    <h1><b>GLM</b><span>扑光</span></h1>
    <nav id="sections" aria-label="关键画">${jumps}</nav>
  </header>
  <div id="stage">
    <canvas id="paper" width="720" height="420" aria-label="GLM 扑光"></canvas>
  </div>
  <div class="timeline">
    <div id="strip" aria-hidden="true"></div>
    <input id="seek" type="range" min="0" value="0" aria-label="定位到帧">
  </div>
  <footer>
    <div class="info">
      <span id="section"></span>
      <span><b id="number"></b> / <span id="total"></span> 画</span>
      <span id="hold"></span>
      <span class="time"><span id="time"></span> / <span id="duration"></span> 秒</span>
    </div>
    <div class="transport">
      <button id="replay" aria-label="重播" title="从头重播（R）">
        <svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v6h6M4 10a8.25 8.25 0 1 1 .9 6.3"/></svg>
      </button>
      <button id="prev" aria-label="上一画" title="上一画（←）">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h2v14H5zM19 5 8 12l11 7Z"/></svg>
      </button>
      <button id="play" aria-label="播放">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="start" d="M7 4.5 20 12 7 19.5Z"/>
          <path class="pause" d="M6 5h4v14H6zM14 5h4v14h-4z"/>
        </svg>
      </button>
      <button id="next" aria-label="下一画" title="下一画（→）">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5h2v14h-2zM5 5l11 7-11 7Z"/></svg>
      </button>
      <button id="loop" aria-label="循环播放" aria-pressed="true" title="循环播放">
        <svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V9a4 4 0 0 1 4-4h13m-3-3 3 3-3 3M21 12v3a4 4 0 0 1-4 4H4m3 3-3-3 3-3"/></svg>
      </button>
    </div>
    <div class="options">
      <button id="speed" aria-pressed="false" title="半速播放">0.5×</button>
      <button id="size" aria-pressed="false" title="360 × 210">实寸</button>
      <button id="zoom" aria-pressed="false" title="放大画面">放大</button>
      <button id="theme" title="切换背景">浅色</button>
    </div>
  </footer>
</main>
<script>(${review.toString()})(${data}, ${renderer.toString()})</script>
</html>`;
}
