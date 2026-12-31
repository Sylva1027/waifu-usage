// Each hot loop sees exactly one destination scalar type and a fixed number
// of source planes. The low bits of each prefix sum are the desired value,
// whatever the signedness of the final view. A second pass is needed only
// for second differences. It is contiguous for the common single-column case.
function decode16(raw, i, n, cols, out) {
  for (let j = 0; j < cols; j++) {
    let sum = 0;
    for (let p = j; p < n; p += cols, i++) {
      const v = raw[i] | (raw[i + n] << 8);
      sum = (sum + ((v >>> 1) ^ -(v & 1))) | 0;
      out[p] = sum;
    }
  }
}
function decode32(raw, i, n, cols, out) {
  const b = n + n,
    c = b + n;
  for (let j = 0; j < cols; j++) {
    let sum = 0;
    for (let p = j; p < n; p += cols, i++) {
      const v = raw[i] | (raw[i + n] << 8) | (raw[i + b] << 16) | (raw[i + c] << 24);
      sum = (sum + ((v >>> 1) ^ -(v & 1))) | 0;
      out[p] = sum;
    }
  }
}
function decode8(raw, i, n, cols, out) {
  for (let j = 0; j < cols; j++) {
    let sum = 0;
    for (let p = j; p < n; p += cols, i++) {
      const v = raw[i];
      sum = (sum + ((v >>> 1) ^ -(v & 1))) | 0;
      out[p] = sum;
    }
  }
}
function sum16(out, cols) {
  for (let i = cols; i < out.length; i++) out[i] += out[i - cols];
}
function sum32(out, cols) {
  for (let i = cols; i < out.length; i++) out[i] += out[i - cols];
}
export function planar(raw, i, n, cols, order, a) {
  const bytes = a.BYTES_PER_ELEMENT;
  if (bytes === 2) {
    const out = new Uint16Array(a.buffer);
    decode16(raw, i, n, cols, out);
    if (order === 2) sum16(out, cols);
  } else if (bytes === 4) {
    const out = new Uint32Array(a.buffer);
    decode32(raw, i, n, cols, out);
    if (order === 2) sum32(out, cols);
  } else {
    const out = new Uint8Array(a.buffer);
    decode8(raw, i, n, cols, out);
    if (order === 2) for (let j = cols; j < n; j++) out[j] += out[j - cols];
  }
}
