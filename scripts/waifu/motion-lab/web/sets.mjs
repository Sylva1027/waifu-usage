// Bounds are one-based and inclusive in the authored source clock.
export const sets = {
  demo: [
    ["拨刘海", "perch", 481, 588, 538],
    ["沿边走", "stride", 2, 23, 12],
    ["起跳", "hopR", 1, 154, 65],
    ["晃腿", "perch", 73, 168, 108],
    ["悬空挣扎", "air", 1, 60, 32],
    ["松手着陆", "land", 1, 108, 35],
    ["洗脸", "perch", 373, 480, 423],
    ["撑手趴下", "shift", 1, 72, 50],
  ],
  stress: [
    ["窝中转身", "nest", 1, 120, 69],
    ["眼睑", "watch", 281, 324, 294, true],
    ["裙边", "join", 209, 252, 226],
    ["伏身回转", "pointer", 797, 828, 808],
    ["落座", "release", 193, 240, 218],
    ["毛簇", "liftRight", 1, 13, 7],
    ["耳尖", "perch", 265, 312, 286],
    ["尾尖", "perch", 313, 372, 339],
  ],
  extra: [
    ["卷身", "curl", 1, 288, 95],
    ["打盹", "doze", 1, 384, 176],
    ["伏地扑迎", "pounce", 1, 144, 35],
    ["攀爬", "climb", 1, 552, 124],
    ["行进", "wedge", 1, 372, 295],
    ["站姿跟随", "standtrack", 1, 65, 32],
  ],
};
export function sourcePose(db, a, b, u, closed, end) {
  function pick(b) {
    const item = { a, b };
    const e = "eye" + a,
      c = b - db.eyes[e];
    if (closed && c >= 1 && c <= db.clips[e]?.length) item.e = [e, c];
    return item;
  }
  const out = pick(b);
  if (u > 1e-7 && b < end) {
    out.next = pick(b + 1);
    out.u = u;
  }
  return out;
}
export function atTime(time, fps, first, end, lock = false) {
  const tick = Math.floor(Math.max(0, time) * fps + 1e-6);
  const f = Math.min(lock ? Math.floor(24 * time + 1e-6) : (24 * tick) / fps, end - first);
  const cell = Math.floor(f + 1e-6);
  return { b: first + cell, u: Math.max(0, f - cell), tick };
}
