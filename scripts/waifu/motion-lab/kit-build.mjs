// Only one static reference per part goes to the Blender authoring file.
// At runtime the same mesh constructor is called from the exported motion.
import { design, accept } from "./web/kit/spec.mjs";
import { performanceTrack } from "./web/kit/movement.mjs";
import { Form } from "./web/kit/mesh.mjs";
import { model } from "./web/kit/props.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = join(process.env.MOTION_AUTHOR, "props");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "design.json"), JSON.stringify(accept(design)));
const m = new Form();
for (const p of design.props) {
  const { vertices, triangles, v, i } = model(m, performanceTrack(p).display(0));
  const view = (x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  writeFileSync(
    join(out, p.id + ".bin"),
    Buffer.concat([view(Uint32Array.from([vertices, triangles])), view(v), view(i)]),
  );
  console.log(p.title, vertices, triangles);
}
