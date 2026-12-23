import { pathToFileURL } from "node:url";
import { startPreview } from "./waifu-visuals/diorama-preview.mjs";
import { catPreview } from "./gemini-home-preview.mjs";

const path = "/dev/waifu-visuals/glm-home";
const routine = new URL("../output/glm-routine/", import.meta.url);
const assets = new Map([
  ...["diorama-interaction", "glm-routine", "glm-routine-cels", "glm-routine-policy", "glm-routine-touch"].map(
    (name) => [
      "/glm-home/" + name + ".mjs",
      [new URL("./waifu-visuals/" + name + ".mjs", import.meta.url), "text/javascript; charset=utf-8"],
    ],
  ),
  ["/glm-home/manifest.json", [new URL("art/manifest.json", routine), "application/json"]],
  ["/review", [new URL("GLM.html", routine), "text/html; charset=utf-8"]],
  [`${path}/art/manifest.json`, [new URL("../output/glm-home/art/manifest.json", import.meta.url), "application/json"]],
  [`${path}/art/sheet.webp`, [new URL("../output/glm-home/art/sheet.webp", import.meta.url), "image/webp"]],
]);
for (const [file, mime] of [
  ["manifest.json", "application/json"],
  ["sheet.webp", "image/webp"],
]) {
  assets.set(`${path}/pounce/${file}`, [new URL(`../output/glm-pounce-home/art/${file}`, import.meta.url), mime]);
}

export async function startGlmHome(port = 4182, defaultRoute = "normal") {
  const cat = defaultRoute === "pets" ? await catPreview() : null;
  const routineMode = defaultRoute === "routine" || !!cat;
  function config(params) {
    const route = cat ? "routine" : (params.get("route") ?? defaultRoute);
    const src =
      route === "routine"
        ? "/glm-home/glm-routine.mjs"
        : path + "/dashboard.js" + (route === "pounce" ? "?pounce" : "");
    const fox = {
      skin: "glm",
      title: routineMode ? "GLM · 织带上的小狐狸" : null,
      starts: ["jump", "model", "chart", "sleep", "read", "pounce"],
    };
    const animal = cat && params.get("skin") === "gemini" ? cat.page : fox;
    return { ...animal, src, scene: cat?.page.scene, choose: !!cat };
  }
  function asset(url) {
    if (cat && url.pathname === "/cat-review") return cat.asset(new URL("/review", url));
    const sheet = /^\/glm-home\/((?:fox-\d+|pounce)\.webp)$/.exec(url.pathname);
    if (sheet) return [new URL("art/" + sheet[1], routine), "image/webp"];
    return assets.get(url.pathname) ?? cat?.asset(url);
  }
  return startPreview(port, config, asset);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const preview = process.argv.includes("--pets")
    ? await startGlmHome(4193, "pets")
    : process.argv.includes("--routine")
      ? await startGlmHome(4192, "routine")
      : process.argv.includes("--pounce")
        ? await startGlmHome(4186, "pounce")
        : await startGlmHome();
  console.log(`逐帧样例首页  ${preview.url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, preview.close);
}
