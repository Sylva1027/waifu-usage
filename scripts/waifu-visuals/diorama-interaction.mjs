// One active performance per character. A scene supplies hit geometry and
// a response with step(now), optional move/up, and dispose. No element is
// inserted over the page, no pointer capture and no synthetic clicks.
const controls = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "label",
  "summary",
  "[contenteditable]:not([contenteditable=false])",
  "[tabindex]:not([tabindex='-1'])",
  "[role=button]",
  "[role=slider]",
  "[role=menu]",
  "[role=dialog]",
  "dialog",
  "iframe",
  "video",
  "audio",
  "[data-glass-frame]",
].join(",");

// Per animal, not per perch. Three distinct contacts in a rolling window
// count even if the previous take is still playing. A held button, jitter,
// a passing glance, an ear tap and a tug on the chain cannot fill the meter.
export function petLimit(windowMs = 8000) {
  let visits = [];
  return (zone, first, pressed, normal, protest) => {
    if (zone.part !== "head") return normal;
    let response = normal,
      refusing = false,
      approaching = !pressed,
      last = first,
      direction = Math.sign(first.dx || 0);
    function touch(p) {
      visits = visits.filter((time) => p.time - time <= windowMs);
      visits.push(p.time);
      if (visits.length < 3) return;
      visits = [];
      refusing = true;
      response = protest(p === first);
    }
    touch(first);
    return {
      step: (now) => response.step(now),
      canYield: (next) => !refusing && normal.canYield?.(next),
      move: (p) => response.move?.(p),
      up(p, cancel) {
        last = null;
        response.up?.(p, cancel);
      },
      dispose: () => response.dispose?.(),
      press(next, p) {
        if (refusing || next.part !== "head" || next.site !== zone.site) return false;
        // A slow approach can already have triggered the stroke a few
        // pixels before the click. Merge only this first down, never two
        // deliberate clicks, regardless of how quickly they follow.
        last = p;
        direction = 0;
        if (approaching && p.time - first.time < 500) visits[visits.length - 1] = p.time;
        else touch(p);
        approaching = false;
        return refusing || normal.press?.(next, p);
      },
      stroke(next, p) {
        if (refusing || next.site !== zone.site || next.part !== "head") return;
        normal.stroke?.(next, p);
        // A new pass has to reverse by a meaningful distance. Drifting
        // farther in the first direction just updates the turning point.
        if (!last || p.time - last.time > 650) {
          last = p;
          direction = 0;
          return;
        }
        const dx = p.x - last.x;
        // Pressing down and moving to one side is a single contact.
        if (!direction && Math.abs(dx) >= 6 * (zone.scale ?? 1)) direction = Math.sign(dx);
        if (dx * direction > 0) last = p;
        else if (Math.abs(dx) >= 12 * (zone.scale ?? 1) && p.time - last.time >= 100) {
          direction = Math.sign(dx);
          approaching = false;
          last = p;
          touch(p);
        }
      },
    };
  };
}

export function mountInteractions({ signal, enabled, hit, begin, hold, restore, exclude }) {
  let action,
    pointer,
    hover,
    changed,
    frame = 0;
  const options = { signal, passive: true };
  function cursor(target, style) {
    if (changed && (target !== changed.node || style !== changed.style)) {
      if (changed.node.style.cursor === changed.style) changed.node.style.cursor = changed.before;
      changed = null;
    }
    if (!target || !style || changed) return;
    changed = { node: target, before: target.style.cursor, style };
    target.style.cursor = style;
  }
  function forget() {
    hover = null;
    cursor();
  }
  function finish() {
    forget();
    if (!action) return;
    cancelAnimationFrame(frame);
    const current = action;
    action = pointer = null;
    current.dispose?.();
    if (!signal.aborted) restore();
  }
  function tick() {
    if (!enabled() || !action.step(performance.now())) return finish();
    frame = requestAnimationFrame(tick);
  }
  const sample = (event) => ({
    x: event.clientX,
    y: event.clientY,
    time: performance.now(),
    id: event.pointerId,
  });
  function start(target, zone, p, pressed) {
    const reaction = begin(zone, p, pressed);
    if (!reaction) return;
    action = reaction;
    pointer = pressed ? p.id : null;
    hold();
    hover = null;
    cursor(target, pressed && zone.drag ? "grabbing" : zone.cursor);
    tick();
  }
  function blocked(target) {
    return (
      !(target instanceof HTMLElement) ||
      target.closest(controls) ||
      exclude?.(target) ||
      document.querySelector("dialog[open], .dialog-backdrop:not([hidden]), :popover-open")
    );
  }
  function release(event, cancel = false) {
    if (pointer == null || event.pointerId !== pointer) return;
    pointer = null;
    action.up?.(sample(event), cancel);
    cursor();
  }
  function press(event) {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      pointer != null ||
      !enabled() ||
      blocked(event.target)
    )
      return;
    const p = sample(event);
    const zone = hit(p);
    if (!zone || zone.passive) return;
    if (action?.passive || action?.canYield?.(zone)) finish();
    if (action) {
      if (action.press?.(zone, p)) {
        pointer = p.id;
        cursor(event.target, zone.drag ? "grabbing" : zone.cursor);
      }
      return;
    }
    start(event.target, zone, p, true);
  }
  function move(event) {
    if (!event.isPrimary) return;
    const p = sample(event);
    if (pointer != null) {
      if (p.id !== pointer) return;
      if (!(event.buttons & 1)) return release(event, true);
      action.move?.(p);
      if (action.stroke && !blocked(event.target)) {
        const next = hit(p);
        if (next?.stroke) action.stroke(next, p);
      }
      return;
    }
    if (event.buttons || event.pointerType === "touch" || !enabled()) return forget();
    const zone = hit(p);
    if (!zone || blocked(event.target)) {
      if (action?.passive) finish();
      return forget();
    }
    cursor(event.target, zone.cursor);
    if (!zone.stroke) {
      hover = null;
      return;
    }
    if (action && (!action.passive || zone.passive)) {
      action.stroke?.(zone, p);
      return;
    }
    // A stroke has to start and travel inside a painted area. A parked
    // cursor or a fast pass to a chart should not keep restarting a take.
    if (!hover || hover.part !== zone.part || p.time - hover.time > 550) {
      hover = { ...p, part: zone.part, distance: zone.distance };
      return;
    }
    // An approach measures inward travel. A direct stroke can go either way.
    const d = Math.hypot(p.x - hover.x, p.y - hover.y);
    const travel = zone.passive ? hover.distance - zone.distance : d;
    const dt = p.time - hover.time;
    if (
      travel >= zone.stroke &&
      dt >= (zone.dwell ?? 80) &&
      d / dt < (zone.speed ?? 0.42) &&
      (!zone.acceptStroke || zone.acceptStroke(hover, p))
    ) {
      const dx = p.x - hover.x;
      if (action?.passive) finish();
      start(event.target, zone, { ...p, dx }, false);
    }
  }
  function leave(event) {
    if (event.relatedTarget) return;
    release(event, true);
    if (action?.passive) finish();
    forget();
  }
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerdown", press, options);
  window.addEventListener("pointerup", (e) => release(e), options);
  window.addEventListener("pointercancel", (e) => release(e, true), options);
  // Only a drag that started on the character can select text by accident.
  // Leave dashboard text, inputs, scrolling and native clicks untouched.
  window.addEventListener(
    "selectstart",
    (event) => {
      if (pointer != null) event.preventDefault();
    },
    { signal },
  );
  window.addEventListener("pointerout", leave, options);
  window.addEventListener("blur", finish, options);
  window.addEventListener("resize", finish, options);
  window.addEventListener("scroll", finish, options);
  signal.addEventListener("abort", finish, { once: true });
  return {
    cancel: finish,
    forget,
    get active() {
      return !!action;
    },
  };
}
