import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { PROFILE } from "../src/profile.js";

test("services use the requested home and leave a foreign registration untouched even with a shared file", {
  timeout: 60000,
}, async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "dashboard-service-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_USAGE_OPEN: "0" };
  for (const name of ["CODEX_USAGE_STATE_FILE", "WAIFU_USAGE_STATE_FILE", "PORT", "HOST", "CODEX_HOME"])
    delete env[name];
  const custom = path.join(home, "custom");
  const cli = (...args) =>
    promisify(execFile)(process.execPath, ["src/cli.js", ...args, "--home-dir", custom], {
      env,
      windowsHide: true,
      timeout: 45000,
    });
  const registry = path.join(custom, PROFILE, "services.json");
  const read = async (file) => JSON.parse(await readFile(file, "utf8")).services;
  const shared = path.join(home, "shared.json");
  const state = ["--state-file", shared];
  t.after(async () => {
    await cli("stop").catch(() => {});
    await cli("stop", ...state).catch(() => {});
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  await cli("stop");
  await assert.rejects(read(registry), { code: "ENOENT" });
  await cli("dashboard", "--port", "0", "--no-open");
  const [first] = await read(registry);
  assert.equal(first.edition, "waifu");
  assert.equal((await fetch(first.url)).status, 200);
  const repeat = await cli("dashboard", "--no-open");
  assert.ok(repeat.stdout.includes(first.url));
  assert.equal((await read(registry)).length, 1);
  const foreign = { ...first, edition: "other" };
  await writeFile(shared, JSON.stringify({ services: [foreign] }));
  await cli("dashboard", "--no-open", ...state);
  const both = await read(shared);
  assert.equal(both.length, 2);
  assert.ok(both.some((x) => x.edition === "waifu" && x.port >= 3765 && x.port <= 3775 && (x.port - 3765) % 2 === 0));
  await cli("stop", ...state);
  assert.deepEqual(await read(shared), [foreign]);
  assert.equal((await fetch(first.url)).status, 200);
  await cli("stop");
  assert.deepEqual(await read(registry), []);
});
