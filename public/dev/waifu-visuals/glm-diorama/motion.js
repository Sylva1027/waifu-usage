import { followHead } from "./neck.js";
import { accentTurn, crossBook } from "./turn.js";
import { mix, clamp, ramp, move, between } from "./ink.js";
import { coverGrip, COVER_ANGLE } from "./hold.js";
import { PERIOD, IMPACT, ANCHOR, keys, bookTrack, shoeTrack, fingers } from "./keys.js";

// Monotone cubic tangents keep planted feet and held poses still. The jump
// and pendulum impulses have their own time functions, independent of sampling.
function segment(keys, t) {
  let i = 0;
  while (i + 2 < keys.length && keys[i + 1][0] <= t) i++;
  const a = keys[i],
    b = keys[i + 1];
  const dt = b[0] - a[0],
    f = clamp((t - a[0]) / dt),
    u = 1 - f;
  const pre = keys[Math.max(0, i - 1)],
    post = keys[Math.min(i + 2, keys.length - 1)];
  const slope = (v, k, w, prev, next) => {
    const ab = (k - v) / (prev || 1),
      bc = (w - k) / (next || 1);
    return ab * bc <= 0 ? 0 : (2 * ab * bc) / (ab + bc);
  };
  return (col, j = null) => {
    const get = (v) => (j === null ? v[col] : v[col][j]);
    const x = get(a),
      y = get(b);
    if (x === y) return x;
    const m = slope(get(pre), x, y, a[0] - pre[0], dt);
    const n = slope(x, y, get(post), dt, post[0] - b[0]);
    return x + (y - x) * f * f * (3 - 2 * f) + dt * (m * f * u * u - n * f * f * u);
  };
}
function track(keys, t) {
  return segment(keys, t)(1);
}
function shape(keys, t) {
  const get = segment(keys, t),
    sample = {};
  for (const key of Object.keys(keys[0]))
    if (key !== "0") {
      const v = keys[0][key];
      sample[key] = typeof v === "number" ? get(key) : v.map((_, i) => get(key, i));
    }
  return sample;
}
const phase = (t, start, end) => clamp((t - start) / (end - start));
export const pulse = (t, start, peak, end) => (t < peak ? ramp(t, start, peak) : 1 - ramp(t, peak, end));
export const hold = (t, start, into, out, end) => ramp(t, start, into) * (1 - ramp(t, out, end));
export const ring = (t, when, hz, loss) => {
  const z = t - when;
  return z < 0 ? 0 : Math.exp(-loss * z) * Math.sin(Math.PI * 2 * hz * z);
};
const sampleArray = (track, t, n) => {
  const read = segment(track, t);
  return Array.from({ length: n }, (_, j) => read(j + 1));
};
const blinkFrames = [2.57, 4.82, 5.97, 6.61, 7.09, 8.91, 9.54, 11.81, 13.64, 14.81, 16.25, 17.7];
function expressions(s, catchLight, touch) {
  const { t } = s;
  const idle = Math.sin((6 * Math.PI * t) / PERIOD),
    happy = Number(catchLight);
  s.mask = 1 - hold(t, 1.94, 2.38, 18.57, 19.08);
  s.maskTilt = t < 4 ? 0.38 : -0.29;
  const sleepy = 1 - hold(t, 2.01, 2.47, 18.66, 19.02);
  const slam = hold(t, 3.31, 3.433, 3.92, 4.3);
  const shut = Math.max(...blinkFrames.map((b) => pulse(t, b - 0.079, b, b + 0.114)), touch);
  const yawn = hold(t, 14.79, 15.16, 15.79, 16.07);
  const aim = hold(t, 2.5, 2.79, 2.96, 3.11);
  const wow = hold(t, 4.17, 4.48, 5.47, 5.85);
  s.eyes = (1 - 0.24 * aim) * (1 - Math.max(shut, sleepy, slam, yawn));
  s.wink = pulse(t, 3.98, 4.12, 4.27) * 0.66 + happy * pulse(t, 6, 6.21, 6.43) * -0.92;
  s.gaze = track(
    [
      [0, 0],
      [2.13, 0.82],
      [2.8, 0.97],
      [3.58, 0.56],
      [4.06, 0.64],
      [4.67, 1],
      [5.08, 0.55],
      [5.26, -0.55],
      [5.82, -0.6],
      [6.04, 0.62],
      [6.31, 0.95],
      [6.55, -0.83],
      [9.33, 0.78],
      [10.6, 0.52],
      [11.4, 0.25],
      [12, 0.54],
      [13.59, 0.64],
      [13.96, 0.64],
      [14.23, -0.45],
      [14.64, 0.58],
      [16.88, 0.18],
      [19, 0.1],
      [PERIOD, 0],
    ],
    t,
  );
  s.lookY = track(
    [
      [0, 0],
      [2.35, 0.64],
      [2.93, 0.85],
      [3.27, 0.46],
      [4.83, 1],
      [5.38, -0.29],
      [5.86, -0.41],
      [6.22, 0.21],
      [9.57, 0.7],
      [10.89, 0.86],
      [11.31, 0.74],
      [12, 0.03],
      [14.22, -0.11],
      [16, 0.78],
      [18.13, 0.81],
      [PERIOD, 0],
    ],
    t,
  );
  s.smile = 0.58 + 0.23 * idle - 0.4 * sleepy + touch - 0.68 * slam - 1.35 * (1 - happy) * wow + 0.46 * happy * wow;
  s.mouth = Math.max(pulse(t, 3.02, 3.22, 3.41) * 0.95, pulse(t, 4.22, 4.5, 5.15) * (0.33 + 0.26 * happy), yawn * 0.85);
}

function followThrough(s, touch) {
  const { t } = s;
  const breath = Math.sin((6 * Math.PI * t) / PERIOD - 0.94);
  const flick =
    pulse(t, 1.01, 1.15, 1.32) +
    0.64 * pulse(t, 1.34, 1.43, 1.62) +
    0.6 * pulse(t, 6.1, 6.25, 6.58) +
    pulse(t, 13.83, 13.99, 14.16) +
    touch * 0.75;
  const perk = hold(t, 1.83, 2.41, 3.11, 3.39);
  const down = hold(t, 3.28, 3.47, 4.79, 5.46) + hold(t, 14.27, 15.16, 16.03, 16.6);
  const awake = 1 - s.mask,
    tick = Math.sin((t * Math.PI * 10) / PERIOD);
  const bounce = ring(t, 3.4, 3.23, 3.82);
  const swivel = ring(t, 6.57, 2.66, 4.73) - ring(t, 9.41, 2.3, 4.82);
  s.leftEar =
    0.046 + 0.37 * awake + 0.03 * tick + 0.54 * flick + 0.29 * perk - 0.47 * down + 0.24 * bounce - 0.26 * s.flight;
  s.rightEar =
    0.175 +
    0.55 * awake +
    0.15 * perk +
    0.05 * breath -
    0.49 * down -
    0.31 * s.flight +
    0.14 * ring(t, 1.12, 4.7, 4.77) +
    0.22 * bounce +
    0.28 * touch;
  s.flex = 1.2 * breath + 0.42 * down - 0.84 * flick;
  const loose =
    t < 4 ? ring(t, 2.26, 2.49, 4.32) : ring(t, 5.23, 2.33, 2.8) + ring(t, 12.01, 2.31, 4.3) + ring(t, 16.75, 2.91, 4);
  const stride = hold(t, 7.52, 7.86, 9.26, 9.41) + hold(t, 12.17, 12.47, 13.24, 13.46);
  const pendulum = (freq, lag, extent) =>
    0.065 * breath +
    0.12 * loose +
    0.37 * swivel +
    0.12 * flick +
    0.59 * ring(t, 3.374 + lag, freq, 3.06) * extent +
    0.62 * s.flight +
    stride * 0.19 * Math.sin((t - lag) * 12.68) +
    0.09 * touch;
  s.bells = [pendulum(2.48, 0, 1) - s.flight * 0.21, pendulum(2.75, 0.044, 0.85) - 0.16 - s.flight * 0.18];
  s.fringe = clamp(0.04 * loose + 0.061 * bounce + 0.043 * swivel + 0.013 * breath - 0.047 * s.wind, -0.14, 0.14);
  s.ribbon = s.bells[1] * 0.41 + 0.07;
  s.hairWave = loose * 1.6 + bounce * 2.15 + 0.9 * breath + swivel * 2.31;
  const slow = Math.sin((Math.PI * 4 * t) / PERIOD);
  const [x1, y1, x2, y2, x3, y3] = s.plume;
  const wag = 3.12 * slow + touch * 4 + flick * 1.4 + 4.45 * ring(t, 3.62, 1.7, 2.84);
  s.tail = [
    s.hip,
    [x1, y1 + 0.5 * breath],
    [x2 + wag * 0.44, y2 + 1.61 * breath - wag * 0.4],
    [x3 + wag, y3 + breath * 2.41 + 0.71 * wag],
  ];
  s.tailDepth = 0;
  // The turn has its own drawings and complete waist-relative tail arc.
  if (t >= 6.54 && t <= 10.1) return;
  // Control points must not double back as the tip goes from up to down.
  // The tail opens to its full length in the middle of the sweep. At the
  // side change the arc travels behind the skirt and projects edge-on.
  const [root, base, bend, tip] = s.tail;
  const height = tip[1] - root[1];
  const upright = hold(t, 11.72, 12.04, 16.25, 16.67);
  const coil = hold(t, 2.715, 2.855, 3.01, 3.21) + hold(t, 3.411, 3.5, 3.6, 3.789);
  const arc = Math.max(ramp(Math.abs(height), 6, 34), coil);
  const far = 1 - arc;
  const length = Math.max(42, Math.min(64, root[0] - 6));
  tip[0] = mix(tip[0], root[0] - length, far);
  base[0] = mix(base[0], root[0] - length * 0.49, far);
  bend[0] = mix(bend[0], root[0] - length * 0.84, far);
  base[1] = mix(base[1], root[1] + height * 0.09, far * 0.75);
  bend[1] = mix(bend[1], root[1] + height * 0.65, far * 0.85);
  // The tip droops slightly while standing; it stays above the ground.
  tip[1] = mix(tip[1], tip[1] + 1.5 * slow, upright);
  tip[1] = Math.min(tip[1], s.ground - 5);
  for (let j = 1; j <= 3; j++) {
    const lag = 0.033 * j;
    const facing = hold(t, 12.4 + lag, 13.36 + lag, 15.93 + lag, 16.64 + lag);
    const a = facing * Math.PI;
    const point = s.tail[j],
      v = point[0] - root[0];
    point[0] = root[0] + v * Math.cos(a);
    point[1] -= Math.sin(a) * [0, 3, 7, 12][j];
    if (j === 2) s.tailDepth = 0.98 * Math.abs(Math.sin(a));
  }
  // Regularize the two internal handles when the plume opens up. A cusp
  // would reverse the normals of the strands on consecutive frames.
  const fan = (1 - ramp(Math.abs(tip[1] - root[1]), 13, 32)) * (1 - coil);
  for (let axis = 0; axis < 2; axis++) {
    base[axis] = mix(base[axis], mix(root[axis], tip[axis], axis ? 0.04 : 0.34), fan);
    bend[axis] = mix(bend[axis], mix(root[axis], tip[axis], axis ? 0.53 : 0.71), fan);
  }
}

export function pose(seconds, { catchLight = false, target = ANCHOR, touch = 0, bookOffset = 0 } = {}) {
  const t = clamp(seconds, 0, PERIOD);
  const s = shape(keys, t);
  s.t = t;
  s.book = sampleArray(bookTrack, t, 4);
  const feet = sampleArray(shoeTrack, t, 6),
    hands = sampleArray(fingers, t, 8);
  s.feet = [feet.slice(0, 3), feet.slice(3)];
  s.hands = [hands.slice(0, 4), hands.slice(4)];
  s.ground = 0;
  s.skirtSway = 1.02 * Math.sin((4 * Math.PI * t) / PERIOD);
  s.wind = 0.13 * Math.sin((4 * Math.PI * t) / PERIOD);
  s.flight = 0;
  const rest = clamp(bookOffset, -16, 20);
  // Replan individual footholds on the way back. Interpolating a stage
  // translation here would make the planted foot slide along the ground.
  crossBook(s, rest, sampleArray);
  const landShift = target - ANCHOR;
  const u = phase(t, 3.06, IMPACT);
  const flight = 4 * u * (1 - u);
  s.flight = flight;
  // Ballistic, with boots trailing the pelvis. The palm is first to make contact.
  const airborne = 34.8 * flight;
  const crossing = t >= 7.52 && t <= 9.41;
  const travel = crossing ? clamp((138 - s.hip[0]) / 69) : t > 9.41 ? 1 : 1 - u;
  const shift = landShift * u * (1 - ramp(t, 5.4, 6.57)) + rest * travel;
  s.book[0] += rest;
  // The outstretched hand braces against the book before both feet
  // take the load. Lean from the waist to follow a repositioned book.
  const brace = hold(t, 6.54, 6.865, 7.06, 7.39);
  s.hands[0][0] += rest * brace;
  // Leave the other palm over the knee, clear of the supporting wrist.
  s.hands[1][0] += Math.max(0, rest) * brace * 0.56;
  s.shoulder[0] += rest * brace * 0.51;
  s.head[0] += rest * brace * 0.63;
  const sink = 2.46 * ring(t, IMPACT, 4.86, 11);
  s.ground = sink;
  s.behindBook = hold(t, 3.14, 3.36, 9.2, 9.64);
  const carry = hold(t, 12.08, 12.34, 13.18, 13.49);
  s.wind -= 0.69 * carry;
  s.skirtSway += 1.55 * carry * Math.sin((t - 12.24) * 5.2);
  s.wind -= 1.5 * flight + 0.8 * ring(t, 3.39, 1.51, 3.27);
  const breath = Math.sin((6 * Math.PI * t) / PERIOD - 0.94);
  const moveAll = [s.head, s.shoulder, s.hip, s.hem, ...s.hands, ...s.feet];
  for (const point of moveAll) {
    if (!crossing || !s.feet.includes(point)) point[0] += shift;
    point[1] += sink - airborne;
  }
  for (let i = 0; i < 6; i += 2) {
    s.plume[i] += shift;
    s.plume[i + 1] += sink - airborne + flight * (i - 1.5) * 2.51;
  }
  const setDown = hold(t, 10.79, 11.35, 17.15, 17.88);
  const currentBreath = breath * (1 - flight) * 0.79;
  s.shoulder[1] += currentBreath;
  s.head[1] += currentBreath * 0.9;
  s.head[0] += currentBreath * 0.28;
  s.tilt += currentBreath * 0.021 + touch * 0.08;
  s.book[1] += currentBreath * setDown;
  s.book[3] += currentBreath * 0.017 * setDown;
  followHead(s);
  s.hug = hold(t, 11.42, 12.01, 16.18, 16.91);
  if (s.hug > 0) {
    const [x, y, h, roll] = s.book;
    const sway = 0.055 * Math.sin((t - 12.17) * 4.95) * hold(t, 12.17, 12.43, 13.21, 13.46);
    s.book = [
      mix(x, s.shoulder[0] - 2.51 + sway * 8, s.hug),
      mix(y, s.shoulder[1] + 12.68, s.hug),
      h * (1 - s.hug),
      mix(roll, COVER_ANGLE + sway + 0.018 * currentBreath, s.hug),
    ];
  }
  if (t > 10.6 && t < 18.16) {
    const [x, y, pitch, roll] = s.book;
    const influence = hold(t, 10.61, 10.77, 17.91, 18.15);
    for (let j = 0; j < 2; j++) {
      const sign = j ? 1 : -1;
      const hand = s.hands[j],
        base = move([x, y], sign * mix(5.78, 9.96, pitch), mix(4.19, 0.75, pitch), roll);
      const grip = [...base, (j ? Math.PI - 0.26 : 0.26) + roll, 0];
      const lock = coverGrip(s.book, j);
      for (let k = 0; k < 4; k++) hand[k] = mix(hand[k], mix(grip[k], lock[k], s.hug), influence);
    }
  }
  // Convert the two contact heights into a shallow lane behind the resting book.
  const fitted = ramp(-s.hip[1], 31, 45) * (1 - ramp(Math.abs(s.hip[0] - s.hem[0]), 3.3, 12));
  s.panel = t > 11 ? fitted : 0;
  s.hem[1] -= 4.72 * s.panel;
  const depth = s.behindBook * 4.9;
  s.ground -= depth;
  for (const point of moveAll) point[1] -= depth;
  for (let i = 1; i < 6; i += 2) s.plume[i] -= depth;

  if (catchLight && t > IMPACT) {
    const join = hold(t, IMPACT, 3.71, 5.97, 6.35);
    const a = s.hands[0],
      b = s.hands[1];
    const point = between(a, b, 0.59);
    a[0] = mix(a[0], point[0] - 2.76, join);
    b[0] = mix(b[0], point[0] + 2.76, join);
    a[1] = mix(a[1], point[1], join);
    b[1] = mix(b[1], point[1], join);
    a[3] *= 1 - join;
    b[3] *= 1 - join;
    b[2] = mix(b[2], Math.PI - 0.24, join);
  }

  s.touch = touch;
  expressions(s, catchLight, touch);
  followThrough(s, touch);
  accentTurn(s, sampleArray);
  return s;
}
