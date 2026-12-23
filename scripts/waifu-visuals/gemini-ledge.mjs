// node scripts/waifu-visuals/gemini-ledge.mjs [--proof|--reuse|--page-only]
import assert from "node:assert/strict";
import { captureRoute } from "./gemini-ledge-capture.mjs";
import { timing } from "./gemini-ledge-cels.mjs";
import { renderLedgeMedia } from "./gemini-ledge-media.mjs";

await captureRoute({
  name: "ledge",
  dir: "output/gemini-ledge",
  draw: "drawLedge",
  timing,
  render: renderLedgeMedia,
  close: { x: 40, y: 120, width: 340, height: 530 },
  firstProof: 130,
  key: (n, frame) => (n <= 172 ? n : frame.cel),
  validate({ n, wind, cel, title, metric, rim, strand }) {
    assert.equal(wind, Math.min(n - 64, 108));
    assert.equal(title + metric, 0, `Text overlap at ${n} (${cel})`);
    if (n >= 173) assert(rim.length > 0, `Lost rim at ${n}`);
    if (n <= 182) assert(strand.length > 0, `Lost star at ${n}`);
  },
});
