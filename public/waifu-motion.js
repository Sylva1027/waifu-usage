export function setupMotionGlass() {
  const root = document.body;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const options = { signal: events.signal };
  // CSS.supports alone also accepts this syntax in engines that never render it.
  const refraction =
    "userAgentData" in navigator && "IntersectionObserver" in window && CSS.supports("backdrop-filter", "url(#glass)");
  let timelineIndicator;
  let presetIndicator;
  let currencyIndicator;
  let opacityIndicator;
  let pageHidden = false;
  let controls;
  let frameGlass;
  let framesLoading = false;
  let controlsLoading = false;

  const visible = () => !events.signal.aborted && !document.hidden && !pageHidden;
  const wantsMotion = () =>
    visible() &&
    !reduced.matches &&
    (timelineIndicator?.isConnected ||
      presetIndicator?.isConnected ||
      currencyIndicator?.isConnected ||
      opacityIndicator?.isConnected);
  function updateMotion() {
    if (!wantsMotion()) {
      controls?.destroy();
      controls = undefined;
    } else if (!controls && !controlsLoading) {
      controlsLoading = true;
      import("./waifu-motion-controls.js")
        .then(({ mountControls }) => {
          if (!wantsMotion()) return;
          controls = mountControls(timelineIndicator, presetIndicator, currencyIndicator, opacityIndicator);
          controls.attachFrames(root, frameGlass);
        })
        .catch(() => {})
        .finally(() => {
          controlsLoading = false;
        });
    }
  }
  function sync() {
    updateMotion();
    if (!refraction) return;
    if (!visible()) {
      frameGlass?.destroy();
      frameGlass = undefined;
    } else if (!frameGlass && !framesLoading) {
      framesLoading = true;
      import("./waifu-frame-glass.js")
        .then(({ mountFrameGlass }) => {
          if (!visible()) return;
          frameGlass = mountFrameGlass(root);
          controls?.attachFrames(root, frameGlass);
        })
        .catch(() => {})
        .finally(() => {
          framesLoading = false;
        });
    }
  }
  function refreshControls() {
    const nextTimeline = document.querySelector("#timelineModes > [data-motion-indicator]");
    const nextPreset = document.querySelector("#presetButtons > [data-motion-indicator]");
    const nextCurrency = document.querySelector("#pricingCurrency > [data-motion-indicator]");
    const nextOpacity = document.querySelector("#skinOpacity > [data-motion-indicator]");
    if (
      nextTimeline === timelineIndicator &&
      nextPreset === presetIndicator &&
      nextCurrency === currencyIndicator &&
      nextOpacity === opacityIndicator
    )
      return;
    controls?.destroy();
    controls = undefined;
    timelineIndicator = nextTimeline;
    presetIndicator = nextPreset;
    currencyIndicator = nextCurrency;
    opacityIndicator = nextOpacity;
    updateMotion();
  }
  function refreshTargets() {
    refreshControls();
    frameGlass?.refresh();
    controls?.refreshFrame();
  }

  const changes = new MutationObserver(() => {
    if (
      !timelineIndicator?.isConnected ||
      !presetIndicator?.isConnected ||
      !currencyIndicator?.isConnected ||
      !opacityIndicator?.isConnected
    )
      refreshControls();
  });
  changes.observe(root, { subtree: true, childList: true });
  reduced.addEventListener("change", updateMotion, options);
  document.addEventListener("visibilitychange", sync, options);
  window.addEventListener(
    "pagehide",
    () => {
      pageHidden = true;
      sync();
    },
    options,
  );
  window.addEventListener(
    "pageshow",
    () => {
      pageHidden = false;
      sync();
    },
    options,
  );
  refreshControls();
  sync();
  return {
    refreshTargets,
    destroy() {
      events.abort();
      changes.disconnect();
      sync();
    },
    syncTimeline: () => controls?.syncTimeline(),
    syncPreset: () => controls?.syncPreset(),
    syncCurrency: () => controls?.syncCurrency(),
    syncOpacity: () => controls?.syncOpacity(),
  };
}
