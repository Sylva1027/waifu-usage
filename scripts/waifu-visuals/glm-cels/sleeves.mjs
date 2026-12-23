import { ink, frost, p, place, line, dot } from "./ink.mjs";
const hand = (d) => p(d, "#ffe9df", "#562e3b", 0.49);
const loose =
  hand("M-2 -1Q-4 2 -3 3L-2 3Q-2 6 0 5Q2 6 2 4Q4 4 2 0Z") + line("M-2 3L-1 2M0 5V4M2 4L1 3", "#ad665f", 0.3);
const open =
  hand("M-2 0Q-1 -2 2 -3Q4 -3 2 -1L5 0L8 -1Q9.8 -.8 8.8 .6Q9 1.6 7 2Q6.9 3.4 5 3Q2 5 -2 3Z") +
  line("M8.8 .6L6.3 1.25M7 2L5 2.4M5 3L4 3", "#b96f69", 0.36);
const relax =
  hand("M-2 0L-3 2Q-4 4 -2 3L-1 5Q0 7 1 5Q3 6 3 4Q4 3 2 0Z") + line("M-2 3L-1 2M1 5L.5 4M3 4L2 3", "#be776c", 0.36);
const support =
  hand("M-2 -2Q-4 0 -6 1Q-8 1.4 -7 2.25Q-8 3.6 -6 3.75L.6 3.75Q3 3 2 -2Z") +
  line("M-7 2.25L-4 2M-4 3.64L-3 2.74", "#ce817a", 0.3);
const frill =
  p("M-4 -4Q-6 -3 -5 -1Q-6 1 -4 1L-2 0Q0 2 2 0Q6 2 5 -1Q6 -4 3 -4Z", "url(#satin)", ink, 0.46) +
  p("M-4 -4Q0 -2 4 -4L4 -2Q0 0 -4 -2Z", "#292339", ink, 0.42) +
  dot(2.7, -2.2, 0.8, "#d0c7df") +
  dot(1, -1.6, 0.52, frost);
const ruff =
  p("M-5 3Q-8 -.5 -5 -2Q-4 -6 0 -4Q4 -7 5 -3Q8 -1 4 3Q3 1 0 2Z", "url(#satin)", ink, 0.55) +
  line("M-4 0Q0 -2 4 0", ink, 1.45) +
  line("M-4 -2L-3 0M2 -3L1 -1", "#766583", 0.44);

// The sleeve runs all the way to the cuff. Folds, hand contacts
// and silhouette are inked on the same sheet, including the elbow.
function arm(sx, sy, outline, wx, wy, a = 0, h = loose, fold = "") {
  return (
    place(sx, sy, ruff) +
    p(outline, "url(#satin)") +
    place(
      sx,
      sy,
      p("M-4 -1Q-.5 -3 4 -1L4.5 .62Q.5 -1 -4.3 1Z", "#26213a", ink, 0.37) +
        line("M-3 .6L-2 1.4L-1 .2L0 1.2L1 .2L2 1.4L3 .5", "#736488", 0.39) +
        dot(2, -0.81, 0.76, frost) +
        dot(2, -0.8, 0.46, "#5b7cc7"),
    ) +
    (fold ? line(fold, "#918198", 0.5) : "") +
    place(wx, wy, h + frill, a)
  );
}
const L = {
  lap: arm(
    -3,
    -17,
    "M-7 -17Q-16 -11 -10 -5Q-7 -1 2 0L4 -7L-3 -10Q3 -16 -1 -18Z",
    3,
    -3,
    -73,
    loose,
    "M-10 -6Q-7 -6 -6 -9M-4 -5L-1 -5",
  ),
  close: arm(-5, -17, "M-10 -17Q-17 -9 -11 -3L-3 2L2 -5L-6 -8Q1 -15 -2 -18Z", 0, -1, -58, relax),
  gather: arm(-10, -16, "M-14 -17Q-23 -12 -19 -2L-15 2L-8 0L-11 -6Q-4 -16 -7 -17Z", -12, 1, -14, relax),
  reach: arm(-15, -15, "M-21 -15Q-26 -14 -29 -8Q-31 -5 -31 -1L-24 1L-20 -5Q-9 -9 -12 -16Z", -28, 0, 25, relax),
  touch: arm(-20, -12, "M-26 -13Q-30 -9 -30 3L-22 5L-20 -2Q-12 -8 -17 -15Z", -26, 4, 0, support, "M-28 -4L-24 -6"),
  palm: arm(
    -22,
    -9,
    "M-27 -11Q-32 -8 -32 2L-25 5L-22 -2Q-15 -5 -19 -12Z",
    -28,
    4,
    0,
    support,
    "M-29 -4L-27 -6M-27 -1L-25 -2",
  ),
  push: arm(-24, -8, "M-29 -11Q-33 -7 -34 5L-26 7L-24 -1Q-18 -4 -21 -10Z", -30, 7, 0, support),
  lift: arm(-25, -8, "M-30 -9Q-36 -4 -35 9L-27 10L-25 1Q-19 -7 -22 -10Z", -31, 10, 0, support),
  release: arm(-24, -9, "M-29 -10Q-36 -4 -35 10L-27 12L-24 3Q-18 -7 -21 -11Z", -31, 12, 14, relax),
  hang: arm(-21, -11, "M-26 -12Q-32 -5 -32 9L-24 11L-21 1Q-14 -10 -18 -13Z", -28, 11, 22, relax),
  lift2: arm(-18, -14, "M-23 -15Q-31 -8 -30 5L-22 8L-18 -1Q-12 -11 -14 -15Z", -26, 7, 24),
  lift3: arm(-15, -17, "M-20 -18Q-29 -9 -28 1L-21 4L-17 -4Q-9 -16 -12 -18Z", -25, 3, 26),
  high: arm(-13, -19, "M-17 -20Q-25 -16 -27 -3L-20 1L-16 -5Q-7 -16 -10 -20Z", -24, 0, 31),
  high2: arm(-12, -19, "M-16 -20Q-24 -18 -28 -5L-21 -1L-17 -6Q-6 -16 -9 -20Z", -25, -2, 35),
  open: arm(-13, -19, "M-18 -19Q-26 -16 -29 -4L-22 0L-17 -4Q-8 -13 -10 -20Z", -26, -2, 35, relax),
  under: arm(-15, -19, "M-19 -20Q-26 -13 -26 -2L-19 2L-16 -5Q-9 -15 -12 -19Z", -23, 1, 22),
  pass: arm(-15, -19, "M-20 -19Q-25 -12 -23 1L-16 3L-13 -4Q-9 -15 -11 -19Z", -20, 3, 13),
  swing: arm(-14, -19, "M-19 -19Q-23 -13 -17 3L-10 3L-10 -10L-11 -19Z", -14, 4, -2),
  lead: arm(-13, -19, "M-18 -19Q-20 -9 -11 2L-5 1L-9 -15L-11 -20Z", -8, 3, -13),
  lead2: arm(-12, -19, "M-16 -19Q-20 -7 -8 1L-1 0L-7 -15L-9 -20Z", -4, 2, -23),
  reverse: arm(-11, -19, "M-16 -19Q-22 -7 -14 2L-7 2Q-6 -6 -8 -18Z", -11, 4, -6),
  unwind: arm(-10, -19, "M-15 -20Q-22 -13 -21 1L-14 4Q-7 -6 -7 -19Z", -18, 3, 14),
  apart: arm(-7, -19, "M-11 -20Q-22 -14 -22 -2L-15 2Q-3 -6 -4 -19Z", -19, 1, 26, relax),
  catch: arm(-6, -19, "M-10 -20Q-20 -12 -21 -1L-13 2Q-1 -8 -3 -19Z", -17, 2, 22, relax),
  reach2: arm(-6, -19, "M-11 -20Q-19 -11 -18 1L-10 3Q0 -7 -3 -19Z", -14, 3, 14),
  coast: arm(-7, -19, "M-12 -20Q-19 -10 -15 2L-7 3Q-1 -8 -4 -19Z", -11, 4, -2),
  settle: arm(-8, -19, "M-13 -20Q-20 -10 -14 3L-6 3Q-1 -8 -5 -19Z", -10, 4, -8),
  rest: arm(-8, -19, "M-13 -20Q-20 -9 -15 3L-7 3Q-1 -8 -5 -19Z", -11, 4, -6),
  draw: arm(-6, -18, "M-11 -19Q-17 -9 -12 3L-4 3Q0 -8 -3 -18Z", -8, 5, -9),
  book: arm(-4, -17, "M-9 -17Q-15 -5 -7 5L1 4Q2 -5 -1 -17Z", -3, 6, -15, relax, "M-9 -7L-6 -11M-7 0L-4 -4"),
};

const R = {
  palms:
    arm(
      17,
      -18,
      "M12 -18Q11 -5 21 -5Q30 -4 36 -13L31 -19L24 -15L22 -21Z",
      34,
      -16,
      -77,
      "",
      "M18 -10L22 -9M23 -11L25 -14",
    ) + place(34, -16, open, -9),
  lower:
    arm(14, -17, "M10 -16Q10 -5 19 -4Q27 -4 31 -9L28 -16L19 -12L18 -19Z", 30, -12, -66, "") + place(30, -12, open, 11),
  gather: arm(11, -17, "M7 -15Q8 -3 15 0Q22 1 25 -4L23 -11L17 -9L15 -18Z", 24, -7, -63, "") + place(24, -7, open, 28),
  reach: arm(8, -15, "M3 -14Q5 -2 10 1Q14 5 19 2L20 -5L14 -10L13 -16Z", 18, 0, -38, relax),
  touch: arm(1, -13, "M-3 -12Q-4 -4 3 -1Q6 2 13 3L15 -4Q9 -7 6 -15Z", 14, 0, -40, relax),
  palm: arm(-4, -13, "M-9 -12Q-9 -5 -1 -1L10 3L12 -4Q4 -10 1 -15Z", 11, 0, -47),
  push: arm(-7, -13, "M-12 -13Q-11 -3 -4 0L6 6L11 -1Q1 -10 -3 -15Z", 9, 3, -43),
  lift: arm(-8, -13, "M-13 -13Q-13 -4 -5 1L2 8L8 2Q2 -9 -4 -15Z", 5, 6, -32),
  release: arm(-9, -13, "M-14 -14Q-16 -5 -9 2L-4 10L4 6Q-3 -10 -5 -15Z", 0, 9, -16),
  hang: arm(-7, -14, "M-12 -15Q-17 -7 -13 2L-9 11L-1 9Q0 -5 -3 -15Z", -5, 11, 2, relax),
  lift2: arm(-5, -16, "M-10 -17Q-16 -9 -15 0L-13 9L-5 10Q1 -6 -1 -17Z", -10, 10, 11, relax),
  lift3: arm(-1, -18, "M-6 -18Q-11 -11 -10 -3L-11 6L-4 8Q4 -4 3 -18Z", -8, 8, 16, relax),
  high: arm(2, -19, "M-2 -19Q-8 -11 -7 -4L-7 6L0 7Q8 -4 6 -18Z", -4, 8, 7, relax),
  high2: arm(3, -19, "M-2 -19Q-8 -12 0 4L2 7L10 5Q11 -2 7 -18Z", 6, 7, -8, relax),
  open: arm(
    3,
    -19,
    "M-1 -19Q-4 -5 7 1L15 4L19 -3Q12 -8 8 -19Z",
    18,
    1,
    -41,
    relax,
    "M5 -9L3 -12M10 -6L8 -2M10 -6L15 -3",
  ),
  under: arm(2, -19, "M-3 -19Q-6 -9 4 1L10 5L16 0Q10 -9 7 -19Z", 14, 3, -32, loose, "M1 -10L2 -6M6 -4L8 -1"),
  pass: arm(2, -19, "M-3 -19Q-9 -8 0 4L6 7L12 2Q9 -8 7 -19Z", 9, 6, -16, loose, "M0 -10L-2 -5M3 -4L4 1"),
  swing: arm(2, -19, "M-3 -19Q-9 -12 -8 0L-6 7L2 7Q9 -6 7 -19Z", -2, 8, 3, loose, "M-5 -8L-5 -4M1 -2L-2 2"),
  lead: arm(3, -19, "M-2 -19Q-11 -15 -15 -2L-16 3L-8 7Q6 0 8 -18Z", -13, 6, 23, loose, "M-1 -10L-6 -9M-10 -1L-6 -2"),
  lead2: arm(
    3,
    -19,
    "M-2 -19Q-13 -14 -18 -6L-20 0L-14 6Q3 0 8 -18Z",
    -18,
    4,
    34,
    relax,
    "M-8 -8L-11 -8M-12 -4L-7 -4M-12 1L-9 -1",
  ),
  reverse: arm(11, -19, "M6 -19Q1 -7 5 3L9 6L16 4Q19 -6 15 -20Z", 13, 6, -8),
  unwind: arm(13, -19, "M8 -19Q5 -8 11 2L15 4L22 1Q21 -10 17 -19Z", 19, 4, -17),
  apart: arm(14, -19, "M9 -19Q11 -5 20 0L25 1L30 -4Q25 -15 18 -20Z", 28, -2, -44),
  catch: arm(15, -19, "M10 -19Q11 -7 22 -1L26 0L31 -6Q28 -15 19 -20Z", 29, -3, -47, relax),
  reach2: arm(15, -19, "M10 -19Q12 -6 20 0L25 1L30 -4Q25 -15 19 -20Z", 28, -2, -44),
  coast: arm(14, -19, "M9 -19Q8 -5 18 1L23 3L28 -3Q25 -12 18 -20Z", 26, 0, -32),
  settle: arm(13, -19, "M8 -19Q7 -6 15 2L20 4L26 0Q23 -14 17 -20Z", 24, 3, -26),
  rest: arm(13, -19, "M8 -19Q6 -8 14 3L19 5L25 1Q22 -13 17 -20Z", 23, 4, -22),
  draw: arm(15, -18, "M10 -18Q8 -9 15 3L19 6L25 2Q24 -12 19 -19Z", 23, 5, -15),
  book: arm(17, -17, "M12 -17Q10 -6 15 4L18 8L25 5Q27 -6 21 -18Z", 22, 8, -9, relax),
};
// Near side changes at the two front-facing drawings.
export function sleeves(name) {
  const left = L[name === "behind" ? "open" : name === "palms" ? "lap" : name === "lower" ? "close" : name];
  const right = R[name === "behind" ? "under" : name];
  if (!left || !right) throw Error(`Sleeve drawing missing: ${name}`);
  return [
    "palms",
    "lower",
    "gather",
    "reverse",
    "unwind",
    "apart",
    "catch",
    "reach2",
    "coast",
    "settle",
    "rest",
    "draw",
    "book",
  ].includes(name)
    ? [right, left]
    : [left, right];
}
