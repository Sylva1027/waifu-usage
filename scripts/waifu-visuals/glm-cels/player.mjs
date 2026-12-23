// The exported file runs straight from disk. Keep the playback code self-contained.
async function review(drawings) {
  const byId = (id) => document.getElementById(id);
  const paper = byId("paper");
  const seek = byId("seek");
  const play = byId("play");
  const strip = byId("strip");
  const speed = byId("speed");
  const size = byId("size");
  const exposures = [];
  const cels = drawings.map(({ number, hold, image }, i) => {
    const img = new Image();
    img.src = image;
    img.alt = "";
    img.draggable = false;
    const start = exposures.length;
    for (let n = 0; n < hold; n++) exposures.push(i);
    const block = document.createElement("span");
    block.style.flex = hold;
    strip.append(block);
    return { number, hold, img, start, block };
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
      drawing = index;
      const cel = cels[index];
      cel.block.setAttribute("data-current", "");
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
  const data = JSON.stringify(frames, ["number", "hold", "image"]).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GLM · 逐帧试拍</title>
<style>
  :root { --ink: #34384f; --muted: #5f6475; --desk: #e9e9e5; --paper: #f6f4ef; --mark: #a54c55 }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center;
    background: var(--desk); color: var(--ink);
    font: 14px/1.4 "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
    font-variant-numeric: tabular-nums;
  }
  main { width: min(100vw - 64px, 1080px, max(560px, (100dvh - 166px) * 216 / 152)) }
  .stage { aspect-ratio: 216 / 152; display: grid; place-items: center }
  #paper {
    width: 100%; aspect-ratio: 216 / 152; background: var(--paper); cursor: pointer;
    box-shadow: 0 0 0 1px #35374c0b, 0 2px 4px #35374c0a, 0 10px 24px #35374c0b;
  }
  #paper.actual { width: 216px }
  #paper img { display: block; width: 100%; height: auto }
  .timeline { position: relative; display: grid; align-items: center; height: 36px; margin-top: 10px }
  #strip { position: relative; display: flex; height: 7px }
  #strip span { background: #bfc2c8; box-shadow: inset -1.5px 0 var(--desk) }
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
  .info strong { color: var(--ink); font-size: 16px; letter-spacing: .05em; margin-right: 7px }
  #number { display: inline-block; min-width: 2.5ch; font-weight: 600; font-size: 15px; color: var(--ink) }
  #hold { border-left: 1px solid #c8c8c6; padding-left: 10px; margin-left: 2px }
  .options { justify-content: flex-end }
  button {
    display: grid; place-items: center; border: 0; cursor: pointer; color: inherit;
    min-width: 40px; height: 40px; padding: 0; font: inherit; font-weight: 600;
    background: transparent; border-radius: 50%;
  }
  button:hover { background: #36384f0e }
  .options button { min-width: 56px; height: 32px; border-radius: 5px }
  #play, #speed[aria-pressed="true"] { background: var(--ink); color: var(--paper) }
  #play:hover, #speed[aria-pressed="true"]:hover { background: #494f6a }
  #play.playing .start, #play:not(.playing) .pause { display: none }
  .transport svg { width: 21px; height: 21px; fill: currentColor }
</style>
<main>
  <div class="stage">
    <div id="paper" role="img" aria-label="GLM 逐帧试拍"></div>
  </div>
  <div class="timeline">
    <div id="strip" aria-hidden="true"></div>
    <input id="seek" type="range" min="0" value="0" aria-label="逐帧定位">
  </div>
  <footer>
    <div class="info">
      <svg width="29" height="24" viewBox="0 0 32 26" fill="none" aria-hidden="true">
        <path fill="#34384f" d="M4 13 1 3q6 1 10 5c3-1 7-1 10 0q4-4 10-5l-3 10c3 8-1 13-9 8q-3-2-6 0C5 26 1 21 4 13Z"/>
        <path d="M8 15q2 2.8 5 0m6 0q3 2.8 5 0" stroke="#f6f4ef" stroke-width="1.6" stroke-linecap="round"/>
      </svg>
      <strong>GLM</strong><span>画号 <b id="number"></b></span><span id="hold"></span>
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
    </div>
  </footer>
</main>
<script>(${review.toString()})(${data})</script>
</html>`;
}
