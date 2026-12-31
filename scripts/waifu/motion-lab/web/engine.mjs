// Minimal, embeddable, on-demand playback of the same verified Gemini pack.
// The host owns time. `draw` only presents the latest requested instant, so
// mouse events and seeks never leave an unbounded backlog of poses.
import { stage, fetcher } from "./stage.mjs";
import { sets, sourcePose, atTime } from "./sets.mjs";
import { Hz, frameId } from "./cadence.mjs";

export { stage, fetcher, sets, sourcePose, atTime, Hz, frameId };
export async function openGemini(canvas, options = {}) {
  const version = options.pack || "opal";
  const renderer = await stage(canvas, options.read || fetcher(version), { signal: options.signal });
  const schedule = renderer.rig.schedule;
  let current = false,
    waiting,
    closed = false,
    ended = false;
  const clips = Object.entries(schedule.clips)
    .filter(([key]) => !(key in schedule.eyes))
    .map(([name, track]) => ({ name, duration: track.length / 24, eyes: "eye" + name in schedule.eyes }));
  const catalog = new Map(clips.map((item) => [item.name, item]));
  function locate(clip, seconds, blink = false, loop = true) {
    const take = catalog.get(clip);
    if (!take) throw RangeError("Unknown clip " + clip);
    if (!Number.isFinite(seconds)) throw TypeError("Time in seconds required");
    const end = schedule.clips[clip].length;
    const t = loop
      ? ((seconds % take.duration) + take.duration) % take.duration
      : Math.max(0, Math.min(seconds, take.duration));
    const { b, u } = atTime(t, Hz, 1, end);
    return sourcePose(schedule, clip, b, u, blink, end);
  }
  async function run() {
    current = true;
    while (waiting && !closed) {
      const item = waiting;
      waiting = null;
      try {
        await renderer.show(item.pose);
        item.resolve({ shown: !closed, id: frameId(item.pose) });
      } catch (e) {
        item.reject(e);
      }
    }
    current = false;
    if (closed) release();
  }
  function display(pose) {
    if (closed) return Promise.reject(Error("Released"));
    return new Promise((resolve, reject) => {
      if (waiting) waiting.resolve({ shown: false, reason: "superseded" });
      waiting = { pose, resolve, reject };
      if (!current) void run();
    });
  }
  function release() {
    if (ended) return;
    renderer.dispose();
    ended = true;
  }
  function dispose() {
    closed = true;
    if (waiting) {
      waiting.resolve({ shown: false, reason: "released" });
      waiting = null;
    }
    if (!current) release();
  }
  return { fps: Hz, clips, locate, display, draw: (...args) => display(locate(...args)), dispose };
}
