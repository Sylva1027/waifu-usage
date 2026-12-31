// Socket adapter between the 3D book and the orthographic vector performer.
// The two contacts are symmetric on the *real* turning covers. Their spacing
// is known before IK. The final roll and translation are shared by both hands.
import { pageAngle, pageGrip, book } from "../kit/book.mjs";
import { X, Y, Z, O, sub, dot, rx, sin, cos, tau } from "../kit/space.mjs";
import { performanceTrack } from "../kit/movement.mjs";
import { design } from "../kit/spec.mjs";
import { pipeline } from "../kit/pipeline.mjs";
import { gate } from "./solve.mjs";
import { score } from "./score.mjs";

export function booklet(t, s = score) {
  const [call, grab, fold, read, offer, raise, send, rest] = s.hand;
  const readAlong = gate([grab, read + 0.48, offer, send], t);
  const open = 0.277 + 0.626 * readAlong + 0.052 * sin(t * 5.7);
  const pitch = 0.92 - 0.195 * readAlong + 0.049 * sin(t * 4.7);
  const [u, h, d] = pageGrip,
    a = pageAngle(open);
  const scale = 21.25;
  const half = (0.015 + u * cos(a) - h * sin(a)) * scale;
  const y = (u * sin(a) + h * cos(a)) * cos(pitch) - d * sin(pitch);
  // The front-edge anchor is at canvas y=+6 in the hand frame.
  return { half, scale, open, pitch, dy: 6 + scale * y, t, lower: 8.4 };
}

export function paperRig(spec = design) {
  const p = spec.props.find((p) => p.id === "book");
  const total = spec.Hz * spec.duration;
  const track = performanceTrack(p, spec);
  return (prop) => {
    const k = (((Math.round(prop.t * spec.Hz) - 36) % total) + total) % total;
    const value = track.display(k, prop.open);
    const o = value.world(O);
    const basis = [X, Y, Z].map((x) => sub(value.world(x), o));
    const world = (v) => rx(v, prop.pitch);
    const guide = value.guide.map((x) => {
      const delta = sub(x, o);
      return world(basis.map((axis) => dot(axis, delta)));
    });
    return { ...value, guide, world };
  };
}
export function generateBook(m, s) {
  m.reset();
  book(m, s);
  return m.buffer();
}
export function createShelf(spec = design) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 320;
  const view = pipeline(canvas, generateBook);
  const sample = paperRig(spec);
  // The prop is identical in both windows. Keep only the current frame.
  let time = -1,
    halfPixels = 0;
  const image = document.createElement("canvas");
  image.width = image.height = canvas.width;
  // A drawImage from WebGL can promote the vector target mid-reel, changing
  // the coverage of every stroke. Cross that boundary explicitly once, only
  // while the book is visible. Both actors use this small common image.
  const g = image.getContext("2d", { willReadFrequently: true });
  const { gl } = view,
    size = canvas.width;
  const imageData = g.createImageData(size, size);
  const data = imageData.data,
    pixels = new Uint8Array(data.buffer);
  function drawProp(ctx, prop) {
    if (time !== prop.t) {
      const pose = sample(prop);
      view.render(pose);
      halfPixels = pose.p.scale * prop.scale;
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      // The multisampled WebGL output has associated alpha at silhouettes.
      for (let i = 3; i < data.length; i += 4) {
        const a = data[i];
        if (a && a < 255) for (let j = i - 3; j < i; j++) data[j] = (255 * data[j]) / a;
      }
      g.putImageData(imageData, 0, 0);
      time = prop.t;
    }
    ctx.save();
    ctx.scale(1, -1);
    ctx.drawImage(image, -halfPixels, -halfPixels - prop.dy, 2 * halfPixels, 2 * halfPixels);
    ctx.restore();
  }
  return { drawProp, dispose: view.dispose };
}
