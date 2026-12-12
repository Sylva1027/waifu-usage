import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  liteFixtureEnv,
  liteRequest,
  publishedDashboard,
  refreshLite,
  withLiteCli,
} from "../test-support/lite-cli.mjs";
import { liteRuntimeFiles } from "../test-support/lite-dependencies.mjs";
import { createLiteEditionFixture } from "../test-support/lite-edition-fixture.mjs";

test("Lite CLI, HTTP and forked executor work from a source tree containing only the runtime allowlist", async (t) => {
  const fixture = createLiteEditionFixture();
  t.after(fixture.close);
  const cwd = path.join(fixture.root, "Lite only");
  // Leave even the optional shared routes out of this tree. Starting, refreshing and
  // reopening the published dashboard must never need a compatibility or archive reader.
  const deferred = new Set([
    "src/cli-history.js",
    "src/server-usage.js",
    "src/server-history.js",
    "src/indexed-dashboard.js",
  ]);
  for (const name of liteRuntimeFiles) {
    if (deferred.delete(name)) continue;
    const dest = path.join(cwd, name);
    assert.ok(dest.startsWith(cwd + path.sep));
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(new URL(`../${name}`, import.meta.url), dest);
  }

  assert.equal(deferred.size, 0, "deferred modules must still be shipped for compatibility requests");
  const check = async (base) => {
    const { summary } = await liteRequest(base);
    assert.deepEqual(summary.totals, fixture.expected.totals);
    assert.equal(summary.eventCount, 4);
    assert.equal(summary.sessionCount, 4);
    assert.equal(summary.cacheHitRate, 1 / 3);
    for (const name of ["costEstimate", "records", "achievements"]) assert.equal(name in summary, false);
  };
  await withLiteCli(
    fixture,
    async ({ base }) => {
      const page = await fetch(base);
      assert.equal(page.status, 200);
      assert.equal(await page.text(), await readFile(path.join(cwd, "public/lite/index.html"), "utf8"));
      for (const route of [
        "/api/achievements",
        "/api/pricing",
        "/app.js",
        "/skins.js",
        "/waifu-motion.js",
        "/dashboard-runtime.js",
        "/usage-dashboard-state.js",
      ]) {
        const response = await fetch(base + route);
        await response.text();
        assert.equal(response.status, 404, route);
      }
      assert.equal((await liteRequest(base, publishedDashboard, 409)).code, "USAGE_INDEX_UNAVAILABLE");
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          await refreshLite(base);
          await check(base);
        }),
      );
    },
    { cwd },
  );

  await withLiteCli(fixture, ({ base }) => check(base), { cwd, command: "serve" });
  const { stdout } = await promisify(execFile)(process.execPath, ["src/cli-lite.js", "summary", "--json"], {
    cwd,
    env: liteFixtureEnv(fixture),
    timeout: 30_000,
    windowsHide: true,
  });
  assert.deepEqual(JSON.parse(stdout).summary.totals, fixture.expected.totals);
});
