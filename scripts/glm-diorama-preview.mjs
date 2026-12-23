import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { createUsageServer } from "../src/server.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../test-support/skin-palette-fixture.mjs";
import { buildPreferenceSeedSource } from "./skin-palette/capture.mjs";

const path = "/dev/waifu-visuals/glm-diorama";
const index = path + "/index.html";
const seed = buildPreferenceSeedSource({ theme: "dark", skinId: "glm", showCharacters: false });

// Only this temporary fixture host injects the demo. The regular dashboard,
// event stream, real preferences and the GLM ambient module need no changes.
function page(html, url) {
  if (url.pathname === index) return html.replace('<html lang="zh-CN"', '<html data-preview="live" lang="zh-CN"');
  const scene = url.searchParams.get("scene");
  const live = scene === "still" ? "" : `<script type="module" src="${path}/dashboard.js"></script>`;
  return html
    .replace(
      "<head>",
      `<head>
  <script>${seed}</script>
  <script type="module">
    import { state } from "/app-state.js";
    import { nextPresetState } from "/dashboard-view-utils.js";
    Object.assign(state, nextPresetState(state, "all"));
  </script>`,
    )
    .replace("</body>", live + "</body>");
}
export async function startGlmPreview(port = 4181) {
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  server.prependListener("request", (request, response) => {
    if (request.method !== "GET") return;
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname !== "/" && url.pathname !== index) return;
    const end = response.end;
    response.end = function (body, ...rest) {
      if (response.statusCode === 200 && Buffer.isBuffer(body)) body = page(body.toString("utf8"), url);
      return end.call(this, body, ...rest);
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
    if (port === 0) await listenOnFetchPort(server);
    else {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
    }
    const origin = "http://127.0.0.1:" + server.address().port;
    return { url: origin + "/", stage: origin + index, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const preview = await startGlmPreview();
  console.log("GLM 试演  " + preview.stage);
  console.log("样例首页  " + preview.url);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, preview.close);
}
