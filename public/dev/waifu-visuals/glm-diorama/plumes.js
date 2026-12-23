import { ink, add, move, mix, clamp, TAU, ramp } from "./ink.js";
import { PERIOD } from "./keys.js";

// Draw curved locks in the tangent frame of a cubic spine. Different widths
// along a lock keep the tuft attached as the curl tightens or straightens.
function spine([a, b, c, d], width) {
  return (t, w = 0) => {
    const s = 1 - t,
      f = s * s * s,
      g = 3 * s * s * t,
      h = 3 * s * t * t,
      j = t * t * t;
    const x = a[0] * f + b[0] * g + c[0] * h + d[0] * j,
      y = a[1] * f + b[1] * g + c[1] * h + d[1] * j;
    if (!w) return [x, y];
    const dx = s * s * (b[0] - a[0]) + 2 * s * t * (c[0] - b[0]) + t * t * (d[0] - c[0]);
    const dy = s * s * (b[1] - a[1]) + 2 * s * t * (c[1] - b[1]) + t * t * (d[1] - c[1]);
    const k = (width(t) * w) / Math.max(0.01, Math.hypot(dx, dy));
    return [x - dy * k, y + dx * k];
  };
}
function ribbon(q, a, b, lo, hi, n = 14) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(q(mix(a, b, i / n), lo));
  for (let i = n; i >= 0; i--) out.push(q(mix(a, b, i / n), hi));
  return out;
}

// A side-view drawing for the turn. The white tip curls back over the
// haunch, so the two edges no longer share a normal to a single spine.
// Raise the shoulder of the curl first and let the outer tufts follow.
function sidePlume(p, a) {
  const [[x, y], base, bend, tip] = a.tail;
  const width = (tip[0] - x) / 59;
  if (width < 0.05) return;
  const height = Math.min(1, (a.ground - y - 1.9) / 18);
  const control = (u, v) => {
    const roll = ramp(u, 21, 56);
    const bow = Math.sin(Math.PI * clamp(u / 59));
    return [
      u * width + bow * (base[0] - x - 35) * 0.16,
      v * height +
        bow * (base[1] - y - 11) * 0.54 +
        roll * (tip[1] - y + 14) +
        ramp(u, 47, 63) * (bend[1] - tip[1] - 9) * 0.37,
    ];
  };
  const inkPath = (data, fill, edge, w) => {
    const line = new Path2D(data.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, u, v) => control(+u, +v).join(" ")));
    return p.path(line, fill, edge, w);
  };
  p.drawAt([x, y], 0, () => {
    const coat = inkPath(
      "M1 -4 C26 8 31 -17 43 -22 Q39 -21 36 -18 C45 -30 56 -27 60 -20 Q59 -23 57 -25 C67 -18 67 -8 64 -4 Q65 -6 66 -7 Q66 0 61 5 Q62 3 62 1 C60 9 49 15 40 15 Q43 14 45 12 C31 21 13 12 1 6Z",
      p.grad(...control(35, -15), ...control(46, 17), "#151326", "#30273f", "#514060", "#251d32"),
      ink,
      0.82,
    );
    p.clip(coat, () => {
      inkPath("M8 -6 Q27 6 33 -9 Q29 -2 26 0 Q37 -3 41 -18 Q41 2 24 4 Q33 5 39 1 Q27 12 8 4Z", "#191427");
      inkPath("M15 7 Q32 13 41 1 Q37 9 30 11 Q43 10 49 0 Q43 14 26 14Z", "#2e223d");
      inkPath("M32 3 Q44 -1 44 -13 Q48 -3 39 4 L42 1 Q39 4 32 5Z", "#806b9070");
      inkPath(
        "M38 -22 Q48 -26 51 -14 Q42 -11 50 0 Q48 -5 50 -7 Q52 1 59 -1 Q56 6 49 7 Q53 7 54 6 Q46 14 36 14 Q46 14 48 13 L44 19 Q65 15 70 0 L71 -30 L39 -32Z",
        "#332842",
      );
      inkPath(
        "M33 -19 C43 -25 49 -19 48 -13 Q47 -18 43 -19 Q53 -15 51 -7 Q53 -10 52 -14 Q57 -6 49 0 Q53 -1 56 -5 Q55 3 45 5 Q49 6 52 5 Q49 10 40 11 Q43 12 48 11 Q45 15 39 16 L49 21 L71 5 L72 -35 L35 -33Z",
        p.grad(...control(44, -25), ...control(54, 12), "#d7cbe7", "#fff8ff", "#eee9ff", "#aa97c4"),
      );
      inkPath(
        "M41 -25 Q53 -29 57 -18 Q56 -22 53 -23 Q62 -19 63 -9 Q64 -12 63 -15 Q66 -10 62 -3 Q65 -7 65 -12 L67 -20 L60 -27Z",
        "#fffcff",
      );
      inkPath("M57 -25 Q66 -20 64 -11 Q63 -19 57 -25 M61 -4 Q62 2 56 6 Q62 4 65 -4 Q64 0 62 0Z", "#b7a5cc9c");
      inkPath("M20 12 Q35 18 45 10 M52 12 Q65 6 65 -4", null, "#d0b9e980", 0.43);
    });
    p.path(coat, null, ink, 0.54);
  });
}

export function tail(p, a) {
  if (a.t > 6.79 && a.t < 9.25) return sidePlume(p, a);
  const { path, curve, line, clip, grad } = p;
  const core = spine(
    a.tail,
    (t) =>
      (1 - 0.7 * a.tailDepth) * (6.32 + 9.2 * Math.sin(Math.PI * t) ** 0.72) * Math.min(1, ((1 - t) * 3.92) ** 0.63),
  );
  const [root, , , end] = a.tail;
  const curl = clamp((end[0] - root[0]) / 24, -1, 1) * (1 - a.tailDepth);
  const fall = clamp((end[1] - root[1]) / 27, -1, 1);
  const down = ramp(end[1] - root[1], 17, 35);
  // At rest the white tuft curls back under the dark fur. Use two
  // different curves for its edges so it can narrow into a soft point.
  const upright = down * a.panel * ramp(Math.abs(curl), 0.35, 0.91);
  const handed = Math.sign(curl);
  const fan = (dx, dy) => [root[0] + handed * dx, root[1] + dy];
  const tip = add(end, [0.21 * handed, 1.33]);
  const outer = spine([fan(15.1, 0.72), fan(52, -8.28), fan(55.5, 34.4), add(tip, [8.5 * handed, -6])]);
  const inner = spine([
    fan(15.1, 18.3),
    fan(35.7, 16.7),
    add(tip, [-12.1 * handed, -19.9]),
    add(tip, [-4.55 * handed, -7.5]),
  ]);
  const outerEnd = spine([outer(1), add(tip, [3.5 * handed, -4.2]), add(tip, [-2 * handed, -4.5]), tip]);
  const innerEnd = spine([inner(1), add(tip, [-4 * handed, -4.61]), add(tip, [-2.34 * handed, -0.73]), tip]);
  const q = (t, u = 0) => {
    const [x, y] = core(t, u);
    const s = clamp((t - 0.68) / 0.32);
    const bend = s ** 3;
    const free = [
      x + curl * (bend * 1.41 - (s - bend) * 5),
      y + fall * (bend * 1.75 - (s - bend) * 1.27) - (1 - Math.abs(fall)) * (6.4 * s ** 4 - 2.1 * s),
    ];
    const strength = upright * ramp(t, 0, 0.21);
    if (!strength) return free;
    const at = t < 0.84 ? clamp((t - 0.128) / 0.712) : (t - 0.84) / 0.16;
    const far = (t < 0.84 ? outer : outerEnd)(at);
    const near = (t < 0.84 ? inner : innerEnd)(at);
    return free.map((v, i) => mix(v, mix(far[i], near[i], (1 + u * handed) / 2), strength));
  };
  const blade = (points, fill, edge = null, w = 0.35) => path(p.poly(points.map(([t, v]) => q(t, v))), fill, edge, w);
  const top = curve(ribbon(q, 0, 1, -1, 1, 32), true);
  const shade = grad(...q(0.53, -1), ...q(0.53, 1), "#151025", "#272038", "#302539", "#47364d", "#776384");
  path(top, shade, ink, 0.74);
  clip(top, () => {
    for (let i = 0; i < 6; i++) {
      const u = -1 + i * 0.33;
      path(
        curve(
          [q(0.1, u), q(0.33, u + 0.1), q(0.57, u - 0.04), q(0.7, u + 0.1), q(0.52, u + 0.13), q(0.34, u + 0.3)],
          true,
        ),
        i % 2 ? "#110f1f73" : "#8d799127",
      );
    }
    blade(
      [
        [0.17, 0.6],
        [0.42, 0.65],
        [0.39, 0.52],
        [0.52, 0.81],
        [0.48, 0.58],
        [0.68, 0.9],
        [0.43, 1.5],
        [0.21, 1],
      ],
      "#957da644",
    );
    for (const u of [-1, 1]) {
      const rim = new Path2D();
      rim.moveTo(...q(0.12, u * 0.99));
      rim.quadraticCurveTo(...q(0.27, u * 1.07), ...q(0.43, u * 0.98));
      rim.quadraticCurveTo(...q(0.29, u * 0.87), ...q(0.14, u * 0.89));
      path(rim, "#d6daf4ba");
      const silk = new Path2D();
      silk.moveTo(...q(0.19, u * 0.88));
      silk.bezierCurveTo(...q(0.39, u * 0.58), ...q(0.32, u * 0.57), ...q(0.54, u * 0.8));
      silk.quadraticCurveTo(...q(0.35, u * 0.44), ...q(0.19, u * 0.88));
      path(silk, "#8d7ba547");
    }
    const tip = [
      [0.45, -1.3],
      [0.49, -0.97],
      [0.61, -0.68],
      [0.55, -0.74],
      [0.68, -0.34],
      [0.58, -0.45],
      [0.63, -0.21],
      [0.48, -0.36],
      [0.61, -0.05],
      [0.54, -0.07],
      [0.62, 0.24],
      [0.51, 0.06],
      [0.58, 0.42],
      [0.47, 0.26],
      [0.55, 0.64],
      [0.42, 0.49],
      [0.58, 0.93],
      [0.43, 1.42],
    ];
    for (let i = 1; i <= 16; i++) tip.push([0.43 + (0.57 * i) / 16, 1.45]);
    for (let i = 16; i >= 0; i--) tip.push([0.45 + (0.55 * i) / 16, -1.45]);
    blade(tip, grad(...q(0.65, -1), ...q(0.65, 1), "#897eaa", "#c7b8d6", "#f1e7f2", "#fffafc", "#ded1e6"));
    for (let i = 0; i < 5; i++) {
      const u = -1 + i * 0.44;
      path(curve([q(0.64, u), q(0.79, u + 0.18), q(0.91, u - 0.04), q(0.74, u + 0.3)], true), "#a590b947");
    }
    path(
      curve(
        [q(0.56, 0.93), q(0.76, 0.39), q(0.9, 0.59), q(0.81, 0.49), q(0.92, 0.1), q(0.71, 0.72), q(0.73, 0.47)],
        true,
      ),
      "#fffbffb0",
    );
    for (const u of [-0.86, -0.52, 0.18, 0.78]) {
      const tuft = new Path2D();
      tuft.moveTo(...q(0.63, u));
      tuft.bezierCurveTo(...q(0.78, u + 0.21), ...q(0.88, u - 0.46), ...q(0.96, u - 0.03));
      tuft.quadraticCurveTo(...q(0.84, u - 0.44), ...q(0.79, u - 0.14));
      tuft.lineTo(...q(0.81, u - 0.25));
      path(tuft, u < -0.5 ? "#ece3f54f" : "#b0a0c742");
    }
    line([q(0.62, 0.94), q(0.77, 0.95), q(0.91, 0.86), q(0.97, 0.92)], "#fff", 0.54);
  });
  for (const [t, u, length] of [
    [0.23, -1, 0.11],
    [0.33, 1, 0.1],
    [0.46, -1, 0.16],
    [0.67, 1, 0.14],
    [0.76, -1, 0.14],
    [0.68, -1, 0.13],
    [0.82, 1, 0.148],
    [0.81, -1, 0.144],
  ]) {
    const light = t > 0.6;
    const f = new Path2D();
    const root = q(t - 0.05, u * 0.93),
      end = q(t + length, u * (t > 0.72 ? 1.42 : 1.11));
    f.moveTo(...root);
    f.quadraticCurveTo(...q(t + length * 0.41, u * 1.21), ...end);
    f.quadraticCurveTo(...q(t + length * 0.54, u * 0.83), ...q(t + 0.04, 0.6 * u));
    path(f, light ? (u < 0 ? "#d8cae7" : "#fcf7fe") : u < 0 ? "#211930" : "#4a3b54");
    const edge = new Path2D();
    edge.moveTo(...root);
    edge.quadraticCurveTo(...q(t + length * 0.41, u * 1.21), ...end);
    edge.quadraticCurveTo(...q(t + length * 0.67, u * 0.98), ...q(t + length * 0.5, u * 0.93));
    path(edge, null, light ? "#554962" : ink, 0.32);
  }
}

function hairLock(p, knots, w, light) {
  const { path, line, curve, clip, grad } = p;
  const q = spine(knots, (t) => w * (1 - 0.39 * t) * Math.min(1, (1 - t) * 4.4));
  const lock = curve(ribbon(q, 0, 1, -1, 1, 12), true);
  path(
    lock,
    grad(
      ...q(0.46, -1),
      ...q(0.46, 1),
      ...(light
        ? ["#191526", "#40334a", "#5a4a62", "#251e35", "#0f1429", "#273969"]
        : ["#231d32", "#10132c", "#273866", "#41588a", "#1b2548", "#100e1f"]),
    ),
    ink,
    0.62,
  );
  clip(lock, () => {
    path(
      curve([q(0.25, 0.34), q(0.42, 0.63), q(0.68, 0.25), q(0.94, 0.4), q(0.65, 0.54), q(0.44, 0.81)], true),
      "#0b0b1d87",
    );
    line([q(0.53, -0.8), q(0.72, -0.54), q(0.85, -0.69), q(0.94, -0.68)], light ? "#b2a1d05c" : "#aac3ff62", 0.41);
    line([q(0.28, 0.84), q(0.48, 0.42), q(0.75, 0.8), q(0.9, 0.66)], light ? "#0a0b1a94" : "#8dace45b", 0.32);
    path(
      curve([q(0.36, -0.76), q(0.53, -0.49), q(0.49, -0.29), q(0.59, 0.09), q(0.39, -0.04), q(0.45, -0.23)], true),
      "#efe4ff1b",
    );
  });
}
export function backHair(p, a) {
  const { head, tilt, hip, low, flight, hairWave, wind, t } = a;
  const chin = move(head, 0, 13, tilt);
  const beat = (TAU * t) / PERIOD;
  const bottomY = mix(hip[1] + 23, Math.min(-2.5, hip[1] + 14), low);
  const fan = wind * 8 + Math.sin(beat * 7) * 1.3;
  const cloth = flight * 16 + wind * 2;
  const bottomX = hip[0] - 8 * low + fan - flight * 12;
  const strand = (u, i, light) => {
    const k = Math.sin(beat * 10 + 0.67 * i) * 1.3 + hairWave * u;
    const from = move(head, u * 16, 0, tilt);
    const length = 1 - 0.28 * Math.abs(u);
    const swish = Math.sin(u * 8 + beat * 6) * 4.5 + hairWave * 1.55;
    const spring = Math.cos(i * 3.42) * 4.8 + hairWave * 2.6;
    const mid1 = [chin[0] + u * 21 + fan * 0.42 - low * 10 - swish, chin[1] + 13 - low * 15 + 4 * k];
    const mid2 = [bottomX + u * (38 - low * 15) + k * 1.8 + swish * 1.55, bottomY - (16 + u * 13) * length - cloth + k];
    const to = [
      bottomX + u * (31 - low * 7) + k * 2.7 + spring,
      bottomY - Math.abs(u) * 3 + Math.min(0, k) - cloth * 0.53,
    ];
    if (low > 0.1) {
      const s = clamp(low * 1.3);
      mid1[1] = mix(mid1[1], head[1] + u * 11 + 4 + spring * 1.2, s);
      mid2[1] = mix(mid2[1], hip[1] + u * 15 - 1 - cloth + k - spring * 2, s);
      to[1] = mix(to[1], Math.min(-3, hip[1] + u * 18 + 3 + Math.sin(i * 1.56) * 6 - cloth * 0.48 + spring * 0.85), s);
    }
    const upright = 1 - clamp(low * 1.7);
    const side = Math.sign(u);
    const endX = bottomX + u * (20.7 + (i % 3) * 4) + spring * 0.4 + k;
    const endY = Math.min(-4, bottomY - Math.abs(u) * 6.64 + ((i % 3) - 1) * 4.3);
    const one = [head[0] + u * (10.3 + (i % 2) * 9) + fan * 0.42 - swish, head[1] + 28 + 3 * k];
    const two = [bottomX + u * (42.8 + (i % 3) * 2.2) + swish * 1.4 + k * 2, endY - 7 + side * 4.3];
    for (let j = 0; j < 2; j++) {
      mid1[j] = mix(mid1[j], one[j], upright);
      mid2[j] = mix(mid2[j], two[j], upright);
      to[j] = mix(to[j], j === 0 ? endX : endY, upright);
    }
    hairLock(p, [from, mid1, mid2, to], 8.22 - 3.22 * Math.abs(u), light);
    if (Math.abs(u) > 0.91) {
      const strand = [from, add(mid1, [u * 6.3, 5]), add(mid2, [u * 7.15, -4]), add(to, [-u * 4, -7])];
      hairLock(p, strand, 1.78, true);
      const stray = new Path2D();
      stray.moveTo(...from);
      stray.bezierCurveTo(...add(mid1, [u * 6, -4]), ...add(mid2, [u * 8.9, -1]), ...add(to, [-u * 2, -4]));
      p.path(stray, null, ink, 0.29);
    }
  };
  for (const [i, u] of [-0.35, 0.12, 0.62, -0.68, 0.94, -1, 0.77, -0.79, 0.42, -0.18].entries())
    strand(u, i, Math.abs(u) > 0.88 || i === 7);
  if (low > 0.22) {
    const from = move(head, -16, -5, tilt);
    const to = add(hip, [-16 * low + fan, -9 - 12 * flight]);
    const swoop = [from, add(from, [-23, -16 + hairWave * 3]), add(to, [19, 7 - (flight * 13 + hairWave * 1.3)]), to];
    hairLock(p, swoop, 3.45 * low, false);
    const stray = new Path2D();
    stray.moveTo(...from);
    stray.bezierCurveTo(...add(swoop[1], [-8, -12]), ...add(swoop[2], [0, 5]), ...add(to, [1, -1]));
    p.path(stray, null, ink, low * 0.47);
  }
}
export function faceLocks(p, a, sides = [-1, 1]) {
  for (const s of sides) {
    const from = move(a.head, s * 19, 1, a.tilt);
    const down = Math.min(43, -from[1] - 3);
    const flow = a.wind * 5 + a.hairWave * s - a.flight * 14;
    const mid1 = add(from, [s * 5, 13]);
    const mid2 = add(from, [flow - s * 2, down * 0.7]);
    const to = add(from, [flow - s * (1 - a.low * 4) + a.fringe * 33, down - 1.5 - a.flight * 15]);
    mid1[0] -= a.low * 11;
    mid2[0] += s * 4 - a.low * 16 - a.flight * 9;
    to[0] -= a.low * (s === -1 ? 25 : 6);
    mid1[0] += s * 3.13 * (1 - a.low);
    mid2[0] += s * 4.11 * (1 - a.low);
    mid2[1] += 5 * (1 - a.low);
    to[0] -= s * 1.6 * (1 - a.low);
    hairLock(p, [from, mid1, mid2, to], 2.51 + a.low, true);
    const wisp = new Path2D();
    wisp.moveTo(...from);
    wisp.bezierCurveTo(...add(mid1, [s * 3.5, 4]), ...add(mid2, [s * 8.6, 1]), ...add(to, [s * 1.15, -2]));
    p.path(wisp, null, "#281d36", 0.24);
  }
}
