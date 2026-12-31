// Local A/B only. Use the real behaviour planner and both of its return
// paths. Start just before release to observe the hand → world transition.
import { initial } from "/probe/mood.js";
import { perch } from "/probe/daily.js";
import { planNext } from "/probe/outing.js";
export function flightFixture(g, kind) {
  if (!["short", "deep"].includes(kind)) throw RangeError(kind);
  for (const seed of [1660, 2423]) {
    const p = planNext(
      g,
      perch(g),
      { mode: "life", seed, round: 0, history: [], placed: false },
      { ...initial("free"), living: true, energy: 94, sleep: 9, play: 86 },
    );
    if (p.releaseAt && p.deep === (kind === "deep")) {
      const n = p.releaseAt - 8;
      if (window.trial18.report)
        window.trial18.report.flight = { kind, seed, n, at: p.releaseAt, contact: p.contact, ground: p.ground };
      return { p, n };
    }
  }
  throw Error("Cannot create " + kind + " return in this geometry");
}
export function advance(p, r) {
  const batch = [
    ["short", true],
    ["short", false],
    ["deep", true],
    ["deep", false],
  ];
  const i = Number(p.get("flightBatch")),
    j = i + 1;
  if (!Number.isInteger(i) || i < 0 || !batch[j] || document.hidden || r.initiallyHidden || r.errors.length || !r.first)
    return;
  if (r.events.some((row) => row[1] === "visibility") || r.issues.length || !r.flight) return;
  const q = new URLSearchParams(p),
    [kind, old] = batch[j];
  q.set("flight", kind);
  if (old) q.set("oldFlight", "1");
  else q.delete("oldFlight");
  q.set("flightBatch", j);
  q.set("trace", "fall-" + (old ? "old-" : "new-") + kind);
  location.replace("/?" + q);
}
