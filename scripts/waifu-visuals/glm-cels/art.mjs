import { ink, svg, p, paint, line, place, paper, monogram } from "./ink.mjs";
import { head } from "./heads.mjs";
import { blouse } from "./shirts.mjs";
import { skirt } from "./skirts.mjs";
import { hair } from "./hair.mjs";
import { boots } from "./boots.mjs";
import { tail } from "./tails.mjs";
import { sleeves } from "./sleeves.mjs";

const band =
  paint("M0 0H216V152H0Z", paper) +
  paint("M0 124H216V146H0Z", "#e5dfe1") +
  line("M0 125H216M0 145H216", "#c1b3be", 0.55) +
  line("M0 128H216M0 142H216", "#fcf7f1", 0.74) +
  Array.from({ length: 19 }, (_, i) =>
    place(
      i * 12,
      135,
      line("M-5 0L0 -4L5 0L0 4ZM-2 0L0 -1.5L2 0L0 1.5Z", "#d3c7ce", 0.6) + line("M-4 -8.5H4M-4 8.5H4", "#b3a2b5", 0.46),
    ),
  ).join("");
const ground = place(
  104,
  132,
  `<ellipse rx="15" ry="1.42" fill="#41355732"/>` +
    p("M-11.5 -.5Q-13 -2 -11 -4H12V0H-11Z", "#272139") +
    p("M-10 -3H11V-1H-10Z", "#ece2ce", ink, 0.42) +
    p("M-11 -3Q-13 -4 -12 -6L-9 -7H12L12 -4L11 -3Z", "url(#coat)") +
    line("M-10 -4L-8 -6.42H10V-4ZM-6 -5H-3M5 -5H8", "#a29aaf", 0.4) +
    place(1, -5, `<g transform="scale(.92 .52)">${monogram}</g>`) +
    p("M-7 -4L-4 -4L-5 2L-6 1L-8 2Z", "#536eac", ink, 0.36),
);

export function actor(s, book = "") {
  const [far, near] = sleeves(s.arms);
  return (
    tail(s.number) +
    hair(s) +
    book +
    boots(s.number) +
    place(s.x, s.y, far + blouse(s.blouse) + skirt(s.skirt) + near) +
    head(s.head)
  );
}
export function draw(s) {
  const contact = `<ellipse cx="${s.x}" cy="136.5" rx="23" ry="1.6" fill="#44345330"/>`;
  return svg(band + contact + actor(s, ground));
}
