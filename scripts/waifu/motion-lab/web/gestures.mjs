// Deterministic local interaction replay, only enabled by ?trace=...&steps=...
// No usage values, user text or real pointer coordinates are stored.
import { frameId } from "./cadence.mjs";
import { current } from "/runtime/core.js";
const now = () => performance.now();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(f, ms = 5000) {
  const t = now();
  while (!f()) {
    if (now() - t > ms) throw Error("condition did not occur in " + ms + " ms: " + String(f).slice(0, 70));
    await wait(25);
  }
}
export async function exercise({ p, st, r, collect, read }) {
  r.exercise = { tests: [], air: [], changes: [], presses: 0 };
  const data = r.exercise;
  let last, activeGesture;
  st.lifted = (item, mode) => {
    const k = frameId(item);
    if (last !== k) data.air.push([+now().toFixed(1), mode, k]);
    last = k;
  };
  data.picks = [];
  const prime = data.picks;
  st.pressed = (tag) => {
    data.presses++;
    prime.push({ tag, gesture: activeGesture, ms: null, asked: 0, ready: 0, missed: [], times: [] });
  };
  st.airTest = (elapsed, item, ok, spring) => {
    const row = prime.at(-1);
    if (!row || !item) return;
    const k = frameId(item);
    if (p.has("inputs")) {
      row.inputs ??= [];
      const seq = row.inputs;
      // Clock, selected pose, readiness, spring and response mode only.
      // No pointer coordinates or dashboard geometry enter the fixture.
      seq.push([+elapsed.toFixed(3), k, !!ok, spring.mode, +spring.tilt.toFixed(5), +spring.velocity.toFixed(5)]);
    }
    if (row.last !== k) {
      row.last = k;
      row.asked++;
      if (ok) row.ready++;
      else if (row.missed.length < 24) row.missed.push([Math.round(elapsed), k]);
    }
    if (ok) {
      row.ms ??= elapsed;
      if (!row.times.length || row.times.at(-1)[1] !== k) row.times.push([+elapsed.toFixed(2), k]);
    }
  };
  const root = document.documentElement;
  const click = (selector) => {
    const el = document.querySelector(selector);
    if (!el || el.disabled) throw Error("Missing control " + selector);
    el.click();
  };
  function emit(type, x, y) {
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      isPrimary: true,
      pointerType: "mouse",
      pointerId: 77,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    });
    document.body.dispatchEvent(event);
  }
  async function begin(name) {
    await until(() => read()?.head && r.frames.at(-1)?.[1] === "gemini");
    const {
      head: [x, y],
      scale,
    } = read();
    const at = data.presses;
    // A silhouette may put the head pivot in a gap. Only press opaque pixels.
    for (const [dx, dy] of [
      [0, 0],
      [0, 27],
      [0, 58],
      [-45, 8],
      [45, 8],
      [0, -36],
      [0, 100],
    ]) {
      const contact = [x + dx * scale, y + dy * scale];
      emit("pointerdown", ...contact);
      if (data.presses > at) return contact;
    }
    throw Error(name + " did not hit opaque silhouette");
  }
  async function gesture(name) {
    activeGesture = name;
    const [x, y] = await begin(name);
    if (name === "tap") {
      emit("pointerup", x, y);
      return;
    }
    const duration = name === "cancel" ? 1060 : name === "place" ? 1400 : name === "long" ? 6590 : 4380;
    const t0 = now();
    let u = x,
      v = y;
    const n = data.air.length;
    do {
      const t = now() - t0,
        g = Math.min(1, t / 525),
        k = g * g * (3 - 2 * g);
      u = x + k * (name === "shake" ? 185 + 149 * Math.sin(t * 0.02) : 115);
      v = y - (name === "place" ? 0 : Math.min(122, y - 44)) * k;
      emit("pointermove", u, v);
      await new Promise(requestAnimationFrame);
    } while (now() - t0 < duration);
    emit(name === "cancel" ? "pointercancel" : "pointerup", u, v);
    if (data.air.length === n) throw Error(name + " never lifted");
  }
  async function theme() {
    const before = root.dataset.theme;
    click("#themeToggle");
    await until(() => root.dataset.theme !== before && !root.dataset.themeTransition);
  }
  async function skin(next) {
    const count = r.frames.length,
      t0 = now();
    click("#skinToggle");
    await until(() => !document.querySelector("#skinDialog")?.hidden);
    click(`#skinGrid [data-skin-id="${next}"]`);
    if (!document.querySelector("#skinDialog").hidden) click("#closeSkinDialog");
    await until(() => r.frames.length > count && r.frames.at(-1)[1] === next, 12000);
    data.changes.push([next, Math.round(now() - t0)]);
  }
  await until(() => r.frames.length > 27, 33000);
  const steps = p.get("steps").split(",");
  for (const name of steps) {
    const start = r.frames.length,
      t0 = now();
    collect("exercise", name);
    if (name === "theme") await theme();
    else if (["gemini", "glm"].includes(name)) await skin(name);
    else if (name === "idle") {
      current().pause();
      st.quiet(true);
      await wait(11000);
      data.park = { mode: root.dataset.render18, sample: st.sample?.(), frames: r.frames.length - start };
      st.quiet(false);
      await current().play();
    } else if (["long", "shake", "place", "cancel", "tap"].includes(name)) await gesture(name);
    else throw Error("Unknown step " + name);
    const lifted = r.frames.length;
    await until(() => r.frames.length > lifted + 14);
    await wait(name === "shake" ? 4400 : name === "place" || name === "long" ? 2750 : 500);
    const events = r.frames.slice(start);
    data.tests.push({
      name,
      ms: Math.round(now() - t0),
      start,
      count: events.length,
      parts: [...new Set(events.map((a) => a[4]))],
    });
  }
  data.done = true;
}
