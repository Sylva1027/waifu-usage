import { SHARE_METRIC_DEFINITIONS as SHARE_METRICS } from "./share-metrics.js";
import { SHARE_PERIODS } from "./share-card-data.js";
import { escapeHtml } from "./html-utils.js";
import { portraitCardHtml, landscapeCardHtml, trendBarLabels } from "./share-landscape.js";
import { geminiSideInkDefs } from "./gemini-side-ink.js";
import { skinAssetUrl } from "./skins.js";

export { SHARE_METRIC_DEFINITIONS as SHARE_METRICS } from "./share-metrics.js";

export const DEFAULT_SHARE_METRICS = Object.freeze({
  portrait: Object.freeze(["cacheHit", "output"]),
  landscape: Object.freeze(["cacheHit", "output", "sessions", "models"]),
});

const resources = new Map();
const shareStylesUrl = new URL("./share-landscape.css", import.meta.url).href;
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

function prepareCardForExport(wrapper, background, width) {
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
    const dates = [...card.querySelectorAll(".s-chart svg text")];
    if (dates.length) {
      const width = dates[0].ownerSVGElement.viewBox.baseVal.width;
      const widest = Math.ceil(Math.max(...dates.map((date) => date.getComputedTextLength())));
      const positions = new Map(trendBarLabels(dates.length, width, widest).map(({ index, x }) => [index, x]));
      dates.forEach((date, index) => {
        if (positions.has(index)) date.setAttribute("x", positions.get(index));
        else date.remove();
      });
    }
    // Fit the period heading and each value with its unit in the actual export font.
    for (const slot of card.querySelectorAll("[data-fit]")) {
      const value = slot.firstElementChild;
      const available = slot.getBoundingClientRect().width;
      const natural = value.getBoundingClientRect().width;
      if (natural > available && available > 0) {
        const fontSize = Number.parseFloat(getComputedStyle(value).fontSize);
        value.style.fontSize = `${Math.floor((fontSize * available) / natural)}px`;
      }
    }
  } finally {
    host.remove();
  }
}

// Both layouts are rendered from one frozen snapshot of the dashboard and skin.
export async function renderShareCard({
  data,
  locale = "zh-CN",
  theme = "light",
  skinId = "classic",
  layout = "portrait",
  chart = "trend",
  metrics = DEFAULT_SHARE_METRICS[layout],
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
  if (layout === "landscape") character = landscapeCharacter;
  let backgroundUrl;
  if (Object.hasOwn(landscapeBackgrounds, skinId)) {
    if (layout === "landscape") backgroundUrl = landscapeBackgrounds[skinId][theme];
    else if (document.documentElement.dataset.edition === "waifu") {
      const { achievementShareBackground } = await import("./achievement-share-art.js");
      backgroundUrl = achievementShareBackground(skinId, theme);
    }
  }
  const [art, layoutCss, background] = await Promise.all([
    character ? resource(character.url, true) : null,
    resource(shareStylesUrl),
    backgroundUrl ? resource(backgroundUrl, true) : null,
  ]);
  const colours = [...palette, ...(glassPalette ?? [])].map(([key, value]) => `${key}:${value}`).join(";");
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
    // Align the visible ink independently of each PNG’s transparent canvas margins.
    const height = (layout === "landscape" ? 880 : 1250) / face.inkHeight;
    const width = (image.naturalWidth / image.naturalHeight) * height;
    const inkStyle = face.inkFilter ? `;filter:${escapeHtml(face.inkFilter)}` : "";
    if (layout === "landscape") {
      const left = 230 - width * face.face.faceX;
      const top = 146 - height * face.inkTop;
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
      artwork = `<div class="p-ornament"><img class="p-character" alt="" src="${escapeHtml(art)}" style="height:${height}px;top:${120 - height * face.inkTop}px;left:${812 - width * face.face.faceX}px${inkStyle}"/></div>`;
    }
  }
  if (isCurrent && !isCurrent()) return;
  const brand = document.querySelector("h1 .brand-mark")?.parentElement.innerHTML;
  const template = layout === "landscape" ? landscapeCardHtml : portraitCardHtml;
  const card = template({ data, english, theme, skinId, metrics, showCost, colours, artwork, chart, brand });
  const inkDefs = character?.displayParams.inkFilter ? geminiSideInkDefs : "";
  const html = `<div xmlns="http://www.w3.org/1999/xhtml"><style>${layoutCss}</style>${inkDefs}${card.replace("</article>", `${WATERMARK_HTML}</article>`)}</div>`;
  const [width, height] = layout === "landscape" ? [1440, 1080] : [1080, 1440];
  const wrapper = new DOMParser().parseFromString(html, "text/html").body.firstElementChild;
  prepareCardForExport(wrapper, background, width);
  const xml = new XMLSerializer().serializeToString(wrapper);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xml}</foreignObject></svg>`;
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
