import { makeRimPainter } from "./rim.js";
import { readSheets, makePainter } from "./cat.js";
import { timing } from "./gemini-ledge-cels.mjs";

async function loadArt(signal, route) {
  const names = new Set(route.timing.frames.filter((f) => f.sheet).map((f) => f.sheet));
  const images = {};
  await Promise.all(
    [...names].map(async (key) => {
      const image = new Image();
      image.src = new URL(`./${route.art(key)}-${key}.png`, import.meta.url).href;
      await image.decode();
      if (signal.aborted) return;
      if (image.width !== 1536 || image.height !== 1024) throw Error(`Wrong cel size ${key}`);
      images[key] = route.prepare?.(image, key) ?? image;
    }),
  );
  return images;
}
function perform(scene, art, images, route) {
  const { timing, capture } = route;
  const { signal, root, backdrop, frameDuration } = scene;
  const { node, paint } = makeRimPainter(scene, makePainter(scene, art), route.name);
  const preview = new URLSearchParams(location.search).has("capture");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let timer,
    frame = 0;
  const options = { signal };
  const redraw = () => {
    const f = timing.frames[frame];
    paint(f, frame, images[f.sheet]);
  };
  function advance() {
    timer = 0;
    frame = frame === timing.count - 1 ? route.repeat : frame + 1;
    redraw();
    sync();
  }
  function sync() {
    clearTimeout(timer);
    if (backdrop.dataset.ready !== "true" || signal.aborted) return;
    if (node.dataset.frame === undefined) redraw();
    if (
      !preview &&
      !document.hidden &&
      document.hasFocus() &&
      !root.hasAttribute("data-theme-transition") &&
      !reduced.matches &&
      backdrop.dataset.mode === root.dataset.theme
    ) {
      timer = setTimeout(advance, frameDuration);
      node.dataset.running = "true";
    } else node.dataset.running = "false";
  }
  if (preview)
    window[capture] = (n) => {
      frame = n;
      redraw();
    };
  else {
    window.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key.toLowerCase() !== "r" ||
          e.repeat ||
          e.metaKey ||
          e.altKey ||
          e.ctrlKey ||
          e.target.closest("input,select,textarea,[contenteditable],dialog,[role=dialog]")
        )
          return;
        window.scrollTo({ top: 0, behavior: "instant" });
        frame = 0;
        redraw();
        sync();
      },
      options,
    );
    for (const key of ["focus", "blur", "pageshow"]) window.addEventListener(key, sync, options);
    for (const key of ["scroll", "resize"]) window.addEventListener(key, redraw, { signal, passive: true });
    document.addEventListener("visibilitychange", sync, options);
    reduced.addEventListener("change", sync, options);
  }
  const observer = new MutationObserver(() => {
    if (backdrop.dataset.ready === "true") redraw();
    sync();
  });
  observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-transition"] });
  observer.observe(backdrop, { attributes: true, attributeFilter: ["data-ready", "data-mode"] });
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      observer.disconnect();
      if (preview) delete window[capture];
    },
    { once: true },
  );
  sync();
}

export function mountRoute(scene, route) {
  const { signal } = scene;
  Promise.all([readSheets(signal), loadArt(signal, route)])
    .then(([art, images]) => {
      if (!signal.aborted) perform(scene, art, images, route);
    })
    .catch((error) => {
      if (!signal.aborted) console.error(`Gemini ${route.name} preview`, error);
    });
}

export function mountCat(scene) {
  mountRoute(scene, { name: "ledge", art: () => "ledge", timing, repeat: timing.sleepLoop, capture: "drawLedge" });
}
