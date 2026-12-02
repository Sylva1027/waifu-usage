// Columns are relative OKLCH lightness, chroma, blur radius (CSS px), halo alpha and optional stroke gain.
// Lightness sets ink/background contrast; SourceAlpha preserves fine strokes.
const tuning = {
  chatgpt: { light: [0.99, 0.92, 1.25, 0.23], dark: [0.9, 0.9, 1.55, 0.25] },
  claude: { light: [0.95, 0.89, 1.05, 0.22], dark: [0.89, 0.86, 1.35, 0.22] },
  gemini: { light: [0.97, 0.88, 1.2, 0.22], dark: [0.88, 0.85, 1.4, 0.22] },
  grok: { light: [0.78, 1.08, 1.15, 0.29, 1.3], dark: [0.9, 0.86, 1.15, 0.21] },
  kimi: { light: [0.93, 1.02, 1.25, 0.25], dark: [0.84, 0.82, 1.2, 0.2] },
  deepseek: { light: [0.66, 0.79, 1.45, 0.46, 1.6], dark: [0.89, 0.88, 1.3, 0.22] },
  qwen: { light: [0.95, 0.99, 1.2, 0.25], dark: [0.89, 0.89, 1.5, 0.24] },
  glm: { light: [1.02, 0.81, 1.05, 0.19], dark: [0.89, 0.85, 1.35, 0.22] },
};

const definitions = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
      <defs>
        <filter id="skin-accent-ink" color-interpolation-filters="sRGB" x="-3%" y="-3%" width="106%" height="106%">
          <feComponentTransfer in="SourceAlpha" result="lines"><feFuncA type="linear" id="skinInkStrength" slope="1" /></feComponentTransfer>
          <feFlood id="skinInkColor" />
          <feComposite in2="lines" operator="in" result="ink" />
          <feFlood id="skinGlowColor" />
          <feComposite in2="lines" operator="in" />
          <feGaussianBlur id="skinHaloBlur" stdDeviation="1" />
          <feComponentTransfer><feFuncA id="skinHaloStrength" type="linear" slope=".22" /></feComponentTransfer>
          <feMerge><feMergeNode /><feMergeNode in="ink" /></feMerge>
        </filter>
      </defs>
    </svg>`;

export function applySkinAccentInk(host, skin, theme) {
  let filter = document.getElementById("skin-accent-ink");
  if (!filter) {
    host.insertAdjacentHTML("beforebegin", definitions);
    filter = document.getElementById("skin-accent-ink");
  }
  const [lightness, chroma, radius, strength, strokeGain = 1] = tuning[skin][theme];
  filter.style.setProperty("--ink-lightness", lightness);
  filter.style.setProperty("--ink-chroma", chroma);
  document.querySelector("#skinHaloBlur").setAttribute("stdDeviation", radius);
  document.querySelector("#skinHaloStrength").setAttribute("slope", strength);
  document.querySelector("#skinInkStrength").setAttribute("slope", strokeGain);
}
