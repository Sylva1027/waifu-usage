import { ink, frost, p, paint, place, mirror, line, dot, monogram } from "./ink.mjs";

const face = p("M-21 -5C-24 11 -19 21 -5 22C10 23 21 16 21 -4Z", "url(#skin)", "#612e36", 0.55);
const front = p("M-20 -5Q-23 20 0 22Q23 21 20 -5Z", "url(#skin)", "#612e36", 0.55);
const crown = p(
  "M-17 20Q-29 14 -26 -4C-25 -16 -14 -25 0 -24Q25 -25 27 0Q28 16 14 21L16 16L8 19L0 13Q-12 18 -21 20L-17 16Z",
  "url(#coat)",
);
const ear =
  p("M-8 0C0 -3 10 -9 18 -19.6Q20 -7 15 4L16 1Q13 9 4 12Z", "url(#fringe)") +
  paint("M0 4Q8 -4 17 -16.3Q18 1 9 7Z", "#8c789c") +
  p("M0 2L6 -4L6 -1L12 -6L11 -2L15 -4L12 1L15 1L10 4L12 5L5 7Z", "url(#tuft)", ink, 0.32) +
  paint("M4 5L10 0L8 4L11 3L6 7Z", "#b8a9c9");
const cap =
  p(
    "M-22 10Q-29 -7 -14 -18Q2 -29 18 -15Q27 -7 21 12Q18 10 13 4L15 9Q8 4 4 -4L6 4Q3 6 -2 5.8L-5 1L-4 5.9Q-9 6.9 -14 6.3L-14 1Q-16 5 -18 7Z",
    "url(#fringe)",
    ink,
    0.54,
  ) +
  paint("M-18 -3L-16 -6L-16 -4L-9 -6L-10 -4L-6 -6L0 -4L-1 -3L-5 -4L-8 -3L-11 -4L-15 -2Z", "#93819960") +
  line(
    "M-2 5Q-4 1 -5 -3M-12 5Q-14 2 -13 -3M7 0L10 5M-21 10Q-18 7 -17 -2M-7 -1Q-7 4 -6 6M1 -2Q1 2 4 5M9 -5Q11 2 15 4M-18 -3Q-17 2 -20 6",
    ink,
    0.33,
  ) +
  p("M14 -8Q25 4 12 18Q17 17 19 13L18 18Q27 12 23 -9", "url(#fringe)", ink, 0.53) +
  line("M16 15Q22 9 21 0M23 2Q24 11 20 13", "#83718c", 0.37) +
  p("M-20 -7Q-26 9 -15 17Q-22 16 -23 10L-21 15Q-28 9 -24 -6", "url(#fringe)", ink, 0.52);

const wisps =
  paint("M-24 -1Q-22 13 -15 15L-18 13L-17 16Q-25 10 -24 -1M23 -2Q22 10 16 14L21 6L19 8Z", "#a191b44d") +
  line("M-21 -6C-29 1 -25 17 -16 18M-22 10Q-20 14 -12 17M22 -4Q26 15 15 21M-17 4L-19 10M17 6L15 10", "#1a1329", 0.35) +
  line("M-22 0Q-23 7 -20 10M-14 -3Q-15 0 -14 3M-11 -.8L-10 1M-3 -.6L-1 2M11 -3L13 -1", "#a597ac", 0.23);
const mask =
  p(
    "M-17 3Q-20 -1 -16 -4Q-16 -8 -11 -8Q-10 -11 -6 -10Q-3 -12 0 -10Q4 -12 7 -10Q11 -11 12 -8Q16 -8 16 -5Q21 -1 17 3Q16 9 11 7Q9 9 6 6L0 4L-6 7Q-10 9 -12 7Q-17 8 -17 3Z",
    "url(#satin)",
    ink,
    0.65,
  ) +
  line("M-15 -6L-13 -3M-10 -8L-8 -5M-5 -9L-4 -5M2 -10V-7M9 -8L8 -5M15 -6L13 -3M-13 6L-12 4M13 6L11 4", "#897994", 0.5) +
  p("M-15 0Q-14 -8 0 -8Q13 -8 15 0Q16 7 9 5L0 2L-9 5Q-16 7 -15 0Z", "url(#coat)", ink, 0.55) +
  line("M-12 -1Q-9 2 -5 -2M-10 .5L-11 1.5M-8 .2L-8 1M12 -1Q9 2 5 -2M10 .5L11 1.5M8 .2L8 1", frost, 0.54);
const bell =
  p("M-2.6 1C-4 -4 3 -4 2.6 1Q0 4 -2.6 1Z", "url(#bell)", ink, 0.42) +
  line("M-2.65 .3Q0 -.8 2.69 .2M0 0L0 2", ink, 0.42) +
  dot(0, 1, 0.47, ink);
function chimes(lean) {
  return place(
    21,
    -6,
    paint("M-1 -1L7 -2L6 2L10 9L6 8L8 21L5 19L4 12L0 17Z", "#1c2c55") +
      line("M2 0L6 16M3 2L8 8", "#8092be", 0.6) +
      place(
        0,
        0,
        line("M0 2L-1 17M1 2L4 16", ink, 1.04) +
          line("M0 2L-1 17M1 2L4 16", "#b5adc4", 0.43) +
          place(-1, 17, bell) +
          place(4, 16, bell),
        lean,
      ) +
      place(0, 0, monogram, -17),
  );
}

// The far eye is foreshortened. Use three complete lash silhouettes.
// Held, downcast and closed are separate drawings, with no scaling in time.
function eye(lid, pupil) {
  if (lid === 0)
    return paint("M-5 0Q0 3 5 .1L6.8 .4L5 .9Q.5 4.2 -5 0", "#311c2b") + line("M-4 -.8Q0 1.6 4 -.7", "#cd8e82", 0.3);
  if (lid === 3) {
    return (
      paint("M-5 .9Q.5 -.6 5 .1Q4 4.7 .2 4.2Q-3.9 4.5 -5 .9Z", "#fffdfc") +
      place(
        pupil,
        0.82,
        paint("M-2.66 -.35Q-2.5 3.71 0 3.45Q2.6 3.7 2.6 -.88Z", "url(#pupil)") +
          dot(0, 0.15, 0.96, "#372a40") +
          dot(-1.33, 0.69, 0.61, "#fff") +
          dot(1, 2.5, 0.33, frost),
      ) +
      line("M-4 -.63Q.6 -1.87 4 -1.36", "#b97469", 0.32) +
      paint(
        "M-5 1.25Q-2 -1.14 3.27 -.83L4 -1.34L4 -.83L5.2 -1.4L5.1 -.75L6.86 -.98L5.1 .73L4.8 2L4 .26Q.5 -.2 -5 1.25Z",
        "#261721",
      ) +
      line("M-3 3.1L-1.7 3.8", "#a96562", 0.29)
    );
  }
  const low = lid === 1;
  const white = low
    ? "M-4.7 .8Q1 -.1 5 .4Q3.6 4 -1 3.4Q-4 3 -4.7 .8Z"
    : "M-4.9 0Q-1 -1.9 5 -1Q4.5 5 0 4.52Q-4 4.4 -4.9 0Z";
  return (
    paint(white, "#fffdf9") +
    place(
      pupil,
      0,
      paint(
        low ? "M-2.5 .7Q-2.4 3.8 0 3.5Q2.6 3.3 2.4 .4Z" : "M-2.59 -1Q-2.6 3.89 0 3.89Q2.75 4 2.69 -1Z",
        "url(#pupil)",
      ) +
        dot(0.18, low ? 1 : 0, low ? 0.79 : 1, "#332740") +
        dot(-1.32, low ? 1.76 : 0.37, 0.56, "#fff") +
        dot(0.9, 2.4, 0.33, frost),
    ) +
    line(low ? "M-4 -.4Q-1 -1.2 4 -.8" : "M-4 -2Q1 -3.3 4 -2.3", "#a86b62", 0.34) +
    paint(
      low
        ? "M-5 1.1Q-.5 -.77 5 -.45L6.9 -.8L5.1 1.5L5.1 2.1L4.2 .69Q0 .24 -5 1.1Z"
        : "M-5 .25Q-4.3 -2.75 3 -1.94L4 -2.45L4 -1.81L5 -2.42L5.1 -1.72L7 -1.97L5 0L4.7 1.5L4 -.7Q-1 -1.58 -5 .25Z",
      "#261721",
    ) +
    line("M-3 3L-1.8 3.6", "#a96562", 0.28)
  );
}

function expression(side, lid, look, down) {
  const half = Math.abs(side) === 0.5;
  const mid = side === 0 ? 0 : half ? -2 : -4;
  const far = side === 0 ? -9.4 : half ? -11.3 : -13.1;
  const near = side === 0 ? 9.4 : half ? 7.3 : 5.2;
  return (
    place(far, 9.2, `<g transform="scale(${side === 0 ? -1 : half ? -0.95 : -0.87} 1)">${eye(lid, -look)}</g>`) +
    place(near, 9.2, eye(lid, look)) +
    place(
      mid,
      0,
      `<ellipse cx="-10" cy="14" rx="5.3" ry="2.9" fill="url(#rouge)"/><ellipse cx="10" cy="14" rx="5.3" ry="2.9" fill="url(#rouge)"/>` +
        line("M-11 13L-10.5 14.4M-9.9 13L-9.4 14.4M10 13L10.5 14.6M11.3 13L11.8 14.6", "#e2a195", 0.3) +
        line(down ? "M-13 5Q-9 5 -6 3M6 3Q9 5 13 5" : "M-13 4.8Q-9 3.3 -6 4.5M6 4.5Q9 3.5 13 4.8", "#6e4550", 0.43) +
        dot(0.15, 14.25, 0.45, "#fff") +
        line(down ? "M-1.96 18.2Q-.2 16.35 1.96 18.2" : "M-1.48 17.68Q-.1 17.42 1.59 17.64", "#8d4746", 0.46),
    )
  );
}

// Each row places a model-sheet head on its drawing. The cheek is checked
// separately against the inked upper torso, with hair and costume hidden.
export function head([x, y, roll, side, lid, look, droop, tick, down], bare = false) {
  const jaw = Math.abs(side) < 1 ? front : face;
  const flip = side > 0 ? mirror : (x) => x;
  if (bare) return place(x, y, flip(jaw), roll);
  const eyes = expression(side, lid, look, down);
  const fringe = side === 0 ? place(1, 0, cap) : Math.abs(side) === 0.5 ? place(0.5, 0, cap) : cap;
  return place(
    x,
    y,
    place(-18, -14, mirror(ear), -droop - 9) +
      place(18, -14, ear, droop - 9) +
      crown +
      flip(jaw + eyes + fringe + wisps) +
      place(side * 2, -11, mask, -7 + side * 2) +
      chimes(tick),
    roll,
  );
}
