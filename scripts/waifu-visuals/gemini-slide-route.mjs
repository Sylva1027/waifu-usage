// Grip path in the original 1000 × 960 Gemini artwork. Each integer pair
// lies on opaque metal in both long-strand textures (crop origin 296, 0).
// Interpolate by distance. The short horizontal runs at A and C let the
// hand round each corner without crossing transparent pixels.
export const route = [
  // Upper star. Follow its left edge past the perch and around the point.
  [364, 310],
  [365, 325],
  [365, 336],
  [364, 340],
  [362, 343],
  [359, 345],
  [357, 347],
  [355, 347], // A
  [355, 348],
  [351, 351],
  [350, 353],
  [356, 354],
  [363, 356],
  [367, 359],
  [370, 362],
  [374, 369],
  [378, 380],
  [380, 391],
  [381, 395],
  // Joint pivot. Apply the lower segment's transform from here.
  [382, 398],
  [385, 408],
  [396, 449],
  [403, 475], // B
  [411, 502],
  // The tiny eyelet has a hole at y=521–524. Hold its right rail.
  [414, 516],
  [415, 520],
  [415, 523],
  // Lower star. Its left edge runs almost vertically before curving into C.
  [415, 526],
  [416, 538],
  [417, 552],
  [417, 575],
  [416, 583],
  [414, 590],
  [412, 594],
  [409, 598],
  [405, 602],
  [398, 605],
  [393, 607],
  [391, 608],
  [388, 608], // C
];
