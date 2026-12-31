// Browser and Node. One instance per performance. The host owns scheduling,
// visibility, resource recycling, and elapsed *authored* time. No wall clock.
function ms(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Expected non-negative integer milliseconds");
  return value;
}

export function timeline(durationMs, markers = []) {
  if (!ms(durationMs)) throw new RangeError("Empty action");
  const seen = new Set();
  let last = -1;
  return markers.map(({ id, atMs }) => {
    if (typeof id !== "string" || !id.trim() || seen.has(id) || ms(atMs) < last || atMs > durationMs)
      throw new Error(`Invalid, duplicate or unsorted event ${id}`);
    seen.add(id);
    last = atMs;
    return { id, atMs };
  });
}

let counter = 0;
export function createPresentation({
  durationMs,
  markers,
  bookmark,
  startMs = bookmark?.atMs ?? 0,
  session = ++counter,
  advance,
  contact,
  complete,
  abort,
}) {
  const times = timeline(durationMs, markers);
  if (ms(startMs) >= durationMs) throw new Error("Start must precede the end");
  if (!(typeof session === "string" ? session.length > 0 : Number.isSafeInteger(session)))
    throw new Error("Invalid session");
  let cursor = startMs,
    next = 0,
    first = true,
    paused = false,
    closed = false,
    pending = null,
    serial = 0,
    epoch = 0,
    busy = false;
  const signature = JSON.stringify([durationMs, times]);
  // Non-zero offsets are already settled. An exact checkpoint can also
  // distinguish two markers at the very same instant.
  if (bookmark) {
    next = ms(bookmark.nextMarker);
    if (
      bookmark.signature !== signature ||
      startMs !== bookmark.atMs ||
      next > times.length ||
      times[next - 1]?.atMs > startMs ||
      times[next]?.atMs < startMs
    )
      throw new Error("Invalid presentation bookmark");
  } else if (startMs > 0) {
    while (next < times.length && times[next].atMs <= startMs) next++;
  }
  function checkpoint() {
    return first || cursor === durationMs ? null : { atMs: cursor, nextMarker: next, signature };
  }
  function request(atMs) {
    if (closed || paused || busy || ms(atMs) < cursor || atMs > durationMs || (first && atMs !== startMs)) return null;
    pending = { session, serial: ++serial, atMs };
    return { ...pending };
  }
  function move(to) {
    const dt = to - cursor;
    cursor = to;
    if (dt > 0) advance?.(dt, to);
  }
  function commit(ticket, paint) {
    if (
      !pending ||
      !ticket ||
      ticket.serial !== pending.serial ||
      ticket.session !== session ||
      ticket.atMs !== pending.atMs
    )
      return "stale";
    const { atMs } = pending;
    pending = null;
    busy = true;
    try {
      return settle(atMs, paint, epoch);
    } finally {
      busy = false;
    }
  }
  function settle(atMs, paint, stamp) {
    if (paint(atMs) !== true) return "declined";
    if (stamp !== epoch) return "interrupted";
    if (!first && atMs === cursor && times[next]?.atMs !== cursor && cursor !== durationMs) return "repeat";
    first = false;
    // Crossing an event rechecks its target at its authored time. The body
    // decides what actually happened, including misses and ownership changes.
    while (next < times.length && times[next].atMs <= atMs) {
      const point = times[next];
      move(point.atMs);
      if (stamp !== epoch) return "interrupted";
      next++;
      contact?.(point.id, cursor);
      if (stamp !== epoch) return "interrupted";
    }
    move(atMs);
    if (stamp !== epoch) return "interrupted";
    if (cursor === durationMs) {
      closed = true;
      complete?.(cursor);
    }
    return "shown";
  }
  function invalidate() {
    epoch++;
    pending = null;
  }
  function pause(value = true) {
    paused = !!value;
    invalidate();
  }
  function cut(reason = "interrupted") {
    if (closed) return false;
    closed = true;
    invalidate();
    abort?.(first ? null : cursor, reason);
    return true;
  }
  return {
    request,
    commit,
    pause,
    cut,
    invalidate,
    checkpoint,
    state: () => ({ atMs: first ? null : cursor, paused, closed }),
  };
}

// Attach only while measuring. Log submissions separately from behavioral
// confirmations, since a redraw can be expensive without advancing an action.
export function capture(
  { role, revision, scenario, device, viewport, dpr, theme, seed, initial, workload, actions = [], source },
  now = () => performance.now(),
) {
  const start = now(),
    frames = [],
    events = [],
    samples = [];
  if (!["player", "simulation"].includes(source)) throw new Error("Declare player or simulation");
  let stopped = false;
  function time() {
    if (stopped) throw new Error("Capture closed");
    return now() - start;
  }
  return {
    submitted(counters) {
      frames.push(time());
      if (counters !== undefined) samples.push({ ...counters });
    },
    event(event) {
      events.push({ ...event, frame: frames.length - 1, t: time() });
    },
    finish(metrics = {}) {
      const elapsedMs = time();
      stopped = true;
      return {
        role,
        revision,
        scenario,
        device,
        viewport,
        dpr,
        initial,
        workload,
        theme,
        seed,
        source,
        elapsedMs,
        frames,
        events,
        samples,
        metrics,
        actions,
      };
    },
  };
}
