import { clamp, move } from "./ink.js";
import { apron, embrace } from "./hold.js";
import { neck } from "./neck.js";
import { portrait } from "./portrait.js";
import { backHair, tail, faceLocks } from "./plumes.js";
import { arm, book, boot, dress, torso, hand } from "./costume.js";

function contact(p, [x, y], w, h, alpha) {
  p.drawAt(
    [x, y],
    0,
    () => {
      p.c.globalAlpha *= alpha;
      p.dot(0, 0, 1, p.radial(0, 0, 1, "#110e25be", "#14112781", "#100a2400"));
    },
    w,
    h,
  );
}
export function shadows(p, s) {
  const onFloor = 1 - s.flight;
  const [bx, by] = s.book;
  contact(p, [bx, 0.49], 14.9, 2.21, clamp(1 + (by + 7.47) / 27));
  contact(p, [(s.hip[0] + s.head[0]) * 0.5, s.ground + 0.71], 31 + s.low * 27, 3 + s.low * 2.3, 0.92 - 0.61 * s.flight);
  if (onFloor > 0) {
    for (const [x, y] of s.feet) contact(p, [x, 0.3 + s.ground], 8.93, 1.58, clamp(1 + (y - s.ground) / 9));
    for (const [x, y] of s.hands) contact(p, [x, 0.47 + s.ground], 8.12, 2.53, clamp(1 + (y - s.ground) / 17));
  }
}
export function figure(p, s) {
  const { t } = s;
  const lifting = (t > 1.7 && t < 2.66) || (t > 18.31 && t < 19.15);
  const bookOnFloor = t < 10.62 || t > 18.11;
  const holding = s.hug >= 0.9;
  if (bookOnFloor && s.behindBook < 0.5) book(p, s.book, s.guard);
  tail(p, s);
  backHair(p, s);
  for (const i of [1, 0]) {
    const [x, y, a] = s.feet[i];
    const ankle = move([x, y], 0, -11.16, a);
    const knee = move(s.hem, i ? 3 : -3, -2, a);
    if (s.travelling) for (let k = 0; k < 2; k++) knee[k] += (s.knees[i][k] - knee[k]) * s.travelling;
    p.line([knee, ankle], "#1b1329", 6.5);
    p.line([knee, ankle], i ? "#a095b6" : "#f3eafa", 5.27);
    boot(p, [x, y], i, s.yaw, a, s.turn);
  }
  // The illustrated cuffs and neckline already include their collar.
  const bracing = t > 6.66 && t < 7.32;
  const hiddenArm = t > 7.4 && t < 8.92;
  if (hiddenArm) {
    faceLocks(p, s, [-1]);
    arm(p, s, 0);
  }
  neck(p, s);
  if (!holding) torso(p, s);
  if (s.panel < 0.92) dress(p, s);
  if (s.panel > 0) {
    // The folded center opens first. Reveal opaque cloth instead of blending
    // the embroidery with a second set of seams as the skirt unfolds.
    p.c.save();
    const reach = s.panel * 36;
    const [x, y] = s.hip;
    p.c.beginPath();
    p.c.moveTo(x - 3 - reach, y - 5);
    p.c.lineTo(x - 10 - reach, y + 43);
    p.c.lineTo(x - 10 + reach, y + 43);
    p.c.lineTo(x - 3 + reach, y - 5);
    p.c.closePath();
    if (s.panel < 0.9) p.c.clip();
    apron(p, s);
    p.c.restore();
  }
  faceLocks(p, s, hiddenArm ? [1] : undefined);
  if (!holding) {
    if (!bookOnFloor || bracing) book(p, s.book, s.guard);
    arm(p, s, 1);
    if (!lifting && !hiddenArm) arm(p, s, 0);
  } else embrace(p, s);
  portrait(p, s);
  if (lifting) arm(p, s, 0);
  if (t >= 3.36 && t <= 4.73) {
    hand(p, s, 1);
    hand(p, s, 0);
  }
  if (bookOnFloor && !bracing && s.behindBook >= 0.5) book(p, s.book, s.guard);
}
