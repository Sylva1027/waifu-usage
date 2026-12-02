import { UNPACK } from "./nordify/maps";

type Profile = { image: string; scale: number; width: number; height: number };
declare const __FRAME_PROFILES__: Record<string, Profile>;

const profiles = __FRAME_PROFILES__;
const profileEntries = Object.entries(profiles);
const targetSelector =
  "[data-glass-frame], [data-glass-frame-list] > .comparison-item, [data-glass-window], [data-glass-control], [data-motion-indicator]";
const directControls = "button, input, textarea, select, summary";
const markerAttributes = [
  "data-glass-frame",
  "data-glass-frame-list",
  "data-glass-window",
  "data-glass-control",
  "data-motion-indicator",
];

type Surface = { layer: HTMLElement; profile?: string; visible: boolean };
type FrameGlass = {
  refresh(): void;
  setFrame(frame: Element | null): void;
  setOptics(press: number, velocity: number): void;
  destroy(): void;
};
const mounted = new WeakMap<HTMLElement, FrameGlass>();

const filter = (name: string, profile: Profile) =>
  `<filter id="mg-frame-${name}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feImage href="${profile.image}" preserveAspectRatio="none"/>
    <feColorMatrix values="${UNPACK}" result="field"/>
    <feDisplacementMap in="SourceGraphic" in2="field" xChannelSelector="R" yChannelSelector="G" scale="${profile.scale}"/>
  </filter>`;

function chooseProfile(width: number, height: number) {
  let best = "card";
  let error = Infinity;
  for (const [name, profile] of profileEntries) {
    const distance = Math.log(width / profile.width) ** 2 + Math.log(height / profile.height) ** 2;
    if (distance < error) {
      error = distance;
      best = name;
    }
  }
  return best;
}

// Static exports embed the same resting displacement field in their own SVG document.
export function staticFrameFilter(name: string, width: number, height: number) {
  return filter(name, profiles[chooseProfile(width, height)]);
}

export function mountFrameGlass(root: HTMLElement): FrameGlass {
  const previous = mounted.get(root);
  if (previous) return previous;

  const doc = root.ownerDocument;
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("data-glass-filters", "");
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
  svg.innerHTML = `<defs>${profileEntries
    .map(([name, profile]) => filter(name, profile))
    .join("")}${filter("active", profiles.card)}</defs>`;
  root.append(svg);
  const active = svg.querySelector("#mg-frame-active")!;
  const image = active.querySelector("feImage")!;
  const displacement = active.querySelector("feDisplacementMap")!;
  const surfaces = new Map<Element, Surface>();
  let frame: Element | null = null;
  let activeProfile = "card";
  let scale = profiles.card.scale;
  let multiplier = 1;

  function updateScale() {
    const next = Math.round(profiles[activeProfile].scale * multiplier);
    if (next === scale) return;
    scale = next;
    displacement.setAttribute("scale", String(scale));
  }

  function paint(target: Element, surface: Surface) {
    const name = surface.visible && surface.profile ? (target === frame ? "active" : surface.profile) : undefined;
    const refraction = name ? `url(#mg-frame-${name})` : "";
    if (surface.layer.style.getPropertyValue("--glass-refraction") !== refraction)
      surface.layer.style.setProperty("--glass-refraction", refraction);
  }

  function updateActive(name: string) {
    if (activeProfile !== name) {
      activeProfile = name;
      image.setAttribute("href", profiles[name].image);
    }
    updateScale();
  }

  function setFrame(next: Element | null) {
    const nextSurface = next && surfaces.get(next);
    if (!nextSurface?.visible || !nextSurface.profile || next?.matches("[data-glass-window]")) next = null;
    if (frame === next) return;
    const previousFrame = frame;
    frame = next;
    const oldSurface = previousFrame && surfaces.get(previousFrame);
    if (previousFrame && oldSurface) {
      previousFrame.removeAttribute("data-glass-frame-active");
      paint(previousFrame, oldSurface);
    }
    multiplier = 1;
    if (frame && nextSurface?.profile) {
      updateActive(nextSurface.profile);
      frame.setAttribute("data-glass-frame-active", "");
      paint(frame, nextSurface);
    }
  }

  const size = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const surface = surfaces.get(target);
      if (!surface || contentRect.width <= 0 || contentRect.height <= 0) continue;
      const { width, height } = surface.layer.getBoundingClientRect();
      if (width <= 0 || height <= 0) continue;
      const profile = chooseProfile(width, height);
      if (surface.profile === profile) continue;
      surface.profile = profile;
      if (target === frame) updateActive(profile);
      paint(target, surface);
    }
  });
  const visibility = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const surface = surfaces.get(target);
      if (!surface || surface.visible === isIntersecting) continue;
      surface.visible = isIntersecting;
      if (target === frame && !isIntersecting) setFrame(null);
      paint(target, surface);
    }
  });

  function remove(target: Element, surface: Surface) {
    if (target === frame) setFrame(null);
    target.removeAttribute("data-glass-mounted");
    if (target === surface.layer) {
      target.removeAttribute("data-glass-optical-control");
      surface.layer.style.removeProperty("--glass-refraction");
    } else surface.layer.remove();
    size.unobserve(target);
    visibility.unobserve(target);
    surfaces.delete(target);
  }

  function refresh() {
    changes.takeRecords();
    for (const [target, surface] of surfaces) {
      if (
        !root.contains(target) ||
        !target.matches(targetSelector) ||
        (surface.layer !== target && surface.layer.parentElement !== target)
      )
        remove(target, surface);
    }
    for (const target of root.querySelectorAll<HTMLElement>(targetSelector)) {
      if (surfaces.has(target) || target.matches("img, hr, canvas, svg")) continue;
      let layer = target;
      if (target.matches(directControls)) target.setAttribute("data-glass-optical-control", "");
      else {
        layer = doc.createElement("i");
        layer.setAttribute("data-glass-optical", "");
        layer.setAttribute("aria-hidden", "true");
        target.append(layer);
      }
      target.setAttribute("data-glass-mounted", "");
      surfaces.set(target, { layer, visible: false });
      size.observe(target);
      visibility.observe(target);
    }
  }

  const changes = new MutationObserver((records) => {
    const containsTarget = (node: Node) =>
      node instanceof Element && (node.matches(targetSelector) || node.querySelector(targetSelector));
    if (
      records.some(
        ({ type, addedNodes, removedNodes }) =>
          type === "attributes" ||
          Array.from(addedNodes).some(containsTarget) ||
          Array.from(removedNodes).some(
            (node) => containsTarget(node) || (node instanceof Element && node.matches("[data-glass-optical]")),
          ),
      )
    )
      refresh();
  });
  changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: markerAttributes });
  const material = {
    refresh,
    setFrame,
    setOptics(press: number, velocity: number) {
      if (!frame) return;
      const depth = Math.max(-0.15, Math.min(1.15, press));
      multiplier = 1 + 0.36 * depth + 0.08 * Math.min(1, Math.abs(velocity) / 12);
      updateScale();
    },
    destroy() {
      if (mounted.get(root) !== material) return;
      mounted.delete(root);
      changes.disconnect();
      for (const [target, surface] of surfaces) remove(target, surface);
      svg.remove();
      doc.documentElement.removeAttribute("data-frame-refraction");
      doc.documentElement.style.removeProperty("--glass-table-action-refraction");
    },
  };
  mounted.set(root, material);
  doc.documentElement.setAttribute("data-frame-refraction", "");
  doc.documentElement.style.setProperty("--glass-table-action-refraction", "url(#mg-frame-control)");
  refresh();
  return material;
}
