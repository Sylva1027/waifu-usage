const maskDirectories = {
  glm: new URL("./glm-ambient/", import.meta.url),
  kimi: new URL("./kimi-ambient/dark/", import.meta.url),
};

export function alignPortraitMasks(art, portraits, skin) {
  if (!art.isConnected) return;
  const masks = [];
  if (portraits?.dataset.skin === skin && Number(getComputedStyle(portraits).opacity) > 0) {
    for (const image of portraits.querySelectorAll('img[data-loaded="1"]')) {
      const { x, y, width, height } = image.getBoundingClientRect();
      if (!width || !height || getComputedStyle(image).visibility !== "visible") continue;
      const url = new URL(`occlusion-${image.dataset.view}.webp`, maskDirectories[skin]);
      masks.push(`url("${url}") ${x}px ${y}px / ${width}px ${height}px no-repeat add`);
    }
  }
  art.style.mask = masks.length ? ["linear-gradient(white, white) subtract", ...masks].join(", ") : "none";
}

export function startStagePortraitMasks(portraits) {
  function align() {
    const bands = document.querySelector("#glm-ambient .glm-bands");
    if (bands) alignPortraitMasks(bands, portraits, "glm");
    const score = document.querySelector("#kimi-ambient .kimi-engraving");
    if (score) alignPortraitMasks(score, portraits, "kimi");
  }

  const changes = new MutationObserver(align);
  // The scene mounts asynchronously, sometimes after the portraits have decoded.
  changes.observe(document.body, { childList: true, subtree: true });
  changes.observe(portraits, {
    attributes: true,
    subtree: true,
    attributeFilter: ["style", "data-loaded", "data-skin", "data-skin-characters", "data-face-centered"],
  });
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-layout"] });
  new ResizeObserver(align).observe(portraits);
}
