import { perform, place, take, pose } from "./route.js";
import { pounceDraw, rigLights, shotLayout } from "./pounce.js";
const pounce = new URL(import.meta.url).searchParams.has("pounce");

const root = document.documentElement;
const args = new URLSearchParams(location.search);
const capture = args.has("capture");
const mode = args.get("route") === "peek" ? "peek" : "normal";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let current;

async function install(layer, signal) {
  const lights = pounce ? rigLights(layer, signal) : null;
  const directory = new URL(pounce ? "./pounce/" : "./art/", import.meta.url);
  const response = await fetch(new URL("manifest.json", directory), { signal });
  if (!response.ok) throw Error("Missing GLM home exposure sheet");
  const manifest = await response.json();
  const { frames, fps, sheet, width, height } = manifest;
  const offset = frames.length - 45;
  const image = new Image();
  image.src = new URL(sheet, directory).href;
  await image.decode();
  if (signal.aborted) return;
  const band = layer.querySelector('[data-pattern="lower"]');
  const shell = document.querySelector(".shell");
  const pane = document.querySelector(".period-comparison-panel");
  const stage = document.createElement("canvas");
  stage.id = "glm-home";
  stage.width = width;
  stage.height = height;
  stage.setAttribute("aria-hidden", "true");
  // Keep the pixels out of the jacquard displacement filter, behind the
  // actual glass and its live content. The canvas never intercepts input.
  stage.style.cssText = `position:fixed;pointer-events:none;z-index:0;contain:strict;width:${width / 2}px;height:${height / 2}px`;
  const ctx = stage.getContext("2d");
  layer.after(stage);
  let layout,
    painting,
    raf = 0;
  const fullShot = pounce ? pounceDraw(ctx, image, manifest, lights) : null;
  function paint(p, frame = p.start) {
    if (held && !capture && p.number !== frames.length) return;
    painting = p;
    if (fullShot) {
      fullShot(p, frame, layout, root.dataset.theme === "light");
      stage.dataset.frame = String(frame);
    } else paintRecovery(p);
    stage.dataset.cel = String(p.number);
    stage.dataset.pose = p.key;
  }
  function paintRecovery(p) {
    const { number, dx } = p;
    const f = frames[number - 1];
    const { x, y } = f;
    ctx.clearRect(0, 0, width, height);
    if (dx) {
      // Only repeated empty-handed steps use the extra stride. The held
      // prop is isolated in the lower left of these particular drawings.
      ctx.drawImage(image, x, y, width, height, dx * 2, 0, width, height);
      ctx.clearRect(84 + dx * 2, 258, 59, 36);
      ctx.drawImage(image, x + 84, y + 258, 59, 36, 84, 258, 59, 36);
    } else ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
    // A soft contact shadow under the last few pixels of the hem, soles
    // and book follows the painted silhouette without displacing the weave.
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    ctx.globalAlpha = 0.34;
    ctx.filter = "brightness(0.08) blur(4px)";
    ctx.drawImage(stage, 0, 260, width, 30, 0, 263, width, 30);
    ctx.restore();
  }
  const clock = perform(
    frames,
    fps,
    paint,
    mode,
    (f) => pounce && f >= (manifest.lightStart ?? 19) && f < (manifest.lightEnd ?? 183),
  );
  const replay = () => clock.go(layout.glass ? mode : "normal");
  function measure() {
    const box = band.getBoundingClientRect();
    const shellBox = shell.getBoundingClientRect();
    const left = pane?.getBoundingClientRect().left || shellBox.left;
    const ground = box.top + box.height / 2;
    layout = (pounce ? shotLayout : place)(left, ground, shellBox.right);
    layout.band = box;
    const { tail, top } = layout;
    stage.style.left = `${layout.left}px`;
    stage.style.top = `${top}px`;
    stage.dataset.view = tail ? "tail" : layout.compact ? "rest" : pounce ? "pounce" : "walk";
    // Attenuate the small part under glass before it reaches the first
    // text column. The real frame supplies its own refraction and shadow.
    const stop = tail ? shellBox.right - layout.left : left - layout.left;
    const mask = tail ? `transparent ${stop - 12}px,black ${stop}px` : `black ${stop + 2}px,transparent ${stop + 27}px`;
    const panes = [...shell.querySelectorAll(".period-comparison-panel,.main-grid>.panel")]
      .map((node) => node.getBoundingClientRect())
      .filter(
        (r) =>
          r.width &&
          r.top < ground &&
          r.bottom > top + 8 &&
          (tail ? Math.abs(r.right - shellBox.right) < 2 : Math.abs(r.left - left) < 2),
      )
      .sort((a, b) => a.top - b.top);
    layout.glass = panes.some((r) => r.top <= top + height / 2 - 88 && r.bottom >= top + height / 2 - 112);
    stage.hidden = box.width === 0 || (tail && !panes.length);
    if (!panes.length) stage.style.maskImage = "none";
    else if (tail) stage.style.maskImage = `linear-gradient(to right,${mask})`;
    else {
      // Outside the real panel bounds, reveal the entire tail as the glass
      // travels with the document. The book and the feet never move on scroll.
      const gaps = panes.map(
        (r) =>
          `black ${r.top - top}px, transparent ${r.top - top + 3}px, transparent ${r.bottom - top - 3}px, black ${r.bottom - top}px`,
      );
      stage.style.maskImage = `linear-gradient(to right,${mask}),linear-gradient(to bottom,${gaps.join(",")})`;
    }
  }
  function sync() {
    if (signal.aborted) return;
    measure();
    if (capture) return;
    const still = Boolean(reduced.matches || layout.tail || layout.compact);
    const paused =
      still || stage.hidden || document.hidden || !document.hasFocus() || root.hasAttribute("data-theme-transition");
    const wasHeld = held;
    held = still;
    clock.pause(paused);
    if (still) paint({ number: frames.length, key: String(frames.length), dx: 0 }, manifest.count - 1);
    else if (wasHeld || pounce) clock.refresh();
  }
  let held = false;
  function schedule() {
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        sync();
      });
  }
  const settings = new MutationObserver(sync);
  settings.observe(root, { attributes: true, attributeFilter: ["data-theme-transition", "data-theme"] });
  const size = new ResizeObserver(schedule);
  for (const target of [shell, band, pane]) if (target) size.observe(target);
  const options = { signal, passive: true };
  for (const key of ["blur", "focus", "pageshow"]) window.addEventListener(key, sync, options);
  for (const key of ["resize", "scroll"]) window.addEventListener(key, schedule, options);
  document.addEventListener("visibilitychange", sync, options);
  reduced.addEventListener("change", sync, options);
  function blocked(target, shortcut = false) {
    return (
      capture ||
      held ||
      stage.hidden ||
      root.hasAttribute("data-theme-transition") ||
      (!shortcut && target.closest("button,a")) ||
      target.closest("input,select,textarea,dialog,[contenteditable],[role=dialog]")
    );
  }
  document.addEventListener(
    "click",
    (event) => {
      if (blocked(event.target) || event.target.closest(".shell") || !painting) return;
      const x = event.clientX - layout.left - (pounce ? 92 : 0),
        y = event.clientY - layout.top - (pounce ? 44 : 0);
      if (x < 0 || x >= 216 || y < 0 || y >= 152) return;
      if (
        layout.glass &&
        painting.number > offset &&
        painting.number < offset + 28 &&
        x >= 42 &&
        x < 74 &&
        y > 127 &&
        y < 147
      )
        clock.touch(true);
      else if (
        painting.number === frames.length &&
        y < 82 &&
        ctx.getImageData(
          Math.floor((event.clientX - layout.left) * 2),
          Math.floor((event.clientY - layout.top) * 2),
          1,
          1,
        ).data[3] > 32
      )
        clock.touch(false);
    },
    options,
  );
  // Preview shortcuts never bind to normal dashboard builds.
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        blocked(event.target, true)
      )
        return;
      if (event.code === "KeyR") replay();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      clock.stop();
      cancelAnimationFrame(raf);
      size.disconnect();
      settings.disconnect();
      stage.remove();
      if (capture) delete window.glmHomeCapture;
    },
    { once: true },
  );
  sync();
  if (capture) {
    const order = take(frames);
    window.glmHomeCapture = pounce ? (frame) => paint(pose(order, frame), frame) : paint;
  } else replay();
}

function syncSkin() {
  const band = root.dataset.skin === "glm" ? document.querySelector("#glm-ambient [data-pattern=lower]") : null;
  if ((current?.band ?? null) === band) return;
  current?.controller.abort();
  current = null;
  if (!band) return;
  const controller = new AbortController();
  current = { band, controller };
  install(band.closest("#glm-ambient"), controller.signal).catch((error) => {
    if (!controller.signal.aborted) console.error(error);
  });
}
const watch = new MutationObserver(watchLayer);
watch.observe(root, { attributes: true, attributeFilter: ["data-skin"] });
watch.observe(document.body, { childList: true });
function watchLayer() {
  const layer = document.getElementById("glm-ambient");
  if (layer) watch.observe(layer, { childList: true });
  syncSkin();
}
watchLayer();
