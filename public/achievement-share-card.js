import { ACHIEVEMENT_CONTENT, achievementCopy } from "./achievement-content.js";
import { achievementShareBackground } from "./achievement-share-art.js";
import { ACHIEVEMENT_SHARE_CONDITIONS, keepUnitsTogether } from "./achievement-share-conditions.js";
import { paletteDeclarations } from "./skins.js";
import { paintRibbon, ribbonField } from "./achievement-ribbon.js";
import { roomLight } from "./waifu-light.js";

const WIDTH = 960;
const HEIGHT = 1200;
const ROUNDNESS = (21 * WIDTH) / 475;
const COIN_SIZE = 1024;
const cardContents = `
  <div class="room"><img class="art" alt="" /></div>
  <div class="share-brand"></div>
  <time class="date"><span></span><strong></strong></time>
  <div class="ribbon"><img class="medal" alt="" /></div>
  <div class="story">
    <div class="story-copy">
      <div class="heading"><h2></h2></div>
      <p class="fact"></p>
      <p class="detail"></p>
    </div>
  </div>`;

// Fit the title, milestone and flavor together. Short names retain the
// generous scale of the study, longer translations get the full text column.
const STORY_STEPS = [
  [102, 42, 33, 36],
  [92, 41, 32, 32],
  [82, 40, 32, 29],
  [76, 39, 31, 26],
  [68, 37, 30, 23],
  [60, 35, 28, 21],
  [54, 33, 27, 18],
];

function setDate(element, date, english, timeZone) {
  const formatter = new Intl.DateTimeFormat(english ? "en-US" : "zh-CN", {
    timeZone,
    year: "numeric",
    month: english ? "short" : "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  element.dateTime = date.toISOString();
  element.querySelector("span").textContent = parts.year;
  element.querySelector("strong").textContent = english ? `${parts.month} ${parts.day}` : `${parts.month}.${parts.day}`;
}

function addSpan(parent, className, content) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = content;
  parent.append(span);
}

export function fitAchievementStory(card) {
  const story = card.querySelector(".story");
  const copy = story.querySelector(".story-copy");
  const heading = story.querySelector("h2");
  copy.style.removeProperty("--quote-offset");
  for (const [title, fact, detail, space] of STORY_STEPS) {
    copy.style.setProperty("--title-size", `${title}px`);
    copy.style.setProperty("--fact-size", `${fact}px`);
    copy.style.setProperty("--detail-size", `${detail}px`);
    copy.style.setProperty("--space", `${space}px`);
    if (title > 82 && heading.offsetHeight > 1.5 * title) continue;
    const remaining = story.clientHeight - copy.offsetHeight;
    if (remaining >= 0 && copy.scrollWidth <= story.clientWidth + 1) {
      // Spend only spare height on the gap so long translations retain their type size.
      copy.style.setProperty("--quote-offset", `${Math.min(24, remaining)}px`);
      break;
    }
  }
}

function setCopy(card, { copy, condition, date, english, timeZone }) {
  const [fact, qualifier] = condition;
  card.lang = english ? "en" : "zh-CN";
  const brand = card.querySelector(".share-brand");
  for (const part of document.querySelectorAll("h1 .brand-mark, h1 .brand-type")) brand.append(part.cloneNode(true));
  if (!brand.childElementCount) brand.textContent = "Waifu Usage";
  card.querySelector(".heading h2").textContent = copy.name;
  setDate(card.querySelector(".date"), date, english, timeZone);
  const factText = card.querySelector(".fact");
  factText.textContent = fact;
  if (qualifier) addSpan(factText, "qualifier", keepUnitsTogether(qualifier));
  const detail = card.querySelector(".detail");
  const flavor = copy.flavor.trimEnd();
  const byline = /^([\s\S]*[ \t\n])([—–-][ \t]+\S[^\r\n]*)$/u.exec(flavor);
  detail.textContent = byline ? byline[1] : flavor;
  if (byline) addSpan(detail, "detail-attribution", byline[2]);
}

async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function embedImage(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Share image HTTP ${response.status}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(blob);
  });
}

function cropCoin(rendered) {
  const flat = document.createElement("canvas");
  flat.width = flat.height = COIN_SIZE;
  const ctx = flat.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(rendered, 0, 0);
  const rgba = ctx.getImageData(0, 0, COIN_SIZE, COIN_SIZE).data;
  let left = COIN_SIZE;
  let right = -1;
  let top = COIN_SIZE;
  let bottom = -1;
  for (let y = 0; y < COIN_SIZE; y++) {
    for (let x = 0; x < COIN_SIZE; x++) {
      if (rgba[(y * COIN_SIZE + x) * 4 + 3] < 92) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top) throw new Error("Could not render badge");
  left = Math.max(0, left - 2);
  top = Math.max(0, top - 2);
  right = Math.min(COIN_SIZE - 1, right + 2);
  bottom = Math.min(COIN_SIZE - 1, bottom + 2);
  const cropped = document.createElement("canvas");
  cropped.width = right - left + 1;
  cropped.height = bottom - top + 1;
  cropped
    .getContext("2d")
    .drawImage(flat, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
  return cropped.toDataURL("image/png");
}

let coinRenderer;
async function renderCoin(image, grade, view) {
  const { badgeRenderer, createMedal, cardPose } = await import("./waifu-achievement-badge.js");
  if (!coinRenderer) {
    coinRenderer = badgeRenderer();
    coinRenderer.setSize(COIN_SIZE, COIN_SIZE, false);
  }
  const medal = createMedal(image, grade);
  try {
    medal.draw(coinRenderer, view.pose ?? cardPose, view.light);
    return cropCoin(coinRenderer.domElement);
  } finally {
    medal.dispose();
  }
}

window.addEventListener("pagehide", () => {
  coinRenderer?.dispose();
  coinRenderer = null;
});

async function medalImage(id, grade, view) {
  const source = await embedImage(`/assets/achievements/${id}/${grade}.webp`);
  try {
    return await renderCoin(await loadImage(source), grade, view);
  } catch {
    return source;
  }
}

let css;
function loadCss() {
  css ??= fetch(new URL("./achievement-share-card.css", import.meta.url))
    .then((response) => {
      if (!response.ok) throw new Error(`Share stylesheet HTTP ${response.status}`);
      return response.text();
    })
    .catch((error) => {
      css = null;
      throw error;
    });
  return css;
}

function rasterLayer(element) {
  const markup = new XMLSerializer().serializeToString(element);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  return loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
}

async function rasterize(card, stylesheet, field, key) {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${WIDTH}px;pointer-events:none;`;
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "closed" });
  const content = document.createElement("div");
  const style = document.createElement("style");
  style.textContent = stylesheet;
  content.append(style, card);
  root.append(content);
  document.body.append(host);
  let layers;
  let center;
  try {
    await Promise.all([...card.querySelectorAll("img")].map((image) => image.decode()));
    await document.fonts.ready;
    fitAchievementStory(card);
    const ribbon = card.querySelector(".ribbon");
    ribbon.style.width = `${field.width}px`;
    ribbon.style.height = `${field.height}px`;
    center = ribbon.offsetLeft;

    // Split at the glass plane. Both passes use the exact same native pixel grid.
    const back = content.cloneNode(false);
    const wall = card.cloneNode(false);
    wall.append(card.querySelector(".room"));
    back.append(style.cloneNode(true), wall);
    layers = Promise.all([rasterLayer(back), rasterLayer(content)]);
  } finally {
    host.remove();
  }
  const [background, foreground] = await layers;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(background, 0, 0);
  paintRibbon(ctx, field, center, key);
  ctx.drawImage(foreground, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("Could not encode share image"))), "image/png");
  });
}

// The proofing desk measures the same native layout without loading medal artwork.
export function createAchievementLayout({ id, grade, earnedAt, timeZone, locale, skinId, mode, glassPalette }) {
  const achievement = ACHIEVEMENT_CONTENT.find((entry) => entry.id === id);
  const level = achievement?.tiered ? ["bronze", "silver", "gold"].indexOf(grade) : grade === "stone" ? 0 : -1;
  const english = locale === "en-US" || locale === "en";
  const condition = ACHIEVEMENT_SHARE_CONDITIONS[id]?.[english ? "en" : "zh"]?.[level];
  const date = new Date(earnedAt);
  if (!achievement || !condition || !earnedAt || !Number.isFinite(date.getTime()))
    throw new TypeError("Missing earned achievement details");
  const theme = mode === "dark" ? "dark" : "light";
  const backgroundUrl = achievementShareBackground(skinId, theme);
  const card = document.createElement("article");
  card.className = "card skin-preview-scope";
  card.dataset.shareExport = "";
  card.dataset.skin = backgroundUrl ? skinId : "classic";
  card.dataset.mode = theme;
  card.dataset.previewTheme = theme;
  card.style.cssText = `width:${WIDTH}px;border-radius:${ROUNDNESS}px;box-shadow:none`;
  const palette = paletteDeclarations(card.dataset.skin, theme) ?? [];
  for (const [property, value] of [...palette, ...(glassPalette ?? [])]) {
    card.style.setProperty(property, value);
  }
  card.innerHTML = cardContents;
  setCopy(card, {
    copy: achievementCopy(achievement, locale),
    condition,
    date,
    timeZone,
    english,
  });
  return card;
}

export async function renderAchievementLayout(card, { id, grade, badgeView }, styles = loadCss()) {
  const { skin, mode } = card.dataset;
  const backgroundUrl = achievementShareBackground(skin, mode);
  const light = badgeView?.light ?? roomLight(skin, mode);
  const [stylesheet, background, medal, field] = await Promise.all([
    styles,
    backgroundUrl && embedImage(backgroundUrl),
    medalImage(id, grade, { ...badgeView, light }),
    ribbonField(),
  ]);
  if (background) card.querySelector(".art").src = background;
  else card.querySelector(".art").remove();
  card.querySelector(".medal").src = medal;
  return rasterize(card, stylesheet, field, light.key);
}

export async function renderAchievementShareCard(options) {
  return renderAchievementLayout(createAchievementLayout(options), options);
}
