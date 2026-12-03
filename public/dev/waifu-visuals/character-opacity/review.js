import { SKINS } from "/skins.js";
import { setupMotionGlass } from "/waifu-motion.js";

const skins = ["chatgpt", "claude", "gemini", "grok", "kimi", "deepseek", "qwen", "glm"].map((id) =>
  SKINS.find((skin) => skin.id === id),
);
const skinGroup = document.querySelector("#skins");
const levelGroup = document.querySelector("#timelineModes");
const viewGroup = document.querySelector("#views");
const stages = document.querySelector("#stages");
const frames = [...stages.querySelectorAll("iframe")];
const requestedSkin = new URLSearchParams(location.search).get("skin");
const state = { skin: skins.find(({ id }) => id === requestedSkin)?.id ?? "chatgpt", level: "max", view: "pair" };
const descriptions = { medium: "原色线稿 · 50%", xhigh: "原色线稿 · 100%", max: "主题重点色 · 微光" };

for (const skin of skins) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.skin = skin.id;
  button.style.setProperty("--swatch", skin.variants.light.palette.tokens.accent);
  button.textContent = skin.name;
  skinGroup.append(button);
}

const motion = setupMotionGlass();
function send(frame) {
  frame.contentWindow.postMessage({ type: "opacity-preview", ...state }, location.origin);
}
function sizeFrame(frame) {
  const { width, height } = frame.parentElement.getBoundingClientRect();
  if (!width || !height) return;
  const scale = state.view === "pair" ? Math.min(1, width / 1024) : 1;
  frame.style.width = `${width / scale}px`;
  frame.style.height = `${height / scale}px`;
  frame.style.transform = `scale(${scale})`;
}

const groups = [
  [skinGroup, "skin"],
  [levelGroup, "level"],
  [viewGroup, "view"],
];
// A captured pointer can slide across all three stops, including on touchscreens.
levelGroup.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || !event.target.closest("button")) return;
  const buttons = [...levelGroup.querySelectorAll("button")];
  const pointerId = event.pointerId;
  const selectAt = (x) => {
    const selected = buttons.find(
      (button, index) => index === buttons.length - 1 || x < button.getBoundingClientRect().right,
    );
    if (selected.dataset.level !== state.level) {
      state.level = selected.dataset.level;
      render();
    }
  };
  levelGroup.setPointerCapture(pointerId);
  const move = (current) => {
    if (current.pointerId === pointerId) selectAt(current.clientX);
  };
  const release = (current) => {
    if (current.pointerId !== pointerId) return;
    levelGroup.removeEventListener("pointermove", move);
    levelGroup.removeEventListener("lostpointercapture", release);
  };
  selectAt(event.clientX);
  levelGroup.addEventListener("pointermove", move);
  levelGroup.addEventListener("lostpointercapture", release);
});
function render() {
  const skin = skins.find(({ id }) => id === state.skin);
  document.documentElement.dataset.skin = skin.id;
  document.documentElement.style.setProperty("--blue", skin.variants.light.palette.tokens.accent);
  document.querySelector("#skinName").textContent = skin.name;
  document.querySelector("#gradeDescription").textContent = descriptions[state.level];
  for (const [group, key] of groups) {
    for (const button of group.querySelectorAll("button")) {
      const selected = button.dataset[key] === state[key];
      button.setAttribute("aria-pressed", String(selected));
      button.classList.toggle("active", selected);
    }
  }
  motion.syncTimeline();
  stages.dataset.view = state.view;
  for (const frame of frames) {
    const figure = frame.closest("figure");
    figure.hidden = state.view !== "pair" && state.view !== figure.dataset.theme;
    sizeFrame(frame);
    send(frame);
  }
}
for (const [group, key] of groups) {
  group.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || state[key] === button.dataset[key]) return;
    state[key] = button.dataset[key];
    render();
  });
  group.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...group.querySelectorAll("button")];
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
}
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.data?.type !== "opacity-preview-ready") return;
  const frame = frames.find((item) => item.contentWindow === event.source);
  if (frame) send(frame);
});
const resize = new ResizeObserver(() => frames.forEach(sizeFrame));
for (const frame of frames) resize.observe(frame.parentElement);
render();
