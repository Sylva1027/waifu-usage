import { SKINS, createSkinRuntime } from "/skin-ui.js";
import { startSkinAmbient } from "/skin-ambient.js";

const root = document.documentElement;
const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
root.dataset.theme = theme;
const runtime = createSkinRuntime({ registry: SKINS, persistChanges: false });
startSkinAmbient();
let dashboard;

async function update({ skin, view, level }) {
  root.dataset.layout = view === "pair" ? "pair" : "home";
  runtime.setOpacityLevel(level);
  if (runtime.getPreference().skinId !== skin) runtime.setSkin(skin);
  if (view !== theme) return;
  dashboard ??= import("./sample-dashboard.js").then(({ mount }) => mount());
  const draw = await dashboard;
  if (root.dataset.layout === "home") draw(runtime.paletteFor(root.dataset.skin, theme));
}
window.addEventListener("message", (event) => {
  const data = event.data;
  if (event.origin !== location.origin || event.source !== parent || data?.type !== "opacity-preview") return;
  if (
    !SKINS.some((skin) => !skin.isClassic && skin.id === data.skin) ||
    !["max", "medium", "xhigh"].includes(data.level)
  )
    return;
  void update(data);
});
parent.postMessage({ type: "opacity-preview-ready" }, location.origin);
