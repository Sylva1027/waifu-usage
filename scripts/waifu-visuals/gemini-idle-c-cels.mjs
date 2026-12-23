// C is still between gusts. Only the drawings that change are exposed.
// The other regions, including the knees and grip, are from the shared "seat6".
const count = 144;
const face = [
  [0, ""],
  [24, "blink2"],
  [25, "blink3"],
  [27, "blink6"],
  [28, ""],
  [38, "glance1"],
  [41, "glance2"],
  [44, "glance3"],
  [48, "glance4"],
  [71, "glance5"],
  [72, "glance6"],
  [84, "glance5"],
  [86, "glance4"],
  [90, "glance2"],
  [93, "glance1"],
  [96, ""],
  [121, "blink2"],
  [122, "blink3"],
  [123, "blink6"],
  [124, ""],
];
const ear = [
  [0, ""],
  [9, "blink2"],
  [10, "blink3"],
  [12, "blink2"],
  [14, ""],
  [100, "blink2"],
  [101, "blink3"],
  [102, "blink4"],
  [103, "blink5"],
  [104, "blink4"],
  [105, "blink3"],
  [106, "blink2"],
  [108, ""],
];
const tail = [
  [0, ""],
  [14, "tip1"],
  [17, "tip2"],
  [19, "tip5"],
  [22, "tip3"],
  [26, "tip5"],
  [29, "tip2"],
  [32, "tip1"],
  [36, ""],
  [54, "tip1"],
  [57, "tip6"],
  [65, "tip1"],
  [68, ""],
  [88, "tip1"],
  [92, "tip2"],
  [96, "tip5"],
  [103, "tip3"],
  [109, "tip5"],
  [112, "tip2"],
  [116, "tip1"],
  [120, ""],
  [125, "tip1"],
  [128, "tip6"],
  [131, "tip1"],
  [134, ""],
];
const hand = [
  [0, ""],
  [47, "cuff1"],
  [49, "cuff2"],
  [51, "cuff3"],
  [53, "cuff4"],
  [55, "cuff5"],
  [57, "cuff6"],
  [59, "hem4"],
  [61, "hem5"],
  [63, "cuff4"],
  [64, "cuff3"],
  [65, "cuff2"],
  [66, "cuff1"],
  [68, "hem6"],
  [70, ""],
];
const at = (track, n) => track.findLast(([start]) => start <= n)[1];
const frames = Array.from({ length: count }, (_, n) => {
  const parts = [face, ear, tail, hand].map((track) => at(track, n));
  const cel = parts.some(Boolean) ? parts.map((v) => v || "_").join("-") : "seat6";
  return { cel, face: parts[0], ear: parts[1], tail: parts[2], hand: parts[3] };
});
export const timing = {
  count,
  frames,
  fps: 12,
  cues: [
    { frame: 0, label: "坐稳" },
    { frame: 10, label: "动耳" },
    { frame: 22, label: "尾尖轻抬" },
    { frame: 44, label: "低头" },
    { frame: 55, label: "理裙边" },
    { frame: 80, label: "闭目" },
    { frame: 104, label: "听动静" },
    { frame: 132, label: "回到 C 点" },
  ],
};

// Registration in 512 px artwork. No rig or interpolation between drawings.
export const offsets = {
  blink: [-10, -1],
  glance: [-12, -5],
  glance2: [-13, -5],
  // Keep the collar registered as the chin lowers into the nap.
  glance3: [-11, -9, 506],
  glance4: [-6, -10, 500],
  glance5: [-9, -11, 505],
  glance6: [-9, -10, 505],
  tip: [-11, 7],
  hem: [-7, 7],
  cuff: [-7, 6],
};
