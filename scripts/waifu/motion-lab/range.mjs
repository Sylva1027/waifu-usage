// Isolated compression experiment for zigzag prediction errors.
// Sequential binary range coding. No corpus, model weights or external state.
// Raw byte order is preserved, including all column boundaries and restarts.
class Range {
  constructor(input, size, style) {
    this.source = input;
    this.output = input ? null : new Uint8Array(size * 3 + 128);
    this.pos = 0;
    this.low = 0;
    this.range = 0xffffffff;
    this.cache = 0;
    this.pending = 1;
    this.code = 0;
    this.probability = new Uint16Array(65536);
    this.probability.fill(2048);
    this.count = new Uint8Array(65536);
    this.style = style;
    if (input) {
      if (input.length < 5 || input[0] !== 0) throw Error("Bad start");
      this.pos = 5;
      this.code = input[1] * 16777216 + (input[2] << 16) + (input[3] << 8) + input[4];
    }
  }
  advance() {
    const x = this.low >>> 0,
      carry = this.low > 0xffffffff ? 1 : 0;
    if (x < 0xff000000 || carry) {
      this.output[this.pos++] = this.cache + carry;
      while (--this.pending > 0) this.output[this.pos++] = 255 + carry;
      this.cache = x >>> 24;
    }
    this.pending++;
    this.low = (x * 256) >>> 0;
  }
  bit(key, b) {
    const p = this.probability[key];
    const bound = (this.range >>> 12) * p;
    if (this.source) {
      b = +(this.code < bound);
      if (b) this.range = bound;
      else {
        this.code -= bound;
        this.range -= bound;
      }
      if (this.range < 0x1000000) {
        this.range *= 256;
        this.code = this.code * 256 + this.source[this.pos++];
      }
    } else {
      if (b) this.range = bound;
      else {
        this.low += bound;
        this.range -= bound;
      }
      if (this.range < 0x1000000) {
        this.range *= 256;
        this.advance();
      }
    }
    let n = this.count[key];
    if (n < 240) this.count[key] = ++n;
    const s = n < 3 ? 2 : n < 12 ? 3 : n < 28 ? 4 : this.style || 6;
    this.probability[key] = b ? p + ((4096 - p) >> s) : p - (p >> s);
    return b;
  }
  finish() {
    if (!this.source) {
      for (let j = 0; j < 5; j++) this.advance();
      if (this.pos > this.output.length) throw Error("Overflow");
      return this.output.slice(0, this.pos);
    }
    if (this.pos !== this.source.length || !Number.isFinite(this.code)) throw Error("Inconsistent stream");
  }
}
function body(x, data, mode) {
  let avg = 0,
    last = 0,
    before = 0,
    zero = 0,
    recent = 0,
    sign = 0;
  const symbol = x.source ? null : data;
  let until = 0;
  for (let i = 0; i < data.length; i++) {
    // Bypass extended padding on high byte planes.
    if (i >= until && zero >= 8 && i + 31 < data.length) {
      let blank = 1;
      if (symbol)
        for (let j = i; j < i + 32; j++)
          if (symbol[j]) {
            blank = 0;
            break;
          }
      if (x.bit(65000 + Math.min(8, zero >> 5), blank)) {
        if (!symbol) data.fill(0, i, i + 32);
        zero += 32;
        avg = 0;
        recent = 0;
        i += 31;
        continue;
      }
      until = i + 32;
    }
    const v = symbol ? data[i] : 0;
    const a = (v + 1) >>> 1;
    let z = 0;
    const ctx = 31 - Math.clz32(16 + avg);
    const pattern = (before << 4) | last;
    const context = mode === 1 ? (recent & 63) * 16 + ctx : ctx * 256 + pattern;
    if (x.bit(context, +(v !== 0))) {
      // Code the integer length first, the lower significant bits second.
      let w = 0;
      const slope = mode === 1 ? Math.min(7, last >>> 1) : Math.min(7, Math.max(last >>> 1, before >>> 1));
      const prefix = 4096 + (ctx * 8 + slope) * 8;
      while (w < 7 && x.bit(prefix + w, +(a >= 2 << w))) w++;
      let value = 1;
      for (let i = w - 1; i >= 0; i--) {
        const k = (w << 10) + Math.min(127, value) * 8 + Math.min(7, ctx - 4);
        value = 2 * value + x.bit(8192 + k, (a >>> i) & 1);
      }
      const signs = mode === 1 ? (recent & 31) * 16 + sign : ctx * 256 + pattern;
      const negative = value === 128 ? 1 : x.bit(16384 + signs, v & 1);
      z = value * 2 - negative;
      sign = ((sign << 1) | negative) & 15;
      zero = 0;
    } else zero++;
    if (symbol === null) data[i] = z;
    recent = ((recent << 1) | +(z !== 0)) & 63;
    before = last;
    last =
      z === 0 ? 0 : z <= 6 ? z : z <= 14 ? 7 + (z & 1) : z <= 30 ? 9 + (z & 1) : z <= 62 ? 11 + (z & 1) : 13 + (z & 1);
    avg = avg + Math.min(z, 96) - (avg >>> 4);
  }
}
export function compress(src, mode = 0, style = 6) {
  const r = new Range(null, src.length, style);
  body(r, src, mode);
  return r.finish();
}
export function expand(bytes, count, mode = 0, style = 6) {
  const r = new Range(bytes, 0, style);
  const out = new Uint8Array(count);
  body(r, out, mode);
  r.finish();
  return out;
}
