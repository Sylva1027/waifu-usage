// Exposure sheet on the same 24 Hz time base as the existing pounce.
// The only in-betweens generated at runtime are the viewport positions of
// whole drawings in flight. No rotation, scale tween, head rig or limb warp.
export const fps = 24;
const hold = (key, n) => Array(n).fill(key);
function play(sheet, order, times = 2) {
  return [...order].flatMap((n, i) => hold(sheet + n, typeof times === "number" ? times : times[i]));
}
function strip(...segments) {
  return segments.flat();
}
const hug = "H";
const stand = "pivot6";
const dream = "P1";
const open = "open6";
const edge = "edgeopen6";

const settle = strip(
  play("land", "23456", [2, 2, 3, 2, 2]),
  play("settle", "123456", [2, 2, 2, 2, 2, 2]),
  play("check", "321", [2, 2, 2]),
  hold(stand, 5),
);
// On the upper rim she brings both boots forward and sits back over the
// heels. Leaning into a low landing there would hide the first metric.
const brake = strip(play("brake", "23456", [2, 2, 4, 3, 3]), play("lower", "4321", 3), hold(stand, 5));
const up = [
  strip(hold(stand, 4), play("charge", "123456", [4, 7, 4, 3, 3, 5]), play("leap", "12", [2, 1])),
  strip(play("leap", "3456", [1, 2, 2, 2]), play("float", "123456", [2, 2, 3, 3, 2, 2]), hold("land1", 2)),
];
const down = [
  strip(hold(stand, 4), play("check", "123456", [3, 4, 5, 3, 2, 3]), play("check", "543", 2), hold("drop2", 2)),
  strip(play("drop", "34", [2, 3]), play("fall", "123456", [3, 3, 2, 2, 2, 2]), hold("land1", 1)),
];
const cross = (sheet) => play(sheet, "123456123456", 3);
const clips = {
  look: strip(hold(hug, 3), play("listen", "12345654321", [5, 4, 3, 5, 5, 9, 4, 3, 3, 3, 3]), hold(hug, 3)),
  sit: strip(play("sit", "123456", [3, 3, 3, 4, 3, 5]), play("open", "123456", [3, 3, 3, 3, 4, 5])),
  stand: strip(play("open", "654321", 3), play("sit", "654321", [4, 3, 3, 3, 3, 3]), hold(hug, 5)),
  turn: strip(hold(hug, 3), play("pivot", "123456", [3, 3, 3, 3, 3, 5])),
  return: strip(play("pivot", "654321", [3, 3, 3, 3, 3, 3]), hold(hug, 5)),
  perch: strip(play("perch", "123456", [3, 3, 3, 4, 3, 6]), play("edgeopen", "123456", [3, 3, 3, 3, 4, 5])),
  rise: strip(
    play("edgeopen", "654321", 3),
    hold("perch6", 5),
    play("edgeup", "123456", [3, 4, 3, 3, 3, 3]),
    hold(stand, 4),
  ),
  walk: cross("amble"),
  back: cross("pace"),
  nest: strip(play("fold", "123456", [4, 3, 4, 4, 4, 4]), play("nest", "1234", [4, 4, 3, 5])),
  dream: strip(hold(dream, 26), play("twitch", "12321", [6, 6, 4, 6, 6]), hold(dream, 22)),
};
function shot(take, site, frames, other) {
  return { take, site, frames, count: frames.length, ...other };
}
export function still(site, mode, seconds) {
  const high = site === "chart" || site === "model";
  // At the rim the eyelids are fully shut in drawing 4. In 5–6 she
  // has already lifted her eyes back to the book. Preserve the contact
  // frames at either end, with a single quiet beat inside longer holds.
  const key = { read: high ? edge : open, hug, sleep: dream, pause: stand, nod: high ? "edgedozy4" : "dozy6" }[mode];
  const frames = hold(key, Math.max(1, Math.round(seconds * fps)));
  let beat;
  if (mode === "read" && seconds > 3.8) beat = high ? play("edgedozy", "12356", 2) : play("dozy", "121", [2, 3, 2]);
  if (mode === "nod" && seconds > 5) beat = hold(high ? "edgedozy3" : "dozy5", 9);
  if (mode === "sleep" && seconds > 5.2) beat = play("twitch", "121", [4, 6, 5]);
  if (beat) frames.splice(Math.floor((frames.length - beat.length) * 0.51), beat.length, ...beat);
  return shot(mode, site, frames, { touch: mode === "pause" ? null : mode });
}
export function action(site, take, to) {
  if (take === "jump" || take === "drop") {
    const [start, flight] = take === "jump" ? up : down;
    const approach =
      site === "chart" ? strip(hold(stand, 4), play("lower", "12345654", [3, 4, 5, 3, 3, 4, 2, 2])) : start;
    const air = to === "chart" ? strip(flight.slice(0, -2), hold("brake1", 2)) : flight;
    // The leading foot leaves the rounded corner one beat earlier than
    // the matching take-off from the flat ribbon.
    const launch = approach.length - (to === "chart" ? 1 : 0);
    return shot(take, site, strip(approach, air, to === "chart" ? brake : settle), {
      to,
      launch,
      land: approach.length + air.length,
    });
  }
  const high = site === "model" || site === "chart";
  const prefix = high ? "edge" : "";
  if (take === "page")
    return shot(take, site, strip(play(`${prefix}page`, "123456", [5, 5, 4, 4, 5, 6]), hold(high ? edge : open, 4)), {
      touch: "read",
    });
  if (take === "drowse" || take === "rouse") {
    const close = take === "drowse";
    const frames = high
      ? play("edgedozy", close ? "1234" : "4356", [6, 6, 8, 9])
      : play("dozy", close ? "123456" : "654321", [5, 4, 4, 6, 5, 5]);
    return shot(take, site, frames, { touch: close ? "read" : "nod" });
  }
  return shot(take, site, clips[take], { to, touch: take === "dream" ? "sleep" : take === "look" ? "hug" : null });
}
export function bookend(story, wake) {
  // She draws the mask back over her eyes after she has laid the book flat.
  // For a quiet wake-up she takes it off before pushing herself upright.
  // P21 and P20 carry her hand from the cover up to her cheek. Using
  // the alternate nest5/6 there lifted the hand to the mask twice.
  const cels = story.frames.slice(0, 21).flatMap((f) => hold(`P${f.number}`, Math.min(f.hold, 5)));
  if (wake) return shot("wake", "pillow", strip(cels, [...clips.nest].reverse()));
  return shot("tuck", "pillow", strip(clips.nest, cels.reverse()));
}

export function position(part, time, layout, headX) {
  const a = layout[part.site];
  if (!part.to) return a;
  const b = layout[part.to];
  if (part.take === "pounce") return a;
  if (part.launch == null) {
    const t = Math.min(1, time / part.count);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  const t = Math.max(0, Math.min(1, (time - part.launch) / (part.land - part.launch)));
  // Only two pixels of heel lift before leaving the rounded model
  // corner. The outward push is delivered after the toes have left it.
  const elapsed = time - part.launch;
  const high = part.to === "chart";
  const kick = high
    ? (Math.max(0, Math.min(2, elapsed + 2)) + 9 * Math.max(0, Math.min(1, elapsed))) * Math.max(0, 1 - 9.6 * t * t)
    : 0;
  if (t === 0) return kick ? { x: a.x - kick, y: a.y } : a;
  if (t === 1) return b;
  // Solve y(t) for constant acceleration and clearance above the HIGHER
  // landing. The same equation works in both directions and after scroll.
  const span = Math.abs(b.y - a.y);
  const crown = part.take === "jump" ? 38 : 26;
  const gravity = (Math.sqrt(span + crown) + Math.sqrt(crown)) ** 2;
  const clearance = Math.max(
    0,
    Math.min(
      part.site === "floor" || part.to === "floor" ? 38 : 73,
      Math.min(a.x, b.x) - (part.site === "floor" ? 78 : 87),
    ),
  );
  // The uphill flight leans ahead of the feet (+19), the compact
  // landing folds behind them (-4). Match the whole drawing across the
  // change in viewpoint, so the last airborne cel doesn't snap backwards.
  const reach = Math.max(0, Math.min(1, (elapsed - 5) / (part.land - part.launch - 7)));
  const align = high && headX != null ? 19 - 23 * reach * reach * (3 - 2 * reach) - headX : 0;
  return {
    x: a.x + (b.x - a.x) * t - clearance * Math.sin(Math.PI * t) - kick + align,
    y: a.y + (b.y - a.y) * t - gravity * t * (1 - t),
    flying: true,
  };
}

// Touch sequences start at the exact resting pose. On the third visit
// she folds the book first, tucks her knees, then wraps the tail around.
export function response(site, mode, kind, right = false) {
  const high = site === "model" || site === "chart";
  const prefix = high ? "edge" : "";
  const awake = mode === "nod" ? play(`${prefix}dozy`, high ? "356" : "5432", 2) : [];
  const sheet = mode === "sleep" ? "twitch" : mode === "hug" ? "soft" : `${prefix}pet`;
  if (kind === "book") return strip(awake, action(site, "page").frames, [...awake].reverse());
  if (kind === "curl") {
    const fold = mode === "sleep" ? [] : mode === "hug" ? play("sit", "123456", 3) : play(`${prefix}open`, "54321", 2);
    if (high)
      return strip(
        awake,
        fold,
        play("swaddle", "123456", [3, 3, 3, 3, 3, 4]),
        play("wary", "1234561", [5, 21, 6, 7, 7, 5, 4]),
        play("swaddle", "54321", 4),
        [...fold].reverse(),
        [...awake].reverse(),
      );
    const hide = mode === "sleep" ? "cocoon" : "hide";
    const middle =
      mode === "sleep"
        ? hold(`${hide}6`, 41)
        : strip(hold("hide6", 23), play("peek", "12345621", [4, 4, 4, 7, 5, 6, 4, 4]), hold("hide6", 5));
    return strip(
      awake,
      fold,
      play(hide, "123456", [3, 3, 3, 3, 3, 4]),
      middle,
      play(hide, "54321", [4, 4, 4, 4, 4]),
      [...fold].reverse(),
      [...awake].reverse(),
    );
  }
  if (kind === "notice") return play(sheet, "121", [4, 6, 4]);
  if (kind === "ear")
    return strip(awake, play(sheet, right ? "123211" : "121321", [3, 4, 4, 3, 3, 3]), [...awake].reverse());
  const order = right ? "12345665432" : "12345565432";
  return strip(awake, play(sheet, order, [3, 3, 3, 4, 3, 5, 4, 3, 3, 3, 3]), [...awake].reverse());
}
