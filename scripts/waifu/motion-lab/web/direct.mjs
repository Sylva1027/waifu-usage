// Hit testing uses the displayed RGBA alpha channel in the actor. There are
// no offscreen atlas images, per-frame masks, or bitmap-shaped dummy pages.
import { openStream } from "/frame18.mjs";
export function direct(manifest, signal) {
  const listeners = new Set();
  const notify = () => {
    for (const resolve of listeners) resolve();
  };
  const stream = openStream("gemini", signal, notify);
  function ref(tag, n) {
    const entry = manifest.clips[tag];
    if (!entry || n < 1 || n > entry.count) throw Error("Absent pose " + tag + " " + n);
    return { tag, n };
  }
  const acquire = (tag, n, eye) => ({ sample: ref(tag, n), retake: eye && ref(...eye) });
  function sample(tag, n, reverse = false, linear = true, kinetic) {
    const item = kinetic?.[0] || { a: tag, b: n };
    stream.plan(kinetic || [item]);
    if (!stream.ready(item)) return;
    return { ...ref(tag, n), model: stream.get(item) };
  }
  function wait() {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(t);
        listeners.delete(wake);
        resolve();
      };
      const t = setTimeout(wake, 24);
      listeners.add(wake);
    });
  }
  const idle = () => {};
  function dispose() {
    notify();
    stream.dispose();
  }
  return {
    stream,
    acquire,
    sample,
    wait,
    dispose,
    warm: idle,
    commit: idle,
    retain: stream.retain,
    clear: notify,
    waited: idle,
    hold: idle,
  };
}
