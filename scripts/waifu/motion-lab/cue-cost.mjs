// Account for the centreline *inputs* only. Rig and transport shader are extra.
import { readFileSync as read, writeFileSync as write } from "node:fs";
import { join } from "node:path";
import { constants, brotliCompressSync } from "node:zlib";
import { sha } from "./delta.mjs";
const out = join(process.env.MOTION_OUT, "cue");
const results = JSON.parse(read(join(out, "recovered.json")));
const br = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }).length;
const sum = { n: 0, files: 0, control: 0, guide: 0, basis: 0, driver: 0, recoveredMax: 0, finalMax: 0, replayMax: 0 };
const shared = new Set();
for (const [k, r] of Object.entries(results)) {
  sum.n += r.n;
  sum.files++;
  for (const name of ["control", "guide", "basis", "driver"]) {
    if ((name === "basis" && r.group === "analytic") || (name === "driver" && r.group === "bone")) continue;
    const data = read(join(out, k + "." + name + ".bin"));
    const code = sha(data);
    if (!shared.has(code)) {
      sum[name] += br(data);
      shared.add(code);
    }
  }
  for (const name of ["final", "recovered", "replay"]) sum[name + "Max"] = Math.max(sum[name + "Max"], r[name][2]);
}
sum.input = sum.basis + sum.control + sum.driver;
sum.seconds = sum.n / 24;
write(join(out, "cost.json"), JSON.stringify(sum, null, 2));
console.log(sum);
