import { fan } from "./fan.mjs";
import { fluke, flute } from "./sea.mjs";
import { wing, skirt } from "./plume.mjs";
import { book } from "./book.mjs";
const components = { fan, fluke, flute, book, wing, skirt };

export async function author() {
  const bundle = document.querySelector("#bundle");
  return bundle
    ? JSON.parse(bundle.textContent)
    : await (await fetch("/other/author.json", { cache: "no-store" })).json();
}

export function model(m, pose, guide = false) {
  m.reset();
  if (!guide) components[pose.p.id](m, pose);
  else {
    for (const [path, color] of [
      [pose.target, 0x6c9dea],
      [pose.guide, 0xfeba78],
    ]) {
      m.wire(path, 0.013, color);
      path.forEach((p, i) => {
        m.ball(p, i ? 0.028 : 0.046, color, 0.33, 12);
      });
    }
  }
  return m.buffer();
}
