// Inlined into the exported HTML. Both sides advance on the same exposure,
// even when a display refresh lands between two drawing boundaries.
async function compare(frames) {
  const el = (id) => document.getElementById(id);
  const papers = [el("before"), el("after")];
  const strip = el("strip");
  const seek = el("seek");
  const run = el("play");
  const speed = el("speed");
  const size = el("size");
  const theme = el("theme");
  const clock = el("time");
  const pad = (v) => String(v).padStart(2, "0");
  const fps = 24;
  const exposures = [];
  const drawings = frames.map(({ number, section, hold, before, after }, index) => {
    const start = exposures.length;
    for (let i = 0; i < hold; i++) exposures.push(index);
    const block = document.createElement("span");
    block.style.flex = hold;
    strip.append(block);
    const pictures = [before, after ?? before].map((src) => {
      const img = new Image();
      img.alt = "";
      img.draggable = false;
      img.src = src;
      return img;
    });
    return { number, section, hold, start, pictures, block };
  });
  const count = exposures.length;
  const scopes = [...el("sections").querySelectorAll("button")].map((button) => {
    const first = drawings.findIndex((cel) => cel.number === Number(button.dataset.start));
    const last = drawings.findIndex((cel) => cel.number === Number(button.dataset.end));
    const from = drawings[first].start;
    const to = drawings[last].start + drawings[last].hold;
    return { button, first, last, from, to };
  });
  el("total").textContent = pad(drawings.length);
  el("duration").textContent = (count / fps).toFixed(2);
  seek.max = count - 1;
  await Promise.all(drawings.flatMap((cel) => cel.pictures.map((img) => img.decode())));

  let scope = scopes[0];
  let drawing = -1;
  let frame = -1;
  let position = 0;
  let anchor = null;
  let raf = null;
  let rate = 1;

  function show() {
    const current = Math.floor(position);
    if (frame === current) return;
    frame = current;
    const index = exposures[frame];
    const cel = drawings[index];
    if (drawing !== index) {
      drawings[drawing]?.block.removeAttribute("data-current");
      drawing = index;
      cel.block.setAttribute("data-current", "");
      for (const [i, paper] of papers.entries()) {
        paper.replaceChildren(cel.pictures[i]);
        paper.dataset.number = cel.number;
      }
      el("section").textContent = cel.section;
      el("number").textContent = pad(cel.number);
      el("hold").textContent = `${cel.hold} 帧`;
    }
    clock.textContent = (frame / fps).toFixed(2);
    strip.style.setProperty("--head", `${((frame + 0.5) * 100) / count}%`);
    seek.value = frame;
    seek.setAttribute("aria-valuetext", `${clock.textContent} 秒，第 ${cel.number} 画`);
  }

  // Derive the phase from an absolute clock so skipped callbacks never
  // stretch or desynchronise the two versions. Hold fractional frames
  // across pause, resume and rate changes.
  function tick(now) {
    anchor ??= { at: now, offset: position - scope.from };
    const elapsed = ((now - anchor.at) * fps * rate) / 1000;
    const length = scope.to - scope.from;
    position = scope.from + ((anchor.offset + elapsed + 1e-9) % length);
    show();
    raf = requestAnimationFrame(tick);
  }
  function play(on) {
    if (raf !== null) cancelAnimationFrame(raf);
    anchor = null;
    raf = on ? requestAnimationFrame(tick) : null;
    const label = on ? "暂停" : "播放";
    run.title = `${label}（空格）`;
    run.setAttribute("aria-label", label);
    run.classList.toggle("playing", on);
  }
  function select(next) {
    scope = next;
    for (const s of scopes) s.button.setAttribute("aria-pressed", s === scope);
    strip.classList.toggle("partial", scope !== scopes[0]);
    for (const [i, cel] of drawings.entries()) {
      cel.block.toggleAttribute("data-inside", i >= scope.first && i <= scope.last);
    }
  }
  function go(target) {
    position = target;
    anchor = null;
    show();
  }
  function step(delta) {
    play(false);
    const length = scope.last - scope.first + 1;
    const next = scope.first + ((drawing - scope.first + delta + length) % length);
    go(drawings[next].start);
  }
  function toggle() {
    play(raf === null);
  }
  for (const s of scopes)
    s.button.onclick = () => {
      select(s);
      go(s.from);
    };
  run.onclick = toggle;
  for (const paper of papers) paper.onclick = toggle;
  el("prev").onclick = () => step(-1);
  el("next").onclick = () => step(1);
  seek.onpointerdown = () => play(false);
  seek.oninput = () => {
    play(false);
    const target = seek.valueAsNumber;
    if (target < scope.from || target >= scope.to) select(scopes[0]);
    go(target);
  };
  speed.onclick = () => {
    rate = rate === 1 ? 0.5 : 1;
    speed.setAttribute("aria-pressed", rate === 0.5);
    anchor = null;
  };
  size.onclick = () => {
    const actual = el("stage").classList.toggle("actual");
    size.setAttribute("aria-pressed", actual);
    size.textContent = actual ? "放大" : "实寸";
    size.title = actual ? "放大两边画面" : "216 × 152";
  };
  theme.onclick = () => {
    const dark = document.documentElement.classList.toggle("dark");
    theme.textContent = dark ? "浅色" : "深色";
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
    }
  });
  select(scopes[0]);
  show();
  play(true);
}

export function player(frames) {
  if (
    !frames.length ||
    frames.some(({ hold, before, after }) => !(Number.isInteger(hold) && hold > 0 && before && after))
  ) {
    throw new Error("每张画需要原版、校正版和停留帧数");
  }
  // A paint hold may have identical art; include its PNG only once.
  const pairs = frames.map(({ number, section, hold, before, after }) => ({
    number,
    section,
    hold,
    before,
    after: after === before ? undefined : after,
  }));
  const data = JSON.stringify(pairs).replaceAll("<", "\\u003c");
  const sections = [
    ["全片", 1, frames.length],
    ["起身", 10, 16],
    ["小步与俯身", 17, 27],
    ["拾书", 31, 37],
    ["站稳", 37, 45],
  ]
    .filter(([, start]) => start <= frames.length)
    .map(([name, start, end]) => {
      const last = Math.min(end, frames.length);
      return `<button data-start="${start}" data-end="${last}" title="循环第 ${start}–${last} 画">${name}${start === 1 ? "" : `<small>${start}–${last}</small>`}</button>`;
    })
    .join("");
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM · 同速对照</title>
<style>
  :root {
    --desk:#ecebe8; --paper:#f6f4ef; --ink:#323346; --soft:#616474;
    --line:#c3c4cc; --focus:#565b78; --cursor:#b04358; --hover:#3837590c;
  }
  :root.dark {
    color-scheme:dark;
    --desk:#181922; --paper:#242634; --ink:#eeedf6; --soft:#b5b6c9;
    --line:#52566c; --focus:#969ccf; --cursor:#ff959f; --hover:#d6d6fc14;
  }
  body {
    display:grid; place-items:center; min-height:100dvh; margin:0;
    font:14px/1.4 "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif;
    font-variant-numeric:tabular-nums; color:var(--ink); background:var(--desk);
  }
  main { --gap:16px; width:min(100vw - 68px, 1744px, (100dvh - 205px)*432/152 + var(--gap)); min-width:840px }
  button {
    cursor:pointer; font:inherit; color:inherit; background:transparent;
    border:none; border-radius:6px; padding:0; display:flex; align-items:center;
    justify-content:center; min-width:38px; height:34px; gap:7px; font-weight:600;
  }
  button:hover { background:var(--hover) }
  button:focus-visible,.timeline:has(:focus-visible) { outline:2px solid var(--cursor); outline-offset:2px }
  svg { fill:currentColor; width:20px; height:20px }
  header,nav,h1,.transport,.info,.options { display:flex; align-items:center }
  header { justify-content:space-between; margin-bottom:15px }
  h1 { font-size:16px; gap:12px; letter-spacing:.05em; margin:0; font-weight:600 }
  h1 b { font-size:19px; letter-spacing:.04em; font-weight:700 }
  h1 span { border-left:1px solid var(--line); padding-left:12px }
  nav { gap:2px; color:var(--soft) }
  nav svg { margin-right:5px; width:17px; height:17px }
  nav button { position:relative; padding:0 10px; font-size:14px; font-weight:500 }
  nav small { font:inherit; font-size:12px }
  nav button[aria-pressed=true] { color:var(--ink); font-weight:650 }
  nav button[aria-pressed=true]::after {
    content:""; height:2px; background:currentColor; position:absolute; bottom:0; left:10px; right:10px;
  }
  #stage { display:flex; align-items:center; justify-content:center; gap:var(--gap) }
  .slot { width:calc(50% - .5 * var(--gap)); display:grid; place-items:center; grid-template-columns:minmax(0,1fr) }
  .slot::before { content:""; display:block; width:100%; aspect-ratio:216/152; grid-area:1/1 }
  .paper {
    grid-area:1/1; width:100%; aspect-ratio:216/152; cursor:pointer;
    background:var(--paper); position:relative; box-shadow:0 0 0 1px #35374c0b,0 2px 4px #35374c0a,0 8px 20px #35374c0b;
  }
  .paper img { display:block; width:100%; height:auto; user-select:none }
  .paper::after { content:attr(aria-label); position:absolute; left:20px; top:15px; letter-spacing:.04em; font-weight:600 }
  .actual .paper { width:216px }
  .actual .paper::after { top:-26px; left:0 }
  .actual .slot:first-child .paper { justify-self:end }
  .actual .slot:last-child .paper { justify-self:start }
  .timeline { position:relative; display:grid; align-items:center; height:38px; margin:13px 0 6px }
  #strip { height:8px; position:relative; display:flex }
  #strip span { background:var(--line); box-shadow:inset -1.5px 0 var(--desk) }
  #strip.partial span:not([data-inside]) { opacity:.42 }
  #strip.partial span[data-inside] { background:var(--focus) }
  #strip span[data-current], #strip.partial span[data-current] { background:var(--ink) }
  #strip::after {
    content:""; position:absolute; top:-5px; bottom:-5px; left:var(--head);
    margin-left:-1px; width:2px; background:var(--cursor);
  }
  #seek { position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer }
  footer { display:grid; grid-template-columns:1fr auto 1fr; align-items:center }
  .info { gap:10px; color:var(--soft); font-size:13px; white-space:nowrap }
  .info b { font-size:15px; color:var(--ink) }
  .info em { font:inherit; font-weight:600 }
  #section { color:var(--ink); font-weight:600; font-size:14px }
  .time { margin-left:3px; padding-left:13px; border-left:1px solid var(--line) }
  .transport { gap:9px }
  .transport button { border-radius:50%; width:40px; height:40px }
  .options { justify-content:end; gap:6px }
  .options button { min-width:56px }
  #play, #speed[aria-pressed=true] { background:var(--ink); color:var(--paper) }
  #play:hover, #speed[aria-pressed=true]:hover { opacity:.84 }
  #play.playing .start,#play:not(.playing) .pause { display:none }
</style>
<main>
  <header>
    <h1><b>GLM</b><span>同速对照</span></h1>
    <nav id="sections" aria-label="循环范围">
      <svg viewBox="0 0 24 24" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round"><path d="M3 12V9a4 4 0 0 1 4-4h13m-3-3 3 3-3 3M21 12v3a4 4 0 0 1-4 4H4m3 3-3-3 3-3"/></svg>
      ${sections}
    </nav>
  </header>
  <div id="stage">
    <div class="slot"><div class="paper" id="before" role="img" aria-label="原版"></div></div>
    <div class="slot"><div class="paper" id="after" role="img" aria-label="校正版"></div></div>
  </div>
  <div class="timeline">
    <div id="strip" aria-hidden="true"></div>
    <input id="seek" type="range" min="0" value="0" aria-label="定位到帧">
  </div>
  <footer>
    <div class="info">
      <span id="section"></span>
      <span>画号 <b id="number"></b> / <span id="total"></span></span>
      <span id="hold"></span>
      <span class="time"><em id="time"></em> / <span id="duration"></span> 秒</span>
    </div>
    <div class="transport">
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
    </div>
    <div class="options">
      <button id="speed" aria-pressed="false" title="半速播放">0.5×</button>
      <button id="size" aria-pressed="false" title="216 × 152">实寸</button>
      <button id="theme" title="切换背景">深色</button>
    </div>
  </footer>
</main>
<script>(${compare.toString()})(${data})</script>
</html>`;
}
