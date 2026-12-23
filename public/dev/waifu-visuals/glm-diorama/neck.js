import { skullCenter } from "./portrait.js";
import { angle, d, move } from "./ink.js";
import { COVER_ANGLE, UNIT } from "./hold.js";

// The chibi has a very short neck. Let the shoulder girdle follow at
// the end of its reach, before placing sleeves, the book and the hands.
// The chin still leads and the shoulders can compress freely on landing.
export function followHead(s) {
  const span = d(s.head, s.shoulder);
  if (span <= 23) return;
  const reach = 23 + 1.6 * Math.tanh((span - 23) / 1.6);
  for (let k = 0; k < 2; k++) s.shoulder[k] = s.head[k] + ((s.shoulder[k] - s.head[k]) * reach) / span;
}

// Both necklines are drawn *over* the lower end. The sleeve cel during
// the hug has a different pivot, measured on the original book drawing.
export function neck(p, s) {
  const held = s.hug >= 0.9;
  const roll = held ? s.book[3] - COVER_ANGLE : angle(s.shoulder, s.hip) - Math.PI / 2;
  const collar = held ? move(s.book, (566 - 512) * UNIT, (654 - 805) * UNIT, roll) : s.shoulder;
  const center = skullCenter(s);
  const axis = angle(center, collar) - Math.PI / 2;
  // Underlap the cheek from inside the skull. Aim at the nape in a
  // prone pose, where the head and spine are nearly perpendicular.
  const base = (x, y) => move(collar, x, y, roll);
  const crown = (x, y) => move(center, x, y, axis);
  const width = held ? 3.26 : 4.63;
  const shape = new Path2D();
  shape.moveTo(...base(-width, 1.13));
  shape.bezierCurveTo(...base(-width, -2.6), ...crown(-4.55, 18), ...crown(-5.38, 13));
  shape.lineTo(...crown(5.38, 13));
  shape.bezierCurveTo(...crown(4.55, 18), ...base(width, -2.6), ...base(width, 1.13));
  shape.closePath();
  p.path(shape, p.grad(...crown(0, 19.5), ...collar, "#b86968", "#e5a7a1", "#ffe0d5"), "#783a42", 0.46);
}
