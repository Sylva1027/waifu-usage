// Foreground test only. Stop on a hidden window, failure, or the last leg.
const series = ["off", "p9", "fast", "mint", "mint", "fast", "p9", "off"];
export function advance(p, r) {
  const i = Number(p.get("matrix")),
    j = i + 1;
  if (!Number.isInteger(i) || i < 0 || !series[j] || document.hidden || r.initiallyHidden || r.errors.length) return;
  if (r.events.some((row) => row[1] === "visibility") || (!r.off && !r.first)) return;
  const choice = p.get("choice") || "mint";
  if (!/^[a-z][a-z0-9-]{0,9}$/.test(choice)) return;
  const next = series[j] === "mint" ? choice : series[j];
  const config = new URLSearchParams(p);
  config.set("mode", next === "p9" ? "original" : "realtime");
  config.set("variant", series[j] === "mint" ? choice : "fast");
  config.set("matrix", j);
  config.set("trace", `${p.get("prefix") || "power"}-${j}-${next}`);
  if (next === "off") config.set("off", "1");
  else config.delete("off");
  location.replace("/?" + config);
}
