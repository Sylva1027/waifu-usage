// The 45 originals stay in order. Only the optional detour reuses footfalls.
// At the wrap between 18 and 21 the trailing shoe has the same floor contact
// when the whole drawing is displaced by one stride. The book stays behind.
const stride = 23;
const detour = [
  [22, 2],
  [21, 2],
  [20, 3],
  [19, 2],
  [18, 3],
  [21, 2, stride],
  [20, 3, stride],
  [19, 2, stride],
  [18, 3, stride],
  [17, 4, stride],
  [16, 3, stride],
  [17, 20, stride],
  [18, 3, stride],
  [19, 2, stride],
  [20, 3, stride],
  [21, 2, stride],
  [18, 3],
  [19, 2],
  [20, 3],
  [21, 2],
  [22, 3],
  [23, 5],
];
const listen = [
  [44, 2],
  [43, 2],
  [42, 3],
  [41, 2],
  [40, 9],
  [41, 2],
  [42, 3],
  [43, 3],
  [44, 3],
  [45, 8],
];

export function take(frames, mode = "normal") {
  const order = [];
  let start = 0;
  function add([number, hold, dx = 0]) {
    const key = dx ? `${number}-edge` : String(number);
    order.push({ number, dx, hold, key, start });
    start += hold;
  }
  const shift = frames.length - 45;
  const extra = ([n, hold, dx]) => add([n + shift, hold, dx]);
  if (mode === "listen") listen.forEach(extra);
  else
    for (const { number, hold } of frames) {
      add([number, hold]);
      if (mode === "peek" && number === shift + 23) detour.forEach(extra);
    }
  return order;
}

export function duration(order) {
  const last = order.at(-1);
  return last.start + last.hold;
}
export function pose(order, frame) {
  return order.findLast((p) => p.start <= frame) ?? order[0];
}

// The same clock drives the live dashboard and the portable proof. Idle holds
// have no pending timer. Losing focus discards elapsed wall time, not poses.
export function perform(frames, fps, draw, mode, moving = () => false) {
  const takes = Object.fromEntries(["normal", "peek", "listen"].map((id) => [id, take(frames, id)]));
  let order = takes[mode],
    offset = 0,
    anchor = null,
    timer,
    paused = false,
    last = null,
    shown = 0;
  const elapsed = () => offset + (anchor === null ? 0 : ((performance.now() - anchor) * fps) / 1000);
  function tick() {
    clearTimeout(timer);
    const frame = elapsed(),
      current = pose(order, frame);
    const sample =
      order === takes.listen ? duration(takes.normal) - 1 : Math.min(Math.floor(frame), duration(order) - 1);
    const motion = moving(sample);
    if (current !== last || (sample !== shown && (motion || moving(shown)))) draw(current, sample);
    shown = sample;
    last = current;
    if (frame >= duration(order)) {
      anchor = null;
      offset = duration(order);
    } else if (!paused) {
      const next = motion ? sample + 1 : current.start + current.hold;
      timer = setTimeout(tick, Math.max(1, ((next - frame) * 1000) / fps));
    }
  }
  function go(next = mode, frame = 0) {
    order = takes[next];
    offset = frame;
    anchor = paused ? null : performance.now();
    last = null;
    tick();
  }
  function pause(value) {
    if (paused === value) return;
    paused = value;
    offset = elapsed();
    anchor = value || offset >= duration(order) ? null : performance.now();
    tick();
  }
  function touch(book) {
    if (paused) return;
    const f = elapsed();
    if (book && order === takes.normal && f < frames.at(-22).firstFrame) go("peek", f);
    else if (book && order === takes.peek && last.dx && last.hold >= 20) go("peek", last.start + last.hold);
    else if (!book && last.number === frames.length) go("listen");
  }
  return { go, touch, pause, refresh: () => last && draw(last, shown), stop: () => clearTimeout(timer) };
}

export function place(edge, ground, right) {
  const top = Math.round(ground) - 136;
  // Use a corner of the opposing pane if the whole book cannot fit in
  // the left margin. Never rescale the body or move the reading surface.
  if (edge < 108) return { left: Math.round(right) - 132, top, tail: true };
  return { left: Math.round(edge) - Math.min(148, Math.round(edge) + 36), top, tail: false };
}
