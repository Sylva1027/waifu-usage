// Offline export probe for interleaved vertex buffers. Compares exact bytes
// before suggesting a static stream. Never assumes future actions are static.
export function inspectStreams(stride, fields) {
  if (!Number.isSafeInteger(stride) || stride <= 0) throw new Error("Invalid stride");
  const layout = Object.entries(fields);
  if (
    !layout.length ||
    layout.some(([, n]) => !Number.isSafeInteger(n) || n <= 0) ||
    layout.reduce((s, [, n]) => s + n, 0) !== stride
  )
    throw new Error("Fields must partition the stride in byte order");
  const bytes = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let first,
    indices,
    changes,
    count = 0,
    vertices;
  function sample(vertex, index) {
    if (!ArrayBuffer.isView(vertex) || !ArrayBuffer.isView(index) || !vertex.byteLength || vertex.byteLength % stride)
      throw new Error("Invalid vertex or index view");
    const v = bytes(vertex),
      i = bytes(index);
    if (!count) {
      first = v.slice();
      indices = i.slice();
      vertices = v.length / stride;
      changes = layout.map(() => new Uint8Array(vertices));
    } else {
      if (
        v.length !== first.length ||
        i.length !== indices.length ||
        !Buffer.from(i.buffer, i.byteOffset, i.length).equals(indices)
      )
        throw new Error("Topology changed. Split by layout and connectivity before comparing.");
      let offset = 0;
      for (let n = 0; n < vertices; n++) {
        for (let k = 0; k < layout.length; k++) {
          const end = offset + layout[k][1];
          if (!changes[k][n])
            for (let j = offset; j < end; j++)
              if (first[j] !== v[j]) {
                changes[k][n] = 1;
                break;
              }
          offset = end;
        }
      }
    }
    count++;
  }
  function result() {
    if (count < 2) throw new Error("At least two samples required");
    const changedVertices = Object.fromEntries(layout.map(([key], i) => [key, changes[i].reduce((a, b) => a + b, 0)]));
    const staticBytes = layout.reduce((sum, [k, n]) => sum + (changedVertices[k] === 0 ? n : 0), 0);
    const submitted = first.byteLength * count + indices.byteLength;
    const avoidable = staticBytes * vertices * (count - 1);
    return { vertices, frames: count, changedVertices, submitted, avoidable, ifSplit: submitted - avoidable };
  }
  return { sample, result };
}
