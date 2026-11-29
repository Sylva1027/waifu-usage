// The approved share artwork belongs to Waifu. The release builder follows these asset URLs.
const backgrounds = {
  chatgpt: {
    light: "/assets/achievement-share/chatgpt/background-light.webp",
    dark: "/assets/achievement-share/chatgpt/background-dark.webp",
  },
  claude: {
    light: "/assets/achievement-share/claude/background-light.webp",
    dark: "/assets/achievement-share/claude/background-dark.webp",
  },
  deepseek: {
    light: "/assets/achievement-share/deepseek/background-light.webp",
    dark: "/assets/achievement-share/deepseek/background-dark.webp",
  },
  gemini: {
    light: "/assets/achievement-share/gemini/background-light.webp",
    dark: "/assets/achievement-share/gemini/background-dark.webp",
  },
  glm: {
    light: "/assets/achievement-share/glm/background-light.webp",
    dark: "/assets/achievement-share/glm/background-dark.webp",
  },
  grok: {
    light: "/assets/achievement-share/grok/background-light.webp",
    dark: "/assets/achievement-share/grok/background-dark.webp",
  },
  kimi: {
    light: "/assets/achievement-share/kimi/background-light.webp",
    dark: "/assets/achievement-share/kimi/background-dark.webp",
  },
  qwen: {
    light: "/assets/achievement-share/qwen/background-light.webp",
    dark: "/assets/achievement-share/qwen/background-dark.webp",
  },
};

export function achievementShareBackground(skinId, mode) {
  if (!Object.hasOwn(backgrounds, skinId) || (mode !== "light" && mode !== "dark")) return null;
  return backgrounds[skinId][mode];
}
