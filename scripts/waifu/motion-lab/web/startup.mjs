// Alternate starting order. Cold changes only the role object cache key.
export function advance(p, r) {
  const i = Number(p.get("launch")),
    j = i + 1;
  if (!Number.isInteger(i) || i < 0 || j >= 32 || document.hidden || r.initiallyHidden || r.errors.length || !r.first)
    return;
  if (r.events.some((row) => row[1] === "visibility") || r.issues.length) return;
  const choice = p.get("choice") || "iris";
  const variant = [0, 3, 5, 6].includes(j % 8) ? "fast" : choice;
  const prefix = p.get("prefix") || "starts";
  const key = prefix + "-" + j + "-" + variant;
  const config = new URLSearchParams(p);
  config.set("variant", variant);
  config.set("launch", j);
  config.set("trace", key);
  if (j % 8 < 4) config.set("cold", key);
  else config.delete("cold");
  location.replace("/?" + config);
}
