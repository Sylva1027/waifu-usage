import { encode } from "./gemini-swing-video.mjs";

export async function encodeSlide({ dir }) {
  // Keep the entire A–C descent in each GIF. The MP4s retain the original captures.
  await encode({ dir, nativeCrop: [300, 496, 0, 184], closeSize: [330, 720] });
}
