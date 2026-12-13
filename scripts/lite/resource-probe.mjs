// Preloaded only in the benchmark's separate resource pass. The executor inherits NODE_OPTIONS.
import { writeFileSync } from "node:fs";
import path from "node:path";

const directory = process.env.LITE_BENCHMARK_DIR;
if (!directory || !process.send) throw new Error("Use the Lite benchmark launcher");
const role = process.env.CODEX_USAGE_EXECUTOR_CHILD === "1" ? "executor" : "cli";
const points = [];
function sample() {
  const { user, system } = process.cpuUsage();
  points.push({
    time: performance.timeOrigin + performance.now(),
    rss: process.memoryUsage.rss(),
    cpuUs: user + system,
  });
}
sample();
const timer = setInterval(sample, 20).unref();
const idle = {};
if (role === "cli") {
  process.on("message", (command) => {
    if (command !== "idleStart" && command !== "idleEnd") return;
    clearInterval(timer); // No periodic observer work inside the idle window.
    sample();
    idle[command] = points.at(-1);
    process.send(command);
  });
}

process.once("exit", () => {
  sample();
  const file = path.join(directory, `lite-profile-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ role, points, idle, maxRssKiB: process.resourceUsage().maxRSS }), {
    flag: "wx",
  });
});
