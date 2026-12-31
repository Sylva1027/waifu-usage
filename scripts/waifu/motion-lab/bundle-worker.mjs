// Collapse the startup module graph into a single optional production worker.
// Both the interactive dashboard and standalone gallery use the same rig.
import { build } from "esbuild";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const src = join(import.meta.dirname, "web");
const target = join(process.env.MOTION_OUT, "exhibit");
mkdirSync(target, { recursive: true });
const stats = {};
for (const minify of [false, true]) {
  const { outputFiles, metafile } = await build({
    entryPoints: [join(src, "worker.mjs")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    legalComments: "inline",
    minify,
    metafile: true,
    define: { MOTION_STANDALONE: "true" },
    plugins: [
      {
        name: "ledger",
        setup(b) {
          b.onResolve({ filter: /^\/t17\/memory\.mjs$/ }, () => ({
            path: join(process.env.WAIFU_T1, "study17", "web", "memory.mjs"),
          }));
          b.onResolve({ filter: /^\.\/tools\.mjs$/ }, () => ({ path: "off", namespace: "qa" }));
          b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
            contents: 'export function make(){throw Error("Expected standalone worker")}',
          }));
        },
      },
    ],
  });
  const file = outputFiles[0].contents;
  assert(!Object.values(metafile.outputs).some((o) => o.imports.length));
  stats[minify ? "minified" : "readable"] = {
    bytes: file.length,
    br: brotliCompressSync(file).length,
    sha256: createHash("sha256").update(file).digest("hex"),
  };
  if (minify) writeFileSync(join(target, "worker.mjs"), file);
}
console.log(stats);
writeFileSync(join(target, "worker.json"), JSON.stringify(stats, null, 2));
