import { normalizeSkinPreference, SKIN_PREFERENCE_KEY } from "../../skins.js";
import { createSkinCharacters } from "./skin-characters.js";

const root = document.documentElement;
const draw = createSkinCharacters(document.getElementById("skinCharacters"));
const style = document.createElement("link");
style.rel = "stylesheet";
style.href = new URL("./skin-characters.css", import.meta.url).href;
document.head.append(style);

function sync() {
  let preference = window.__skinTestHook?.getPreference();
  if (!preference) {
    try {
      preference = normalizeSkinPreference(JSON.parse(localStorage.getItem(SKIN_PREFERENCE_KEY)));
    } catch {
      preference = normalizeSkinPreference(null);
    }
  }
  draw(preference, root.dataset.theme === "dark" ? "dark" : "light");
}

new MutationObserver(sync).observe(root, { attributeFilter: ["data-skin", "data-theme"] });
sync();
