import assert from "node:assert/strict";
import { statSync } from "node:fs";
import test from "node:test";
import { createUsageServer, LITE_PUBLIC_FILES } from "../src/server-lite.js";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import { measureLiteBrowser, resolveLiteBrowserRuntime } from "../test-support/lite-browser.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";

test("Lite browser measurements require a local fixture and a positive sample count", async () => {
  await assert.rejects(measureLiteBrowser("https://example.com"), /local Lite/);
  await assert.rejects(measureLiteBrowser("http://localhost", { samples: 0 }), /samples/);
});

test("Lite desktop measures independent page loads and a real All selection on the published index", async (t) => {
  if (!(await resolveLiteBrowserRuntime())) {
    assert.ok(!process.env.CI, "CI requires a browser runtime");
    return t.skip("No local browser runtime");
  }
  const fixture = createLiteEditionFixture();
  const server = createUsageServer(fixture.options);
  t.after(async () => {
    await server.close();
    fixture.close();
  });
  await listenOnFetchPort(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/usage/refresh`, { method: "POST" })).status, 200);
  const result = await measureLiteBrowser(base, { samples: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  assert.deepEqual(result.viewport, { width: 1920, height: 1080 });
  assert.ok(result.browserVersion);
  assert.equal(result.rounds.length, 2);
  for (const round of result.rounds) {
    assert.ok(round.fcpMs > 0 && round.interactiveMs > 0);
    assert.ok(round.dataReadyMs >= round.interactiveMs && round.allReadyMs > 0);
    assert.equal(round.allTotal, fixture.expected.totals.total);
    assert.equal(round.requestCount, round.paths.length);
    assert.equal(round.initialRequestCount, round.requestCount - 1);
    assert.equal(round.initialStaticBytes, round.staticBytes);
    const api = round.paths.filter((url) => url.startsWith("/api/"));
    assert.deepEqual(api.sort(), ["/api/imports", "/api/usage", "/api/usage", "/api/usage-events"]);
    assert.ok(round.paths.includes("/lite/app.js"));
    let bytes = 0;
    for (const url of round.paths) {
      if (url.startsWith("/api/")) continue;
      const file = url === "/" ? "lite/index.html" : url.slice(1);
      assert.ok(LITE_PUBLIC_FILES.includes(file), file);
      bytes += statSync(new URL(`../public/${file}`, import.meta.url)).size;
    }
    assert.equal(round.staticBytes, bytes);
  }
});
