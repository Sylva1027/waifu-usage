import { writePlayer } from "./gemini-swing-player.mjs";

export async function writeSlidePlayer({ dir, timing }) {
  await writePlayer({
    dir,
    timing,
    title: "星链滑降 · A → C",
    detail: [0, 0, 660, 1440],
    native: [0, 184, 300, 496],
  });
}
