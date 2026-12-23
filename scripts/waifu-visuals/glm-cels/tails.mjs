import { cels } from "./sheet.mjs";
import { ink, line, mirror, p, paint, place } from "./ink.mjs";

// The brush turns back towards the body. The two ends of its scalloped
// colour break meet the dark fur at (0, 0) and (16, 17) in each drawing.
function brush(contour, shade, glints, whiskers) {
  return (
    p(contour, "url(#tuft)", ink, 0.64) +
    paint(shade, "#a694c569") +
    paint(glints, "#fffefcdd") +
    line(whiskers, "#78648d", 0.31)
  );
}

const curl = brush(
  "M0 0C-3 -10 -14 -10 -17 0Q-19 -10 -10 -17L-15 -15Q-7 -24 6 -22L2 -23Q18 -23 23 -6L23 -12Q29 1 22 11L23 6Q21 14 16 17Q19 11 15 5L15 11Q11 3 6 2L9 6Q2 4 0 0Z",
  "M-16 -4Q-12 -13 -1 -11L-6 -13Q6 -14 11 -6L6 -9Q12 -5 13 2Q8 -4 3 -4L6 0Q-4 -13 -16 -4ZM16 -9Q21 -4 21 6L23 2Q22 9 18 13Q20 7 16 2L18 3Z",
  "M-13 -12Q-7 -20 6 -19L2 -18Q11 -18 16 -12Q4 -17 -1 -14L1 -16Q-7 -16 -13 -12Z",
  "M-16 -9Q-13 -15 -7 -16M9 -18Q16 -16 19 -9M19 10L20 7",
);
const perk = brush(
  "M0 0C0 -12 -9 -18 -15 -8Q-13 -20 -3 -22L-9 -22Q1 -29 11 -23L8 -26Q24 -19 24 -3L26 -8Q27 3 22 10L23 5Q20 14 16 17Q19 9 14 2L15 9Q12 2 5 -2L8 3Q4 1 0 0Z",
  "M-13 -13Q-4 -25 7 -14L3 -15Q11 -10 12 -3Q7 -9 3 -9L5 -6Q-2 -20 -13 -13ZM13 -16Q20 -12 21 -2L22 -5Q24 4 18 11Q19 3 15 -2L19 1Q19 -7 13 -16Z",
  "M-6 -19Q3 -25 10 -19L7 -20Q14 -17 16 -12Q11 -17 6 -17L9 -15Q1 -20 -6 -19Z",
  "M-9 -18L-5 -20M14 -18Q19 -14 20 -10M22 -2L22 1",
);
const tuck = brush(
  "M0 0C2 -8 -1 -16 -9 -13Q-5 -19 1 -19L-3 -21Q11 -25 17 -15L16 -19Q23 -12 22 -2L24 -6Q24 8 16 17Q17 8 12 5L13 10Q8 1 4 1L7 5Q1 3 0 0Z",
  "M-6 -14Q2 -19 9 -12L6 -13Q12 -7 11 0Q9 -4 5 -5L7 -2Q4 -13 -6 -14ZM13 -11Q18 -6 18 1L20 -4Q21 3 17 10L15 2L17 4Q16 -4 13 -11Z",
  "M-2 -17Q6 -23 14 -15L11 -16L15 -11Q8 -17 -2 -17Z",
  "M4 -20Q9 -20 12 -18M18 -11L19 -8M20 3L19 6",
);
const sweep = brush(
  "M0 0C-5 -8 -15 -6 -20 4Q-19 -8 -11 -13L-17 -11Q-9 -21 6 -19L1 -21Q15 -21 22 -10L21 -14Q29 -5 25 6L25 1Q24 11 16 17Q20 11 16 6L16 11Q13 4 6 3L9 7Q2 5 0 0Z",
  "M-18 -2Q-13 -10 -1 -10L-6 -11Q5 -13 13 -4L8 -6Q13 -2 14 3Q10 -2 4 -2L8 2Q-6 -10 -18 -2ZM15 -9Q21 -5 21 3L23 -2Q23 8 18 12Q20 5 15 .5L18 2Q18 -4 15 -9Z",
  "M-12 -11Q-5 -18 8 -16L4 -15Q13 -15 17 -9Q6 -14 -1 -12L2 -14Q-6 -14 -12 -11Z",
  "M-18 -5L-15 -9M8 -17Q13 -16 16 -13M23 1L22 5",
);
const trail = brush(
  "M0 0C-9 -6 -18 0 -22 11Q-23 0 -15 -8L-20 -5Q-12 -17 2 -15L-3 -17Q12 -19 21 -8L19 -12Q30 -3 26 7L25 3Q24 13 16 17Q20 12 17 7L16 12Q14 6 6 4L10 8Q3 6 0 0Z",
  "M-20 4Q-15 -5 -5 -7L-11 -7Q4 -12 13 -3L8 -5Q13 -2 14 4Q10 0 4 0L8 3Q-8 -5 -20 4ZM15 -7Q20 -4 22 4L23 0Q25 7 18 14Q21 7 15 2L19 4Z",
  "M-15 -5Q-8 -13 4 -13L1 -11Q10 -12 16 -6Q8 -10 1 -9L4 -10Q-6 -11 -15 -5Z",
  "M-19 0L-16 -4M6 -14Q13 -13 17 -9M23 5L22 8",
);
const low = brush(
  "M0 0C-10 -1 -17 7 -19 16Q-24 7 -17 -3L-22 2Q-17 -11 -3 -12L-9 -13Q7 -17 20 -7L17 -11Q28 -5 28 7L26 3Q26 12 16 17Q20 13 18 8L16 13Q13 6 7 5L11 9Q2 6 0 0Z",
  "M-19 10Q-17 0 -8 -3L-13 -3Q-2 -10 10 -4L5 -5Q13 -3 15 4L10 1L12 4Q-5 -6 -19 10ZM16 -5Q22 -2 23 6L24 2Q25 9 18 14Q21 9 16 3L19 5Z",
  "M-14 -3Q-7 -11 6 -10L2 -9Q11 -9 17 -4Q9 -7 3 -6L6 -8Q-6 -8 -14 -3Z",
  "M-20 5Q-20 1 -16 -2M9 -11Q15 -10 18 -7M24 4L23 7",
);
const crest = brush(
  "M0 0C-2 -13 -15 -16 -20 -5Q-18 -17 -8 -21L-14 -20Q-6 -27 7 -25L2 -27Q18 -27 23 -12L22 -16Q28 -8 24 5L24 0Q23 11 16 17Q18 10 14 4L15 10Q10 1 5 1L8 5Q2 3 0 0Z",
  "M-18 -10Q-11 -19 0 -16L-5 -18Q7 -19 12 -8L7 -12Q12 -6 13 0Q8 -6 3 -6L6 -3Q-4 -18 -18 -10ZM14 -14Q21 -8 20 1L22 -4Q23 4 18 12Q19 5 15 -1L18 2Q19 -6 14 -14Z",
  "M-12 -17Q-4 -24 7 -22L3 -21Q12 -21 17 -15Q9 -19 3 -18L6 -19Q-4 -20 -12 -17Z",
  "M-17 -13L-14 -16M10 -22Q16 -20 19 -15M21 3L20 7",
);

// Ink each sweep from the inside of the curl, through the hip, and back up.
// The last tuft covers the return seam. Only the registration is shared.
function cel(x, height, tip, sweep, light, fur) {
  const body = p(`M0 0${sweep}V0Q8 -8 0 0Z`, "url(#coat)", ink, 0.72);
  const volume =
    paint(light, "#a089b348") +
    paint("M0 0Q6 7 6 14L8 10Q13 15 11 21Q16 16 14 9L16 13V0Q8 -8 0 0Z", "#1914268a") +
    line(fur, "#8c7899", 0.36);
  const drawing = place(Math.abs(x), -height, body + volume + tip);
  return x < 0 ? mirror(drawing) : drawing;
}

// Sitting. The white end climbs ahead of the turn, then disappears behind the hair.
const rest = cel(
  -34,
  20,
  curl,
  "C2 15 -19 17 -34 14L-34 29Q-15 38 0 32L-4 35Q11 31 16 17",
  "M-24 22Q-1 23 2 7L4 15L7 12Q6 24 -9 28L-3 24Q-11 27 -24 22Z",
  "M-9 31Q3 29 8 23M-3 30L1 28",
);
const stir = cel(
  -33,
  22,
  curl,
  "C2 18 -19 20 -33 16L-33 31Q-15 40 -1 34L-6 37Q10 33 16 17",
  "M-23 24Q-2 24 2 8L4 16L7 12Q5 26 -9 30L-4 26Q-11 29 -23 24Z",
  "M-9 33Q2 31 9 23M-1 31L4 28",
);
const rise = cel(
  -26,
  27,
  perk,
  "C1 18 -10 25 -26 21L-26 35Q-10 44 3 33L-1 38Q11 32 16 17",
  "M-18 28Q0 27 2 8L4 15L7 11Q7 24 -8 32L-4 28Q-11 32 -18 28Z",
  "M-6 36Q6 31 10 22M1 31L5 27",
);
const hiddenLeft = cel(
  -10,
  29,
  tuck,
  "Q3 15 -10 24L-10 39Q11 40 16 17",
  "M-5 30Q4 21 3 10L6 15L8 11Q11 23 -5 30Z",
  "M-1 34Q9 30 12 23",
);
const hiddenRight = cel(
  7,
  28,
  tuck,
  "Q4 17 -7 23L-7 40Q12 37 16 17",
  "M-4 29Q4 18 3 9L6 15L8 11Q12 22 -4 29Z",
  "M0 33Q10 28 12 22",
);
const peek = cel(
  23,
  26,
  perk,
  "C2 17 -9 23 -23 21L-23 35Q-6 41 2 34L-1 38Q11 32 16 17",
  "M-16 27Q2 24 2 8L4 15L7 12Q7 26 -6 31L-2 27Q-8 30 -16 27Z",
  "M-4 35Q7 30 10 22M1 30L4 27",
);
const gather = cel(
  35,
  23,
  curl,
  "C2 17 -12 22 -35 18L-35 32Q-15 40 -1 34L-5 37Q13 32 16 17",
  "M-22 25Q-1 25 2 8L4 15L7 12Q8 24 -9 31L-4 26Q-12 29 -22 25Z",
  "M-8 34Q5 30 10 21M-1 30L3 27",
);

// The heels push off. The end stays low while the tail lifts from the base.
const push = cel(
  38,
  20,
  sweep,
  "C1 14 -15 21 -38 15L-38 30Q-16 40 1 33L-4 36Q11 32 16 17",
  "M-27 23Q-4 24 2 7L3 14L7 11Q8 24 -10 28L-5 24Q-16 28 -27 23Z",
  "M-12 33Q4 31 10 22M-4 30L2 28",
);
const drive = cel(
  40,
  17,
  trail,
  "C-3 14 -19 18 -40 12L-40 27Q-18 39 -1 33L-6 36Q10 32 16 17",
  "M-29 21Q-4 23 1 7L2 13L7 11Q6 24 -13 27L-8 23Q-17 26 -29 21Z",
  "M-15 32Q3 31 10 22M-6 30L-1 28",
);
const reach = cel(
  41,
  13,
  low,
  "C-5 13 -21 15 -41 9L-41 24Q-20 37 -1 31L-5 34Q11 30 16 17",
  "M-30 18Q-5 22 1 7L2 12L7 11Q5 24 -15 26L-9 22Q-19 25 -30 18Z",
  "M-16 31Q2 31 10 22M-5 29L0 27",
);
const spring = cel(
  40,
  10,
  low,
  "C-6 12 -25 11 -40 6L-40 21Q-21 36 -1 31L-7 34Q11 31 16 17",
  "M-32 16Q-8 21 1 7L2 12L7 11Q4 23 -13 25L-8 22Q-21 24 -32 16Z",
  "M-16 30Q3 31 10 22M-8 28L-1 27",
);
const drag = cel(
  40,
  9,
  trail,
  "C-7 11 -22 10 -40 4L-40 20Q-22 35 -3 30L-8 33Q9 31 16 17",
  "M-34 14Q-9 20 1 7L2 12L7 11Q3 22 -14 24L-9 21Q-21 23 -34 14Z",
  "M-18 29Q1 31 10 22M-9 27L-2 26",
);
const follow = cel(
  41,
  12,
  sweep,
  "C-4 13 -21 14 -41 7L-41 23Q-19 37 -2 31L-7 34Q12 30 16 17",
  "M-34 17Q-8 23 1 7L2 13L7 11Q5 22 -12 25L-8 22Q-21 25 -34 17Z",
  "M-16 31Q2 31 10 22M-9 29L-2 27",
);
const stand = cel(
  42,
  16,
  curl,
  "C-1 15 -19 18 -42 11L-42 27Q-16 40 0 32L-6 36Q11 32 16 17",
  "M-30 20Q-5 25 2 8L4 15L7 12Q6 24 -10 28L-6 24Q-19 28 -30 20Z",
  "M-14 33Q1 31 10 21M-6 30L-1 28",
);
const tipUp = cel(
  41,
  20,
  crest,
  "C2 17 -19 22 -41 15L-41 30Q-16 43 1 33L-4 37Q11 32 16 17",
  "M-30 23Q-4 27 2 8L4 15L7 12Q7 24 -9 30L-5 26Q-18 30 -30 23Z",
  "M-12 35Q4 32 10 21M-5 31L1 28",
);

// A broad arc over two footfalls. Let the white point fold under on the downbeat.
const stride = cel(
  43,
  22,
  crest,
  "C1 17 -17 25 -43 17L-43 33Q-17 45 1 34L-5 39Q12 33 16 17",
  "M-33 25Q-4 29 2 8L4 15L7 12Q7 25 -11 32L-6 27Q-19 32 -33 25Z",
  "M-15 37Q2 34 10 21M-5 33L1 30",
);
const float = cel(
  46,
  21,
  curl,
  "C-1 17 -24 24 -46 16L-46 32Q-20 45 -1 35L-6 39Q10 34 16 17",
  "M-34 24Q-6 28 2 8L3 15L7 12Q5 26 -14 32L-8 27Q-19 32 -34 24Z",
  "M-15 37Q3 34 10 22M-7 33L0 30",
);
const pass = cel(
  49,
  18,
  sweep,
  "C-4 15 -22 22 -49 13L-49 29Q-21 43 -1 34L-6 38Q11 33 16 17",
  "M-37 22Q-8 26 1 7L3 14L7 12Q4 25 -16 31L-10 26Q-21 31 -37 22Z",
  "M-18 36Q1 34 10 22M-10 32L-2 30",
);
const step = cel(
  51,
  15,
  trail,
  "C-5 15 -31 18 -51 10L-51 26Q-23 42 -3 34L-10 38Q10 34 16 17",
  "M-40 19Q-10 25 1 7L2 13L7 11Q3 25 -19 30L-12 25Q-25 30 -40 19Z",
  "M-22 35Q1 34 10 22M-13 32L-5 30",
);
const drift = cel(
  52,
  11,
  trail,
  "C-5 13 -26 16 -52 6L-52 22Q-24 39 -3 33L-9 36Q9 33 16 17",
  "M-42 15Q-11 24 1 7L2 12L7 11Q4 25 -18 28L-12 24Q-26 28 -42 15Z",
  "M-23 33Q2 34 10 22M-13 31L-6 29",
);
const dip = cel(
  54,
  7,
  low,
  "C-7 12 -29 13 -54 2L-54 18Q-23 36 -5 31L-11 34Q10 33 16 17",
  "M-41 13Q-10 22 1 7L2 12L7 11Q3 24 -20 26L-13 22Q-27 26 -41 13Z",
  "M-23 31Q1 33 10 22M-15 29L-7 28",
);
const trough = cel(
  54,
  4,
  low,
  "C-9 10 -32 9 -54 -1L-54 15Q-23 34 -7 30L-12 33Q9 32 16 17",
  "M-42 10Q-12 20 1 7L2 12L7 11Q0 23 -21 25L-14 21Q-29 23 -42 10Z",
  "M-23 29Q0 33 10 22M-17 27L-9 27",
);

// The head has already turned. The tail finishes its swing to the right,
// bunches up behind the skirt, then opens to the left as the feet stop.
const swing = cel(
  48,
  24,
  crest,
  "C-1 18 -21 27 -48 20L-48 35Q-20 48 0 35L-6 40Q11 34 16 17",
  "M-36 28Q-5 31 2 8L3 15L7 12Q6 28 -15 34L-9 29Q-22 34 -36 28Z",
  "M-15 39Q5 34 10 22M-7 34L1 30",
);
const tall = cel(
  43,
  28,
  crest,
  "C1 19 -14 33 -43 23L-43 39Q-17 50 0 38L-6 43Q12 35 16 17",
  "M-32 32Q-5 34 2 8L4 15L7 12Q7 27 -11 36L-5 31Q-18 37 -32 32Z",
  "M-15 42Q3 38 10 23M-5 36L0 33",
);
const turn = cel(
  36,
  29,
  perk,
  "C3 19 -11 31 -36 25L-36 39Q-16 51 1 38L-4 43Q14 34 16 17",
  "M-25 32Q-1 32 2 8L4 15L7 12Q8 29 -9 36L-4 31Q-15 37 -25 32Z",
  "M-9 42Q5 36 11 22M0 35L5 31",
);
const cross = cel(
  10,
  27,
  tuck,
  "Q2 16 -10 23L-10 39Q12 38 16 17",
  "M-6 28Q5 19 3 8L6 15L8 11Q11 22 -6 28Z",
  "M0 34Q10 28 12 21",
);
const emerge = cel(
  -19,
  24,
  tuck,
  "C1 17 -9 21 -19 19L-19 35Q-8 42 4 32L0 37Q14 30 16 17",
  "M-14 27Q1 23 3 8L5 15L7 12Q9 25 -5 31L-3 27Q-8 29 -14 27Z",
  "M-3 35Q7 30 11 22M2 30L6 27",
);
const brake = cel(
  -32,
  20,
  perk,
  "C2 17 -16 21 -32 15L-32 31Q-15 41 0 33L-4 37Q11 31 16 17",
  "M-24 24Q1 25 2 8L4 15L7 12Q8 24 -8 30L-3 25Q-12 29 -24 24Z",
  "M-7 34Q6 30 10 22M-1 30L3 27",
);
const stop = cel(
  -36,
  17,
  curl,
  "C1 15 -15 19 -36 12L-36 28Q-14 40 0 32L-5 36Q12 32 16 17",
  "M-25 22Q-2 23 2 8L4 15L7 12Q7 24 -9 29L-5 25Q-13 28 -25 22Z",
  "M-9 33Q4 30 10 21M-4 30L1 27",
);
const sag = cel(
  -35,
  13,
  sweep,
  "C-3 13 -17 15 -35 8L-35 24Q-17 36 0 31L-4 34Q12 31 16 17",
  "M-24 19Q-5 22 1 7L3 14L7 11Q6 23 -10 26L-5 22Q-12 24 -24 19Z",
  "M-9 31Q5 29 10 22M-4 28L2 26",
);
const settle = cel(
  -34,
  11,
  trail,
  "C-4 12 -20 12 -34 6L-34 22Q-16 35 0 30L-6 34Q10 31 16 17",
  "M-23 17Q-4 20 1 7L3 14L7 11Q6 23 -10 25L-5 21Q-12 24 -23 17Z",
  "M-11 30Q2 30 10 22M-5 28L1 26",
);
const lean = cel(
  -36,
  14,
  sweep,
  "C-2 14 -19 16 -36 9L-36 25Q-16 37 0 31L-5 35Q11 31 16 17",
  "M-24 20Q-4 23 1 7L3 14L7 11Q7 23 -10 27L-5 23Q-13 25 -24 20Z",
  "M-10 32Q3 30 10 22M-4 29L1 27",
);

// Exposure sheet. Each registration is a hip position in the full field.
const drawings = [
  rest,
  stir,
  rise,
  hiddenLeft,
  hiddenRight,
  peek,
  gather,
  push,
  drive,
  reach,
  spring,
  drag,
  follow,
  stand,
  tipUp,
  stride,
  stride,
  float,
  pass,
  step,
  step,
  drift,
  dip,
  trough,
  trough,
  dip,
  drift,
  step,
  pass,
  float,
  swing,
  tall,
  turn,
  cross,
  emerge,
  brake,
  stop,
  sag,
  settle,
  lean,
];

export function tail(n) {
  const { x, y } = cels[n - 1];
  return place(x, y, drawings[n - 1]);
}
