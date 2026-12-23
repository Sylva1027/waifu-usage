// node scripts/waifu-visuals/gemini-wake.mjs [--proof|--reuse|--page-only]
import assert from "node:assert/strict";
import { captureRoute } from "./gemini-ledge-capture.mjs";
import { timing } from "./gemini-wake-cels.mjs";
import { renderWakeMedia } from "./gemini-wake-media.mjs";

await captureRoute({
  name: "wake",
  dir: "output/gemini-wake",
  draw: "drawWake",
  timing,
  render: renderWakeMedia,
  close: { x: 40, y: 120, width: 340, height: 310 },
  key: (_, frame) => frame.cel,
  validate(row, frame) {
    assert.equal(row.wind, 0);
    assert.equal(row.title + row.metric, 0, `Text overlap at ${row.n} (${row.cel})`);
    if (frame.load > 0) assert(row.rim.length, `Lost rim at ${row.n}`);
    if (row.n >= 121) assert(row.grip.length, `Lost grip at ${row.n}`);
    if (row.n >= 137 && row.n <= 180) assert(row.shoe.length, `Lost foothold at ${row.n}`);
  },
});
