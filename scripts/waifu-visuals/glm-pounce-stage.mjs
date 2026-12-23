import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { startGlmHome } from "../glm-home-preview.mjs";

// A 360 × 210 shot at four times display size. Keep the dashboard's dye,
// jacquard and displacement filter. Frame just the left lower selvedge.
const framing = `
  html, body { overflow: hidden }
  body > :not(#glm-ambient), .glm-band:not([data-pattern=lower]),
  .glm-lamps, .glm-rails { display: none !important }
  html[data-skin=glm] #glm-ambient[data-draped] {
    inset: -120px auto auto -64px;
    width: 1620px;
    height: 1012px;
    background-size: 2100px auto;
  }
  .glm-bands { inset: 0 }
  .glm-band[data-pattern=lower] {
    width: 2070px;
    top: 889px !important;
  }
`;

export async function stage({ page, dir }) {
  await mkdir(dir, { recursive: true });
  const viewport = page.viewportSize();
  const preview = await startGlmHome(0);
  try {
    await page.setViewportSize({ width: 1440, height: 840 });
    for (const theme of ["dark", "light"]) {
      await page.goto(`${preview.url}?still=1&theme=${theme}`);
      // The dashboard mounts the bands once their masks have decoded.
      await page.waitForSelector(`html[data-theme=${theme}] #glm-ambient[data-draped] [data-pattern=lower]`, {
        state: "attached",
      });
      await page.addStyleTag({ content: framing });
      await page.evaluate(async (mode) => {
        const cloth = new Image();
        cloth.src = `/skin-ambient/glm/jacquard-${mode}.webp`;
        await cloth.decode();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, theme);
      await page.screenshot({ path: join(dir, `${theme}.png`), scale: "css" });
    }
    await page.goto("about:blank");
  } finally {
    await preview.close();
    if (viewport) await page.setViewportSize(viewport);
  }
}
