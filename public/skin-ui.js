import {
  DEFAULT_SKIN_PREFERENCE,
  PALETTE_CSS_VAR_NAMES,
  SKIN_PREFERENCE_KEY,
  SKIN_PREFERENCE_VERSION,
  SKINS,
  isRetiredCharacterSkin,
  normalizeSkinPreference,
  paletteDeclarations,
  serializeSkinPreference,
} from "./skins.js";

export { SKINS };
export { createSkinPicker } from "./skin-picker.js";

function storageRead(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage can be blocked entirely; the dashboard must still work.
    return null;
  }
}

function storageWrite(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function createSkinRuntime({ registry, onChange, persistChanges = true } = {}) {
  const byId = new Map(registry.map((skin) => [skin.id, skin]));
  const classicId = registry.find((skin) => skin.isClassic)?.id || registry[0]?.id;

  let preference = { ...DEFAULT_SKIN_PREFERENCE, skinId: classicId };

  function skinFor(id) {
    return byId.get(id) || byId.get(classicId);
  }

  function isCharacter(skinId) {
    return Boolean(skinFor(skinId)) && !skinFor(skinId).isClassic;
  }

  /** Normalisation is owned by the registry; the runtime only reads its result. */
  function normalize(raw) {
    const source = normalizeSkinPreference(raw);
    // A skin id the registry no longer knows about degrades to no-skin, keeping
    // the rest of the validated preference intact.
    return { ...source, skinId: byId.has(source.skinId) ? source.skinId : classicId };
  }

  function persist() {
    storageWrite(SKIN_PREFERENCE_KEY, serializeSkinPreference(preference));
  }

  function restore() {
    const raw = storageRead(SKIN_PREFERENCE_KEY);
    if (raw === null || raw === "") return preference;
    try {
      const saved = JSON.parse(raw);
      preference = normalize(saved);
      if (
        saved?.version === SKIN_PREFERENCE_VERSION &&
        (isRetiredCharacterSkin(saved.skinId) || (persistChanges && saved.opacityLevel !== preference.opacityLevel))
      ) {
        persist();
      }
    } catch {
      // Corrupt JSON falls back to the no-skin default rather than throwing.
      preference = normalize(null);
    }
    return preference;
  }

  function apply() {
    const root = document.documentElement;
    root.dataset.skin = preference.skinId;
    for (const name of PALETTE_CSS_VAR_NAMES) root.style.removeProperty(name);
    const palette = isCharacter(preference.skinId) ? paletteDeclarations(preference.skinId, currentTheme()) : null;
    if (palette) {
      for (const [name, value] of palette) root.style.setProperty(name, value);
    }
  }

  function setPreference(patch) {
    const previous = preference.skinId;
    preference = normalize({ ...preference, ...patch });
    if (persistChanges) persist();
    // Character visibility belongs to the share artwork, not the room palette.
    if (previous !== preference.skinId) apply();
    if (onChange) onChange(preference, { previousSkinId: previous });
    return preference;
  }

  function setSkin(skinId) {
    return setPreference({ skinId: byId.has(skinId) ? skinId : classicId });
  }

  function setShowCharacters(show) {
    return setPreference({ showCharacters: Boolean(show) });
  }

  /** Return to the no-skin state without touching the user's other settings. */
  function resetToClassic() {
    return setPreference({ skinId: classicId });
  }

  return {
    getPreference: () => ({ ...preference }),
    getSelectableSkins: () => [...registry],
    restore,
    apply,
    handleThemeChange: apply,
    setSkin,
    setShowCharacters,
    resetToClassic,
    isCharacter,
    paletteFor: (skinId, mode) => skinFor(skinId)?.variants?.[mode]?.palette ?? null,
  };
}

/**
 * Expose the runtime for browser-driven audits. Deliberately a plain object on
 * window rather than a module export, so the offline snapshot can reach it too.
 */
export function installSkinTestHook(runtime, picker) {
  if (typeof window === "undefined") return;
  window.__skinTestHook = {
    selectSkin: (id) => runtime.setSkin(id),
    setShowCharacters: (value) => runtime.setShowCharacters(value),
    resetToClassic: () => runtime.resetToClassic(),
    getPreference: () => runtime.getPreference(),
    getSelectableSkins: () => runtime.getSelectableSkins().map((skin) => skin.id),
    openPicker: () => picker?.open(),
    closePicker: () => picker?.close(),
    isPickerOpen: () => picker?.isOpen() ?? false,
  };
}
