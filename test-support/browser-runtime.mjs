import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function resolveBrowserRuntime() {
  const executablePath = [
    process.env.AGENT_USAGE_EDGE_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/microsoft-edge",
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/google-chrome",
  ].find((file) => file && existsSync(file));
  if (!executablePath) return null;
  for (const candidate of [
    process.env.AGENT_USAGE_PLAYWRIGHT_MODULE,
    path.join(
      homedir(),
      ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs",
    ),
  ]) {
    if (!candidate) continue;
    try {
      const { chromium } = await import(existsSync(candidate) ? pathToFileURL(candidate).href : candidate);
      if (chromium) return { chromium, executablePath };
    } catch {
      // An optional developer runtime may not be installed.
    }
  }
  return null;
}
