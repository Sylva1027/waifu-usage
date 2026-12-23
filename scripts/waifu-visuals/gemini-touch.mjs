import { mountInteractions, petLimit } from "./diorama-interaction.mjs";
import { approach, balance, hissTrack, pendulum, petTrack, siteFor, tailFrames } from "./gemini-touch-motion.mjs";

// Two zero-size points provide the exact screen basis of the moving metal,
// including both pivots, CSS zoom and the real placement of the dashboard.
function space(parent, x, y) {
  function pin(dx) {
    const point = document.createElement("span");
    point.style.cssText = `position:absolute;width:0;height:0;pointer-events:none;left:${((x + dx) / 214) * 100}%;top:${(y / 724) * 100}%`;
    parent.append(point);
    return point;
  }
  const origin = pin(0),
    axis = pin(100);
  return (p) => {
    const a = origin.getBoundingClientRect(),
      b = axis.getBoundingClientRect();
    const ux = b.x - a.x,
      uy = b.y - a.y;
    const length = Math.hypot(ux, uy);
    const scale = length / 103.68;
    const dx = p.x - a.x,
      dy = p.y - a.y;
    return {
      x: (dx * ux + dy * uy) / length / scale,
      y: (dy * ux - dx * uy) / length / scale,
      origin: a.x,
      scale,
    };
  };
}
function onHead(where, x, y) {
  const inside = (cx, cy, w, h) => ((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 <= 1;
  if (where === "rim") {
    if (inside(-37, -27, 10, 9)) return "ear-left";
    if (inside(3, -38, 10, 8)) return "ear-right";
    if (inside(-16, -25, 26, 19) || inside(-23, -43, 10, 9)) return "head";
  } else if (where === "A") {
    if (inside(-51, -74, 10, 11)) return "ear-left";
    if (inside(-14, -81, 10, 11)) return "ear-right";
    if (inside(-31, -61, 27, 21) || inside(-37, -84, 11, 9)) return "head";
  } else {
    if (inside(-80, -74, 11, 10)) return "ear-left";
    if (inside(-49, -85, 10, 11)) return "ear-right";
    if (inside(-59, -63, 25, 22) || inside(-67, -87, 10, 9)) return "head";
  }
  return null;
}
function surfaces({ backdrop, wall }, rim) {
  const upper = backdrop.querySelector('[data-strand="long"]');
  const lower = upper.querySelector("[data-joint]");
  const shadow = wall.querySelector('[data-shadow="long"]');
  const below = shadow.querySelector("[data-joint]");
  const a = space(upper, 76, 348);
  const c = space(lower, 134, 607);
  const panel = document.querySelector(".chart-panel");
  function sleep(p) {
    const box = rim.node.getBoundingClientRect();
    const scale = box.width / 280;
    return { x: (p.x - box.left) / scale - 140, y: (p.y - box.top) / scale - 130, scale };
  }
  function hit(p, site, curious) {
    if (!site) return;
    const edge = panel.getBoundingClientRect().left;
    if (site !== "rim" && p.x >= edge) return;
    const seat = (site === "rim" ? sleep : site === "A" ? a : c)(p);
    const { x, y, scale } = seat;
    const part = onHead(site, x, y);
    if (part) {
      // Crossing an ear on the way to the crown is common. Only a slower,
      // deliberate rub there should wink. A click is always immediate.
      const ear = part !== "head";
      return {
        site,
        part,
        scale,
        stroke: (ear ? 7 : 5) * scale,
        cursor: "pointer",
        dwell: ear ? 136 : 88,
        speed: (ear ? 0.19 : 0.42) * scale,
        acceptStroke: ear
          ? (start, end) => {
              const inward = (end.x - start.x) * (part === "ear-left" ? 1 : -1);
              return inward < Math.max(2 * scale, Math.abs(end.y - start.y));
            }
          : null,
        right: x > (site === "rim" ? -16 : site === "A" ? -31 : -59),
      };
    }
    if (site === "rim") return;
    const star = site === "A" ? seat : a(p);
    // Follow the long axis of the hollow four-point star. The part tucked
    // behind the skirt is deliberately excluded, as is the chart itself.
    const u = star.x - 0.2 * star.y,
      v = star.y + 0.2 * star.x;
    if (Math.abs(u) / 33 + Math.abs(v) / 52 > 1.08 || (site === "A" && u < -7 && v < 24)) {
      if (!curious) return;
      const dx = x + (site === "A" ? 31 : 59);
      const dy = y + (site === "A" ? 61 : 63);
      const distance = Math.hypot(dx, dy);
      if (distance > 96 || (dy > 21 && Math.abs(dx) < 47)) return;
      const direction = (dx > 0 ? 3 : 0) + (dy < -19 ? 1 : dy > 19 ? 3 : 2);
      return {
        site,
        part: "look",
        passive: true,
        stroke: 12 * scale,
        distance: distance * scale,
        gaze: (site === "A" ? "notice" : "watch") + direction,
      };
    }
    const room = (edge - seat.origin) / scale;
    const limit = site === "A" ? room - 37 : (room + 6) / 1.95;
    const left = Math.min(32, seat.origin / scale - (site === "A" ? 103 : 133));
    const right = Math.min(32, limit);
    if (left < 3) return;
    return {
      site,
      part: "star",
      scale,
      drag: true,
      cursor: "grab",
      left,
      right: Math.max(0, right),
      sign: right < 12 || u >= 0 ? -1 : 1,
    };
  }
  function tilt(angles) {
    upper.style.rotate = shadow.style.rotate = angles ? `${angles.upper.toFixed(3)}deg` : "";
    lower.style.rotate = below.style.rotate = angles ? `${angles.lower.toFixed(3)}deg` : "";
  }
  const angle = () => parseFloat(upper.style.transform.slice(7)) || 0;
  return { hit, tilt, angle };
}

// Each iteration exposes one whole drawing. No skipping drawings to catch
// up. Pointer motion only changes which drawings come next.
function playback(sequence, show, frameDuration) {
  let due = 0;
  return (now) => {
    if (now < due) return true;
    const cel = sequence.next();
    if (cel.done) return false;
    show(cel.value);
    due = Math.max(now - frameDuration / 2, due || now) + frameDuration;
    return true;
  };
}
function glance(zone, play) {
  let gaze = zone.gaze;
  function* watch() {
    for (let n = 0; n < 12; n++) yield gaze;
  }
  return {
    passive: true,
    step: play(watch()),
    stroke(next) {
      if (next.gaze) gaze = next.gaze;
    },
  };
}
function caress(zone, first, pressed, path, play) {
  let x = first.x;
  let right = first.dx ? first.dx > 0 : zone.right;
  const track = petTrack({ ...zone, right });
  let until = first.time + (pressed ? 600 : 0);
  let down = pressed,
    soft = !pressed,
    returning = false;
  const here = (next) => next.part === zone.part && next.site === zone.site;
  function move(p) {
    if (Math.abs(p.x - x) < 4 * zone.scale) return;
    right = p.x > x;
    x = p.x;
    if (Math.hypot(p.x - first.x, p.y - first.y) < 42 * zone.scale) until = p.time + 800;
    else down = false;
  }
  function* respond() {
    yield* path.enter;
    yield* track.enter;
    let side;
    do {
      side = right;
      yield* track.rub(side);
    } while (!zone.quiet && performance.now() < Math.max(until, down ? first.time + 2050 : 0));
    returning = true;
    yield* track.exit(side);
    yield* path.exit();
  }
  return {
    step: play(respond()),
    move,
    canYield: (next) => returning || !here(next),
    up: () => {
      down = false;
    },
    stroke: (next, p) => {
      if (soft && here(next)) move(p);
    },
    press(next, p) {
      if (!here(next)) return false;
      down = true;
      soft = false;
      until = p.time + 800;
      return true;
    },
  };
}
function starTug(zone, first, path, play, tilt, drift) {
  const swing = pendulum(zone);
  swing.press(first, zone.sign);
  const upper = zone.site === "A";
  let state = swing.step(first.time),
    returning = false,
    dragged = false;
  const frames = (name, exposures) => [...exposures].map((n) => name + n);
  function* respond() {
    yield* path.enter;
    // The lower seat feels the pull after it travels through the hinge.
    if (!upper) yield path.seated;
    if (zone.asleep) {
      yield* frames("snooze", "11223322444");
    } else if (!upper) {
      yield* frames("brace", zone.day ? "11344556" : "12234456");
      yield* frames("relax", "1123456");
    } else {
      // A tap can turn into a pull at any point. Once she has gripped
      // the chain, recheck the hand at every exposure. Let a raised tail
      // fall through one intermediate drawing before changing direction.
      yield* frames("alert", zone.day ? "113" : "123");
      for (const cel of [...frames("alert", "4456"), ...frames("recover", "1123456")]) {
        if (dragged) {
          if (cel === "alert6" || cel === "recover1") yield "recover2";
          break;
        }
        yield cel;
      }
    }
    const neutral = upper || zone.asleep ? 0 : Math.max(0, path.tail.indexOf(path.seated));
    let level = 0;
    while (!state.atRest || level !== neutral) {
      if (zone.asleep) yield `snooze${Math.abs(state.v) > 12 ? 4 : 1}`;
      else if (upper) {
        // Wind compensation can still be unwinding after a stationary hold.
        // Only a pull needs a new counter-lean. Cross zero on the real seat.
        level = dragged ? balance(level, state) : 0;
        yield level ? `counter${Math.abs(level) + (level < 0 ? 3 : 0)}` : path.seated;
      } else {
        // Keep the face and grip still while the tail follows through.
        // Walk the arc back to the exact idle drawing interrupted earlier.
        const lift = Math.min(path.tail.length - 1, Math.round(Math.abs(state.v) / 9));
        level += Math.sign(Math.max(neutral, lift) - level);
        yield path.tail[level];
      }
    }
    returning = true;
    yield* path.exit();
  }
  const expose = play(respond());
  return {
    step(now) {
      // Exposing a cel may advance the 12 fps wind. Compensate it before
      // the browser paints this very frame, including while the hand rests.
      const playing = expose(now);
      swing.wind(drift());
      state = swing.step(now);
      tilt(state);
      return playing;
    },
    press(next, p) {
      if (returning || !next.drag) return false;
      swing.press(p, next.sign);
      return true;
    },
    canYield: (next) => !next.drag && Math.abs(state.x) < 2 && Math.abs(state.v) < 9,
    move(p) {
      dragged ||= Math.abs(p.x - first.x) > 3 * zone.scale;
      swing.move(p);
    },
    up: swing.up,
    dispose: () => tilt(null),
  };
}

export function mountGeminiTouch({ scene, art, upper, rim, pose, wind, hold, restore, enabled }) {
  const { signal, frameDuration, backdrop } = scene;
  const { hit, tilt, angle } = surfaces(scene, rim);
  const tail = tailFrames.map((n) => art.takes["idle-c"][n]);
  const stage = upper.stage;
  const pet = petLimit();
  let lastPet = -Infinity,
    lastLook = -Infinity,
    lastResponse = -Infinity;
  return mountInteractions({
    signal,
    enabled,
    hold,
    hit(p) {
      const { take, frame } = pose();
      const curious =
        backdrop.dataset.mode === "dark" &&
        (take === "rest-a" ||
          take === "rest-c" ||
          (take === "swing" && frame >= 75) ||
          (take === "idle-c" && art.takes[take][frame] === art.takes[take][0]));
      return hit(p, siteFor(take, frame), curious);
    },
    begin(zone, first, pressed) {
      const { take, frame, sleep } = pose();
      const day = backdrop.dataset.mode === "light";
      const asleep =
        (take === "nap-c" && frame >= 45 && frame < 205) || (take === "idle-c" && frame >= 71 && frame < 86);
      if (zone.passive && first.time - Math.max(lastLook, lastPet) < 9000) return;
      if (!pressed && first.time - lastResponse < 900) return;
      const gap = first.time - lastPet;
      const quiet = day && !zone.drag && gap > 1000 && gap < 8000 && Math.random() < 0.27;
      if (zone.passive) lastLook = first.time;
      else if (!zone.drag) lastPet = first.time;
      const initialAngle = angle();
      const drift = () => (initialAngle - angle()) * (Math.PI / 180) * 360;
      const path = {
        tail,
        seated: zone.site === "A" ? art.takes.swing[0] : (art.takes[take]?.[frame] ?? tail[0]),
        enter: approach(take, frame, art.takes.swing),
        exit: () => approach(take, Math.min(pose().frame + 1, scene.lastFrame - 1), art.takes.swing).reverse(),
      };
      const name = zone.part;
      stage.dataset.interaction = name;
      const paint = (cel) => {
        stage.dataset.reaction = String(cel);
        if (sleep) {
          const cell = Number(cel.at(-1)) - 1;
          rim.paint({ ...sleep, cell, cel }, frame + 256, art.sheets.get(cel.slice(0, -1)));
          stage.dataset.sprite = cel;
        } else {
          const current = wind(first.time);
          upper.display(take, current, backdrop.dataset.mode, typeof cel === "number" ? cel : art.reactions[cel]);
        }
      };
      const play = (sequence) => playback(sequence, paint, frameDuration);
      if (zone.passive) return glance(zone, play);
      const contact = { ...zone, day, asleep, quiet };
      if (zone.drag) return starTug(contact, first, path, play, tilt, drift);
      return pet(zone, first, pressed, caress(contact, first, pressed, path, play), (entering) => {
        stage.dataset.interaction = "hiss";
        function* protest() {
          if (entering) yield* path.enter;
          yield* hissTrack(zone.site);
          yield* path.exit();
        }
        return { step: play(protest()) };
      });
    },
    restore() {
      if (stage.dataset.interaction !== "look") lastResponse = performance.now();
      delete stage.dataset.interaction;
      delete stage.dataset.reaction;
      restore();
    },
  });
}
