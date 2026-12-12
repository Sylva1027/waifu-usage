import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { listenOnFetchPort } from "./fetch-port.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));

// Deliberately omit inherited discovery settings, NODE_OPTIONS and the user's service registry.
export function liteFixtureEnv({ root, codexHome }) {
  const env = {};
  for (const key of ["PATH", "SystemRoot", "ComSpec", "TMP", "TEMP", "TMPDIR", "TZ"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env,
    USERPROFILE: root,
    HOME: root,
    LOCALAPPDATA: root,
    APPDATA: root,
    XDG_DATA_HOME: root,
    CODEX_USAGE_HOMES: codexHome,
    CODEX_USAGE_STATE_FILE: path.join(root, "services.json"),
    CODEX_USAGE_OPEN: "0",
    HOST: "127.0.0.1",
    PORT: "0",
  };
}

export async function withLiteCli(fixture, run, { cwd = project, command = "run", preload } = {}) {
  const env = liteFixtureEnv(fixture);
  if (preload) {
    env.NODE_OPTIONS = `--import=${preload.href}`;
    env.LITE_BENCHMARK_DIR = fixture.root;
  }
  // PORT=0 can land on a port forbidden by fetch, breaking both the read and
  // shutdown. Probe a browser-compatible loopback port outside the timed run.
  const probe = createServer();
  await listenOnFetchPort(probe);
  env.PORT = String(probe.address().port);
  await new Promise((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())));
  const started = performance.now();
  const child = spawn(process.execPath, ["src/cli-lite.js", command, "--home-dir", fixture.root], {
    cwd,
    env,
    windowsHide: true,
    stdio: preload ? ["ignore", "pipe", "inherit", "ipc"] : ["ignore", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout });
  const exit = once(child, "close");
  const untilExit = exit.then(([code, signal]) => {
    throw new Error(`Lite CLI unexpectedly closed (${signal ?? code})`);
  });
  try {
    const [line] = await Promise.race([once(lines, "line", { signal: AbortSignal.timeout(30_000) }), untilExit]);
    const ready = performance.now();
    const base = line.match(/^Agent Usage dashboard: (http:\/\/127\.0\.0\.1:\d+)\/?$/)?.[1];
    assert.ok(base, line);
    const { services } = JSON.parse(await readFile(env.CODEX_USAGE_STATE_FILE, "utf8"));
    const service = services.find((entry) => entry.pid === child.pid);
    assert.equal(service?.edition, "lite");
    assert.equal(service.url, base);
    assert.ok(service.shutdownToken);
    try {
      return await run({ base, child, started, ready });
    } finally {
      const response = await fetch(`${base}/internal/shutdown`, {
        method: "POST",
        headers: { "x-codex-usage-shutdown-token": service.shutdownToken },
        signal: AbortSignal.timeout(5000),
      });
      await response.text();
      assert.equal(response.status, 202);
      const [code] = await Promise.race([
        exit,
        once(AbortSignal.timeout(30_000), "abort").then(() => {
          throw new Error("Lite CLI shutdown timed out");
        }),
      ]);
      assert.equal(code, 0);
    }
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}

export const publishedDashboard = "/api/usage?view=dashboard&preset=all&bucket=day&published=1";

export async function liteRequest(base, route = publishedDashboard, status = 200) {
  const response = await fetch(base + route, {
    method: route === "/api/usage/refresh" ? "POST" : "GET",
    signal: AbortSignal.timeout(120_000),
  });
  const body = await response.json();
  assert.equal(response.status, status, body.error);
  return body;
}

export async function refreshLite(base) {
  const { checkedAt } = await liteRequest(base, "/api/usage/refresh");
  assert.ok(checkedAt);
}
