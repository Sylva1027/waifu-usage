// A static cloth surface shared by the jacquard, the dye masks and the travelling
// thread. The outer folds taper into the middle where the fabric is under tension.
// Units are fractions of the height of a 16:10 panel.
const width = 400;
const height = 250;
const scale = 0.05;
const clamp = (t) => Math.min(1, Math.max(0, t));
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t));

// Along each crease: anchor, direction, length, radius, loft and bow.
// A tight valley on one side makes a heavy, doubled edge instead of a wave.
const pleats = [
  [0.118, -0.05, 0.57, 0.83, 0.63, 0.069, 0.052, 0.14],
  [0.022, -0.06, 0.4, 0.92, 0.49, 0.034, 0.018, -0.09],
  [0.491, -0.1, -0.06, 1, 0.42, 0.09, 0.032, -0.25],
  [1.57, -0.07, -0.82, 0.57, 0.65, 0.09, 0.061, 0.16],
  [1.29, -0.08, -0.93, 0.36, 0.72, 0.057, 0.026, -0.12],
  [1.61, 0.38, -0.92, -0.4, 0.4, 0.045, 0.032, -0.13],
  [1.71, 0.51, -0.89, 0.46, 0.67, 0.082, 0.053, -0.19],
  [1.46, 1.02, -0.56, -0.83, 0.53, 0.06, 0.041, -0.18],
  [1.59, 1.05, -0.48, -0.88, 0.58, 0.039, 0.03, 0.26],
  [0.6, 1.03, -0.8, -0.6, 0.6, 0.12, 0.065, -0.09],
  [-0.06, 0.71, 0.94, -0.34, 0.74, 0.075, 0.054, -0.12],
  [-0.08, 0.86, 0.85, -0.53, 0.54, 0.04, 0.021, 0.17],
  [-0.06, 0.28, 0.82, 0.57, 0.49, 0.048, 0.034, -0.24],
];

let field;
function drapeField() {
  if (field) return field;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pixels = ctx.createImageData(width, height);
  const depth = new Float32Array(width * height);
  const u = new Float32Array(depth.length);
  const v = new Float32Array(depth.length);
  // Scatter one ridge at a time. Narrow shoulders compress the adjacent stitches.
  for (const [x0, y0, dx, dy, length, radius, loft, bow] of pleats) {
    for (let j = 0; j < height; j++) {
      const y = j / height - y0;
      for (let i = 0; i < width; i++) {
        const x = i / height - x0;
        const t = (x * dx + y * dy) / length;
        if (t < -0.55 || t > 1) continue;
        const span = radius * (1 - 0.47 * t);
        const across = (y * dx - x * dy - bow * t * (1 - t) * length) / span;
        if (Math.abs(across) > 3.5) continue;
        const strength = loft * ease(1 - t) * ease(1 + 1.82 * t);
        const fold = across < 0 ? Math.exp(-0.8 * across ** 2) : Math.exp(-2.2 * across ** 2);
        const seam = Math.exp(-3.2 * (across - 0.92) ** 2);
        const k = j * width + i;
        depth[k] += strength * (fold - seam * 0.36);

        // Approximate extra cloth length across both slopes. The inverse map
        // advances faster on each shoulder, then releases gradually on the flat.
        const slope = strength / span;
        const takeUp = span * (Math.sqrt(1 + slope * slope) - 1) * 0.32;
        const shoulders = 0.35 * ease((across + 1.6) / 1.6) + 0.65 * ease(across / 0.95);
        const offset = takeUp * (shoulders - 0.5) * ease((3.5 - Math.abs(across)) / 2.5);
        const turn = bow * (1 - 2 * t);
        u[k] += offset * (-dy - turn * dx);
        v[k] += offset * (dx - turn * dy);
      }
    }
  }

  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const k = j * width + i;
      const z = depth[k];
      const dx = ((depth[k + (i + 1 < width ? 1 : 0)] - depth[k - (i ? 1 : 0)]) * height) / 2;
      const dy = ((depth[k + (j + 1 < height ? width : 0)] - depth[k - (j ? width : 0)]) * height) / 2;
      // Broad, off-axis daylight. Knit absorbs light in the troughs without a specular streak.
      const diffuse = (0.78 - dx * 0.55 + dy * 0.7) / Math.sqrt(1 + dx * dx + dy * dy);
      const shadow = clamp((-z - 0.001) * 24);
      const gain = 0.5 + 0.36 * (diffuse - 0.78) - 0.24 * shadow + 0.76 * z;
      const x = i / width;
      const y = j / height;
      const sag = 0.009 * Math.sin(2.2 + x * 8.7 + y * 2) + 0.005 * Math.sin(x * 16 - y * 3);
      // Store both inverse texture coordinates and the diffuse term in one compact map.
      pixels.data[k * 4] = 255 * (0.5 + (u[k] * height) / (width * scale));
      pixels.data[k * 4 + 1] = 255 * (0.5 + (v[k] + sag) / scale);
      pixels.data[k * 4 + 2] = 255 * gain;
      pixels.data[k * 4 + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  field = canvas.toDataURL();
  return field;
}

export function drape(layer) {
  const map = drapeField();
  if (!map) return;
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  defs.setAttribute("width", "0");
  defs.setAttribute("height", "0");
  defs.style.position = "absolute";
  defs.innerHTML = `<defs>
    <filter id="glm-drape" primitiveUnits="objectBoundingBox" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
      <feImage href="${map}" preserveAspectRatio="none" result="drape"/>
      <feDisplacementMap in="SourceGraphic" in2="drape" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="cloth"/>
      <feColorMatrix in="drape" values="0 0 1 0 0  0 0 1 0 0  0 0 1 0 0  0 0 0 0 1" result="light"/>
      <feComposite in="cloth" in2="light" operator="arithmetic" k1="1.55" k2="0.225"/>
    </filter>
  </defs>`;
  layer.append(defs);
  layer.dataset.draped = "";
  return (theme) => {
    const k = theme === "light" ? 0.87 : 2.25;
    const tint = defs.querySelector("feComposite");
    tint.setAttribute("k1", String(k));
    tint.setAttribute("k2", String(1 - k * 0.5));
  };
}
