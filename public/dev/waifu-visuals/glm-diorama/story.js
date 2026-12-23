import { contacts } from "./turn.js";
import { ANCHOR, IMPACT, LIGHT_START, PERIOD } from "./keys.js";
import { pose, hold, pulse, ring } from "./motion.js";
import { clamp, mix, ramp, between } from "./ink.js";

// Lower GLM band, columns three and four. Measured at the visible center
// of the cloth-filtered diamonds on the 1920 × 1080 reference dashboard.
export const PREVIOUS = LIGHT_START + 2.185;
export const PEAK = LIGHT_START + 2.3525;
export const TRACK = -8.05;
const SPEED = (ANCHOR - 90.5) / (PEAK - PREVIOUS);
const RELEASE = 6.12;
export function storyTime(t, caught) {
  // Start a successful leap earlier, preserving both its duration and arc.
  return t + (caught ? (IMPACT - PEAK) * hold(t, 2.22, 2.91, 3.64, 4.24) : 0);
}

function pockets(s) {
  const [left, right] = s.hands;
  const [x, y] = between(left, right, 0.5);
  return [x, y - 1.2];
}
function escaped(u, x, y) {
  const v = clamp(u / 0.55);
  const dx = 85 * v + 46 * v * v + Math.max(0, u - 0.55) * SPEED;
  return [x + dx, mix(y, TRACK, v * v) - 30 * 4 * v * (1 - v)];
}
export function beam(t, s, options) {
  const { catchLight, target = ANCHOR, spacing = 1 } = options;
  const speed = SPEED * spacing;
  const head = (t0) => [target + (t0 - PEAK) * speed, TRACK];
  const shimmer = 0.92 + 0.08 * Math.sin(57 * t);
  if (t < 2.46) return null;
  if (t < PEAK || !catchLight) {
    const power = hold(t, 2.46, 2.8, 3.72, 4.2);
    if (!power) return null;
    return { point: head(t), path: (dt) => head(t - dt), power, hot: shimmer, locked: 0 };
  }
  const grip = ramp(t, PEAK, PEAK + 0.23);
  const locked = 1 - ramp(t, RELEASE, RELEASE + 0.12);
  if (t < RELEASE) {
    const point = between([target, TRACK], pockets(s), grip);
    return { point, path: (dt) => (t - dt < PEAK ? head(t - dt) : point), power: 1, hot: shimmer, locked: grip };
  }
  if (t > 7.15) return null;
  const start = pockets(pose(RELEASE, options));
  const path = (dt) => escaped(t - RELEASE - dt, ...start);
  return { point: path(0), path, power: 1 - ramp(t, 6.73, 7.15), hot: shimmer, locked };
}

export function story(seconds, options = {}) {
  const t = clamp(seconds, 0, PERIOD);
  const s = pose(storyTime(t, options.catchLight), options);
  s.time = t;
  s.impact = s.t - IMPACT;
  s.lamp = beam(t, s, options);
  s.target = options.target ?? ANCHOR;
  s.spacing = options.spacing ?? 1;
  s.caught = !!options.catchLight;
  // An early tap leaves the book on its physical support. The little
  // defensive hug settles before the uninterruptible take-off.
  s.guard = (options.guard ?? 0) * (1 - ramp(s.t, 2.66, 2.94));
  if (s.guard > 0) {
    const k = s.guard;
    s.head[0] += 2.1 * k;
    s.head[1] += 1.83 * k;
    s.tilt -= 0.1 * k;
    for (const [i, hand] of s.hands.entries()) {
      const press = i ? k : k * (1 - ramp(t, 1.41, 1.76));
      hand[0] = mix(hand[0], s.book[0] + (i ? 2.52 : -2.52), press);
      hand[1] = mix(hand[1], s.book[1] - 3.52, press);
    }
    s.leftEar += 0.31 * k;
    s.rightEar -= 0.24 * k;
  }
  const tracking = hold(s.t, 2.5, 2.78, 3.38, 3.61);
  s.lookY = mix(s.lookY, 1, tracking);
  s.rebound = ring(s.t, IMPACT, 4.86, 11);
  if (options.look) {
    const [x, y, intensity] = options.look;
    const notice = intensity * (1 - s.mask) * hold(s.t, 4.8, 5.3, 18.01, 18.42);
    s.gaze = mix(s.gaze, clamp((x - s.head[0]) / 38, -1, 1), notice);
    s.lookY = mix(s.lookY, clamp((y - s.head[1]) / 47, -1, 1), notice);
  }
  if (s.caught) {
    const watching = hold(t, 4.34, 4.83, 5.81, 6.17);
    s.lookY = mix(s.lookY, 0.94, watching);
    s.gaze = mix(s.gaze, 0.03, watching);
    s.smile += 0.3 * watching;
  }
  s.footfall = 0;
  for (const [i, contact] of [...contacts.slice(1), 12.815, 13.46, 17.88].entries()) {
    const weight = pulse(t, contact - 0.03, contact + 0.048, contact + 0.25);
    if (weight > 0) s.supportX = i === 6 ? s.book[0] : s.feet[i < 4 ? 1 - (i % 2) : i % 2][0];
    s.footfall += weight;
  }
  return s;
}
