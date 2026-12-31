export async function readFilm(key) {
  const path = "/other/video/" + key;
  const [info, bytes] = await Promise.all([
    fetch(path + ".json").then((r) => r.json()),
    fetch(path + ".ivf").then((r) => r.arrayBuffer()),
  ]);
  const dv = new DataView(bytes),
    packets = [];
  if (dv.getUint32(0) !== 0x444b4946 || info.bytes !== bytes.byteLength) throw Error("IVF header");
  let at = dv.getUint16(6, true);
  while (at < dv.byteLength) {
    const n = dv.getUint32(at, true),
      i = Number(dv.getBigUint64(at + 4, true));
    if (i !== packets.length || n <= 0) throw Error("Non-monotonic timestamp");
    const data = new Uint8Array(bytes, at + 12, n);
    packets.push({ type: info.keys.includes(i) ? "key" : "delta", timestamp: Math.round((i * 1e6) / 30), data });
    at += 12 + n;
  }
  if (packets.length !== info.frames) throw Error("Count");
  const [codedWidth, codedHeight] = info.coded;
  const config = {
    codec: info.codec,
    codedWidth,
    codedHeight,
    colorSpace: { matrix: "bt709", primaries: "bt709", transfer: "bt709", fullRange: false },
  };
  return { info, config, packets };
}
export function compositor(info) {
  const [w, h] = info.coded,
    height = h / 2;
  const dest = new OffscreenCanvas(w, h);
  const ctx = dest.getContext("2d", { willReadFrequently: true });
  const tile = new OffscreenCanvas(w, height),
    surface = tile.getContext("2d");
  return (frame, output) => {
    ctx.drawImage(frame, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data,
      alpha = 4 * w * height;
    // Restore the premultiplied transport before resampling on the application canvas.
    for (let i = 0; i < alpha; i += 4) {
      const a = data[alpha + i + 1];
      const gain = a ? 255 / a : 0;
      for (let j = 0; j < 3; j++) data[i + j] *= gain;
      data[i + 3] = a;
    }
    surface.putImageData(new ImageData(data.subarray(0, alpha), w, height), 0, 0);
    output.clearRect(0, 0, 800, 800);
    output.imageSmoothingQuality = "high";
    output.drawImage(tile, ...info.crop);
  };
}
