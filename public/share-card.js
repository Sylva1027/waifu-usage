import {
  SHARE_METRIC_DEFINITIONS as SHARE_METRICS,
  shareMetricParts,
  shareTokenParts as tokenParts,
} from "./share-metrics.js";
import { sharePeriodLabel, SHARE_PERIODS } from "./share-card-data.js";
import { escapeHtml } from "./html-utils.js";
import { compactCurrency, landscapeCardHtml } from "./share-landscape.js";
import { geminiSideInkDefs } from "./gemini-side-ink.js";
import { skinAssetUrl } from "./skins.js";

export { SHARE_METRIC_DEFINITIONS as SHARE_METRICS } from "./share-metrics.js";

const resources = new Map();
const stylesUrl = new URL("./styles.css", import.meta.url).href;
const glassStylesUrl = new URL("./waifu-motion-glass.css", import.meta.url).href;
const landscapeStylesUrl = new URL("./share-landscape.css", import.meta.url).href;
const kimiPaperUrls = {
  light: new URL("./skin-ambient/kimi/paper-light.webp", import.meta.url).href,
  dark: new URL("./skin-ambient/kimi/dark/paper-dark.webp", import.meta.url).href,
};
const kimiSideMaskUrl = new URL("./skin-ambient/kimi/dark/occlusion-side.webp", import.meta.url).href;
const landscapeBackgrounds = {
  chatgpt: {
    light: "/assets/usage-share/chatgpt/landscape-light.webp",
    dark: "/assets/usage-share/chatgpt/landscape-dark.webp",
  },
  deepseek: {
    light: "/assets/usage-share/deepseek/landscape-light.webp",
    dark: "/assets/usage-share/deepseek/landscape-dark.webp",
  },
  kimi: {
    light: "/assets/usage-share/kimi/landscape-light.webp",
    dark: "/assets/usage-share/kimi/landscape-dark.webp",
  },
  grok: {
    light: "/assets/usage-share/grok/landscape-light.webp",
    dark: "/assets/usage-share/grok/landscape-dark.webp",
  },
  claude: {
    light: "/assets/usage-share/claude/landscape-light.webp",
    dark: "/assets/usage-share/claude/landscape-dark.webp",
  },
  glm: {
    light: "/assets/usage-share/glm/landscape-light.webp",
    dark: "/assets/usage-share/glm/landscape-dark.webp",
  },
  gemini: {
    light: "/assets/usage-share/gemini/landscape-light.webp",
    dark: "/assets/usage-share/gemini/landscape-dark.webp",
  },
  qwen: {
    light: "/assets/usage-share/qwen/landscape-light.webp",
    dark: "/assets/usage-share/qwen/landscape-dark.webp",
  },
};
// Inline the approved mark so standalone exports do not depend on the dialog DOM.
const WATERMARK_HTML = `<div class="share-watermark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21v-3c-4 1-4-2-5-2m13 5v-4c0-1-.4-1.7-1-2 3-.4 6-1.4 6-6a5 5 0 0 0-1.5-3.5c.2-1 .2-2-.5-3-1.5 0-3 1-3.5 1.5a13 13 0 0 0-7 0C8 3.5 6.5 2.5 5 2.5c-.7 1-.7 2-.5 3A5 5 0 0 0 3 9c0 4.6 3 5.6 6 6-.6.3-1 1-1 2" /></svg><span>waifu-usage</span></div>`;

function asDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function resource(url, dataUrl = false) {
  const key = `${dataUrl ? "image" : "text"}:${url}`;
  if (!resources.has(key)) {
    const pending = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error("Could not load share-card resource");
        return dataUrl ? response.blob().then(asDataUrl) : response.text();
      })
      .catch((error) => {
        resources.delete(key);
        throw error;
      });
    resources.set(key, pending);
  }
  return resources.get(key);
}

async function decodedImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function prepareCardForExport(wrapper, background, width) {
  const card = wrapper.querySelector("article");
  if (background) {
    card.setAttribute("data-share-art", "");
    card.style.backgroundImage = `url("${background}")`;
  }
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;pointer-events:none`;
  host.attachShadow({ mode: "closed" }).append(wrapper);
  document.body.append(host);
  try {
    // Measure the formatted number and its unit together in the actual export font.
    for (const slot of card.querySelectorAll(".p-readout, .s-readout")) {
      const value = slot.querySelector("strong");
      const available = slot.getBoundingClientRect().width;
      const natural = value.getBoundingClientRect().width;
      if (natural > available && available > 0) {
        const fontSize = Number.parseFloat(getComputedStyle(value).fontSize);
        value.style.fontSize = `${Math.floor((fontSize * available) / natural)}px`;
      }
    }
    if (!background) return "";
    const { staticFrameFilter } = await import("./waifu-frame-glass.js");
    return [...card.querySelectorAll(".p-panel, .s-panel")]
      .map((panel, index) => {
        const name = `usage-${index}`;
        const { width, height } = panel.getBoundingClientRect();
        panel.style.backdropFilter = `url(#mg-frame-${name})`;
        return staticFrameFilter(name, width, height);
      })
      .join("");
  } finally {
    host.remove();
  }
}

function metricHtml(id, english, data) {
  const metric = SHARE_METRICS.find((item) => item.id === id);
  const value = shareMetricParts(id, data.metricValues);
  const unit = value[1] ? `<small${value[1] === "%" ? "" : ' class="p-token-unit"'}>${value[1]}</small>` : "";
  return `<section class="p-metric p-panel"><span class="p-label">${english ? metric.en : metric.zh}</span><div class="p-readout"><strong>${value[0]}${unit}</strong></div></section>`;
}

/**
 * Render the approved portrait or R04 landscape from the same dashboard snapshot.
 * Palettes and optional artwork come from the caller. cacheHitRate is a fraction;
 * unavailable metrics are null. glassPalette captures the clicked material and wallpaper.
 */
export async function renderShareCard({
  data,
  locale = "zh-CN",
  theme = "light",
  skinId = "classic",
  layout = "portrait",
  chart = "trend",
  metrics = layout === "landscape" ? ["cached", "output", "input", "cacheHit"] : ["cacheHit", "output"],
  showCost = false,
  palette = [],
  glassPalette = null,
  character = null,
  landscapeCharacter = character,
  isCurrent,
  onRasterized,
}) {
  if (!data?.totals || !SHARE_PERIODS.includes(data.period)) throw new Error("Unsupported share period");
  if (!["light", "dark"].includes(theme)) throw new Error("Unsupported share theme");
  if (!["portrait", "landscape"].includes(layout)) throw new Error("Unsupported share layout");
  if (!["trend", "harnesses", "composition"].includes(chart)) throw new Error("Unsupported share chart");
  if (
    metrics.length > (layout === "landscape" ? 4 : 2) ||
    new Set(metrics).size !== metrics.length ||
    metrics.some((id) => !SHARE_METRICS.some((metric) => metric.id === id))
  ) {
    throw new Error("Expected different share metrics for the selected layout");
  }
  const english = locale.startsWith("en");
  const period = sharePeriodLabel(data, english);
  if (layout === "landscape") character = landscapeCharacter;
  let backgroundUrl;
  if (Object.hasOwn(landscapeBackgrounds, skinId)) {
    if (layout === "landscape") backgroundUrl = landscapeBackgrounds[skinId][theme];
    else if (document.documentElement.dataset.edition === "waifu") {
      const { achievementShareBackground } = await import("./achievement-share-art.js");
      backgroundUrl = achievementShareBackground(skinId, theme);
    }
  }
  const [productionCss, glassCss, art, layoutCss, background] = await Promise.all([
    resource(stylesUrl),
    resource(glassStylesUrl),
    character ? resource(character.url, true) : null,
    layout === "landscape" ? resource(landscapeStylesUrl) : CARD_CSS,
    backgroundUrl ? resource(backgroundUrl, true) : null,
  ]);
  const colours = [...palette, ...(glassPalette ?? [])].map(([key, value]) => `${key}:${value}`).join(";");
  const total = tokenParts(data.totals.total);
  const rows = data.models.slice(0, 5);
  const maximum = Math.max(0, ...rows.map((row) => row.total));
  const bars = rows
    .map((row) => {
      const value = tokenParts(row.total);
      const width = maximum > 0 ? Math.max(0, (row.total / maximum) * 100) : 0;
      return `<div class="bar-row"><div class="bar-label"><span class="bar-name">${escapeHtml(row.name)}</span><span class="bar-value">${value.join("")}</span></div><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div></div>`;
    })
    .join("");
  let artwork = "";
  if (character) {
    let image;
    try {
      image = await decodedImage(art);
    } catch (error) {
      // Do not preserve a failed image decode across the user's next attempt.
      resources.delete(`image:${character.url}`);
      throw error;
    }
    const face = character.displayParams;
    // Position visible ink, not transparent canvas margins: head at 72px, feet at 1080px.
    const height = layout === "landscape" ? (1080 - 72) / face.inkHeight : (1180 * face.scale) / 1.0091;
    const width = (image.naturalWidth / image.naturalHeight) * height;
    const inkStyle = face.inkFilter ? `;filter:${escapeHtml(face.inkFilter)}` : "";
    if (layout === "landscape") {
      const left = 230 - width * face.face.faceX;
      const top = 72 - height * face.inkTop;
      if (skinId === "kimi" && character.url === skinAssetUrl("kimi", theme, "side")) {
        // The score is baked into the backdrop. Restore clean paper inside the line-art silhouette.
        const [paper, mask] = await Promise.all([
          resource(kimiPaperUrls[theme], true),
          resource(kimiSideMaskUrl, true),
        ]);
        artwork = `<div class="s-character-paper" style="background-image:url('${paper}');mask:url('${mask}') ${left}px ${top}px / ${width}px ${height}px no-repeat"></div>`;
      }
      artwork += `<img class="s-character" alt="" src="${escapeHtml(art)}" style="height:${height}px;left:${left}px;top:${top}px${inkStyle}"/>`;
    } else {
      artwork = `<div class="p-ornament"><img class="p-character" alt="" src="${escapeHtml(art)}" style="height:${height}px;left:${812.2 - width * face.face.faceX}px${inkStyle}"/></div>`;
    }
  }
  if (isCurrent && !isCurrent()) return;
  const cost = data.cost;
  const heading = english ? "Model Usage" : "模型用量";
  const periodLabel = `<span class="p-period">${escapeHtml(period)}</span>`;
  const fee =
    showCost && Number.isFinite(cost?.amount)
      ? `<div class="p-fee">${english ? "API estimate" : "API 估算"}<span>${compactCurrency(cost.amount, cost.currency)}</span></div>`
      : "";
  const card =
    layout === "landscape"
      ? landscapeCardHtml({ data, english, theme, skinId, metrics, showCost, colours, artwork, chart })
      : `<article class="p-card skin-preview-scope${character ? "" : " no-character classic-hybrid"}" data-preview-theme="${theme}" data-preview-skin="${escapeHtml(skinId)}" style="${escapeHtml(colours)}" lang="${english ? "en" : "zh-CN"}">${artwork}<section class="p-hero p-panel v05"><div class="p-heading">${heading}</div>${periodLabel}<div class="p-hero-display"><div class="p-number"><strong>${total[0]}</strong><span>${total[1]}</span></div></div>${fee}</section><div class="p-lower"><div class="p-data">${rows.length ? `<section class="p-models p-panel"><div class="p-model-tray">${bars}</div></section>` : ""}${metrics.length ? `<div class="p-metrics">${metrics.map((id) => metricHtml(id, english, data)).join("")}</div>` : ""}</div></div></article>`;
  const inkDefs = character?.displayParams.inkFilter ? geminiSideInkDefs : "";
  const html = `<div xmlns="http://www.w3.org/1999/xhtml"><style>${productionCss}${glassCss}${WATERMARK_CSS}${layoutCss}${GLASS_CSS}</style>${inkDefs}${card.replace("</article>", `${WATERMARK_HTML}</article>`)}</div>`;
  const [width, height] = layout === "landscape" ? [1440, 1080] : [1080, 1440];
  const wrapper = new DOMParser().parseFromString(html, "text/html").body.firstElementChild;
  const filters = await prepareCardForExport(wrapper, background, width);
  const xml = new XMLSerializer().serializeToString(wrapper);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${filters}</defs><foreignObject x="0" y="0" width="${width}" height="${height}">${xml}</foreignObject></svg>`;
  const image = await decodedImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  if (isCurrent && !isCurrent()) return;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas rendering is unavailable");
  context.drawImage(image, 0, 0);
  onRasterized?.(canvas);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG generation failed"))), "image/png");
  });
}

const WATERMARK_CSS = `
.share-watermark{position:absolute;top:18px;left:50%;transform:translateX(-50%);z-index:2;display:flex;align-items:center;gap:10px;height:28px;font-size:24px;font-weight:450;line-height:28px;letter-spacing:.15px;white-space:nowrap;color:color-mix(in srgb,var(--muted) 32%,var(--bg));pointer-events:none}
.share-watermark svg{width:28.75px;height:28.75px;flex:none;stroke:currentColor;stroke-width:1.6;fill:none;stroke-linecap:round;stroke-linejoin:round}
`;

// The PNG is a separate SVG document. Paint the clicked dashboard's resting material from its captured CSS values.
const GLASS_CSS = `
.p-card, .s-card {
  --share-accent: color-mix(in srgb, var(--blue) 78%, var(--ink));
  background-color: var(--glass-wallpaper-base, var(--bg));
  background-image: var(--glass-wallpaper, none);
}
[data-preview-skin="classic"]:is(.p-card, .s-card) { --share-accent: var(--ink); }
[data-share-art]:is(.p-card, .s-card) {
  background-size: cover;
  background-position: center;
}
.p-card[data-preview-skin="gemini"][data-share-art] { background-position: left center; }
.p-card[data-preview-skin="qwen"][data-share-art] {
  background-position: 15% center;
  background-color: var(--bg);
}
[data-share-art] .share-watermark { color: var(--muted); }
[data-share-art] :is(.p-panel, .s-panel) {
  background: color-mix(in srgb, var(--glass-pigment) 36%, transparent);
}
/* DeepSeek's daylight ocean is dark blue beneath the exposed line art and credit. */
[data-preview-skin="deepseek"][data-preview-theme="light"][data-share-art] {
  & :is(.p-character, .s-character) { filter: invert(1); opacity: .78; }
  & .share-watermark { color: var(--bg); }
  & :is(.p-panel, .s-panel) { background-color: color-mix(in srgb, var(--glass-pigment) 54%, transparent); }
}
[data-preview-skin="kimi"][data-share-art] :is(.p-models, .p-hero, .s-models, .s-hero) {
  background-color: color-mix(in srgb, var(--glass-pigment) 56%, transparent);
}
[data-preview-skin="gemini"] :is(.p-models, .s-models),
.p-card[data-preview-skin="grok"]:not(.no-character) .p-models {
  background-image: linear-gradient(to right, transparent 55%, color-mix(in srgb, var(--bg) 72%, transparent) 82%);
}
[data-preview-skin="gemini"] :is(.p-models, .s-models) :is(.bar-value, .s-value),
.p-card[data-preview-skin="grok"]:not(.no-character) .bar-value { color: var(--ink); }
/* The date crosses the chessboard, and the leather clasp sits behind the character layout's metrics. */
.p-card[data-preview-skin="grok"] .p-hero {
  background-image: linear-gradient(to left, color-mix(in srgb, var(--bg) 68%, transparent) 12%, transparent 52%);
}
.p-card[data-preview-skin="grok"]:not(.no-character) .p-metric {
  background-image: linear-gradient(105deg, color-mix(in srgb, var(--bg) 62%, transparent) 38%, transparent);
}
[data-preview-skin="classic"] .share-watermark { color: color-mix(in srgb, var(--ink) 38%, transparent); }
.p-card:not([data-preview-skin="classic"]) .p-heading {
  text-shadow:
    -1px -1px 1px color-mix(in srgb, var(--glass-shadow-tint) 54%, transparent),
    1px 1px 1px color-mix(in srgb, var(--glass-highlight-tint) 60%, transparent);
}
.p-card[data-preview-theme="dark"]:not([data-preview-skin="classic"]) .p-heading {
  text-shadow:
    -1px -1px 1px color-mix(in srgb, var(--glass-shadow-tint) 72%, transparent),
    1px 1px 1px color-mix(in srgb, var(--glass-highlight-tint) 40%, transparent);
}
.p-panel, .s-panel {
  background: var(--glass-face);
  box-shadow: inset 0 1px 0 var(--glass-rim-light), inset 0 0 0 1px var(--glass-rim-shade),
    0 8px 20px -14px var(--glass-cast);
}
.p-panel::before, .s-panel::before {
  content: "";
  position: absolute;
  top: 0;
  inset-inline: 9%;
  height: 2px;
  background: var(--glass-window-reflection);
}
.p-card .bar-track, .s-track, .s-stack, .h-ribbon {
  background: var(--glass-well);
  box-shadow: none;
}
.v05 .p-hero-display::before, .s-heading::after, .s-chart-title::after {
  content: "";
  position: absolute;
  height: 1px;
  background: var(--glass-divider);
}
`;

const CARD_CSS = `
*{box-sizing:border-box}
.p-period{position:absolute;top:34px;right:36px;font-size:28px;line-height:34px;font-weight:400;color:var(--muted);white-space:nowrap}
.p-card{position:relative;isolation:isolate;overflow:hidden;width:1080px;height:1440px;padding:72px;background:var(--bg);color:var(--ink);font-family:var(--ui-font-sans);font-variant-numeric:lining-nums tabular-nums;display:grid;grid-template-rows:290px 1fr;gap:36px}
.p-ornament{position:absolute;inset:0;overflow:visible;pointer-events:none;z-index:0}.p-character{position:absolute;left:510px;top:355px;height:1180px;width:auto;max-width:none;opacity:.66}
.p-panel{position:relative;z-index:1;border-radius:36px;}
.p-hero{padding:28px}.p-heading{height:46px;line-height:46px;padding-left:8px;font-size:38px;font-weight:550;color:var(--muted)}.p-hero-display{height:176px;margin-top:12px;padding:0 16px;border-radius:24px;display:flex;align-items:center}.p-number{display:flex;align-items:baseline;gap:15px;line-height:1.15;white-space:nowrap}.p-number>strong{font-size:122px;letter-spacing:-4px;font-weight:700}.p-number>span{font-size:58px;font-weight:550;color:var(--muted)}
.p-lower{position:relative;display:grid;grid-template-columns:520px 1fr;gap:36px;min-height:0}.p-data{display:grid;align-content:start;gap:36px;min-height:0}.p-models{padding:24px}.p-model-tray{display:grid;grid-auto-rows:94px;min-height:0}.p-card .bar-row{display:flex;flex-direction:column;justify-content:center;gap:0;padding:10px 12px;min-height:0;position:relative;outline:none}.p-card .bar-label{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0;line-height:1.3;margin:0}.p-card .bar-name{font-size:35px;font-weight:600;letter-spacing:-.4px;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto}.p-card .bar-value{font-size:31px;font-weight:550;letter-spacing:-.5px;color:var(--muted);flex:0 0 auto;white-space:nowrap}.p-card .bar-track{width:100%;height:12px;margin-top:10px;flex:0 0 12px;border-radius:99px;overflow:hidden}.p-card .bar-fill{height:100%;border-radius:inherit;background:var(--blue);opacity:.82}
.p-metrics {
  display: grid;
  grid-auto-rows: 190px;
  width: 65%;
  gap: 36px;
}
.p-metric {
  min-width: 0;
  padding: 24px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
}
.p-label {
  font-size: 32px;
  font-weight: 500;
  line-height: 1.18;
  color: var(--muted);
  overflow-wrap: anywhere;
  text-wrap: pretty;
}
.p-number > strong, .p-readout { color: var(--share-accent); }
.p-readout { line-height: 1; }
.p-readout > strong {
  display: inline-block;
  font-size: 63px;
  font-weight: 650;
  line-height: 1.1;
  letter-spacing: -.024em;
  white-space: nowrap;
}
.p-readout small {
  font-size: .54em;
  margin-left: .2em;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--muted);
}
.p-readout .p-token-unit { font-size: .48em; }
.v05 .p-hero-display{position:relative;background:transparent;padding-left:8px}.v05 .p-hero-display::before{left:8px;right:8px;top:0}
.p-data,.p-model-tray{grid-template-columns:minmax(0,1fr);min-width:0}.p-models,.bar-row{min-width:0}.p-card.no-character .p-lower{grid-template-columns:minmax(0,1fr)}
.classic-hybrid {
  padding: 0 160px 40px;
  grid-template-rows: 290px;
  align-content: center;
  gap: 32px;
}
.classic-hybrid .p-lower:has(.p-data:empty) { display: none; }
.classic-hybrid .p-data { gap: 24px; }
.classic-hybrid .p-metrics {
  width: 100%;
  grid-auto-flow: column;
  grid-auto-rows: minmax(140px, auto);
  /* Keep 65% of the former two-column tile width, including its original gutter. */
  grid-auto-columns: calc((100% - 36px) / 2 * .65);
  justify-content: center;
  gap: 24px;
}
.classic-hybrid .p-metric {
  padding: 16px 22px;
  border-radius: 26px;
  gap: 6px;
}
.classic-hybrid .p-label { font-size: 26px; }
.classic-hybrid .p-readout > strong { font-size: 56px; }
.p-fee{position:absolute;right:36px;bottom:36px;z-index:1;display:flex;flex-direction:column;align-items:flex-end;gap:8px;color:var(--muted);font-size:25px;font-weight:450;line-height:1;white-space:nowrap;text-box-trim:trim-both;text-box-edge:cap alphabetic}.p-fee span{font-size:36px;font-weight:500;letter-spacing:-.02em;text-box-trim:trim-both;text-box-edge:cap alphabetic}
`;
