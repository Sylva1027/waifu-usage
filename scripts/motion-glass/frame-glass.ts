import { UNPACK } from "./nordify/maps";

type Profile = { image: string; scale: number; width: number; height: number };
declare const __FRAME_PROFILES__: Record<string, Profile>;

const profiles = __FRAME_PROFILES__;
const profileEntries = Object.entries(profiles);
const targetSelector =
  "[data-glass-frame], [data-glass-frame-list] > .comparison-item, [data-glass-window], [data-glass-control], [data-motion-indicator]";
const directControls = "button, input, textarea, select, summary";
// These controls need a child optical layer so their rims can sample past the host.
const rimControls =
  "#languageToggle, .date-picker-clear, #resetSkinClassicButton, #achievementStatusFilter, #achievementCategories > button, .recent-range-menu button";
const markerAttributes = [
  "data-glass-frame",
  "data-glass-frame-list",
  "data-glass-window",
  "data-glass-control",
  "data-motion-indicator",
];

type Surface = {
  layer: HTMLElement;
  parent: Element | null;
  profile?: string;
  visible: boolean;
  filter?: SVGFilterElement;
  travel?: number;
};
type FrameGlass = {
  refresh(): void;
  setFrame(frame: Element | null): void;
  setOptics(press: number, velocity: number): void;
  setTravel(target: Element, speed: number): void;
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
  svg.innerHTML = `<defs>${profileEntries.map(([name, profile]) => filter(name, profile)).join("")}</defs>`;
  root.append(svg);
  const defs = svg.querySelector("defs")!;
  const shell = root.querySelector<HTMLElement>(".shell");
  const plane =
    shell && CSS.supports("position-anchor: --frame") && CSS.supports("width: anchor-size(width)")
      ? doc.createElement("div")
      : null;
  if (plane && shell) {
    plane.setAttribute("data-glass-plane", "");
    plane.setAttribute("aria-hidden", "true");
    shell.append(plane);
  }
  const surfaces = new Map<Element, Surface>();
  let frame: Element | null = null;
  let nextId = 0;
  let multiplier = 1;

  function setScale(surface: Surface, amount: number) {
    const displacement = surface.filter?.querySelector("feDisplacementMap");
    if (!displacement || !surface.profile) return;
    const speed = Math.abs(surface.travel || 0);
    const scale = String(Math.round(profiles[surface.profile].scale * (amount + 0.3 * speed)));
    if (displacement.getAttribute("scale") !== scale) displacement.setAttribute("scale", scale);
  }

  function paint(target: Element, surface: Surface) {
    if (!surface.visible || !surface.profile) {
      surface.layer.style.removeProperty("--glass-refraction");
      surface.filter?.remove();
      surface.filter = undefined;
      return;
    }
    let id = `mg-frame-${surface.profile}`;
    if (!target.matches("[data-glass-window]")) {
      // Each interactive surface keeps its own displacement while the pointer moves between frames.
      if (!surface.filter) {
        surface.filter = defs.querySelector<SVGFilterElement>(`#${id}`)!.cloneNode(true) as SVGFilterElement;
        surface.filter.id = `mg-frame-surface-${++nextId}`;
        defs.append(surface.filter);
      } else {
        surface.filter.querySelector("feImage")!.setAttribute("href", profiles[surface.profile].image);
      }
      setScale(surface, target === frame ? multiplier : 1);
      id = surface.filter.id;
    }
    surface.layer.style.setProperty("--glass-refraction", `url(#${id})`);
  }

  function setFrame(next: Element | null) {
    const nextSurface = next && surfaces.get(next);
    if (!nextSurface?.visible || !nextSurface.profile || next?.matches("[data-glass-window]")) next = null;
    if (frame === next) return;
    if (frame) {
      frame.removeAttribute("data-glass-frame-active");
      const previous = surfaces.get(frame);
      if (previous) setScale(previous, 1);
    }
    multiplier = 1;
    frame = next;
    frame?.setAttribute("data-glass-frame-active", "");
  }

  const size = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const surface = surfaces.get(target);
      if (!surface || contentRect.width <= 0 || contentRect.height <= 0) continue;
      if (plane && surface.layer.parentElement === plane) {
        const style = getComputedStyle(target);
        surface.layer.style.borderRadius = style.borderRadius;
        // The original child optics filled the padding box. Direct controls sampled the border box.
        surface.layer.style.margin = target.matches(directControls) ? "0" : style.borderWidth;
      }
      const { width, height } = surface.layer.getBoundingClientRect();
      if (width <= 0 || height <= 0) continue;
      const profile = chooseProfile(width, height);
      if (surface.profile === profile) continue;
      surface.profile = profile;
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
    surface.filter?.remove();
    target.removeAttribute("data-glass-mounted");
    if (plane && surface.parent === plane && target instanceof HTMLElement) target.style.removeProperty("anchor-name");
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
        (surface.layer !== target && surface.layer.parentElement !== surface.parent)
      )
        remove(target, surface);
    }
    for (const target of root.querySelectorAll<HTMLElement>(targetSelector)) {
      if (surfaces.has(target) || target.matches("img, hr, canvas, svg")) continue;
      let layer = target;
      // CSS paints the plane's negative stacking level before any dashboard foreground.
      // Popovers and controls in clipped lists instead belong to their local backdrop.
      if (plane && shell?.contains(target) && !target.closest("[data-glass-window], .home-list")) {
        layer = doc.createElement("i");
        layer.id = `mg-optics-${++nextId}`;
        layer.setAttribute("data-glass-optical", target.id || target.localName);
        if (target.matches(".metrics .metric")) layer.setAttribute("data-reading-optical", "");
        target.style.setProperty("anchor-name", `--${layer.id}`);
        layer.style.setProperty("position-anchor", `--${layer.id}`);
        plane.append(layer);
      } else if (target.matches(directControls) && !target.matches(rimControls))
        target.setAttribute("data-glass-optical-control", "");
      else {
        layer = doc.createElement("i");
        layer.setAttribute("data-glass-optical", "");
        layer.setAttribute("aria-hidden", "true");
        target.append(layer);
      }
      target.setAttribute("data-glass-mounted", plane && layer.parentElement === plane ? layer.id : "");
      surfaces.set(target, { layer, parent: layer.parentElement, visible: false });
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
    setTravel(target: Element, speed: number) {
      const surface = surfaces.get(target);
      if (!surface || surface.travel === speed) return;
      surface.travel = speed;
      if (!surface.filter) return;
      // Shift just the red (horizontal) displacement channel. A reversal
      // refracts the wallpaper in the opposite direction without a new map.
      const field = surface.filter.querySelector("feColorMatrix");
      const offset = (speed * -0.032).toFixed(4);
      field?.setAttribute("values", speed ? UNPACK.replace("1 0 0 0 0 ", `1 0 0 0 ${offset} `) : UNPACK);
      setScale(surface, frame === target ? multiplier : 1);
    },
    setOptics(press: number, velocity: number) {
      const surface = frame && surfaces.get(frame);
      if (!surface) return;
      const depth = Math.max(-0.15, Math.min(1.15, press));
      multiplier = 1 + 0.36 * depth + 0.08 * Math.min(1, Math.abs(velocity) / 12);
      setScale(surface, multiplier);
    },
    destroy() {
      if (mounted.get(root) !== material) return;
      mounted.delete(root);
      changes.disconnect();
      for (const [target, surface] of surfaces) remove(target, surface);
      plane?.remove();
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
