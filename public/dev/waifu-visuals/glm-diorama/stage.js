import { scene } from "./camera.js";
import { PERIOD, chapters } from "./keys.js";
import { clamp, d } from "./ink.js";
import { loadArt } from "./portrait.js";
import { pulse } from "./motion.js";

const $ = (id) => document.getElementById(id);
const el = document.documentElement;
const stage = $("stage"),
  range = $("time");
const views = [...document.querySelectorAll("[data-mode]")];
const endings = [...document.querySelectorAll("[data-end]")];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const files = window.glmFiles ?? {
  art: "./glm-chibi-v1.png",
  dark: "../../../skin-ambient/glm/jacquard-dark.webp",
  light: "../../../skin-ambient/glm/jacquard-light.webp",
};
const speeds = [1, 0.5, 0.25, 2];
const marks = [
  [0, "打盹"],
  [1.88, "掀眼罩"],
  [3.12, "扑光"],
  [5.25, "偷看"],
  [6.43, "折返"],
  [10.65, "捡书"],
  [13.8, "抱书"],
  [15.3, "犯困"],
  [17.88, "放书"],
  [PERIOD, "入睡"],
];
const offline = !!files.homeDark;
const framed = !!el.dataset.preview;
if (!offline && !framed) views[2].hidden = true;
const nextFrame = 1 / 60;
let playing = !reduced.matches;
let speed = 0,
  time = playing ? 0 : 13.8,
  catchLight = false,
  light = false;
let frameId = 0,
  previous = null,
  deadline = 0,
  mode = "close",
  portrait = true,
  strip = false;
let touchTime = null,
  bookTime = null,
  focusTimer,
  look,
  clock,
  rendered,
  backplate,
  preview,
  homeTheme;
let held = -1;
let bookOffset = 0,
  drag = null,
  skipClick = false;
const buttons = marks.map(([t, label]) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.style.left = `${(t / PERIOD) * 100}%`;
  b.title = `${label} · ${t.toFixed(2)} s`;
  b.addEventListener("click", () => seek(t));
  $("marks").append(b);
  return b;
});

function symbol(id, icon, title) {
  const b = $(id);
  b.querySelector("use").setAttribute("href", `#${icon}`);
  b.title = title;
  b.setAttribute("aria-label", title);
}
function home() {
  if (mode !== "home") return;
  const host = $("screen");
  const width = Math.max(1920, stage.clientWidth, (stage.clientHeight * 16) / 9);
  backplate = { width, height: (width * 9) / 16 };
  if (offline) {
    if (homeTheme !== light) {
      homeTheme = light;
      host.style.background = `url("${light ? files.homeLight : files.homeDark}") left bottom no-repeat`;
    }
    host.style.backgroundSize = `${width}px auto`;
  } else if (framed) {
    if (!preview) {
      preview = document.createElement("iframe");
      preview.src = "/?scene=parent";
      preview.title = "GLM · 首页实寸";
      preview.style.cssText = "position:absolute;bottom:0;left:0";
      host.append(preview);
      preview.addEventListener("load", () => {
        preview.contentWindow.addEventListener("glm-ready", paint);
        paint();
      });
    }
    preview.style.width = `${width}px`;
    preview.style.height = `${backplate.height}px`;
  }
}
function updateTime() {
  range.value = String(time);
  $("ruler").style.setProperty("--position", `${(time / PERIOD) * 100}%`);
  $("elapsed").textContent = time.toFixed(2).padStart(5, "0");
  const chapter = chapters.findLast(([t]) => rendered.t >= t)?.[1] ?? "打盹";
  const name = chapter === "落地" || chapter === "偷看" ? (catchLight ? "抓住了" : "扑空了") : chapter;
  if ($("chapter").textContent !== name) $("chapter").textContent = name;
  range.setAttribute("aria-valuetext", `${name} ${time.toFixed(2)}秒`);
  const index = marks.findLastIndex(([t]) => time >= t);
  if (index !== held) {
    buttons[held]?.classList.remove("active");
    buttons[index]?.classList.add("active");
    held = index;
  }
}
function paint() {
  if (!clock) return;
  const dpr = Math.min(devicePixelRatio, 2.5);
  const width = Math.round(stage.clientWidth * dpr),
    height = Math.round(stage.clientHeight * dpr);
  if (!width || !height) return;
  if (stage.width !== width || stage.height !== height) {
    stage.width = width;
    stage.height = height;
    home();
  }
  let touch = 0;
  if (touchTime !== null) {
    const elapsed = (performance.now() - touchTime) / 1000;
    touch = pulse(elapsed, 0, 0.098, 0.48);
    if (elapsed >= 0.48) touchTime = null;
  }
  const age = (performance.now() - bookTime) * 0.001;
  const guard = bookTime === null ? 0 : pulse(age, 0, 0.16, 0.76);
  if (age > 0.76) bookTime = null;
  const sceneLook = mode === "compare" ? undefined : look;
  rendered = clock.paint(time, {
    dpr,
    mode,
    light,
    catchLight,
    touch,
    guard,
    bookOffset: mode === "home" ? 0 : bookOffset,
    look: sceneLook,
    strip,
    portrait,
    backplate,
  });
  if (mode === "home" && preview) preview.contentWindow.glmClock?.(time, light);
  updateTime();
}
function canTick() {
  return !document.hidden && document.hasFocus() && (playing || touchTime !== null || bookTime !== null);
}
function tick(now) {
  frameId = 0;
  if (!canTick()) {
    previous = null;
    return;
  }
  if (previous !== null && now + 0.55 < deadline) {
    frameId = requestAnimationFrame(tick);
    return;
  }
  const interval = 1000 / 60;
  deadline = previous === null ? now + interval : Math.max(now, deadline + interval);
  if (previous !== null && playing) time = (time + (now - previous) * 0.001 * speeds[speed]) % PERIOD;
  previous = now;
  paint();
  if (canTick()) frameId = requestAnimationFrame(tick);
}
function refresh() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
  previous = null;
  symbol("start", playing ? "pause" : "play", playing ? "暂停 (空格)" : "播放 (空格)");
  paint();
  if (canTick()) frameId = requestAnimationFrame(tick);
}
function seek(t, resume = false) {
  time = clamp(t, 0, PERIOD);
  playing = resume;
  touchTime = null;
  bookTime = null;
  look = null;
  refresh();
}
function toggle() {
  playing = !playing;
  refresh();
}
function ending(taken) {
  catchLight = taken;
  for (const b of endings) b.setAttribute("aria-pressed", String((b.dataset.end === "catch") === catchLight));
  if (time > 6.82) seek(2.42, playing);
  else paint();
}
function pace() {
  speed = (speed + 1) % speeds.length;
  $("speed").textContent = `${speeds[speed]}×`;
  previous = null;
}
function invoke(modeName) {
  if (mode === modeName) return;
  mode = modeName;
  el.dataset.view = mode;
  look = null;
  backplate = null;
  for (const b of views) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  $("compareLabels").hidden = $("zoom").hidden = mode !== "compare";
  if (mode === "compare") {
    portrait = true;
    $("zoom").textContent = "看全身";
    seek(13.8);
  } else {
    home();
    refresh();
  }
}
function theme() {
  light = !light;
  el.dataset.theme = light ? "light" : "dark";
  symbol("theme", light ? "moon" : "sun", light ? "深色" : "浅色");
  home();
  paint();
}
function showExit() {
  if (!strip) return;
  $("return").classList.remove("sleep");
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => $("return").classList.add("sleep"), 1900);
}
function full() {
  strip = !strip;
  el.toggleAttribute("data-focus", strip);
  $("return").hidden = !strip;
  showExit();
  home();
  refresh();
}
function aim(e) {
  if (!clock || mode === "compare") return null;
  const rect = stage.getBoundingClientRect();
  return clock.toWorld(e.clientX - rect.left, e.clientY - rect.top);
}
function hit(point) {
  if (!point || !rendered) return;
  if (d(point, rendered.book) < 12.5) {
    if (time < 2.93) return "book";
    if (mode === "close" && time > 3.8 && time < 7.42) return "slide";
  }
  if (d(point, rendered.head) < 37) return "head";
}
stage.addEventListener("pointerdown", (e) => {
  skipClick = false;
  const point = aim(e);
  const part = hit(point);
  if (e.button !== 0 || mode !== "close" || (part !== "book" && part !== "slide")) return;
  stage.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, x: point[0], initial: bookOffset, resume: playing };
  playing = false;
  refresh();
});
function drop(e) {
  if (!drag || drag.id !== e.pointerId) return;
  if (e.type === "pointercancel") bookOffset = drag.initial;
  playing = drag.resume;
  drag = null;
  stage.style.cursor = "default";
  refresh();
}
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) stage.addEventListener(name, drop);
stage.addEventListener("pointermove", (e) => {
  showExit();
  const point = aim(e);
  if (drag && point) {
    const delta = point[0] - drag.x;
    if (!skipClick && Math.abs(delta) < 1) return;
    skipClick = true;
    stage.style.cursor = "grabbing";
    bookOffset = clamp(drag.initial + delta, -16, 20);
    paint();
    return;
  }
  const part = hit(point);
  stage.style.cursor =
    mode === "close" && (part === "book" || part === "slide") ? "grab" : part ? "pointer" : "default";
  if (!point || !rendered || reduced.matches || !playing) return;
  const distance = d(point, rendered.head);
  look = [...point, clamp((89 - distance) / 43)];
});
stage.addEventListener("pointerleave", () => {
  look = null;
});
stage.addEventListener("click", (e) => {
  if (skipClick) {
    skipClick = false;
    return;
  }
  const part = hit(aim(e));
  if (part === "book") {
    ending(!catchLight);
    if (!reduced.matches) {
      bookTime = performance.now();
      refresh();
    }
  }
  if (part === "head" && !reduced.matches) {
    touchTime = performance.now();
    refresh();
  }
});
$("start").addEventListener("click", toggle);
$("replay").addEventListener("click", () => seek(0, true));
$("prev").addEventListener("click", () => seek(time <= 0 ? PERIOD - nextFrame : time - nextFrame));
$("next").addEventListener("click", () => seek(time >= PERIOD ? nextFrame : time + nextFrame));
$("speed").addEventListener("click", pace);
$("theme").addEventListener("click", theme);
$("focus").addEventListener("click", full);
$("return").addEventListener("click", full);
$("zoom").addEventListener("click", () => {
  portrait = !portrait;
  $("zoom").textContent = portrait ? "看全身" : "看五官";
  paint();
});
for (const b of views) b.addEventListener("click", () => invoke(b.dataset.mode));
for (const b of endings) b.addEventListener("click", () => ending(b.dataset.end === "catch"));
range.addEventListener("input", () => seek(Number(range.value)));
range.addEventListener("pointerdown", () => {
  playing = false;
  refresh();
});
window.addEventListener("keydown", (e) => {
  if (drag || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  if ($("keys").matches(":popover-open")) return;
  if (e.code === "Escape" && strip) full();
  const action = {
    Space: toggle,
    KeyR: () => seek(0, true),
    ArrowRight: () => $("next").click(),
    ArrowLeft: () => $("prev").click(),
    KeyS: pace,
    KeyC: () => ending(!catchLight),
    KeyF: full,
    Home: () => seek(0),
    End: () => seek(PERIOD),
  }[e.code];
  if (!action) return;
  e.preventDefault();
  if (!e.repeat || e.code.startsWith("Arrow")) action();
});
function suspend() {
  if (document.hidden || !document.hasFocus()) {
    look = null;
    touchTime = null;
    bookTime = null;
  }
  refresh();
}
for (const event of ["focus", "blur", "pageshow"]) window.addEventListener(event, suspend);
document.addEventListener("visibilitychange", suspend);
reduced.addEventListener("change", () => {
  if (reduced.matches) seek(13.8);
});
async function boot() {
  const [art, dark, pale] = await Promise.all([files.art, files.dark, files.light].map(loadArt));
  clock = scene(stage, art, { dark, light: pale });
  new ResizeObserver(() => {
    home();
    paint();
  }).observe(stage);
  const initial = location.hash.slice(1);
  if (initial === "compare" || (initial === "home" && (offline || framed))) invoke(initial);
  refresh();
  el.dataset.ready = "true";
}
void boot();
