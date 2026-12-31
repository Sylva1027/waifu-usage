// Joint pivot stays on its parent, including the authored constant head scaling.
function rotate(out, b, ix, x, y, z, w) {
  const a = b[ix],
    c = b[ix + 1],
    d = b[ix + 2],
    e = b[ix + 3];
  const u = c * z - d * y + e * x,
    v = d * x - a * z + e * y,
    t = a * y - c * x + e * z;
  out[0] += w * (x + 2 * (c * t - d * v));
  out[1] += w * (y + 2 * (d * u - a * t));
  out[2] += w * (z + 2 * (a * v - c * u));
}
export function forward(rig, motion, q, t) {
  const { parents, pivot, scales } = rig;
  const b = new Float32Array((parents.length + 1) * 8);
  const temp = new Float64Array(3);
  b[3] = b[7] = 1;
  let f = 0;
  for (let i = 0; i < parents.length; i++) {
    const p = parents[i] * 8,
      j = i * 4,
      o = (i + 1) * 8;
    const a = b[p],
      c = b[p + 1],
      d = b[p + 2],
      e = b[p + 3];
    const x = q[j],
      y = q[j + 1],
      z = q[j + 2],
      w = q[j + 3];
    const n = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    b[o] = (a * w + c * z - d * y + e * x) * n;
    b[o + 1] = (c * w + d * x - a * z + e * y) * n;
    b[o + 2] = (d * w + a * y - c * x + e * z) * n;
    b[o + 3] = (e * w - a * x - c * y - d * z) * n;
    const [u, v, h] = pivot[i];
    temp[0] = b[p + 4];
    temp[1] = b[p + 5];
    temp[2] = b[p + 6];
    if (motion.moving[f] === i) {
      const k = 3 * f++;
      rotate(temp, b, p, u + t[k], v + t[k + 1], h + t[k + 2], b[p + 7]);
    } else rotate(temp, b, p, u, v, h, b[p + 7]);
    rotate(temp, b, o, u, v, h, -scales[i + 1]);
    b[o + 4] = temp[0];
    b[o + 5] = temp[1];
    b[o + 6] = temp[2];
    b[o + 7] = scales[i + 1];
  }
  return b;
}
export function detail(pose, name, out, start, x, linear = false) {
  const p = pose.meta.spline[name],
    d = pose.arrays;
  if (!p || linear || x <= 0 || x >= 1) return;
  const f = d[name + "c"],
    l = d[name + "l"],
    r = d[name + "r"];
  const w = (4 * x * (1 - x)) / p.scale,
    u = (x - 0.5) / 0.09375;
  const a = w * u * (x - 0.75),
    b = w * u * (x - 0.25);
  for (let k = 0, i = start * out.length; k < out.length; k++, i++) {
    if (f) out[k] += w * f[i];
    if (l) out[k] += a * l[i];
    if (r) out[k] += b * r[i];
  }
  if (!p.fine) return;
  let j = 0;
  for (const [frame, cols] of p.fine) {
    if (frame > start) return;
    if (frame < start) {
      j += cols.length;
      continue;
    }
    const vals = d[name + "f"],
      v = 16 * x,
      n = Math.floor(v),
      u = v - n,
      stride = p.cols;
    const scale = 1 / p.scale;
    j += n * stride;
    for (const k of cols) {
      const L = vals[j],
        R = vals[j + stride];
      const before = n ? vals[j - stride] : 2 * L - R;
      const after = n < 15 ? vals[j + 2 * stride] : 2 * R - L;
      out[k] =
        (L + 0.5 * u * (R - before + u * (2 * before - 5 * L + 4 * R - after + u * (3 * (L - R) + after - before)))) *
        scale;
      j++;
    }
    return;
  }
}
