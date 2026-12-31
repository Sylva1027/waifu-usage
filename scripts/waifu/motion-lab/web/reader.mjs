export const query = new URLSearchParams(location.search);
export const now = () => performance.now();
export function reader(use, info = {}) {
  let bytes = 0,
    plain = 0,
    files = 0;
  return async (name, signal) => {
    const url = new URL("/m30/" + name, location);
    url.searchParams.set("use", use);
    if (query.has("cold")) url.searchParams.set("cold", query.get("cold"));
    const r = await fetch(url, { signal });
    if (!r.ok) throw Error(name + " HTTP " + r.status);
    const raw = await r.arrayBuffer();
    bytes += Number(r.headers.get("X-Asset-Length"));
    plain += raw.byteLength;
    files++;
    Object.assign(info, { bytes, plain, files });
    return raw;
  };
}
