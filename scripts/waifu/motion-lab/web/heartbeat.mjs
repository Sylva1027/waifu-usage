// Local diagnostics only. No canvas, actor, storage or dashboard in this worker.
// Use the same monotonic epoch as the page to align gaps on the two threads.
let last = performance.now();
const origin = performance.timeOrigin;
const timer = setInterval(() => {
  const t = performance.now(),
    d = t - last;
  if (d > 85) postMessage([origin + t, d]);
  last = t;
}, 25);
postMessage([origin + last, 0]);
