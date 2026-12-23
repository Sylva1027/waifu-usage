import { prepare } from "./rim.js";
import { mountRoute } from "./ledge.js";
import { timing } from "./gemini-wake-cels.mjs";

export function mountCat(scene) {
  // A fresh gust begins only after she has found her usual seat on A.
  const frames = timing.frames.slice();
  for (let index = 0; index < scene.lastFrame; index++) frames.push({ take: "swing", index, cel: `swing${index}` });
  const repeat = timing.count - 12;
  mountRoute(scene, {
    name: "wake",
    art: (key) => (key === "sleep" || key === "low" ? "ledge" : "wake"),
    timing: { frames, count: frames.length },
    repeat,
    capture: "drawWake",
    prepare,
  });
}
