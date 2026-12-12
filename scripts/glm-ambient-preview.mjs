import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { DEFAULT_SKIN_PREFERENCE, SKIN_PREFERENCE_KEY } from "../public/skins.js";
import { createUsageServer } from "../src/server.js";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";

const previewDirectory = "/dev/waifu-visuals/glm-ambient";
const glmPreference = JSON.stringify({ ...DEFAULT_SKIN_PREFERENCE, skinId: "glm" });

function previewHtml(html) {
  return html
    .replace('data-edition="waifu"', 'data-edition="waifu" data-skin-ambient="off"')
    .replace("<head>", `<head>
    <script>
      try {
        const key = ${JSON.stringify(SKIN_PREFERENCE_KEY)};
        const mode = new URLSearchParams(location.search).get("theme") || "dark";
        if (mode === "light" || mode === "dark") {
          localStorage.setItem("codexUsageTheme", mode);
          const prefs=JSON.parse(localStorage.getItem(key) || ${JSON.stringify(glmPreference)});
          localStorage.setItem(key, JSON.stringify({...prefs,skinId:"glm"}));
        } else if (localStorage.getItem(key) === null) localStorage.setItem(key, ${JSON.stringify(glmPreference)});
      } catch {}
    </script>`)
    .replace("</head>", `<link rel="stylesheet" href="${previewDirectory}/preview.css">
    <script type="module" src="/dev/waifu-visuals/skin-characters-preview.js"></script>
    <script type="module" src="${previewDirectory}/preview.js"></script>
    <script type="module">
      import { state } from "/app-state.js";
      import { nextPresetState } from "/dashboard-view-utils.js";
      Object.assign(state, nextPresetState(state, "all"));
    </script>
  </head>`)
    .replace('<div id="skinCharacters"', `<div id="glm-ambient" aria-hidden="true"></div><div id="skinCharacters"`);
}

export async function startGlmAmbientPreview(port = 4186) {
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  // Transform only a successful dashboard response, after the normal request checks have run.
  server.prependListener("request", (request, response) => {
    const pathname = request.url.split("?", 1)[0];
    if (request.method !== "GET" || pathname !== "/") return;
    const end = response.end;
    response.end = function (body, ...args) {
      if (response.statusCode === 200 && Buffer.isBuffer(body)) body = previewHtml(body.toString("utf8"));
      return end.call(this, body, ...args);
    };
  });

  const close = async () => {
    try {
      await server.close();
    } finally {
      await fixture.close();
    }
  };
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    return { url: `http://127.0.0.1:${server.address().port}/`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const preview = await startGlmAmbientPreview();
  console.log(`Glm ambient dashboard: ${preview.url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, preview.close);
}
