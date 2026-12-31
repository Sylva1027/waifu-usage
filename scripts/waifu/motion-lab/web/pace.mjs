// Optional presentation-clock experiment. No influence on authored time,
// event order or lookup phases. Hidden/paused time must never be caught up.
import { period } from "./motion.mjs";
export function pace() {
  let debt = 0;
  return {
    reset() {
      debt = 0;
    },
    get debt() {
      return debt;
    },
    after(next, stamp) {
      // After a full lost period, do not rush through the next few cells.
      // Retain at most 1 second of debt. A longer suspension reanchors the clock.
      if (stamp - next >= -1e-6) {
        debt = Math.min(1000, debt + stamp + period - next);
        next = stamp + period;
      }
      const adjust = Math.min(debt, period * 0.03);
      debt -= adjust;
      return next - adjust;
    },
  };
}
// Suppress actor callbacks only, without blocking the thread or the rest of
// the page. Reproduce four interruptions on the very same display ticks.
export function gapFixture() {
  const gaps = new Map([
    [45, 73],
    [150, 140],
    [300, 240],
    [470, 510],
  ]);
  let count = 0,
    until = 0;
  return (t) => {
    const duration = gaps.get(++count);
    if (duration) until = t + duration;
    if (t < until) {
      gaps.delete(count--);
      return true;
    }
    return false;
  };
}
