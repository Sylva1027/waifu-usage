// Registration at the raised fist. Values in cells of the 3x2 reference sheets
// are [grip x, grip y, CSS pixels per source pixel]. A null skips a drawing.
export const sheets = {
  lift: [[345, 216, 0.266], [340, 213, 0.262], [319, 211, 0.262], [346, 208, 0.262], [358, 207, 0.26], null],
  return: [null, null, null, null, null, [349, 214, 0.259]],
  fold: [null, null, [347, 208, 0.26], [367, 205, 0.26], null, null],
  tuck: [null, null, [348, 206, 0.2585], [377, 203, 0.257], [362, 200, 0.26], [350, 199, 0.26]],
  unfold: [null, null, [339, 209, 0.256], [366, 205, 0.259], [344, 208, 0.256], null],
};

// Hold a painted lap while the torso, ears and tail finish their arcs.
// No interpolation or rotation of individual joints. The return stroke
// goes through the same ankle positions in the opposite order.
const keys = [
  [0, "lift1"],
  [3, "lift2"],
  [6, "lift3"],
  [8, "lift4"],
  [10, "lift5"],
  [12, "lift4"],
  [14, "lift3"],
  [17, "lift2"],
  [19, "lift1"],
  [21, "return6"],
  [23, "unfold5"],
  [25, "unfold3"],
  [26, "tuck3"],
  [27, "tuck4"],
  [29, "fold4"],
  [30, "tuck5"],
  [31, "tuck6"],
  [34, "tuck5"],
  [35, "fold4"],
  [36, "fold3"],
  [37, "unfold3"],
  [38, "unfold4"],
  [39, "unfold5"],
  [41, "return6"],
  [43, "lift1"],
  [46, "lift2"],
  [48, "lean"],
  [51, "lift2"],
  [55, "lift1"],
  [61, "return6"],
  [66, "unfold5"],
  [69, "return6"],
  [75, "lift1"],
];
const count = 108;
export const timing = {
  fps: 12,
  count,
  cues: [
    { frame: 0, label: "起摆" },
    { frame: 10, label: "侧身稳住" },
    { frame: 20, label: "回摆" },
    { frame: 27, label: "低头眨眼" },
    { frame: 31, label: "尾巴垂下" },
    { frame: 48, label: "再次荡起" },
    { frame: 68, label: "小幅回摆" },
    { frame: 75, label: "坐稳" },
  ],
  cels: Array.from({ length: count }, (_, n) => keys.findLast(([first]) => first <= n)[1]),
};
