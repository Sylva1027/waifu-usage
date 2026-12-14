// One set of incident colours for the glass edge, the medal rim and its PNG.
// Only the lights are tinted. The original illustrated face is an unlit sRGB texture.
const rooms = {
  classic: ["#fff4df", "#a4c3ff", -3.1, 4.0],
  chatgpt: ["#fff8fb", "#b4aeff", 2.6, 3.8],
  claude: ["#ffe0bc", "#ffa486", -3.8, 2.3],
  glm: ["#e8f7ff", "#99d5f1", 3.2, 3.6],
  gemini: ["#ffdefa", "#cb95ff", -2.4, 4.3],
  deepseek: ["#e3faff", "#6fafff", -4.0, 1.9],
  kimi: ["#edeaff", "#a2a4f2", 3.4, 3.1],
  qwen: ["#ffe4b6", "#81ebcf", -3.9, 2.7],
  grok: ["#f7f8ff", "#adbedd", 2.1, 4.3],
};

export function roomLight(skin, theme, phase = 0) {
  const [key, bounce, x, y] = Object.hasOwn(rooms, skin) ? rooms[skin] : rooms.classic;
  const sweep = skin === "qwen" ? Math.sin(Math.PI * phase) : 0;
  return {
    key,
    bounce,
    x: x + sweep * 7.4,
    y: y + sweep * 1.1,
    intensity: (theme === "dark" ? 2.1 : 1.95) + sweep * 0.4,
    ambient: theme === "dark" ? 0.65 : 0.84,
  };
}

let phase = 0;
export function currentRoomLight() {
  const { skin, theme } = document.documentElement.dataset;
  return roomLight(skin, theme, phase);
}

export function applyRoomLight() {
  const { key, bounce, x } = currentRoomLight();
  const style = document.body.style;
  style.setProperty("--room-key", key);
  style.setProperty("--room-bounce", bounce);
  style.setProperty("--room-spot", `${Math.round(50 + 8 * x)}%`);
}

// The baked light already owns the clock. Publish only visible changes to
// the small lenses instead of invalidating styles on the entire dashboard.
export function reflectQwen(phaseValue) {
  if (phase === phaseValue) return;
  phase = phaseValue;
  const x = roomLight("qwen", "light", phase).x;
  const spot = `${Math.round((50 + 8 * x) / 3) * 3}%`;
  for (const rail of document.querySelectorAll("#presetButtons, #timelineModes, #detailModes, #comparisonSummary")) {
    if (!phase) rail.style.removeProperty("--sweep-spot");
    else if (rail.style.getPropertyValue("--sweep-spot") !== spot) rail.style.setProperty("--sweep-spot", spot);
  }
}
