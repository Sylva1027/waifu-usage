import { springValue } from "motion";
import { bindFrameInput } from "./frame-input.js";

const spring = { stiffness: 480, damping: 32, mass: 0.8 };

// Travel, compression and the bright edge all come from the same spring.
// The hit targets never move, and the optical layer has no frame loop of its own.
function mountIndicator(indicator, onTravel) {
  const group = indicator.parentElement;
  const position = springValue(0, spring);
  const size = springValue(0, { ...spring, stiffness: 560, damping: 38 });
  let selection;
  let targetX;
  let targetWidth;
  let flow = 0;
  function deform() {
    if (!targetWidth) return;
    const stretch = flow * flow;
    const width = (size.get() || targetWidth) / targetWidth;
    const scale = width * (1 + 0.16 * stretch);
    const height = 1 - 0.09 * stretch;
    indicator.style.scale = scale === 1 && height === 1 ? "" : `${scale.toFixed(4)} ${height.toFixed(4)}`;
  }
  function refract(speed) {
    // A signed travel of one corresponds to a very fast sweep of the rail.
    // Saturation keeps the glass inside the track even on a full-width jump.
    const next = Math.round(100 * Math.tanh(speed / Math.max(700, targetWidth * 12))) / 100;
    if (next === flow) return;
    flow = next;
    if (flow) {
      indicator.style.setProperty("--lens-spot", `${Math.round(50 + 42 * flow)}%`);
      indicator.style.setProperty("--lens-speed", String(Math.abs(flow)));
    } else {
      indicator.style.removeProperty("--lens-spot");
      indicator.style.removeProperty("--lens-speed");
    }
    onTravel(indicator, flow);
  }
  position.on("change", (x) => {
    indicator.style.transform = `translateX(${x}px)`;
    refract(position.getVelocity());
    deform();
  });
  size.on("change", deform);
  position.on("animationComplete", () => {
    refract(0);
    deform();
  });
  function align(animate) {
    const width = selection?.offsetWidth;
    if (!width) {
      position.jump(position.get());
      size.jump(0);
      refract(0);
      targetX = targetWidth = undefined;
      group.removeAttribute("data-motion-ready");
      return;
    }
    const x = selection.offsetLeft;
    if (targetX === x && targetWidth === width) return;
    const glide = animate && group.hasAttribute("data-motion-ready");
    targetX = x;
    targetWidth = width;
    indicator.style.width = `${width}px`;
    if (glide) {
      position.set(x);
      size.set(width);
    } else {
      position.jump(x);
      size.jump(width);
      refract(0);
    }
    deform();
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
      refract(0);
      size.destroy();
      position.destroy();
      group.removeAttribute("data-motion-ready");
      indicator.style.removeProperty("scale");
      indicator.style.removeProperty("transform");
      indicator.style.removeProperty("width");
    },
  };
}

export function mountControls(timelineIndicator, presetIndicator, currencyIndicator, opacityIndicator) {
  let optics;
  const onTravel = (node, speed) => optics?.setTravel(node, speed);
  const timeline = timelineIndicator && mountIndicator(timelineIndicator, onTravel);
  const presets = presetIndicator && mountIndicator(presetIndicator, onTravel);
  const currency = currencyIndicator && mountIndicator(currencyIndicator, onTravel);
  const opacity = opacityIndicator && mountIndicator(opacityIndicator, onTravel);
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
      if (!frames && material) {
        optics = material;
        frames = bindFrameInput(root, material, events.signal, spring);
      }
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
