import { patterns } from "../../../skin-ambient/glm/patterns.js";
import { loadArt } from "./portrait.js";
import { painter, clamp, d } from "./ink.js";
import { performer } from "./performer.js";
import { story, TRACK } from "./story.js";
import { pulse } from "./motion.js";
import { PERIOD, ANCHOR, LIGHT_START } from "./keys.js";

const root = document.documentElement;
const child = new URLSearchParams(location.search).get("scene") === "parent";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const model = new URL("./glm-chibi-v1.png", import.meta.url);
let mounted;

// The existing scene creates the actual WAAPI lamps and running threads.
// Scrub that pass on the preview clock. Never dispatch an achievement.
// An inactive iframe or a return from reduced motion may have no live pass.
// In that case sample just the visible lower row from the same cells.
function lowerRow(layer) {
  const band = layer.querySelector("[data-pattern=lower]");
  const nodes = [...band.querySelectorAll(".glm-lamp")];
  const cells = patterns.lower.cells;
  const beat = cells.map(([x, , end], i) => 0.035 + 0.465 * ((x + end) / 3200 + (i + 0.5) / cells.length));
  const duration = 1760;
  const thread = band
    .querySelector(".glm-running-thread")
    .animate([{ transform: "translateX(-100%)" }, { transform: "translateX(435%)" }], { delay: duration, duration });
  return [
    thread,
    ...nodes.map((lamp, i) => {
      const before = i ? (beat[i - 1] + beat[i]) / 2 : 0.035;
      const after = i === beat.length - 1 ? 0.965 : (beat[i] + beat[i + 1]) / 2;
      return lamp.animate(
        [
          { opacity: 0, easing: "cubic-bezier(0.29, 0, 0.63, 1)" },
          { opacity: 0.86, offset: 0.47, easing: "cubic-bezier(0.34, 0, 0.52, 1)" },
          { opacity: 0 },
        ],
        { delay: duration * (1 + before), duration: duration * (after - before) },
      );
    }),
  ];
}
function lamps(layer) {
  let pass = [],
    fallback = false,
    last = -1;
  function clearFallback() {
    if (!fallback) return;
    for (const a of pass) a.cancel();
    pass = [];
    fallback = false;
  }
  function illuminate(t) {
    if (t === null) {
      // Give an in-progress pass back to the dashboard when space runs out.
      clearFallback();
      for (const a of pass) {
        if (!reduced.matches && a.playState === "paused" && !document.hidden && document.hasFocus()) a.play();
      }
      pass = [];
      return;
    }
    const now = clamp((t - LIGHT_START) * 1000, 0, 5280);
    if (!pass.length || pass[0].playState === "idle") {
      pass = layer
        .getAnimations({ subtree: true })
        .filter((a) => a.effect.target.matches(".glm-lamp,.glm-running-thread"));
      fallback = !pass.length;
      if (fallback) pass = lowerRow(layer);
      last = -1;
    }
    if (now === last && pass[0].playState === "paused") return;
    for (const a of pass) {
      if (a.playState !== "paused") a.pause();
      a.currentTime = now;
    }
    last = now;
  }
  return { illuminate, clearFallback };
}

function install(layer) {
  const controller = new AbortController(),
    { signal } = controller;
  const { illuminate, clearFallback } = lamps(layer);
  const stage = document.createElement("canvas");
  const ctx = stage.getContext("2d");
  const p = painter(ctx);
  stage.id = "glm-rehearsal";
  stage.style.cssText = "position:fixed;left:0;bottom:0;pointer-events:none;z-index:0;contain:strict";
  stage.setAttribute("aria-hidden", "true");
  const shell = document.querySelector(".shell");
  let clock = 0,
    previous = null,
    raf = 0,
    deadline = 0,
    tap = null,
    bookTap = null,
    look = null,
    draw,
    state,
    layout,
    catchLight = false;
  function set(t, pale) {
    if (pale !== undefined && (root.dataset.theme === "light") !== pale) {
      const toggle = document.getElementById("themeToggle");
      if (toggle && !toggle.disabled && !root.hasAttribute("data-theme-transition")) toggle.click();
    }
    illuminate(reduced.matches || layout?.small ? null : t);
    if (child || !draw || !layout.visible) return;
    const { width, height, scale, x0, floor, spacing, small } = layout;
    const touch = tap === null ? 0 : pulse((performance.now() - tap) * 0.001, 0, 0.103, 0.48);
    if (tap !== null && performance.now() - tap > 480) tap = null;
    const guard = bookTap === null ? 0 : pulse((performance.now() - bookTap) * 0.001, 0, 0.16, 0.76);
    if (bookTap !== null && performance.now() - bookTap > 760) bookTap = null;
    state = story(small ? 0 : reduced.matches ? 13.8 : t, { look, catchLight, touch, guard, spacing });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(x0, floor);
    draw(p, state, root.dataset.theme === "light");
  }
  function measure() {
    const band = layer.querySelector("[data-pattern=lower]");
    const box = band?.getBoundingClientRect();
    const space = Math.max(0, Math.floor(shell.getBoundingClientRect().left) - 7);
    const visible = space >= 142 && !!box;
    const small = space < 211;
    const target = box ? box.left + (box.width * 426.8) / 1600 : ANCHOR;
    const y = box ? box.top + box.height * 0.5 + innerHeight * 0.025 : innerHeight * 0.976;
    const x0 = small ? 0 : clamp(target - ANCHOR, 0, space - 210);
    const height = 192,
      width = Math.min(space, Math.ceil(x0 + 284));
    const scale = Math.min(devicePixelRatio, 2.5);
    layout = {
      x0,
      visible,
      small,
      spacing: box ? box.width / 857.6 : 1,
      scale,
      width,
      height,
      floor: height - innerHeight + y - TRACK,
    };
    stage.width = Math.ceil(width * scale);
    stage.height = Math.ceil(height * scale);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    stage.hidden = !visible;
  }
  function run(now) {
    raf = 0;
    if (previous !== null && now + 0.55 < deadline) {
      raf = requestAnimationFrame(run);
      return;
    }
    const rate = clock < 0.95 || clock > 19.35 ? 15 : clock > 2.65 && clock < 4.48 ? 60 : 30;
    deadline = previous === null ? now + 1000 / rate : Math.max(now, deadline + 1000 / rate);
    if (previous !== null) {
      clock += (now - previous) / 1000;
      if (clock >= PERIOD) {
        clock %= PERIOD;
        catchLight = !catchLight;
      }
    }
    previous = now;
    set(clock);
    raf = requestAnimationFrame(run);
  }
  function resume() {
    if (signal.aborted) return;
    cancelAnimationFrame(raf);
    raf = 0;
    previous = null;
    // A theme change or refocus can restore the real ambient pass. Never
    // run its newly mounted lamps on top of a paused preview substitute.
    clearFallback();
    measure();
    if (child) {
      window.dispatchEvent(new Event("glm-ready"));
      return;
    }
    set(clock);
    if (
      !reduced.matches &&
      !document.hidden &&
      document.hasFocus() &&
      !root.hasAttribute("data-theme-transition") &&
      layout.visible &&
      !layout.small
    ) {
      raf = requestAnimationFrame(run);
    }
  }
  function point(event) {
    if (
      !state ||
      !layout.visible ||
      event.clientX > layout.width ||
      event.target.closest(".shell,dialog,button,a,input")
    )
      return null;
    return [event.clientX - layout.x0, event.clientY - innerHeight + layout.height - layout.floor];
  }
  function aim(event) {
    const at = point(event);
    look = at ? [...at, clamp((74 - d(at, state.head)) / 37)] : null;
  }
  function interact(event) {
    const at = point(event);
    if (!at || reduced.matches || layout.small) return;
    if (clock < 2.93 && d(at, state.book) < 12.5) {
      catchLight = !catchLight;
      bookTap = performance.now();
      return;
    }
    if (d(at, state.head) < 37) tap = performance.now();
  }
  const observe = new MutationObserver(resume);
  observe.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-transition"] });
  const resize = new ResizeObserver(resume);
  resize.observe(shell);
  if (child) {
    window.glmClock = set;
    window.dispatchEvent(new Event("glm-ready"));
  } else {
    layer.after(stage);
    loadArt(model).then((art) => {
      if (signal.aborted) return;
      draw = performer(art);
      resume();
    });
    document.addEventListener("pointermove", aim, { signal, passive: true });
    document.addEventListener("click", interact, { signal, passive: true });
    for (const event of ["focus", "blur", "resize", "pageshow"]) window.addEventListener(event, resume, { signal });
    document.addEventListener("visibilitychange", resume, { signal });
    reduced.addEventListener("change", resume, { signal });
    resume();
  }
  return {
    layer,
    dispose() {
      controller.abort();
      cancelAnimationFrame(raf);
      observe.disconnect();
      resize.disconnect();
      stage.remove();
      illuminate(null);
      if (child) delete window.glmClock;
    },
  };
}
function sync() {
  const layer = root.dataset.skin === "glm" ? document.getElementById("glm-ambient") : null;
  if (layer === mounted?.layer) return;
  mounted?.dispose();
  mounted = null;
  if (layer?.querySelector(".glm-lamp")) mounted = install(layer);
}
const watch = new MutationObserver(sync);
watch.observe(root, { attributes: true, attributeFilter: ["data-skin"] });
watch.observe(document.body, { childList: true, subtree: true });
sync();
