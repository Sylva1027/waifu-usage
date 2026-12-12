import { geminiSideInkDefs } from "../../gemini-side-ink.js";
import { applySkinAccentInk } from "../../skin-accent-ink.js";
import { isCharacterSkin, skinAssetUrl, skinDisplayParams, skinFaceTarget } from "../../skins.js";

const VIEW_ORDER = ["side", "front"];

export function createSkinCharacters(layer) {
  const shell = document.querySelector(".shell");
  const images = new Map();
  const decoded = new Map();
  let preference;
  let theme;
  let loadSequence = 0;
  let positionFrame = 0;
  let trackingPositions = false;

  function clearFacePosition(image) {
    delete image.dataset.faceCentered;
    image.style.removeProperty("--skin-face-x");
    image.style.removeProperty("--skin-target-x");
  }

  /** Read existing board geometry only; all writes stay on fixed decorations. */
  function positionCharacters() {
    if (!layer || !shell || layer.dataset.skinCharacters !== "on") return;
    const viewport = layer.getBoundingClientRect();
    if (viewport.width <= 0) return;
    const board = shell.getBoundingClientRect();
    const boardLeft = Math.min(viewport.width, Math.max(0, board.left - viewport.left));
    const boardRight = Math.min(viewport.width, Math.max(boardLeft, board.right - viewport.left));
    // Finish both measurements before writing, so one image's transform cannot
    // interleave layout reads for its neighbour.
    const placements = [...images].map(([view, image]) => {
      const face = skinDisplayParams(preference.skinId, theme, view)?.face;
      const width = image.getBoundingClientRect().width;
      const desired = view === "side" ? boardLeft / 2 : (boardRight + viewport.width) / 2;
      const target = image.hasAttribute("src") ? skinFaceTarget(face, width, viewport.width, desired) : null;
      return { image, face, target };
    });
    for (const { image, face, target } of placements) {
      if (target === null) {
        clearFacePosition(image); // Unannotated/custom skins retain static positioning.
      } else {
        image.style.setProperty("--skin-face-x", `${face.faceX * 100}%`);
        image.style.setProperty("--skin-target-x", `${target}px`);
        image.dataset.faceCentered = "1";
      }
    }
  }

  function schedulePositions() {
    if (positionFrame) return;
    positionFrame = window.requestAnimationFrame(() => {
      positionFrame = 0;
      positionCharacters();
    });
  }

  function trackPositions() {
    if (trackingPositions) return;
    trackingPositions = true;
    window.addEventListener("resize", schedulePositions, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(schedulePositions);
      observer.observe(layer);
      if (shell) observer.observe(shell);
      // Intrinsic image changes affect width; transforms never affect observed
      // box size, so these position writes cannot cause an observer loop.
      for (const image of images.values()) observer.observe(image);
    }
  }

  function ensureImages() {
    if (images.size) return images;
    for (const view of VIEW_ORDER) {
      const image = document.createElement("img");
      image.alt = "";
      image.decoding = "async";
      image.dataset.view = view;
      // Hidden until this exact URL has decoded, so a stale or partial frame is
      // never shown (plan 4.1).
      image.dataset.loaded = "0";
      layer.appendChild(image);
      images.set(view, image);
    }
    trackPositions();
    return images;
  }

  /**
   * Decode one URL through the browser's real image pipeline.
   *
   * Successful decodes are cached by exact URL. Failures are evicted again, so a
   * transient error (offline blip, aborted request, missing file that appears
   * later) can be retried on the next apply instead of being remembered as
   * permanently broken for the rest of the session (P3.3 "recovery after error").
   */
  function decode(url) {
    if (decoded.has(url)) return decoded.get(url);
    const promise = new Promise((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve({ url, ok: true });
      probe.onerror = () => resolve({ url, ok: false });
      probe.src = url;
    }).then((result) => {
      if (!result.ok) decoded.delete(url);
      return result;
    });
    decoded.set(url, promise);
    return promise;
  }

  /**
   * Drop the artwork but keep the layer itself.
   *
   * `dataset.url` is cleared together with `src`: leaving it behind made the next
   * apply of the SAME skin/mode believe the source was still attached, so the
   * image was never re-added and the character silently disappeared while the DOM
   * still reported `loaded=1` (hide-then-show, classic-then-back, retry-after-error).
   */
  function clearImages() {
    for (const image of images.values()) {
      image.dataset.loaded = "0";
      image.removeAttribute("src");
      delete image.dataset.url;
      clearFacePosition(image);
    }
  }

  function apply(nextPreference, nextTheme) {
    preference = nextPreference;
    theme = nextTheme;
    const visible = isCharacterSkin(preference.skinId) && preference.showCharacters;
    layer.dataset.skinCharacters = visible ? "on" : "off";
    layer.dataset.skinOpacityLevel = preference.opacityLevel;
    layer.style.opacity = String(preference.opacity);
    if (!visible) {
      loadSequence += 1;
      clearImages();
      layer.removeAttribute("data-skin");
      return;
    }

    loadSequence += 1;
    const token = loadSequence;
    if (preference.opacityLevel === "max") applySkinAccentInk(layer, preference.skinId, theme);
    layer.dataset.skin = preference.skinId;
    const elements = ensureImages();

    for (const view of VIEW_ORDER) {
      const image = elements.get(view);
      const url = skinAssetUrl(preference.skinId, theme, view);
      if (!url) {
        // A missing view hides only that decoration; never borrow the other
        // mode's or another view's art to fill the gap.
        image.dataset.loaded = "0";
        image.removeAttribute("src");
        clearFacePosition(image);
        continue;
      }
      const attachedSrc = image.getAttribute("src");
      if (image.dataset.url === url && attachedSrc === url && image.dataset.loaded === "1") continue;
      if (image.dataset.url !== url || attachedSrc !== url) {
        // A different asset, or a source that was cleared/never attached (hide,
        // classic, or a previous failure): (re)attach it so the same skin/mode can
        // come back instead of staying blank while reporting success.
        image.dataset.loaded = "0";
        image.dataset.url = url;
        image.src = url;
      }
      // Per-image display parameters (measured ink box, P3.1). Applied as local
      // custom properties so the stylesheet owns the actual geometry and no
      // layout-affecting value is written inline.
      const params = skinDisplayParams(preference.skinId, theme, view);
      if (params?.inkFilter) {
        if (!document.getElementById("gemini-side-detail")) layer.insertAdjacentHTML("beforebegin", geminiSideInkDefs);
        image.style.setProperty("--skin-ink-filter", params.inkFilter);
      } else image.style.removeProperty("--skin-ink-filter");
      if (params) {
        image.style.setProperty("--skin-scale", String(params.scale));
        image.style.setProperty("--skin-anchor-x", `${params.anchorX * 100}%`);
        image.dataset.skinScale = String(params.scale);
      } else {
        image.style.removeProperty("--skin-scale");
        image.style.removeProperty("--skin-anchor-x");
        delete image.dataset.skinScale;
      }
      decode(url).then(async (result) => {
        // Discard anything that resolved after a newer apply, or for a source the
        // layer no longer wants.
        if (token !== loadSequence || image.dataset.url !== url) return;
        let ready = result.ok;
        if (ready) {
          try {
            // The cached probe can finish before this DOM image. Await the
            // actual pixels so its width and face position are ready before paint.
            await image.decode();
          } catch {
            ready = false;
          }
        }
        if (token !== loadSequence || image.dataset.url !== url) return;
        if (ready) {
          positionCharacters();
          image.dataset.loaded = "1";
        } else {
          image.dataset.loaded = "0";
          image.removeAttribute("src");
          // Forget the failed URL as well, so the next apply re-attaches and
          // retries it rather than skipping it as "already current".
          delete image.dataset.url;
          decoded.delete(url);
          clearFacePosition(image);
        }
      });
    }
    schedulePositions();
  }

  return apply;
}
