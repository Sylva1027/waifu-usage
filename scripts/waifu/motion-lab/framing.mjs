// Rebuild or verify the distribution's single, fixed per-clip camera.
// Include the union of both the 24 Hz and the new 30 Hz observations.
import { join } from "node:path";
import { readFileSync as read, writeFileSync as write } from "node:fs";
import assert from "node:assert/strict";
const data = (id) => JSON.parse(read(join(process.env.MOTION_OUT, "checks", id + ".json")));
const { bounds } = data(process.argv[2] || "library-v7");
const { boxes, clips, edges } = data(process.argv[3] || "framing-v7");
assert.equal(edges.length, 0);
const rows = [];
for (const key of Object.keys(clips)) {
  const [l, t, r, b] = boxes[key].map((v, i) => (i < 2 ? Math.min : Math.max)(v, bounds[key]?.[i] ?? v));
  rows.push("  " + JSON.stringify(key) + ":[" + [l, t, r, b].join(",") + "]");
}
const source =
  "// Measured clip unions. Rebuild with framing.mjs.\nexport const bounds={\n" + rows.join(",\n") + "\n}\n";
const path = join(import.meta.dirname, "web", "bounds.mjs");
if (process.argv.includes("--write")) write(path, source);
else assert.equal(read(path, "utf8").replaceAll("\r\n", "\n").trim(), source.trim());
console.log(rows.length + " clip unions");
