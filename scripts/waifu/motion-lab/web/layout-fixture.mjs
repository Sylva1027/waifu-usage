// Controlled experiment only. Preserve inputs to the planner, never a plan or
// a list of poses. No text or user values are captured. The ordinary path
// measures the dashboard on every observation, including its live chain.
// 'desk' is the recorded dark reference. It has to work across unrelated
// sessions and ports too. Other, ad hoc recordings stay in sessionStorage.
const initial = window.trial18?.p;
const reference =
  initial?.has("trace") && initial.get("layout") === "desk" && !initial.has("captureLayout")
    ? await fetch(new URL("./desk.json", import.meta.url)).then((r) => {
        if (!r.ok) throw Error("Missing reference geometry");
        return r.text();
      })
    : null;
function freeze(a) {
  const plane = (f) => [f(0, 0), f(1000, 0), f(0, 1000)];
  return { ...a, chain: { ...a.chain, upper: plane(a.chain.upper), lower: plane(a.chain.lower) } };
}
function thaw(a) {
  function restore([o, u, v]) {
    return (x, y) => ({
      x: o.x + ((u.x - o.x) * x + (v.x - o.x) * y) / 1000,
      y: o.y + ((u.y - o.y) * x + (v.y - o.y) * y) / 1000,
    });
  }
  const upper = restore(a.chain.upper),
    lower = restore(a.chain.lower);
  return { ...a, chain: { ...a.chain, upper, lower, map: (x, y) => (y < 398 ? upper : lower)(x, y) } };
}
export function layoutFixture(g) {
  const st = window.trial18;
  const name = st.p.get("layout");
  if (!st.p.has("trace") || !name || !g.chain || !/^[a-z0-9-]{1,24}$/.test(name)) return g;
  const key = "waifu-lab-layout-" + name;
  if (!st.fixture) {
    if (st.p.has("captureLayout")) sessionStorage.setItem(key, JSON.stringify(freeze(g)));
    const text = reference ?? sessionStorage.getItem(key);
    if (!text) throw Error("Capture the same layout in this tab first");
    st.fixture = text;
    if (st.report) st.report.fixture = JSON.parse(text);
    if (st.p.has("clearLayout")) sessionStorage.removeItem(key);
  }
  return thaw(JSON.parse(st.fixture));
}
