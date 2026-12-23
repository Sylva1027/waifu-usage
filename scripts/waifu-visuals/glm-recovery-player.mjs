// The exported file runs straight from disk. Keep the playback code self-contained.
async function review(drawings) {
  const byId = (id) => document.getElementById(id);
  const paper = byId("paper");
  const seek = byId("seek");
  const play = byId("play");
  const strip = byId("strip");
  const speed = byId("speed");
  const size = byId("size");
  const theme = byId("theme");
  const sections = byId("sections");
  byId("total").textContent = String(drawings.length).padStart(2, "0");
  const exposures = [];
  const cels = drawings.map(({ number, hold, image, section }, i) => {
    const img = new Image();
    img.src = image;
    img.alt = "";
    img.draggable = false;
    const start = exposures.length;
    for (let n = 0; n < hold; n++) exposures.push(i);
    const block = document.createElement("span");
    block.style.flex = hold;
    strip.append(block);
    if (i === 0 || section !== drawings[i - 1].section) {
      const button = document.createElement("button");
      button.dataset.start = start;
      button.textContent = section;
      sections.append(button);
    }
    return { number, hold, img, start, block, section: sections.lastElementChild };
  });
  const duration = exposures.length;
  seek.max = duration - 1;
  await Promise.all(cels.map((cel) => cel.img.decode()));

  let drawing = -1;
  let position = 0;
  let rate = 1;
  let origin = null;
  let handle = null;

  function present() {
    // Exact exposure boundaries may land a fraction below an integer in JS.
    const frame = Math.floor(position + 1e-8) % duration;
    const index = exposures[frame];
    if (drawing !== index) {
      cels[drawing]?.block.removeAttribute("data-current");
      cels[drawing]?.section.removeAttribute("aria-current");
      drawing = index;
      const cel = cels[index];
      cel.block.setAttribute("data-current", "");
      cel.section.setAttribute("aria-current", "step");
      byId("number").textContent = typeof cel.number === "number" ? String(cel.number).padStart(2, "0") : cel.number;
      byId("hold").textContent = `${cel.hold} 帧`;
      paper.replaceChildren(cel.img);
    }
    seek.value = frame;
    strip.style.setProperty("--head", `${((frame + 0.5) / duration) * 100}%`);
  }

  // Advance on a 24 fps exposure sheet, independent of the screen refresh rate.
  function tick(now) {
    origin ??= { time: now, frame: position };
    position = (origin.frame + ((now - origin.time) * 24 * rate) / 1000) % duration;
    present();
    handle = requestAnimationFrame(tick);
  }
  function playing(on) {
    cancelAnimationFrame(handle);
    origin = null;
    handle = on ? requestAnimationFrame(tick) : null;
    const name = on ? "暂停" : "播放";
    play.setAttribute("aria-label", name);
    play.title = `${name}（空格）`;
    play.classList.toggle("playing", on);
  }
  function go(frame) {
    playing(false);
    position = frame;
    present();
  }
  function step(amount) {
    go(cels[(drawing + amount + cels.length) % cels.length].start);
  }
  const toggle = () => playing(handle === null);
  play.onclick = toggle;
  paper.onclick = toggle;
  byId("prev").onclick = () => step(-1);
  byId("next").onclick = () => step(1);
  for (const button of sections.children) button.onclick = () => go(Number(button.dataset.start));
  seek.onpointerdown = () => playing(false);
  seek.oninput = () => go(seek.valueAsNumber);
  speed.onclick = () => {
    rate = rate === 1 ? 0.5 : 1;
    origin = null;
    speed.setAttribute("aria-pressed", rate === 0.5);
  };
  size.onclick = () => {
    const actual = paper.classList.toggle("actual");
    size.textContent = actual ? "放大" : "实寸";
    size.title = actual ? "放大画面" : "216 × 152";
  };
  theme.onclick = () => {
    const dark = document.documentElement.classList.toggle("dark");
    theme.textContent = dark ? "浅色" : "深色";
  };
  document.addEventListener("visibilitychange", () => {
    origin = null;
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
  present();
  playing(true);
}

export function player(frames) {
  if (!frames.length || frames.some(({ hold }) => !Number.isInteger(hold) || hold < 1)) {
    throw new Error("每张画至少需要停留一帧");
  }
  const data = JSON.stringify(frames, ["number", "hold", "image", "section"]).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM · 扑空以后</title>
<style>
  :root {
    --ink: #34384f; --muted: #5f6475; --desk: #e9e9e5; --paper: #f6f4ef;
    --mark: #a54c55; --rail: #bfc2c8; --hover: #35364f0c;
  }
  :root.dark {
    color-scheme: dark;
    --ink: #ebeaf6; --muted: #b4b6c8; --desk: #181922; --paper: #242634;
    --mark: #ff969b; --rail: #505469; --hover: #c6caff18;
  }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center;
    background: var(--desk); color: var(--ink);
    font: 14px/1.4 "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
    font-variant-numeric: tabular-nums;
  }
  main { width: min(100vw - 64px, max(560px, (100dvh - 170px) * 216 / 152)) }
  #sections { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 6px; margin-bottom: 12px }
  #sections button { height: 32px; padding: 0 14px; color: var(--muted); font-weight: 500; border-radius: 5px }
  #sections button[aria-current] {
    color: var(--ink); font-weight: 600; text-decoration: underline;
    text-underline-offset: 6px; text-decoration-thickness: 2px;
  }
  .stage { aspect-ratio: 216 / 152; display: grid; place-items: center }
  #paper {
    width: 100%; aspect-ratio: 216 / 152; background: var(--paper); cursor: pointer;
    box-shadow: 0 0 0 1px #35374c0b, 0 2px 4px #35374c0a, 0 10px 24px #35374c0b;
  }
  #paper.actual { width: 216px }
  #paper img { display: block; width: 100%; height: auto }
  .timeline { position: relative; display: grid; align-items: center; height: 36px; margin-top: 10px }
  #strip { position: relative; display: flex; height: 7px }
  #strip span { background: var(--rail); box-shadow: inset -1.5px 0 var(--desk) }
  #strip span[data-current] { background: var(--ink) }
  #strip::after {
    position: absolute; content: ""; left: var(--head); top: -4px; bottom: -4px;
    width: 2px; margin-left: -1px; background: var(--mark);
  }
  #seek { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer }
  button:focus-visible, .timeline:has(:focus-visible) { outline: 2px solid var(--mark); outline-offset: 3px }
  footer { display: grid; align-items: center; grid-template-columns: 1fr auto 1fr }
  .info, .transport, .options { display: flex; align-items: center; gap: 8px }
  .info { color: var(--muted); font-size: 13px }
  #number { display: inline-block; min-width: 2.5ch; font-weight: 600; font-size: 15px; color: var(--ink) }
  #hold { border-left: 1px solid var(--rail); padding-left: 10px; margin-left: 2px }
  .options { justify-content: flex-end }
  button {
    display: grid; place-items: center; border: 0; cursor: pointer; color: inherit;
    min-width: 40px; height: 40px; padding: 0; font: inherit; font-weight: 600;
    background: transparent; border-radius: 50%;
  }
  button:hover { background: var(--hover) }
  .options button { min-width: 56px; height: 32px; border-radius: 5px }
  #play, #speed[aria-pressed="true"] { background: var(--ink); color: var(--paper) }
  #play:hover, #speed[aria-pressed="true"]:hover { opacity: .84 }
  #play.playing .start, #play:not(.playing) .pause { display: none }
  .transport svg { width: 21px; height: 21px; fill: currentColor }
</style>
<main>
  <nav id="sections" aria-label="动作分段"></nav>
  <div class="stage">
    <div id="paper" role="img" aria-label="GLM 逐帧试拍"></div>
  </div>
  <div class="timeline">
    <div id="strip" aria-hidden="true"></div>
    <input id="seek" type="range" min="0" value="0" aria-label="逐帧定位">
  </div>
  <footer>
    <div class="info">
      <span>画号 <b id="number"></b> / <span id="total"></span></span><span id="hold"></span>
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
      <button id="speed" title="半速播放" aria-pressed="false">0.5×</button>
      <button id="size" title="216 × 152">实寸</button>
      <button id="theme" title="切换背景">深色</button>
    </div>
  </footer>
</main>
<script>(${review.toString()})(${data})</script>
</html>`;
}
