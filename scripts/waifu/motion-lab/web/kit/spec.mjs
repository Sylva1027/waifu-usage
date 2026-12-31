// Original props, not finished character designs. Each guide is a polyline
// below a local socket. Four keyed parameters are independent of frame rate.
// Width and twist are per-station author controls, in the same order as path.
const motion = [
  [
    [0, 0.79],
    [0.73, 0.9],
    [1.68, 0.51],
    [2.28, 0.1],
    [2.8, 0.18],
    [3.33, 1],
    [4.65, 0.84],
    [5.34, 0.97],
    [6.02, 0.28],
    [6.5, 0.32],
    [7.22, 0.91],
    [8, 0.79],
  ],
  [
    [0, 0],
    [0.75, 0.75],
    [1.8, -0.76],
    [2.7, 0.36],
    [3.7, -0.23],
    [4.19, 0.85],
    [4.8, -0.67],
    [5.8, 0.11],
    [6.44, -0.68],
    [7.13, 0.26],
    [8, 0],
  ],
  [
    [0, 0],
    [1.12, 0.65],
    [2.2, 1],
    [3.6, -0.47],
    [4.65, 0.17],
    [5.62, -0.92],
    [6.37, 0.18],
    [7.27, -0.49],
    [8, 0],
  ],
  [
    [0, 0],
    [0.55, 0.16],
    [1.36, 0.94],
    [1.99, 0.12],
    [2.86, 0.22],
    [3.88, 0.77],
    [4.94, 0.09],
    [5.56, 0.99],
    [6.7, 0.22],
    [7.26, 0.17],
    [8, 0],
  ],
];
const sockets = {
  fan: [0, -0.133, 0.042],
  fluke: [0, 0, 0],
  flute: [0.75, -0.06, 0.033],
  book: [0.12, -0.056, 0.505],
  wing: [0, -0.149, 0.033],
  skirt: [0.245, -0.067, 0.383],
};
function prop(id, title, origin, axis, scale, frequency, sag, points) {
  const rail = points.map(([x, y, z]) => [x, y, z]);
  return {
    id,
    title,
    origin,
    axis,
    scale,
    frequency,
    sag,
    mount: sockets[id],
    rail,
    width: points.map((v) => v[3]),
    twist: points.map((v) => v[4] || 0),
  };
}
export const design = {
  format: 1,
  duration: 8,
  Hz: 30,
  steps: 120,
  channels: ["open", "swing", "turn", "pulse"],
  motion,
  props: [
    prop("fan", "流苏折扇", [0, -0.27, 0], [0, 0, 0], 1.42, 8, 2.2, [
      [0, 0, 0, 0.02],
      [0.035, -0.09, 0, 0.031],
      [0.13, -0.19, 0.046, 0.029],
      [0.235, -0.235, 0.087, 0.029],
      [0.346, -0.246, 0.093, 0.026],
      [0.433, -0.324, 0.15, 0.022],
      [0.454, -0.421, 0.166, 0.025],
      [0.438, -0.5, 0.172, 0.038],
      [0.451, -0.605, 0.173, 0.08],
      [0.479, -0.735, 0.185, 0.095],
    ]),
    prop("fluke", "星海鲸尾", [0.11, 0.69, 0], [0.08, -0.12, -0.27], 1.61, 17, 1.4, [
      [0, 0, 0, 0.194],
      [0.11, -0.13, 0.11, 0.18],
      [0.18, -0.28, 0.2, 0.155],
      [0.19, -0.42, 0.264, 0.13],
      [0.125, -0.58, 0.3, 0.118],
      [0.02, -0.73, 0.26, 0.098],
      [-0.13, -0.83, 0.2, 0.088],
      [-0.225, -0.9, 0.14, 0.072],
      [-0.28, -1.01, 0.093, 0.088],
      [-0.3, -1.12, 0.054, 0.14],
    ]),
    prop("flute", "弦月长笛", [0, 0.28, 0], [0.08, 0.02, 0.14], 1.59, 7, 2.8, [
      [0, 0, 0, 0.013],
      [0.008, -0.118, 0.035, 0.013],
      [0.016, -0.208, 0.048, 0.012],
      [0.019, -0.298, 0.051, 0.011],
      [0.013, -0.374, 0.057, 0.011],
      [0.012, -0.45, 0.06, 0.011],
      [0.01, -0.529, 0.06, 0.018],
    ]),
    prop("book", "日光书页", [0, -0.14, 0], [0.84, -0.18, -0.08], 1.43, 11, 2.2, [
      [0, 0, 0, 0.045],
      [0.027, -0.102, 0.075, 0.045],
      [0.057, -0.206, 0.076, 0.045],
      [0.098, -0.31, 0.081, 0.045],
      [0.098, -0.42, 0.082, 0.045],
      [0.09, -0.52, 0.07, 0.06],
    ]),
    prop("wing", "珠光飞羽", [0, -0.13, 0], [0.15, -0.08, 0], 1.46, 13, 1.1, [
      [0, 0, 0, 0.038],
      [-0.08, -0.09, 0.012, 0.033],
      [-0.077, -0.17, 0.014, 0.026],
      [-0.042, -0.254, 0.017, 0.022],
      [0.016, -0.324, 0.023, 0.02],
      [0.064, -0.398, 0.044, 0.02],
      [0.075, -0.48, 0.06, 0.042],
    ]),
    prop("skirt", "黑金裙摆", [0, 0.61, 0], [0.19, 0.1, 0], 1.58, 13, 3, [
      [0, 0, 0, 0.074],
      [0.056, -0.15, 0.03, 0.073, 0.22],
      [0.146, -0.29, 0.05, 0.078, 0.5],
      [0.245, -0.4, 0.07, 0.077, 0.58],
      [0.335, -0.55, 0.09, 0.08, 0.27],
      [0.39, -0.73, 0.08, 0.091, -0.14],
      [0.402, -0.89, 0.066, 0.098, -0.29],
      [0.412, -1.07, 0.06, 0.118, -0.33],
      [0.453, -1.27, 0.04, 0.128, 0.17],
    ]),
  ],
};
export function accept(d) {
  const good = (expr, msg) => {
    if (!expr) throw Error("Invalid guide · " + msg);
  };
  good(
    d.format === 1 && d.Hz === 30 && d.steps === 120 && Number.isInteger(d.duration * d.Hz) && d.duration > 0,
    "clock",
  );
  good(d.motion.length === d.channels.length && d.channels.join() === "open,swing,turn,pulse", "channels");
  for (const [i, k] of d.motion.entries()) {
    good(k[0][0] === 0 && k.at(-1)[0] === d.duration && k[0][1] === k.at(-1)[1], d.channels[i] + " loop");
    good(
      k.every(([t, v], n) => Number.isFinite(v) && Math.abs(v) <= 1 && (!n || t > k[n - 1][0])),
      "time",
    );
  }
  good(d.props.map((x) => x.id).join() === "fan,fluke,flute,book,wing,skirt", "components");
  for (const p of d.props) {
    const n = p.rail.length;
    good(n === p.width.length && n === p.twist.length && n > 3 && n <= 36, p.id + " count");
    good(
      [p.origin, p.axis, p.mount].every((a) => a.length === 3 && a.every(Number.isFinite)),
      p.id + " socket",
    );
    good(p.frequency > 0 && p.frequency <= 50 && p.sag >= 0 && p.scale > 0, p.id + " dynamics");
    good(
      p.rail.every(
        (v, i) =>
          v.length === 3 &&
          v.every(Number.isFinite) &&
          (i ? Math.hypot(...v.map((x, k) => x - p.rail[i - 1][k])) > 0.002 : v.every((x) => x === 0)),
      ),
      p.id + " axis",
    );
    good(p.width.every((w) => w > 0.001 && w < 0.5) && p.twist.every(Number.isFinite), p.id + " sweep");
  }
  return d;
}
