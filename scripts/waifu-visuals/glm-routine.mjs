import { shotLayout, rigLights, pounceDraw } from "/dev/waifu-visuals/glm-home/pounce.js";
import { pose, take } from "/dev/waifu-visuals/glm-home/route.js";
import { fps, position } from "./glm-routine-cels.mjs";
import { createGlmPolicy } from "./glm-routine-policy.mjs";
import { mountFoxTouch } from "./glm-routine-touch.mjs";

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const params = new URLSearchParams(location.search);

async function loadArt(signal) {
  const directory = new URL(".", import.meta.url);
  const res = await fetch(new URL("manifest.json", directory), { signal });
  if (!res.ok) throw Error("Build the GLM routine atlases first");
  const { poses, story } = await res.json();
  const files = new Set([story.sheet, ...Object.values(poses).map((c) => c.sheet)]);
  const art = new Map();
  await Promise.all(
    [...files].map(async (name) => {
      const image = new Image();
      image.src = new URL(name, directory).href;
      await image.decode();
      art.set(name, image);
    }),
  );
  return { poses, story, art };
}

export function anchors(band, model, chart) {
  const rail = band.getBoundingClientRect();
  const y = Math.round(rail.top + rail.height / 2);
  const a = model.getBoundingClientRect(),
    b = chart.getBoundingClientRect();
  const edge = a.left;
  const shot = shotLayout(edge, y, document.querySelector(".shell").getBoundingClientRect().right);
  const full = !shot.compact;
  // Reserve the rearward sweep of the falling tail and the white tip
  // above the pillow, including in the smaller desktop margins.
  const x = full ? shot.left + 195 : Math.max(88, edge - 69);
  const pillow = full ? shot.left + 146 : Math.max(111, x - 49);
  const clear = edge >= 110 && rail.width > 0;
  return {
    ...shot,
    band: rail,
    edge,
    clear,
    floor: { x, y },
    pillow: { x: pillow, y },
    bedside: { x: pillow - 29, y },
    model: { x: a.left + 2, y: a.top + 5 },
    chart: { x: b.left - 0.5, y: b.top + 10 },
    canPounce: full,
    canClimb: clear && a.top >= 145 && y - a.top >= 150,
    canSummit: b.top >= 152 && a.top - b.top >= 150,
  };
}

async function install(band, signal) {
  const { poses, story, art } = await loadArt(signal);
  if (signal.aborted) return;
  const model = document.querySelector(".period-comparison-panel");
  const chart = document.querySelector(".chart-panel");
  const layer = band.closest("#glm-ambient");
  const stage = document.createElement("canvas");
  stage.id = "glm-home";
  stage.dataset.view = "routine";
  stage.setAttribute("aria-hidden", "true");
  stage.width = story.width;
  stage.height = story.height;
  stage.style.cssText = "position:fixed;top:0;left:0;width:360px;height:210px;pointer-events:none;contain:strict";
  const g = stage.getContext("2d");
  layer.after(stage);
  const order = take(story.frames);
  const lights = rigLights(layer, signal, true);
  const paintStory = pounceDraw(g, art.get(story.sheet), story, lights);
  const opening = params.get("skin") === "gemini" ? null : params.get("start");
  const decide = createGlmPolicy(story, Math.random, opening);
  let layout,
    part,
    head,
    t = 0,
    previous,
    color;
  let raf = 0,
    timer = 0,
    started,
    due,
    continuous;
  const pale = () => root.dataset.theme === "light";

  function next() {
    part = decide(root.dataset.theme, layout);
    if ((part.take === "walk" || part.take === "back") && layout.floor.x - layout.bedside.x < 55) {
      if (layout.floor.x - layout.bedside.x < 18) {
        // Less than a stride. Use the turn to transfer the remaining
        // weight, keeping both feet and the book in the same place.
        const { site, to } = part;
        part = { ...decide(root.dataset.theme, layout), site, to };
      } else {
        part.frames = part.frames.slice(0, part.count / 2);
        part.count = part.frames.length;
      }
    }
    if (stage.dataset.take === "pounce") lights(5280);
    stage.dataset.take = part.take;
    t = 0;
    previous = null;
  }
  function setPosition(x, y, high) {
    stage.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
    // With a short ribbon the sleeping face reaches the panel's clear
    // padding. Keep her in front there, fading only the trailing fur
    // before the first text column.
    const close = !high && layout.compact;
    stage.style.zIndex = high || close ? "3" : "0";
    const feather = part.take === "pounce" ? 2 : close ? 20 : null;
    stage.style.maskImage =
      feather == null
        ? "none"
        : `linear-gradient(to right,black ${layout.edge - x + feather}px,transparent ${layout.edge - x + 27}px)`;
  }
  function shade(radius, level) {
    g.save();
    g.scale(radius, 3.1);
    const gradient = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, `rgba(17,14,37,${level})`);
    gradient.addColorStop(1, "rgba(17,14,37,0)");
    g.fillStyle = gradient;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  }
  function show(override) {
    if (signal.aborted) return;
    const tick = Math.floor(t);
    stage.dataset.mode = root.dataset.theme;
    stage.dataset.frame = String(tick);
    if (part.take === "pounce") {
      head = null;
      const p = pose(order, tick);
      setPosition(layout.left, layout.top, false);
      stage.dataset.site = "floor";
      stage.dataset.cel = `P${p.number}`;
      paintStory(p, tick, layout, pale());
      return;
    }
    const key = override ?? part.frames[tick];
    const point = position(part, t, layout, poses[key]?.head[0]);
    const site = part.land != null && t >= part.land ? part.to : part.site;
    const high = site === "chart" || site === "model";
    const cel = poses[key];
    const [hx, hy] = cel?.head ?? (key === "H" ? [-5.5, -97.25] : [0, -26.5]);
    head = { x: point.x + hx, y: point.y + hy };
    stage.dataset.site = site;
    stage.dataset.cel = key;
    setPosition(point.x - 180, point.y - 170, high || point.flying);
    // During ballistic travel move the one canvas, not the head, hands,
    // book or boots independently. Repaint only on the next exposure.
    const stamp = `${key}-${point.flying ? "air" : site}`;
    if (previous === stamp && color === pale()) return;
    previous = stamp;
    color = pale();
    g.clearRect(0, 0, stage.width, stage.height);
    g.save();
    g.scale(2, 2);
    g.translate(180, 170);
    if (!point.flying) shade(site === "pillow" ? 61 : high ? 21 : 42, pale() ? 0.28 : 0.43);
    if (cel) {
      g.imageSmoothingQuality = "high";
      g.drawImage(art.get(cel.sheet), ...cel.src, ...cel.dest);
    } else {
      const hugging = key === "H";
      const f = hugging ? story.frames.at(-1) : story.frames[Number(key.slice(1)) - 1];
      const [l, u, w, h] = f.region;
      g.drawImage(
        art.get(story.sheet),
        f.x + l,
        f.y + u,
        w,
        h,
        l / 2 - (hugging ? 195 : 146),
        u / 2 - 180,
        w / 2,
        h / 2,
      );
    }
    g.restore();
  }
  function enabled() {
    return (
      !signal.aborted &&
      layout.clear &&
      !reduced.matches &&
      document.hasFocus() &&
      !document.hidden &&
      !root.hasAttribute("data-theme-transition")
    );
  }
  function stop() {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    raf = timer = 0;
    stage.dataset.running = "false";
  }
  // Long holds use a single timeout. The ballistic and walking arcs use
  // sub-frame positions. Never fast-forward over the landing or a handoff.
  function schedule() {
    stop();
    if (!enabled() || input.active) return;
    stage.dataset.running = "true";
    started = performance.now();
    continuous =
      (part.launch != null && t >= part.launch - 2 && t < part.land) || part.take === "walk" || part.take === "back";
    if (continuous) {
      raf = requestAnimationFrame(step);
      return;
    }
    due = Math.floor(t) + 1;
    if (part.frames) {
      const key = part.frames[due - 1];
      while (due < part.count && part.frames[due] === key && due !== part.launch) due++;
    } else {
      const current = pose(order, due - 1);
      if (due < story.lightStart || due > story.lightEnd)
        due = Math.min(due < story.lightStart ? story.lightStart : part.count, current.start + current.hold);
    }
    timer = setTimeout(step, Math.max(0, Math.ceil((1000 * (due - t)) / fps)));
  }
  function step() {
    if (!enabled() || input.active) return stop();
    const elapsed = ((performance.now() - started) * fps) / 1000;
    if (continuous) t += Math.min(1, Math.max(0, elapsed));
    else t = due + Math.min(0.4, Math.max(0, elapsed - (due - t)));
    if (t >= part.count) {
      input.forget();
      next();
    }
    show();
    schedule();
  }
  const input = mountFoxTouch({
    signal,
    stage,
    enabled,
    current: () => ({ part, head }),
    show,
    hold: stop,
    restore() {
      show();
      schedule();
    },
  });
  function sync() {
    layout = anchors(band, model, chart);
    stage.hidden = !layout.clear;
    if (!part) next();
    if (!enabled()) {
      input.cancel();
      stop();
    }
    if (!input.active) {
      show();
      if (!timer && !raf) schedule();
    }
  }
  const changes = new MutationObserver(sync);
  changes.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-transition"] });
  const size = new ResizeObserver(sync);
  for (const el of [band, model, chart, document.querySelector(".shell")]) size.observe(el);
  const options = { signal, passive: true };
  for (const key of ["resize", "scroll", "focus", "blur", "pageshow"]) window.addEventListener(key, sync, options);
  document.addEventListener("visibilitychange", sync, options);
  reduced.addEventListener("change", sync, options);
  signal.addEventListener(
    "abort",
    () => {
      stop();
      changes.disconnect();
      size.disconnect();
      stage.remove();
    },
    { once: true },
  );
  sync();
}
let current;
const watch = new MutationObserver(syncSkin);
function syncSkin() {
  const layer = root.dataset.skin === "glm" ? document.getElementById("glm-ambient") : null;
  if (layer) watch.observe(layer, { childList: true });
  const band = layer?.querySelector('[data-pattern="lower"]') ?? null;
  if ((current?.band ?? null) === band) return;
  current?.controller.abort();
  current = null;
  if (!band) return;
  const controller = new AbortController();
  current = { band, controller };
  install(band, controller.signal).catch((err) => {
    if (!controller.signal.aborted) console.error(err);
  });
}
watch.observe(root, { attributes: true, attributeFilter: ["data-skin"] });
watch.observe(document.body, { childList: true });
syncSkin();
