// Optional measurement adapter for a fresh WebGL2 context owned by one renderer.
// Counts CPU -> GL buffer submissions, not bus traffic, textures or GPU time.
// Use the wrapped object for every call. Check errors/loss outside the timed path.
function dataBytes(data, offset = 0, length = 0) {
  const width = data.BYTES_PER_ELEMENT ?? 1;
  const available = data.byteLength - offset * width;
  const bytes = length ? length * width : available;
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > available || offset < 0)
    throw new Error("Invalid buffer upload range");
  return bytes;
}

export function instrumentWebGL(context, now = () => performance.now()) {
  const bound = new Map(),
    sizes = new Map(),
    methods = new Map();
  let vao = null,
    bytes = 0,
    uploaded = 0,
    draws = 0,
    peak = 0,
    start;
  // Element array bindings are local to a VAO, unlike ARRAY_BUFFER.
  const slot = (target) => (target === context.ELEMENT_ARRAY_BUFFER ? vao : target);
  function resize(buffer, size) {
    if (!buffer) throw new Error("Unobserved buffer binding");
    bytes += size - (sizes.get(buffer) ?? 0);
    sizes.set(buffer, size);
    peak = Math.max(peak, bytes);
  }
  const track = {
    bindVertexArray(array) {
      vao = array;
    },
    deleteVertexArray(array) {
      if (!array) return;
      bound.delete(array);
      if (array === vao) vao = null;
    },
    bindBuffer(target, buffer) {
      bound.set(slot(target), buffer);
    },
    bindBufferBase(target, _index, buffer) {
      bound.set(slot(target), buffer);
    },
    bindBufferRange(target, _index, buffer) {
      bound.set(slot(target), buffer);
    },
    bufferData(target, source, _usage, offset, length) {
      const allocate = typeof source === "number";
      const size = allocate ? source : dataBytes(source, offset, length);
      resize(bound.get(slot(target)), size);
      if (!allocate) uploaded += size;
    },
    bufferSubData(target, destination, source, offset, length) {
      const size = dataBytes(source, offset, length);
      const allocated = sizes.get(bound.get(slot(target)));
      if (allocated === undefined || destination < 0 || destination + size > allocated)
        throw new Error("Upload outside observed buffer");
      uploaded += size;
    },
    deleteBuffer(buffer) {
      bytes -= sizes.get(buffer) ?? 0;
      sizes.delete(buffer);
      for (const [key, b] of bound) if (buffer === b) bound.delete(key);
    },
  };
  for (const draw of [
    "drawArrays",
    "drawElements",
    "drawRangeElements",
    "drawArraysInstanced",
    "drawElementsInstanced",
  ])
    track[draw] = () => draws++;
  const gl = new Proxy(context, {
    get(target, name) {
      const method = Reflect.get(target, name, target);
      if (typeof method !== "function") return method;
      if (!methods.has(name))
        methods.set(name, (...args) => {
          const result = Reflect.apply(method, target, args);
          if (Object.hasOwn(track, name)) track[name](...args);
          return result;
        });
      return methods.get(name);
    },
  });
  function totals() {
    return { uploadBytes: uploaded, drawCalls: draws, trackedGpuBytes: bytes };
  }
  function begin() {
    if (start) throw new Error("Already timing");
    peak = bytes;
    start = { uploaded, draws, time: now() };
  }
  function end() {
    if (!start) throw new Error("Not timing");
    const span = {
      cpuMs: now() - start.time,
      uploadBytes: uploaded - start.uploaded,
      drawCalls: draws - start.draws,
      trackedGpuBytes: peak,
    };
    start = undefined;
    return span;
  }
  return { gl, begin, end, totals };
}
