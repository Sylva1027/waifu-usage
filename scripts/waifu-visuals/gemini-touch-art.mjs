// Offline registration on the 512 px source drawings. A uses lift1, C
// uses seat6. Offsets precede uniform magnification about the collar. Bake
// the rectangles once, so the viewer only ever swaps finished cels.
const folder = "gemini-touch-v1";
const names = (key) => Array.from({ length: 6 }, (_, i) => key + (i + 1));
function register(cx, cy, entries) {
  return Object.fromEntries(
    Object.entries(entries).map(([name, [x, y, k = 1]]) => [name, [cx + (x - cx) * k, cy + (y - cy) * k, 512 * k]]),
  );
}
const aOffsets = {
  nuzzle: [2, 2, 0.981],
  leanin: [4, 10, 1.026],
  flick: [-1, 8],
  jewel: [7, 11, 1.019],
  drowse: [-6, -1, 0.994],
  alert: [0, -2],
  counter: [3, 13, 0.987],
  // This entire sheet, including hand, jacket and sash, is 9% undersize.
  // Its painted grip (342,197) maps to (345,216) on the resting drawing.
  recover: [-2.7, 19.1, 1.097],
  notice: [1, 1],
  prickle: [0, -1, 1.008],
};
export const upper = {
  folder,
  keys: Object.keys(aOffsets),
  cels: Object.keys(aOffsets).flatMap(names),
  offsets: register(282, 214, {
    ...aOffsets,
    nuzzle2: [2, 2, 0.975],
    nuzzle3: [4, 2, 0.96],
    nuzzle4: [4, 2, 0.945],
    nuzzle5: [6, 2, 0.941],
    nuzzle6: [7, 2, 0.941],
    leanin2: [4, 10, 1.022],
    leanin3: [3, 10, 1.012],
    leanin4: [-1, 10, 0.993],
    leanin5: [2, 10, 0.993],
    leanin6: [4, 10, 0.993],
    alert2: [2, 1],
    alert3: [9, -5, 1.017],
    alert4: [9, -4, 1.017],
    alert5: [6, -4, 1.012],
    alert6: [2, -5, 1.012],
    counter2: [20, 13, 0.978],
    counter3: [20, 15, 0.978],
    counter4: [-6, 18, 0.973],
    counter5: [-5, 19, 0.973],
    counter6: [-8, 19, 0.973],
  }),
  // In these drawings the jacket and head differ in scale. Register each
  // to the same neckline without changing the painted angle or expression.
  portraits: register(282, 214, {
    alert1: [0, 1, 1.013],
    alert2: [2, 2, 1.021],
    alert3: [4, -4, 0.973],
    alert4: [4, -4, 0.973],
    alert5: [4, -2, 0.995],
    alert6: [1, -1, 1.009],
    counter1: [1, 15, 1.028],
    counter2: [19, 15, 1.033],
    counter3: [20, 15, 1.029],
    counter4: [-1, 20, 1.04],
    counter5: [-2, 18, 1.008],
    counter6: [-6, 16, 1.021],
    prickle1: [0, 0, 0.992],
    prickle2: [0, 0, 0.996],
    prickle3: [1, -1, 0.986],
    prickle4: [1, -1, 0.975],
    prickle5: [1, -1, 0.98],
    prickle6: [1, -1, 0.982],
  }),
  // Keep the star behind the gripping thumb, including at the deepest nod.
  cuts: {
    gaze: "M203 151 L258 127 L309 117 L343 134 L335 170 L310 182 L275 183 L253 196 L216 191Z",
    face: "M72 -20 H460 V152 L398 168 L372 180 L332 188 L311 211 Q287 221 249 217 L220 208 L182 193 L120 182 L72 158Z",
    balance: "M-8 -20 H524 V259 L416 273 L361 283 L322 283 L280 269 L253 259 L231 259 L201 275 L171 300 L159 321",
    raised: "L145 338 L99 364 H-8Z",
    lowTail: "M0 330 L156 330 L163 348 L146 372 L132 392 Q128 403 106 417 L94 430 H0Z",
    trailing: "L144 344 L122 367 L106 393 L93 429 H-8Z",
  },
};
const cOffsets = {
  caress: [-3, 0, 1.023],
  twitch: [1, 7, 1.038],
  snooze: [3, -4, 1.032],
  brace: [-8, 5, 1.025],
  relax: [-10, 8, 1.035],
  rub: [6, 5, 1.033],
  watch: [6, -2],
  ruffle: [3, 2, 1.029],
};
export const lower = {
  folder,
  keys: Object.keys(cOffsets),
  frames: Object.keys(cOffsets).flatMap((key) =>
    names(key).map((cel, i) => ({
      cel,
      face: cel,
      tail:
        key === "brace" || key === "relax" || key === "ruffle"
          ? cel
          : key === "caress" || key === "rub"
            ? ["", "", "tip1", "tip2", "tip5", "tip3"][i]
            : "",
    })),
  ),
  offsets: register(297, 219, {
    ...cOffsets,
    caress2: [-2, 0, 1.024],
    caress3: [3, 0, 1.012],
    caress4: [2, 0],
    caress5: [5, 0, 0.99],
    caress6: [4, 0, 0.973],
    brace2: [-6, 7, 1.023],
    brace3: [-6, 6, 1.024],
    brace4: [-5, 4, 1.025],
    brace5: [-6, 5, 1.041],
    brace6: [-6, 7, 1.043],
    snooze2: [3, -4, 1.028],
    snooze3: [5, -4, 1.019],
    snooze4: [12, -4],
    snooze5: [10, -5],
    snooze6: [10, -5],
    rub2: [5, 5, 1.025],
    rub3: [1, 4, 0.993],
    rub4: [-2, 7, 0.982],
    rub5: [0, 9, 1.004],
    rub6: [2, 10, 1.006],
    ruffle2: [3, 2, 1.02],
    ruffle3: [3, 2, 1.037],
    ruffle6: [3, 2, 1.012],
  }),
};
export const sleeping = {
  folder,
  keys: ["doze", "sputter"],
  // Keep the cheek on the crossed arms. The fourth drawing dips furthest.
  portraits: {
    doze: [0.971, 0.972, 0.972, 0.949, 0.966, 0.966],
    sputter: [0.982, 0.984, 0.973, 0.975, 0.978, 1],
  },
};
