import { clamp, mix, move, ramp } from "./ink.js";

// A foot track is independent of the torso drawings. Values are time, x,
// clearance, toe angle. The other shoe retains its last contact until it
// has taken the weight. Rear heel leads, then the leg passes under the skirt.
export const contacts = [7.52, 7.98, 8.35, 8.78, 9.41];
const soles = [
  [
    [7.52, 134, 0, 0],
    [7.98, 134, 0, 0],
    [8.038, 133.8, 2.1, -0.37],
    [8.104, 127, 7.7, -0.68],
    [8.17, 114.8, 8.8, -0.31],
    [8.245, 103, 5.5, 0.22],
    [8.321, 96.5, 1.9, 0.17],
    [8.35, 96, 0, 0],
    [8.78, 96, 0, 0],
    [8.854, 95, 2, -0.23],
    [8.968, 88, 7.3, -0.54],
    [9.065, 78, 8.8, -0.33],
    [9.148, 70, 7.6, 0.19],
    [9.26, 64, 4, 0.28],
    [9.35, 62.5, 2, 0.14],
    [9.41, 62, 0, 0],
  ],
  [
    [7.52, 148, 0, 0],
    [7.59, 147, 2.35, -0.36],
    [7.65, 144, 5.7, -0.65],
    [7.741, 132, 7.9, -0.52],
    [7.84, 119, 6, 0.18],
    [7.943, 114.3, 2.21, 0.25],
    [7.98, 114, 0, 0],
    [8.35, 114, 0, 0],
    [8.42, 113, 2.8, -0.41],
    [8.48, 108, 7.8, -0.61],
    [8.55, 96, 9.2, -0.32],
    [8.64, 82, 6.4, 0.22],
    [8.74, 76.3, 2.42, 0.25],
    [8.78, 76, 0, 0],
    [9.41, 76, 0, 0],
  ],
];

export function crossBook(s, offset, sample) {
  if (s.t < contacts[0] || s.t > contacts.at(-1)) return;
  // Adjust the destination with the prop. Differentiate the ankle tracks
  // from centre-of-mass travel so a planted shoe cannot follow the pelvis.
  s.feet = soles.map((track) => {
    const [x, height, angle] = sample(track, s.t, 3);
    const distance = (track[0][1] - x) / 72;
    return [x + distance * offset, -height, angle];
  });
}

export function knees(s) {
  return s.feet.map(([x, y, a], i) => {
    const [ax, ay] = move([x, y], 0, -11.16, a);
    const hx = s.hip[0] + (i ? 2 : -2),
      hy = s.hip[1] + 4;
    const dx = ax - hx,
      dy = ay - hy;
    const length = Math.max(1, Math.hypot(dx, dy));
    const upper = 21,
      lower = 18.5;
    const along = clamp((upper ** 2 - lower ** 2 + length ** 2) / (2 * length), 0, upper);
    const bend = Math.sqrt(Math.max(0, upper ** 2 - along ** 2));
    const side = clamp(-s.yaw + (i ? -0.1 : 0.1), -1, 1);
    return [hx + (dx * along - dy * bend * side) / length, hy + (dy * along + dx * bend * side) / length];
  });
}

// The arcs are performed in the waist frame. The root turns first, the
// white end hangs back, rises and only then reverses direction.
const sweep = [
  [6.27, -37, 14, -63, -26, -34, -31, 0],
  [6.51, -39, 13, -50, -32, -23, -39, 0],
  [6.69, -31, 7, -31, -42, -6, -41, 0.19],
  [6.83, -7, -7, -9, -30, 8, -35, 0.8],
  [6.96, 22, 5, 36, -21, 38, -30, 0.14],
  [7.09, 32, 9, 43, -21, 45, -32, 0],
  [7.245, 40, 13, 49, -12, 47, -25, 0],
  [7.4, 43, 12, 50, -9, 50, -12, 0],
  [7.54, 38, 12, 51, 7, 52, -8, 0],
  [7.72, 34, 8, 49, -7, 51, -16, 0],
  [7.93, 31, 11, 52, -14, 48, -25, 0],
  [8.11, 37, 13, 54, -6, 55, -13, 0],
  [8.28, 39, 16, 55, 7, 58, -5, 0],
  [8.47, 33, 15, 54, -6, 56, -18, 0],
  [8.67, 34, 10, 52, -12, 49, -25, 0],
  [8.86, 36, 12, 49, -12, 46, -22, 0],
  [9.03, 26, 9, 44, -19, 40, -32, 0.08],
  [9.17, 8, -4, 25, -28, 16, -43, 0.58],
  [9.28, -11, -9, 0, -35, -7, -45, 0.88],
  [9.41, -32, 10, -38, -23, -28, -37, 0.12],
  [9.57, -40, 13, -51, -15, -44, -30, 0],
  [9.74, -39, 6, -55, -11, -48, -17, 0],
  [9.95, -33, 9, -46, -13, -35, -25, 0],
  [10.29, -31, 4, -46, -18, -32, -33, 0],
  [10.54, -37, 10, -43, -24, -30, -28, 0],
];

// Ear, hair, hem and ribbon accents land on separate exposures.
const drag = [
  [6.25, 0, 0, 0, 0, 0],
  [6.49, -0.14, 0.22, 0, 0, 0],
  [6.65, 0.18, 0.38, 1.5, 0, 0],
  [6.91, -0.39, -0.36, 0.67, 0.35, -0.17],
  [7.09, -0.26, -0.09, -0.6, 0.08, -0.18],
  [7.27, 0.19, 0.26, -1.29, -0.32, 0.08],
  [7.405, 0.34, 0.1, 1.64, 0.67, 0.22],
  [7.57, -0.06, -0.19, 1.1, 0.92, -0.18],
  [7.82, 0.12, 0.08, -0.32, 0.86, 0.13],
  [8.07, -0.15, -0.23, 1.59, 1.24, -0.18],
  [8.27, 0.14, 0.22, -0.46, 1.32, 0.18],
  [8.46, -0.17, -0.12, 1.68, 1.35, -0.15],
  [8.68, 0.18, 0.06, -0.59, 1.24, 0.13],
  [8.96, -0.14, -0.25, 1.72, 0.81, -0.19],
  [9.18, 0.12, 0.33, -0.82, -0.18, 0.2],
  [9.43, -0.31, -0.07, -1.65, -1.06, 0.23],
  [9.62, 0.18, 0.22, 0.53, -0.68, -0.14],
  [9.81, 0.075, 0.05, 1.54, 0.05, 0.07],
  [10.19, -0.18, -0.08, -0.27, -0.33, -0.16],
  [10.57, 0, 0, 0, 0, 0],
];

export function accentTurn(s, sample) {
  const t = s.t;
  if (t < 6.25 || t > 10.57) return;
  const [ear, other, wave, wind, arc] = sample(drag, t, 5);
  const [x1, y1, x2, y2, x3, y3, depth] = sample(sweep, t, 7);
  const on = ramp(t, 6.25, 6.54) * (1 - ramp(t, 10.1, 10.57));
  const [x, y] = s.hip;
  for (const [i, dx, dy] of [
    [1, x1, y1],
    [2, x2, y2],
    [3, x3, y3],
  ]) {
    const pt = s.tail[i];
    pt[0] = mix(pt[0], x + dx, on);
    pt[1] = mix(pt[1], y + dy, on);
  }
  s.tailDepth = mix(s.tailDepth, depth, on);
  s.wind += wind;
  s.hairWave += wave;
  s.leftEar += ear;
  s.rightEar += other;
  s.fringe += arc * 0.32;
  s.bells[0] += arc;
  s.bells[1] += arc * 0.73;
  s.ribbon += arc;
  s.turn = ramp(t, 6.52, 6.79) * (1 - ramp(t, 8.74, 9.04));
  s.reverse = t >= 6.61 && t < 8.91;
  s.travelling = ramp(t, 6.42, 7.28) * (1 - ramp(t, 9.32, 10.12));
  s.knees = knees(s);
  // The near sleeve passes the centre of the blouse a little after
  // foot contact. A bent forearm should clear the far fist on its way.
  s.chest = s.turn * (0.76 - 0.31 * s.yaw);
  s.swing = s.chest * clamp((s.hands[1][0] - s.shoulder[0]) / 20, -1, 1);
  const kneeLift = clamp(Math.max(...s.feet.map(([, fy]) => s.ground - fy)) / 9);
  s.lift = kneeLift * s.travelling;
  s.skirtSway += 2.34 * s.swing + wave * 0.65;

  // Watch the fixed book as it passes below us. Look back before the
  // shoulders turn. Never glance away a second time in mid-stride.
  const dx = s.book[0] - s.head[0];
  const glance = ramp(t, 6.38, 6.55) * (1 - ramp(t, 9.74, 10.5));
  const gaze = mix(-0.91, 0.84, ramp(dx, -3, 15));
  s.gaze = mix(s.gaze, gaze, glance);
  s.lookY = mix(s.lookY, 0.45 + 0.55 * (1 - ramp(Math.abs(dx), 2, 28)), glance);
  s.mouth = Math.max(s.mouth, 0.26 * ramp(t, 6.88, 7.13) * (1 - ramp(t, 7.29, 7.51)));
}
