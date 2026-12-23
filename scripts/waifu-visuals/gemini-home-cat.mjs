import { createGeminiPolicy } from "./policy.js";
import { timing as ledge } from "./gemini-ledge-cels.mjs";
import { timing as wake } from "./gemini-wake-cels.mjs";
import { makeRimPainter } from "./rim.js";

const routes = {
  ledge: ledge.frames.slice(0, ledge.sleepLoop),
  sleep: ledge.frames.slice(ledge.sleepLoop),
  wake: wake.frames,
};
const fork = routes.ledge.findIndex((f) => f.sheet);

const asset = (file) => new URL(file, import.meta.url);
function sheet(name) {
  const image = new Image();
  image.src = asset(`${name}.webp`).href;
  return image;
}
export async function readSheets(signal) {
  const response = await fetch(asset("manifest.json"), { signal });
  if (!response.ok) throw Error("Rebuild the Gemini sample with gemini-star-map.mjs --home-art");
  const manifest = await response.json();
  const sheets = new Map();
  for (const sprite of manifest.sprites) {
    for (const region of [sprite.art, sprite.dark, sprite.light]) {
      if (!region || sheets.has(region[0])) continue;
      sheets.set(region[0], sheet(region[0]));
    }
  }
  await Promise.all(Array.from(sheets.values(), (image) => image.decode()));
  return { ...manifest, sheets };
}

function layer(host, kind) {
  const plate = host.querySelector(".gemini-ambient-scene--left");
  const carrier = plate.querySelector(`[data-${kind}="long"]`);
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "pointer-events:none;position:absolute;display:block";
  const ctx = canvas.getContext("2d");
  const joint = carrier.querySelector("[data-joint]");
  function place(attached, [x, y, w, h], width, height, lower) {
    const parent = attached ? carrier : lower ? joint : plate;
    if (lower) {
      // Convert from plate coordinates into the moving lower segment.
      // The seated cat, her grip, and her shadow all inherit both pivots.
      x = (x * 1000 - 296) / 214;
      y *= 960 / 724;
      w *= 1000 / 214;
      h *= 960 / 724;
    }
    if (canvas.parentNode !== parent) parent.append(canvas);
    Object.assign(canvas.style, {
      left: `${x * 100}%`,
      top: `${y * 100}%`,
      width: `${w * 100}%`,
      height: `${h * 100}%`,
    });
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.clearRect(0, 0, width, height);
  }
  return { canvas, plate, ctx, place };
}

// The A cels inherit the real upper pendulum. During a crossing the two
// joints have different angles, so those cels use the whole plate as origin.
export function makePainter({ backdrop, wall, paint, lastFrame }, { sheets, takes, sprites, swingCount }) {
  const actor = layer(backdrop, "strand"),
    cast = layer(wall, "shadow");
  const stage = actor.canvas;
  stage.id = "gemini-home";
  Object.assign(cast.canvas.style, {
    transform: "translate(9px,12px)",
    filter: "brightness(0) blur(4.5px)",
    mixBlendMode: "multiply",
  });
  let lastId, lastTheme, lastLower;
  function display(take, n, theme, response) {
    const wind =
      take === "climb" ? Math.min(lastFrame, Math.max(0, n - 64)) : take === "slide" || take === "swing" ? n : 0;
    if (Number(backdrop.dataset.frame) !== wind) paint(wind);
    const lower = take === "rest-c" || take === "nap-c" || take === "idle-c";
    const id = response ?? takes[take]?.[n] ?? (take === "rest-c" ? takes["idle-c"][0] : takes.swing[0]);
    stage.dataset.take = take;
    stage.dataset.frame = String(n);
    if (id === lastId && lastTheme === theme && lastLower === lower) return;
    lastLower = lower;
    lastId = id;
    lastTheme = theme;
    const sprite = sprites[id];
    const [sheet, x, y, w, h] = sprite.art;
    for (const part of [actor, cast]) part.place(id < swingCount, sprite.pos, w, h, lower);
    cast.ctx.drawImage(sheets.get(sheet), x, y, w, h, 0, 0, w, h);
    cast.canvas.style.opacity = theme === "dark" ? "0.29" : "0.135";
    actor.ctx.drawImage(cast.canvas, 0, 0);
    if (sprite[theme]) {
      const [sheet, sx, sy, pw, ph, dx, dy] = sprite[theme];
      actor.ctx.clearRect(dx, dy, pw, ph);
      actor.ctx.drawImage(sheets.get(sheet), sx, sy, pw, ph, dx, dy, pw, ph);
    }
    stage.dataset.sprite = String(id);
    stage.dataset.mode = theme;
  }
  return { display, stage, shadow: cast.canvas, plate: actor.plate };
}

function start(scene, art) {
  const { root, backdrop, frameDuration, signal } = scene;
  const upper = makePainter(scene, art);
  const { stage, plate } = upper;
  const rim = makeRimPainter(scene, upper, "rim");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const params = new URLSearchParams(location.search);
  const opening = params.get("skin") === "glm" ? null : params.get("start");
  let waitingForRim = opening === "sleep";
  let next;
  const theme = () => backdrop.dataset.mode;
  let part,
    frame = 0,
    timer = 0,
    due = 0,
    remaining = 0,
    span = 1;
  const atC = () => ["slide", "rest-c", "idle-c", "nap-c"].includes(part?.take);
  let loaded = false;
  // Start the swing immediately. Don't commit to the rim until the entire
  // return journey is decoded, even if she changes her mind about sleeping.
  async function loadRim() {
    if (!art.rim?.length) throw Error("Rebuild the Gemini sample with gemini-star-map.mjs --home-art");
    await Promise.all(
      art.rim.map(async (key) => {
        const image = sheet(`rim-${key}`);
        await image.decode();
        if (!signal.aborted) art.sheets.set(key, image);
      }),
    );
    loaded = true;
  }

  function climbInstead() {
    next = createGeminiPolicy();
    return { take: "climb", count: art.takes.climb.length };
  }

  // On a desk where the panel covers the lower star, stay on A. If the
  // window shrinks mid-crossing, finish the move and climb back normally.
  function decide() {
    const bounds = plate.getBoundingClientRect();
    const edge = document.querySelector(".chart-panel").getBoundingClientRect().left;
    const room = bounds.left + bounds.width * 0.428 <= edge;
    if (!part) next = createGeminiPolicy(Math.random, room ? opening : undefined);
    if (!room && atC()) return climbInstead();
    const choice = next(theme(), loaded && rim.reachable());
    if (!room && choice.take === "slide") {
      next = createGeminiPolicy();
      return next(theme());
    }
    return choice;
  }
  function draw() {
    const f = routes[part.take]?.[frame];
    if (!f) {
      upper.display(part.take, frame, theme());
      return;
    }
    rim.paint(f, part.take === "sleep" ? frame + ledge.sleepLoop : frame, art.sheets.get(f.sheet));
    stage.dataset.take = part.take;
    stage.dataset.frame = String(frame);
    stage.dataset.mode = theme();
    if (f.sheet) stage.dataset.sprite = f.cel;
  }
  function show() {
    draw();
    const ids = art.takes[part.take];
    const route = routes[part.take];
    // A sleeping pose can stay up for several seconds without a busy timer.
    span = 1;
    if (route) {
      // During the climb the chain still moves independently of held poses.
      if (part.take !== "ledge")
        while (frame + span < part.count && route[frame + span].cel === route[frame].cel) span++;
    } else if (!ids) span = part.count - frame;
    else if (part.take === "idle-c" || part.take === "nap-c") {
      while (frame + span < part.count && ids[frame + span] === ids[frame]) span++;
    }
    remaining = span * frameDuration;
  }
  function crossing() {
    const f = routes[part?.take]?.[frame];
    return f && f.load > 0 && f.load < 1;
  }
  function playing() {
    return (
      !signal.aborted &&
      !motion.matches &&
      !document.hidden &&
      document.hasFocus() &&
      !root.hasAttribute("data-theme-transition") &&
      backdrop.dataset.ready === "true" &&
      theme() === root.dataset.theme &&
      (!crossing() || rim.reachable())
    );
  }
  function schedule(delay) {
    due = performance.now() + delay;
    timer = window.setTimeout(tick, Math.ceil(delay));
    stage.dataset.running = "true";
  }
  function stop() {
    if (timer) remaining = Math.max(0, due - performance.now());
    clearTimeout(timer);
    timer = 0;
    stage.dataset.running = "false";
  }
  function tick() {
    if (!playing()) return stop();
    const lateness = Math.max(0, performance.now() - due);
    frame += span;
    // Both climbs use identical drawings up to the fork. If scrolling
    // moved the landing away in the meantime, continue naturally to A.
    if (part.take === "ledge" && frame === fork && !rim.reachable()) part = climbInstead();
    if (frame >= part.count) {
      input?.forget();
      part = decide();
      frame = 0;
    }
    show();
    if (!playing()) {
      timer = 0;
      return stop();
    }
    // Never skip the weight transfer, even after an expensive dashboard update.
    schedule(remaining - Math.min(frameDuration / 2, lateness));
  }
  let windStart;
  const input =
    art.reactions &&
    scene.touch?.({
      scene,
      art,
      upper,
      rim,
      enabled: () => !!part && playing(),
      pose: () => ({ take: part.take, frame, sleep: part.take === "sleep" ? routes.sleep[frame] : null }),
      wind(since) {
        if (part.take === "swing")
          frame = Math.min(part.count - 1, windStart + Math.floor((performance.now() - since) / frameDuration));
        return frame;
      },
      hold() {
        stop();
        windStart = frame;
        stage.dataset.running = "true";
      },
      restore() {
        draw();
        if (playing() && !timer) schedule(remaining);
      },
    });
  function sync() {
    if (!playing()) {
      input?.cancel();
      stop();
    }
    if (signal.aborted || waitingForRim || backdrop.dataset.ready !== "true" || !theme()) return;
    if (!part) {
      part = decide();
      // Mount the two chain canvases even if the first visible drawing
      // is on the rim. They are hidden in the very same paint.
      if (part.take === "sleep") upper.display("rest-a", 0, theme());
      show();
    } else if (stage.dataset.mode !== theme()) draw();
    if (playing() && !timer && !input?.active) schedule(remaining);
  }
  const changes = new MutationObserver(sync);
  changes.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-transition"] });
  changes.observe(backdrop, { attributes: true, attributeFilter: ["data-mode", "data-ready"] });
  const options = { signal };
  function reposition() {
    if (!routes[part?.take]?.[frame]?.sheet || backdrop.dataset.ready !== "true") return;
    draw();
    sync();
  }
  for (const event of ["scroll", "resize"]) window.addEventListener(event, reposition, { signal, passive: true });
  for (const event of ["focus", "blur", "pageshow"]) window.addEventListener(event, sync, options);
  document.addEventListener("visibilitychange", sync, options);
  motion.addEventListener("change", sync, options);
  signal.addEventListener(
    "abort",
    () => {
      stop();
      changes.disconnect();
    },
    { once: true },
  );
  sync();
  loadRim()
    .catch((error) => {
      if (!signal.aborted) console.warn("Gemini will stay on the chain", error);
    })
    .finally(() => {
      if (!waitingForRim) return;
      waitingForRim = false;
      sync();
    });
}

export function mountCat(scene) {
  const { signal } = scene;
  readSheets(signal)
    .then((art) => {
      if (!signal.aborted) start(scene, art);
    })
    .catch((err) => {
      if (!signal.aborted) console.error("Gemini preview could not load", err);
    });
}
