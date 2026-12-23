// Each sample has an isolated database and uses the real dashboard. Only
// the preview script, locally generated images and recordings are extra.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createUsageServer } from "../../src/server.js";
import { listenOnFetchPort } from "../../test-support/fetch-port.mjs";
import { createPaletteFixture, createPaletteServerOptions } from "../../test-support/skin-palette-fixture.mjs";
import { buildPreferenceSeedSource } from "../skin-palette/capture.mjs";
import { desktop } from "./diorama-desk.mjs";

const htmlType = "text/html; charset=utf-8";
function home(html, params, { skin, src, choose, scene }) {
  const theme = params.get("theme");
  const seed = buildPreferenceSeedSource({ theme: "dark", skinId: skin, showCharacters: false });
  const color = theme === "dark" || theme === "light" ? `localStorage.setItem("codexUsageTheme", "${theme}");` : "";
  // An explicit link may open another animal in the same local demo.
  // A normal reload keeps the choice made in the skin picker.
  const select =
    choose && params.get("skin") === skin
      ? `
    const key="codexUsageSkinV1";
    const previous=JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key,JSON.stringify({...previous,skinId:"${skin}"}));`
      : "";
  const still = params.get("still") === "1";
  const reference =
    still && scene ? `<script type="importmap">{"imports":{"${scene}":"${scene}?still=1"}}</script>` : "";
  const module = still || !src ? "" : `<script type="module" src="${src}"></script>`;
  return html
    .replace(
      "<head>",
      `<head>
    ${reference}
    <script>${seed};${color}${select}</script>
    <script type="module">
      import { state } from "/app-state.js";
      import { nextPresetState } from "/dashboard-view-utils.js";
      Object.assign(state, nextPresetState(state, "all"));
    </script>`,
    )
    .replace("</body>", `${module}</body>`);
}

// The dashboard's ordinary static handler remains responsible for every
// URL outside the small preview allowlist, including the untouched scene.
function mount(server, config, asset) {
  const [serve] = server.listeners("request");
  server.off("request", serve);
  server.on("request", (request, response) => {
    const origin = `http://127.0.0.1:${request.socket.localPort}`;
    const url = URL.parse(request.url, origin);
    if (
      request.method === "GET" &&
      url?.origin === origin &&
      request.headers.host === url.host &&
      request.headersDistinct.host?.length === 1
    ) {
      const send = (type, body) =>
        response.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(body);
      if (url.pathname === "/desk") {
        const { title, starts, choose, skin } = config(url.searchParams);
        if (title) return send(htmlType, desktop(url.searchParams, title, starts, choose ? skin : null));
      }
      const extra = asset(url);
      if (extra) {
        const [source, type] = extra;
        if (Buffer.isBuffer(source)) return send(type, source);
        readFile(source).then(
          (bytes) => send(type, bytes),
          () =>
            response
              .writeHead(404, { "cache-control": "no-store" })
              .end("Missing local diorama asset. Build the preview art first."),
        );
        return;
      }
      if (url.pathname === "/") {
        const end = response.end;
        response.end = function (body, ...args) {
          if (response.statusCode === 200 && Buffer.isBuffer(body))
            body = home(body.toString("utf8"), url.searchParams, config(url.searchParams));
          return end.call(this, body, ...args);
        };
      }
    }
    serve.call(server, request, response);
  });
}
export async function startPreview(port, config, asset) {
  const fixture = await createPaletteFixture();
  const server = createUsageServer(createPaletteServerOptions(fixture));
  const close = async () => {
    try {
      await server.close();
    } finally {
      await fixture.close();
    }
  };
  try {
    mount(server, config, asset);
    if (port === 0) await listenOnFetchPort(server);
    else {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
    }
    return { url: `http://127.0.0.1:${server.address().port}/`, close };
  } catch (error) {
    await close();
    throw error;
  }
}
