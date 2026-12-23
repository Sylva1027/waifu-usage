// Distances are CSS pixels on the 1080p reference desk. The upper joint
// follows the pointer on an arc. The bottom section lags, then overtakes it.
// Small steps bound the integration error even on a busy dashboard.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export function pendulum({ left, right, scale }) {
  let x = 0,
    v = 0,
    trail = 0,
    inertia = 0,
    target = 0;
  let last,
    contact,
    previous,
    speed,
    maxDistance,
    direction,
    drift = 0;
  // The clearances are measured at press time. Keep them in screen space
  // as the background moves, always allowing a return to the natural arc.
  const bound = (px) =>
    contact
      ? clamp(px, -left - drift, right - drift)
      : clamp(px, Math.min(0, -left - drift), Math.max(0, right - drift));
  function step(now) {
    let dt = Math.min(0.1, (now - (last ?? now)) / 1000);
    last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 120);
      v += h * (contact ? 1250 * (target - x) - 65 * v : -18 * x - 3.9 * v);
      const next = x + v * h;
      x = bound(next);
      if (x !== next) v = 0;
      inertia += h * (86 * (x - trail) - 14 * inertia);
      trail = bound(trail + inertia * h);
      dt -= h;
    }
    const atRest = !contact && Math.max(Math.abs(x), Math.abs(trail), Math.abs(v) / 4, Math.abs(inertia) / 8) < 0.23;
    if (atRest) x = trail = v = inertia = 0;
    return {
      x,
      v,
      atRest,
      // The pose follows the hand while held and the residual swing after
      // release. Compensating for wind alone mustn't trigger a counter-lean.
      lean: contact ? x + drift : x,
      upper: -Math.asin(x / 360) * (180 / Math.PI),
      lower: (x - trail) * 0.2,
    };
  }
  function press(p, sign) {
    step(p.time);
    previous = p;
    contact = { ...p, origin: x + drift };
    direction = sign;
    target = x;
    speed = maxDistance = 0;
  }
  function move(p) {
    if (!contact) return;
    step(p.time);
    const dx = (p.x - contact.x) / scale;
    const elapsed = p.time - previous.time;
    if (p.x !== previous.x) {
      const delta = (p.x - previous.x) / scale;
      speed = clamp((1000 * delta) / Math.max(12, elapsed), -430, 430);
      previous = p;
    }
    maxDistance = Math.max(maxDistance, Math.abs(dx));
    target = bound(contact.origin + dx - drift);
  }
  function up(p, canceled) {
    if (!contact) return;
    if (!canceled) move(p);
    const tap = maxDistance < 3 && p.time - contact.time < 400;
    contact = null;
    if (canceled) v = 0;
    else if (tap) v = direction * 86;
    else {
      // Account for a flick shorter than a render frame and lose its
      // momentum if the hand stayed still before letting go.
      const carry = clamp(1 - (p.time - previous.time) / 100, 0, 1);
      v = clamp(0.36 * v + (target - x) * 4.8 + 0.18 * carry * speed, -165, 165);
    }
  }
  // Cancel only the carrier's natural drift under a held hand. Let the
  // ambient gust continue everywhere else, and rejoin it on release.
  function wind(px) {
    const change = px - drift;
    drift = px;
    if (!contact || !change) return;
    target = bound(target - change);
    x = bound(x - change);
    trail = bound(trail - change);
  }
  return { step, press, move, up, wind };
}

// Only interrupt poses where all weight has reached a stable support.
// Reserve the short skirt adjustment until the free hand is back on the lap.
export function siteFor(take, frame) {
  if (take === "swing" || take === "rest-a") return "A";
  if (take === "rest-c" || take === "nap-c" || (take === "idle-c" && (frame < 47 || frame >= 70))) return "C";
  if (take === "sleep") return "rim";
  return null;
}

// Signed pose on the counter-lean arc. Use velocity as well as deflection
// so that a brief flick and a slow pull can both get a visible response.
export function balance(level, { lean, v }) {
  const load = lean + 0.19 * v;
  const goal = Math.sign(load) * Math.min(3, Math.round(Math.abs(load) / 7));
  return level + Math.sign(goal - level);
}

// The smaller secondary sway after a pull reaches C. The original idle
// has a clean tail lift before the first blink or hand movement.
export const tailFrames = [0, 14, 17, 19, 22];

// Use the closest drawings on the same arc to approach a neutral grip.
// Sample the wind again on exit: a gust may have passed during a caress.
export function approach(take, frame, swing) {
  if (take !== "swing") return [];
  const forward = [0, 3, 6, 8, 10];
  const backward = [0, 21, 23, 25, 26, 27, 29, 30, 31, 36];
  for (const path of [forward, backward]) {
    const i = path.findIndex((n) => swing[n] === swing[frame]);
    if (i >= 0) {
      if (i === 0) return [];
      if (i < 3) return [swing[path[i - 1]]];
      if (path === forward)
        return path
          .slice(1, i)
          .reverse()
          .map((n) => swing[n]);
      // A deep tuck needs the half-tilt on both entry and release.
      return (i >= 5 ? [25, 23, 21] : [23, 21]).map((n) => swing[n]);
    }
  }
  return [swing[frame === 38 ? 21 : 3]];
}

// Numerals are exposures on a six-drawing sheet, in playback order.
// A held caress can change direction at the closed-eye pose. Returning to
// an open-eyed frame mid-stroke would look like a blink on every pass.
function reel(sheet, exposures) {
  return [...exposures].map((n) => sheet + n);
}
export function hissTrack(site) {
  // Ears flatten before the coat rises. Hold the puffed tail through
  // the exhale, then let the grumpy squint outlast the open mouth.
  const sheet = { A: "prickle", C: "ruffle", rim: "sputter" }[site];
  return reel(sheet, site === "rim" ? "11222334444455544666622111" : "11222334444445554446666632211");
}
export function petTrack({ site, part, day, asleep, quiet, right }) {
  const ear = part !== "head";
  const left = part === "ear-left";
  function clip(sheet, enter, loop, exit, opposite) {
    return {
      enter: reel(sheet, enter),
      rub: (toRight) => reel(opposite && toRight !== right ? opposite : sheet, loop),
      exit: (toRight) => reel(opposite && toRight !== right ? opposite : sheet, exit),
    };
  }
  if (site === "rim") {
    if (quiet) return clip("doze", "11", "222", "211");
    if (ear) return left ? clip("doze", "1123", "3322", "21111") : clip("doze", "1144", "554", "44111");
    return clip("doze", "112211444", "455666655", "54444111");
  }
  if (site === "C") {
    if (asleep || day) {
      const track = quiet
        ? clip("snooze", "1", left ? "221" : "661", "11")
        : ear
          ? left
            ? clip("snooze", "112", "3322", "111")
            : clip("snooze", "116", "5566", "111")
          : clip("snooze", "1122", "24444444", "422111");
      if (!asleep) {
        track.enter.unshift("narrow");
        const close = track.exit();
        track.exit = () => [...close, "narrow"];
      }
      return track;
    }
    if (ear) return left ? clip("twitch", "112", "33332", "2311") : clip("twitch", "445", "66665", "5644");
    return clip(right ? "rub" : "caress", "112344", "455666654", "443322", right ? "caress" : "rub");
  }
  if (day) {
    if (quiet) return clip("drowse", "11", "22", "111");
    if (ear) return clip("drowse", "1223", left ? "55355" : "66366", "3332211");
    return clip("drowse", "112233", "34444444", "43332211");
  }
  if (ear) return clip(left ? "flick" : "jewel", "1123", "344443", "5566");
  return clip(right ? "leanin" : "nuzzle", "112344", "455666654", "443322", right ? "nuzzle" : "leanin");
}
