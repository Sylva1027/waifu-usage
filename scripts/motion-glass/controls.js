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
  const divider = group.querySelector(".preset-divider");
  let crossing;
  let displayedWidth = 0;
  function deform() {
    if (!targetWidth) return;
    const center = position.get();
    let pinch = 0;
    displayedWidth = size.get() || targetWidth;
    if (crossing) {
      const { seam, radius, from, direction } = crossing;
      // Width follows the glass through the gate, not elapsed time. It keeps
      // its original profile on approach and rounds out again on release.
      const u = Math.max(0, Math.min(1, 0.5 + (direction * (center - seam)) / (2 * radius)));
      const mix = u * u * (3 - 2 * u);
      displayedWidth = from + (targetWidth - from) * mix;
      pinch = 4 * mix * (1 - mix);
    }
    const stretch = flow * flow * (1 - pinch);
    const scale = (displayedWidth / targetWidth) * (1 + 0.14 * stretch - 0.16 * pinch);
    const height = 1 - 0.09 * stretch - 0.11 * pinch;
    // Translate the centre first. An independent CSS scale would also
    // multiply translateX and pull a distant selection off its target.
    const transform = `translateX(${center - targetWidth / 2}px)`;
    indicator.style.transform =
      scale === 1 && height === 1 ? transform : `${transform} scale(${scale.toFixed(4)}, ${height.toFixed(4)})`;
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
    if (crossing?.approaching && crossing.direction * (crossing.seam - x) < 4) {
      const pass = crossing;
      pass.approaching = false;
      // Let the first spring shed momentum at the divider. Retarget the
      // same velocity on release, unless a new selection interrupted it.
      queueMicrotask(() => {
        if (crossing === pass) position.set(targetX);
      });
    }
    refract(position.getVelocity());
    deform();
  });
  size.on("change", deform);
  position.on("animationComplete", () => {
    if (position.get() === targetX) crossing = null;
    refract(0);
    deform();
  });
  function align(animate) {
    const width = selection?.offsetWidth;
    if (!width) {
      crossing = null;
      position.jump(position.get());
      size.jump(0);
      refract(0);
      targetX = targetWidth = undefined;
      group.removeAttribute("data-motion-ready");
      return;
    }
    const x = selection.offsetLeft + width / 2;
    if (targetX === x && targetWidth === width) return;
    const glide = animate && group.hasAttribute("data-motion-ready");
    const origin = position.get();
    const seam = divider && divider.offsetLeft + divider.offsetWidth / 2;
    const direction = Math.sign(x - origin);
    const from = displayedWidth || targetWidth;
    crossing =
      glide && seam && (origin - seam) * (x - seam) < 0
        ? {
            seam,
            direction,
            from,
            radius: Math.min(32, Math.abs(x - seam), Math.abs(origin - seam)),
            approaching: true,
          }
        : null;
    targetX = x;
    targetWidth = width;
    indicator.style.width = `${width}px`;
    if (crossing) {
      size.jump(width);
      position.set(seam + direction * 2);
    } else if (glide) {
      size.jump(from);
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
      crossing = null;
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

export function mountControls(timelineIndicator, presetIndicator, currencyIndicator, detailIndicator) {
  let optics;
  const onTravel = (node, speed) => optics?.setTravel(node, speed);
  const timeline = timelineIndicator && mountIndicator(timelineIndicator, onTravel);
  const presets = presetIndicator && mountIndicator(presetIndicator, onTravel);
  const currency = currencyIndicator && mountIndicator(currencyIndicator, onTravel);
  const detail = detailIndicator && mountIndicator(detailIndicator, onTravel);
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
    syncDetail: () => detail?.sync(),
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
      detail?.destroy();
      for (const [button, value] of values) {
        value.destroy();
        for (const item of button.querySelectorAll("[data-motion-content]")) item.style.removeProperty("scale");
      }
    },
  };
}
