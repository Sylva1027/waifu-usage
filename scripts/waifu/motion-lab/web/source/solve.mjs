import { score, validate } from "./score.mjs";
import { anchors, place, guide } from "./reach.mjs";
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const add = (p, [x, y, z]) => [p[0] + x, p[1] + y, p[2] + z];
export const sub = (p, [x, y, z]) => [p[0] - x, p[1] - y, p[2] - z];
export const mul = ([x, y, z], a) => [x * a, y * a, z * a];
export const length = (p) => Math.hypot(...p);
export const mix = (a, b, t) => a + (b - a) * t;
export const lerp = (a, b, t) => add(a, mul(sub(b, a), t));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => mul(a, 1 / Math.max(1e-8, length(a)));
const { sin, cos, PI } = Math;
export const rad = PI / 180;
export const turn = ([x, y, z], a) => [x * cos(a) + z * sin(a), y, z * cos(a) - x * sin(a)];
export function ease(a, b, t) {
  const u = clamp((t - a) / (b - a));
  return u * u * (3 - 2 * u);
}
export const gate = ([a, b, c, d], t) => ease(a, b, t) * (1 - ease(c, d, t));
const pulse = (t, w) => Math.exp(-0.5 * (t / w) ** 2);
function curve(a, t) {
  let i = 1;
  while (i < a.length - 1 && a[i][0] < t) i++;
  return mix(a[i - 1][1], a[i][1], ease(a[i - 1][0], a[i][0], t));
}
// Analytic, pole-constrained two-link inverse kinematics. Clamping a target
// produces a visible error in the test, never an extension of the bones.
export function twoLink(base, goal, pole, l1, l2) {
  const r = sub(goal, base);
  const wanted = length(r);
  const d = clamp(wanted, Math.abs(l1 - l2) + 1e-6, l1 + l2 - 1e-6);
  const u = wanted > 1e-7 ? unit(r) : [0, -1, 0];
  let v = sub(pole, mul(u, dot(u, pole)));
  if (length(v) < 1e-6) {
    const alt = Math.abs(u[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1];
    v = sub(alt, mul(u, dot(alt, u)));
  }
  const a = (d * d + l1 * l1 - l2 * l2) / (2 * d);
  const b = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const mid = add(base, add(mul(u, a), mul(unit(v), b)));
  return { base, mid, end: add(base, mul(u, d)), miss: Math.abs(wanted - d), want: goal };
}

export function torso(r, t, s = score) {
  const [rise, up, down, sit] = s.seat;
  const stand = gate(s.seat, t),
    seat = 1 - stand,
    stride = r.shin + r.thigh;
  const wave = (2 * PI * t) / s.duration;
  const chair = r.shoe + r.shin;
  let x = s.seatX,
    ballistic = 0,
    spring = 0,
    stretch = 0,
    air = 0,
    speed = 0,
    land = 0;
  for (const [a, b, dist] of s.hops) {
    const dt = b - a,
      p = clamp((t - a) / dt);
    const lift = 4 * p * (1 - p);
    x += stride * dist * p;
    ballistic += ((s.gravity * dt * dt) / 8) * lift;
    air += lift;
    // Anticipation and recovery. The airborne centre follows a parabola.
    const squash = gate([a - 0.39, a - 0.136, a - 0.136, a], t) + gate([b, b + 0.108, b + 0.108, b + 0.44], t);
    spring += squash;
    stretch += dist * (pulse(t - a + 0.08, 0.125) - 0.72 * pulse(t - b - 0.105, 0.102));
    speed += dist * lift;
    land += dist * squash;
  }
  const dip =
    gate([rise - 0.18, rise + 0.33, rise + 0.33, up], t) + gate([down, down + 0.24, down + 0.33, sit + 0.08], t);
  const breath = 0.62 * sin(wave * 5) + 0.22 * sin(wave * 8);
  const root = [x, mix(chair + 8, r.shoe + stride - 2, stand) + ballistic - 8.4 * spring, mix(-5, 12, stand)];
  const yaw = curve(s.yaw, t) * rad;
  const lean = 0.56 * r.side * sin(wave * 3) + stretch * 5 + 3.4 * dip + 1.1 * speed;
  const leanZ = 8.7 * dip + 4.2 * spring + 2.2 * gate([7.9, 8.6, 10.3, 10.8], t);
  const local = (q) => add(root, turn(q, yaw));
  const neck = local([lean, r.back + breath - 2.1 * dip - 1.8 * spring, leanZ]);
  const head = add(neck, [0.14 * lean, 34 * r.head, 2.1]);
  const pitch = rad * curve(s.pitch, t);
  const face = rad * curve(s.gaze, t);
  const nod = rad * (2.3 * sin(wave * 4) + stretch * 4 + 0.6 * land + 3.6 * gate(s.smile, t)) * r.side;
  return {
    x,
    root,
    neck,
    head,
    pitch,
    face,
    nod,
    yaw,
    seat,
    chair,
    spring,
    air,
    speed,
    stand,
    stretch,
    wave,
    breath,
    t,
  };
}

export function perform(r, t, s = score, p = torso(r, t, s), input = {}) {
  const { head, root, yaw, stretch, air, spring, seat, neck, wave, speed } = p;
  const legs = [],
    arms = [],
    reach = r.arm + r.forearm;
  const [call, grab, fold, read, offer, raise, send, rest] = s.hand;
  const under = gate([fold, read, offer, raise], t);
  const reachFor = gate([call, grab, send, rest], t);
  const support = gate([fold + 0.23, read, offer, raise - 0.16], t);
  const smile = gate(s.smile, t);
  const [left, right] = [-1, 1].map((side) => add(lerp(root, neck, 0.82), turn([r.clavicle * side, 0, 0], yaw)));
  // A grip target is authored once in reach space. Both hands and the envelope
  // use the same metric frame. While closed, its wax seal never lags the wrist.
  const waveUp =
    4 * gate([grab, grab + 0.21, grab + 0.29, grab + 0.72], t) -
    4 * gate([offer, offer + 0.24, offer + 0.24, raise], t);
  const roll =
    mix(-0.22, 0.04, under) +
    0.04 * sin(9 * wave) +
    (1 - ease(call - 1.93, grab, t)) * 0.22 -
    ease(send, rest + 0.57, t) * 0.63;
  const half = input.prop?.half ?? 15;
  const co = anchors(left, right, roll, half * 2);
  const far = place(
    right,
    add(right, [
      reach * 0.8 * r.reach,
      reach * (-0.125 + 0.19 * gate([raise - 0.24, raise, send, send + 0.18], t)) + waveUp,
      reach * 0.29,
    ]),
    [right],
    reach * 0.976,
  );
  // A raised page has to clear the smile while it passes the centre seam.
  const lowered = input.prop?.lower ?? 0;
  const close = place(
    lerp(...co, 0.5),
    add(lerp(left, right, 0.5), [half, -8 - lowered + 1.4 * sin(5 * wave), 30]),
    co,
    reach * 0.976,
  );
  const target = lerp(far, close, under);
  function relaxed(side, shoulder) {
    const out = side * speed;
    const off = turn(
      [
        side * (9 + 11 * air + 3.2 * spring + 10 * seat),
        -reach * (0.77 - 0.23 * air - 0.14 * seat) + 1.7 * sin(wave * 6 + side) + out * 4,
        10 + seat * 9 + out * 8 - 4 * spring,
      ],
      yaw,
    );
    return place(shoulder, add(shoulder, off), [shoulder], reach * 0.989);
  }
  const relaxedL = relaxed(-1, left);
  const grip =
    input.drag && t >= grab && t <= send
      ? guide(target, input.drag, left, right, roll, reach, support, relaxedL, half * 2)
      : target;
  const corner = (sign) => [half * sign * cos(roll) + 6 * sin(roll), half * sign * sin(roll) - 6 * cos(roll), 0];
  const float = gate([call - 2.24, call - 0.26, send, rest + 0.55], t);
  const arrive = 1 - ease(call - 2.24, grab, t);
  const leave = ease(send, rest + 0.57, t);
  const palm = sub(grip, corner(1));
  // Keep the flight in world space. Approach from the side below the line of
  // sight before closing the hand, with zero relative velocity at the contacts.
  const free = arrive + leave;
  const track = mix(113, 106, leave) + 4 * sin(4 * wave);
  const center = [mix(palm[0], track, 1 - (1 - free) ** 3.2), mix(palm[1], 214, free ** 1.92), mix(palm[2], 22, free)];
  const letter = {
    center,
    turn: roll,
    half,
    prop: input.prop,
    opacity: float,
    held: t >= grab && t <= send,
    both: t >= read && t <= offer,
    grip,
    under,
    target,
  };
  for (const side of [-1, 1]) {
    const hip = add(root, turn([side * r.hip, 0, 0], yaw * 0.45));
    const kick = 0.22 * sin(wave * 11 + 0.6 * side) + 0.16 * side;
    const foot = [
      root[0] + side * (r.hip + 2) + side * air * 6,
      r.shoe +
        (p.root[1] - (r.shoe + r.shin + r.thigh - 2) + 8.4 * spring) * (air > 0 ? 1 : 0) +
        air * (9 + side * speed * 4.5),
      12 - 10 * air * side * speed,
    ];
    const swing = add(hip, [side * 2, -3 - r.shin * cos(kick), r.thigh * 0.96 + r.shin * sin(kick)]);
    const ankle = lerp(foot, swing, seat);
    const limb = twoLink(hip, ankle, [side * 0.27, 0, 1], r.thigh, r.shin);
    legs.push({ ...limb, side, stance: !seat && !air, tilt: 0.3 * air * side * speed + seat * kick });
    const shoulder = side < 0 ? left : right;
    const safe = side === -1 ? relaxedL : relaxed(1, right);
    const hand = lerp(safe, side === 1 ? grip : add(center, corner(-1)), side === 1 ? reachFor : support);
    const pole = turn([side * 0.74, -1, -0.72], yaw);
    const arm = twoLink(shoulder, hand, pole, r.arm, r.forearm);
    arms.push({ ...arm, side, active: side === 1 ? reachFor : support, held: side === 1 ? letter.held : letter.both });
  }
  const blinks = s.blink.map((a) => gate([a - 0.077, a, a + 0.032, a + 0.139], t));
  const blink = Math.max(...blinks, smile, input.blink || 0);
  const lookX = clamp((input.look?.[0] || 0) * 0.73, -1, 1);
  const lookY = clamp((input.look?.[1] || 0) * 0.75, -1, 1);
  const face = clamp(p.face + lookX * 0.245, -0.93, 0.93);
  return { ...p, head, face, blink, smile, arms, legs, letter, lookX, lookY, pitch: p.pitch + 0.14 * lookY };
}
export function posed(r, t, s = score, input) {
  return perform(r, t, s, torso(r, t, s), input);
}
export { validate };
