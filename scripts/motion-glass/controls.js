import { springValue } from "motion";
import { bindFrameInput } from "./frame-input.js";

const spring = { stiffness: 480, damping: 32, mass: 0.8 };

function mountIndicator(indicator) {
  const group = indicator.parentElement;
  const position = springValue(0, spring);
  position.on("change", (x) => {
    indicator.style.transform = `translateX(${x}px)`;
  });
  let selection;
  let targetX;
  function align(animate) {
    const width = selection?.offsetWidth;
    if (!width) {
      position.jump(position.get());
      targetX = undefined;
      group.removeAttribute("data-motion-ready");
      return;
    }
    const x = selection.offsetLeft;
    indicator.style.width = `${width}px`;
    if (animate && group.hasAttribute("data-motion-ready")) position.set(x);
    // Resize notifications without a new destination must leave the spring running.
    else if (x !== targetX) position.jump(x);
    targetX = x;
    group.setAttribute("data-motion-ready", "");
  }
  function sync() {
    const next = group.querySelector(":scope > .active");
    if (next === selection) return;
    selection = next;
    align(true);
  }
  selection = group.querySelector(":scope > .active");
  align(false);
  const observer = new ResizeObserver(() => align(false));
  observer.observe(group);
  for (const child of group.children) {
    if (child !== indicator) observer.observe(child);
  }
  return {
    sync,
    destroy() {
      observer.disconnect();
      position.destroy();
      group.removeAttribute("data-motion-ready");
      indicator.style.removeProperty("transform");
      indicator.style.removeProperty("width");
    },
  };
}

export function mountControls(timelineIndicator, presetIndicator, currencyIndicator, opacityIndicator) {
  const timeline = timelineIndicator && mountIndicator(timelineIndicator);
  const presets = presetIndicator && mountIndicator(presetIndicator);
  const currency = currencyIndicator && mountIndicator(currencyIndicator);
  const opacity = opacityIndicator && mountIndicator(opacityIndicator);
  const events = new AbortController();
  let frames;
  const options = { signal: events.signal };
  const values = new Map();
  let down = null;
  let pointerId = null;

  function release() {
    if (down) values.get(down).set(0);
    down = null;
    pointerId = null;
  }
  function press(button, pointer) {
    if (button.disabled || down === button) return;
    release();
    let value = values.get(button);
    if (!value) {
      const content = button.querySelectorAll("[data-motion-content]");
      if (!content.length) return;
      value = springValue(0, spring);
      value.on("change", (amount) => {
        for (const item of content) item.style.scale = amount === 0 ? "" : String(1 - amount * 0.095);
      });
      values.set(button, value);
    }
    down = button;
    pointerId = pointer;
    value.set(1);
  }
  const activationKey = (event) => event.key === "Enter" || event.key === " ";
  for (const region of [document.querySelector(".topbar-actions"), document.querySelector("#manualRefreshButton")]) {
    if (!region) continue;
    region.addEventListener(
      "pointerdown",
      (event) => {
        const button = event.target.closest("button");
        if (button && event.isPrimary && event.button === 0) press(button, event.pointerId);
      },
      options,
    );
    region.addEventListener(
      "keydown",
      (event) => {
        const button = event.target.closest("button");
        if (button && !event.repeat && activationKey(event)) press(button, null);
      },
      options,
    );
    region.addEventListener(
      "keyup",
      (event) => {
        if (down?.contains(event.target) && activationKey(event) && pointerId === null) release();
      },
      options,
    );
    region.addEventListener(
      "focusout",
      (event) => {
        if (down?.contains(event.target)) release();
      },
      options,
    );
  }
  const endPointer = (event) => {
    if (event.pointerId === pointerId) release();
  };
  window.addEventListener("pointerup", endPointer, { ...options, capture: true });
  window.addEventListener("pointercancel", endPointer, { ...options, capture: true });
  window.addEventListener("blur", release, options);

  return {
    syncTimeline: () => timeline?.sync(),
    syncPreset: () => presets?.sync(),
    syncCurrency: () => currency?.sync(),
    syncOpacity: () => opacity?.sync(),
    attachFrames(root, material) {
      if (!frames && material) frames = bindFrameInput(root, material, events.signal, spring);
    },
    refreshFrame: () => frames?.refresh(),
    destroy() {
      events.abort();
      timeline?.destroy();
      presets?.destroy();
      currency?.destroy();
      opacity?.destroy();
      for (const [button, value] of values) {
        value.destroy();
        for (const item of button.querySelectorAll("[data-motion-content]")) item.style.removeProperty("scale");
      }
    },
  };
}
