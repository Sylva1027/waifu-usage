import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { startPreview } from "./waifu-visuals/diorama-preview.mjs";

const scenePath = "/skin-ambient/gemini/scene.js";
const javascript = "text/javascript; charset=utf-8";
const art = new URL("../output/gemini-home/art/", import.meta.url);
const concepts = new URL("../docs/plans/2026-12-15-waifu-diorama/concepts/", import.meta.url);
const assets = new Map([
  ...["diorama-interaction", "gemini-touch", "gemini-touch-motion"].map((module) => [
    `/gemini-home/${module}.mjs`,
    [new URL(`./waifu-visuals/${module}.mjs`, import.meta.url), javascript],
  ]),
  ["/gemini-home/cat.js", [new URL("./waifu-visuals/gemini-home-cat.mjs", import.meta.url), javascript]],
  ["/gemini-home/policy.js", [new URL("./waifu-visuals/gemini-home-policy.mjs", import.meta.url), javascript]],
  ["/gemini-home/rim.js", [new URL("./waifu-visuals/gemini-rim.mjs", import.meta.url), javascript]],
  [
    "/gemini-home/gemini-ledge-cels.mjs",
    [new URL("./waifu-visuals/gemini-ledge-cels.mjs", import.meta.url), javascript],
  ],
  ["/gemini-home/gemini-wake-cels.mjs", [new URL("./waifu-visuals/gemini-wake-cels.mjs", import.meta.url), javascript]],
  ["/gemini-home/manifest.json", [new URL("manifest.json", art), "application/json"]],
]);

function previewAsset(pathname, entry) {
  if (entry === "cat" && pathname === "/review")
    return [new URL("../output/gemini-home/Gemini-touch.html", import.meta.url), "text/html; charset=utf-8"];
  const sheet = /^\/gemini-home\/([a-zA-Z0-9-]+\.webp)$/.exec(pathname);
  if (sheet) return [new URL(sheet[1], art), "image/webp"];
  // Only solo previews need access to the full-resolution sources.
  const extra = /^\/gemini-home\/(ledge|wake)(?:\.js|-([a-z]+\.png))$/.exec(pathname);
  if (extra && (entry === "wake" || entry === extra[1])) {
    const [, take, drawing] = extra;
    if (drawing) return [new URL(`gemini-${take}-v1/${drawing}`, concepts), "image/png"];
    const name = `gemini-${take}-cat.mjs`;
    return [new URL(`./waifu-visuals/${name}`, import.meta.url), javascript];
  }
  return assets.get(pathname);
}

// Keep the skin's paint function, image decoding and disposal. Only the cat
// controls the playhead in this preview, including during theme changes.
async function previewScene(entry) {
  const source = await readFile(new URL(`../public${scenePath}`, import.meta.url), "utf8");
  const touch = entry === "cat";
  const adapted = source
    .replace(/ {2}function requestGust\(reason\) \{[\s\S]*?\n {2}\}/, "  function requestGust() {}")
    .replace(/ {2}reducedMotion\.addEventListener\([\s\S]*?\n {2}\);/, "")
    .replace(
      "  syncTheme();",
      `  mountCat({ root, wall, backdrop, paint, frameDuration, lastFrame, signal: listeners.signal${touch ? ", touch: mountGeminiTouch" : ""} });
  syncTheme();`,
    );
  if (
    !adapted.includes("mountCat(") ||
    !adapted.includes("function requestGust() {}") ||
    adapted.includes("reducedMotion.addEventListener")
  ) {
    throw new Error("Gemini scene hooks changed. Check scripts/gemini-home-preview.mjs.");
  }
  const input = touch ? 'import { mountGeminiTouch } from "/gemini-home/gemini-touch.mjs";\n' : "";
  return `${input}import { mountCat } from "/gemini-home/${entry}.js";\n${adapted}`;
}

export async function catPreview(entry = "cat") {
  const scene = Buffer.from(await previewScene(entry));
  const title = entry === "wake" ? "睡醒回星" : "星链上的猫猫";
  const page = {
    skin: "gemini",
    title: "Gemini · " + title,
    starts: entry === "cat" ? ["c", "sleep"] : [],
    scene: scenePath,
  };
  function asset(url) {
    if (url.pathname === scenePath && url.searchParams.get("still") !== "1") return [scene, javascript];
    return previewAsset(url.pathname, entry);
  }
  return { page, asset };
}

export async function startGeminiHome(port = 4188, variant = false) {
  const { page, asset } = await catPreview(variant === "wake" ? "wake" : variant ? "ledge" : "cat");
  return startPreview(port, () => page, asset);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const preview = process.argv.includes("--wake")
    ? await startGeminiHome(4190, "wake")
    : process.argv.includes("--ledge")
      ? await startGeminiHome(4189, true)
      : await startGeminiHome();
  console.log(`Gemini 星链样例首页  ${preview.url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, preview.close);
}
