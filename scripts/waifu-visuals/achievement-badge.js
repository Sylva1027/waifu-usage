import {
  AmbientLight,
  DirectionalLight,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector2,
  WebGLRenderer,
} from "three";
import { backBevel, findRim, frontBevel, metals } from "../../public/waifu-badge-shape.js";

// The same scene is used by the live collectible and by the card exporter.
// Keep the sampled artwork unlit. Only the solid metal, including the cut
// flutes between its two bevels, responds to the environment.
export function badgeRenderer(canvas) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  return renderer;
}

function turnedEdge(grade) {
  const fluted = grade !== "stone";
  const cut = fluted
    ? [
        [0.995, -0.052],
        [0.995, 0.052],
      ]
    : [];
  const profile = [...frontBevel, ...cut, ...backBevel].map(([radius, depth]) => new Vector2(radius, depth));
  const edge = new LatheGeometry(profile, fluted ? 384 : 128);
  if (fluted) {
    const position = edge.attributes.position;
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getY(i)) > 0.054) continue;
      const step = Math.floor(i / profile.length) % 4;
      const gain = step === 0 ? 0.982 : step === 2 ? 1 : 0.996;
      position.setX(i, position.getX(i) * gain);
      position.setZ(i, position.getZ(i) * gain);
    }
    edge.computeVertexNormals();
  }
  return edge.rotateX(Math.PI / 2);
}

export const cardPose = { pitch: (-8 * Math.PI) / 180, yaw: (24 * Math.PI) / 180, roll: (-7 * Math.PI) / 180 };

export function createMedal(image, grade) {
  const bounds = findRim(image);
  const metal = metals[grade];
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 15);
  camera.position.z = 4;
  const badge = new Group();
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  const face = new Mesh(
    new PlaneGeometry(2, 2),
    new MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.04, toneMapped: false }),
  );
  face.position.z = 0.102;
  const rim = new Mesh(
    turnedEdge(grade),
    new MeshPhongMaterial({ color: metal.color, specular: metal.specular, shininess: metal.shine }),
  );
  rim.position.set(bounds.x, bounds.y, 0);
  rim.scale.set(bounds.radiusX * 0.989, bounds.radiusY * 0.989, 1);
  badge.add(rim, face);
  const key = new DirectionalLight();
  const fill = new DirectionalLight();
  const strip = new DirectionalLight();
  const ambient = new AmbientLight();
  scene.add(badge, key, fill, strip, ambient);
  return {
    draw(renderer, pose, light) {
      const aspect = renderer.domElement.width / renderer.domElement.height;
      if (aspect !== camera.right) {
        camera.left = -aspect;
        camera.right = aspect;
        camera.updateProjectionMatrix();
      }
      badge.rotation.set(pose.pitch, pose.yaw, pose.roll);
      key.position.set(light.x, light.y, 3);
      key.color.set(light.key);
      key.intensity = light.intensity;
      fill.position.set(-light.x, -1.4, 1.6);
      fill.color.set(light.bounce);
      fill.intensity = 1.2;
      strip.position.set(-light.x * 1.6, 2.8, -1.4);
      strip.color.set(light.key);
      strip.intensity = 1.6;
      ambient.intensity = light.ambient;
      renderer.render(scene, camera);
    },
    dispose() {
      for (const mesh of [face, rim]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      texture.dispose();
      scene.clear();
    },
  };
}

const compactInterval = 1000 / 12;
const inspectionInterval = 1000 / 36;
const settleMs = 420;
const clamp = (amount) => Math.max(-1, Math.min(1, amount));

export function mountAchievementBadge({ image, canvas, host, grade, getLight, onReady, onUnavailable }) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const options = { signal: events.signal };
  let renderer;
  let medal;
  let resize;
  let timeout = 0;
  let frame = 0;
  let lastDraw = -Infinity;
  let started;
  let ready = false;
  let disposed = false;
  let pointerX = 0;
  let pointerY = 0;
  let pointing = false;
  let enlarged = false;
  let drag;
  let moved = false;
  let pose;
  let light;

  function cancelDraw() {
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    timeout = 0;
    frame = 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelDraw();
    resize?.disconnect();
    events.abort();
    medal?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
  }

  function unavailable() {
    if (disposed) return;
    dispose();
    onUnavailable();
  }

  function requestDraw() {
    if (!medal || disposed || document.hidden || timeout || frame) return;
    const period = enlarged ? inspectionInterval : compactInterval;
    const delay = Math.max(0, lastDraw + period - performance.now() - 16);
    const schedule = () => {
      timeout = 0;
      frame = requestAnimationFrame(draw);
    };
    if (delay > 0) timeout = setTimeout(schedule, delay);
    else schedule();
  }

  function draw() {
    frame = 0;
    if (disposed || document.hidden) return;
    const now = performance.now();
    const elapsed = now - lastDraw;
    if (elapsed < (enlarged ? inspectionInterval : compactInterval) - 0.5) {
      requestDraw();
      return;
    }
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    try {
      started ??= now;
      const settle = pointing ? 0 : Math.max(0, 1 - (now - started) / settleMs);
      const next = enlarged
        ? { pitch: -0.1 + pointerY * 0.61, yaw: 0.21 + pointerX * 0.89, roll: -0.035 * pointerX }
        : {
            pitch: -0.055 + pointerY * 0.24 - 0.07 * settle ** 2,
            yaw: 0.13 + pointerX * 0.36 + 0.29 * settle ** 2,
            roll: 0,
          };
      let moving = false;
      if (enlarged && pose) {
        const gain = 1 - Math.exp(-Math.min(elapsed, 45) / 47);
        for (const axis of ["pitch", "yaw", "roll"]) {
          const delta = next[axis] - pose[axis];
          if (Math.abs(delta) < 0.002) continue;
          next[axis] = pose[axis] + gain * delta;
          moving = true;
        }
      }
      pose = next;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      const bufferWidth = Math.round(width * ratio);
      const bufferHeight = Math.round(height * ratio);
      if (canvas.width !== bufferWidth || canvas.height !== bufferHeight)
        renderer.setSize(bufferWidth, bufferHeight, false);
      light = getLight();
      medal.draw(renderer, pose, light);
      lastDraw = now;
      if (!ready) {
        ready = true;
        onReady();
      }
      if (moving || (!enlarged && settle > 0)) requestDraw();
    } catch {
      unavailable();
    }
  }

  function resetPointer() {
    if (!pointing || enlarged) return;
    pointing = false;
    pointerX = pointerY = 0;
    requestDraw();
  }
  function grab(event) {
    if (!enlarged || event.button !== 0 || !event.isPrimary) return;
    moved = false;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      yaw: pointerX,
      pitch: pointerY,
      span: Math.max(1, canvas.clientWidth / 2),
    };
    image.setPointerCapture(event.pointerId);
  }
  function onMove(event) {
    if (enlarged) {
      if (event.pointerId !== drag?.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      pointerX = clamp(drag.yaw + dx / drag.span);
      pointerY = clamp(drag.pitch + dy / drag.span);
      requestDraw();
      return;
    }
    if (event.pointerType !== "mouse") return;
    const { x, y, width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const px = (event.clientX - x) / width;
    const py = (event.clientY - y) / height;
    if (px < 0 || px > 1 || py < 0 || py > 1) return resetPointer();
    pointing = true;
    pointerX = px * 2 - 1;
    pointerY = py * 2 - 1;
    requestDraw();
  }

  async function initialize() {
    try {
      await image.decode();
      if (disposed || motion.matches) return;
      renderer = badgeRenderer(canvas);
      medal = createMedal(image, grade);
      resize = new ResizeObserver(requestDraw);
      resize.observe(canvas);
      image.addEventListener("dragstart", (event) => event.preventDefault(), options);
      image.addEventListener("pointerdown", grab, options);
      image.addEventListener(
        "lostpointercapture",
        () => {
          drag = null;
        },
        options,
      );
      image.addEventListener(
        "click",
        (event) => {
          if (moved) event.stopPropagation();
          moved = false;
        },
        options,
      );
      host.addEventListener("pointermove", onMove, { ...options, passive: true });
      host.addEventListener("pointerleave", resetPointer, options);
      canvas.addEventListener("webglcontextlost", unavailable, options);
      requestDraw();
    } catch {
      unavailable();
    }
  }

  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        resetPointer();
        cancelDraw();
      } else requestDraw();
    },
    options,
  );
  motion.addEventListener(
    "change",
    () => {
      if (motion.matches) unavailable();
    },
    options,
  );
  void initialize();
  return {
    dispose,
    setEnlarged(active) {
      if (enlarged === active) return;
      enlarged = active;
      drag = null;
      moved = false;
      pointerX = pointerY = 0;
      pointing = false;
      cancelDraw();
      requestDraw();
    },
    rotate(key) {
      if (!enlarged) return;
      if (key === "Home") pointerX = pointerY = 0;
      if (key === "ArrowLeft") pointerX = clamp(pointerX - 0.22);
      if (key === "ArrowRight") pointerX = clamp(pointerX + 0.22);
      if (key === "ArrowUp") pointerY = clamp(pointerY - 0.22);
      if (key === "ArrowDown") pointerY = clamp(pointerY + 0.22);
      requestDraw();
    },
    // Export the pose the user actually saw, even part way through a turn.
    snapshot: () => (enlarged && ready ? { pose, light } : null),
  };
}
