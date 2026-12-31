// Local foreground integration suite. Each leg is its own document with
// an independently reproducible URL. Keep the same renderer configuration.
export const sequence = [
  ["opal-hands", 65, "steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs"],
  ["opal-spring", 65, "steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs&spring"],
  ["opal-retry", 32, "testLoss=1,180,340,591"],
  ["lag-free", 40, "layout=desk&testGap"],
  ["lag-pace", 40, "layout=desk&testGap&pace"],
  ["opal-light", 123, "cold=opal-light"],
  ["opal-center", 65, "steps=tap,cancel,place,long,shake,theme,glm,gemini,theme,idle&inputs&spring&center"],
];
export function advance(params, r) {
  const i = Number(params.get("sequence")),
    j = i + 1;
  if (
    !Number.isInteger(i) ||
    i < 0 ||
    !sequence[j] ||
    document.hidden ||
    r.initiallyHidden ||
    r.errors.length ||
    !r.first
  )
    return;
  if (r.trace !== sequence[i][0] || r.events.some((row) => row[1] === "visibility") || r.issues.length) return;
  if (r.exercise && !r.exercise.done) return;
  const [trace, seconds, extra] = sequence[j];
  const theme = trace === "opal-light" ? "light" : "dark";
  location.replace(
    "/?mode=realtime&skin=gemini&theme=" +
      theme +
      "&variant=opal&glmPack=ocean&bundled&primeAir&wide&trace=" +
      trace +
      "&seconds=" +
      seconds +
      "&release=1&sequence=" +
      j +
      "&" +
      extra,
  );
}
