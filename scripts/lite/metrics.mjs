import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { refreshLite, withLiteCli } from "../../test-support/lite-cli.mjs";

export function distribution(values) {
  assert.ok(values.length && values.every((value) => Number.isFinite(value) && value >= 0));
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (p) => sorted[Math.ceil(sorted.length * p) - 1];
  return { n: values.length, p50: quantile(0.5), p95: quantile(0.95), max: sorted.at(-1), values };
}

// Aggregate coincident observations, never the sum of independent high-water marks.
export function resourceMetrics(profiles) {
  const cli = profiles.find((p) => p.role === "cli");
  const workers = profiles.filter((p) => p.role === "executor");
  assert.ok(cli && workers.length, "Missing CLI or executor telemetry");
  const { idleStart, idleEnd } = cli.idle;
  const idleMs = idleEnd.time - idleStart.time;
  assert.ok(idleMs > 0);
  const points = profiles.flatMap((profile) => profile.points.map((p) => ({ profile, ...p })));
  const live = new Map();
  let sampledPeakRssBytes = 0;
  for (const { profile, rss, time } of points.sort((a, b) => a.time - b.time)) {
    live.set(profile, rss);
    sampledPeakRssBytes = Math.max(
      sampledPeakRssBytes,
      [...live.values()].reduce((a, b) => a + b, 0),
    );
    if (time === profile.points.at(-1).time) live.delete(profile);
  }
  const idleCpuMs = (idleEnd.cpuUs - idleStart.cpuUs) / 1000;
  return {
    sampledPeakRssBytes,
    idleMs,
    idleCliCpuMs: idleCpuMs,
    idleCliOneCorePercent: (100 * idleCpuMs) / idleMs,
    idleCliRssBytes: [idleStart.rss, idleEnd.rss],
    workersDuringIdle: workers.filter((p) => p.points.at(-1).time > idleStart.time && p.points[0].time < idleEnd.time)
      .length,
    processes: profiles.map(({ role, points, maxRssKiB }) => ({
      role,
      peakRssBytes: maxRssKiB * 1024,
      cpuMs: points.at(-1).cpuUs / 1000,
      samples: points.length,
    })),
  };
}

export async function measureResources(fixture, idleMs, read) {
  await withLiteCli(
    fixture,
    async ({ base, child }) => {
      const mark = async (command) => {
        const received = once(child, "message", { signal: AbortSignal.timeout(5000) });
        child.send(command);
        assert.equal((await received)[0], command);
      };
      await refreshLite(base);
      await read(base);
      const controller = new AbortController();
      try {
        const stream = await fetch(`${base}/api/usage-events?watch=0`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(idleMs + 15_000)]),
        });
        assert.equal(stream.status, 200);
        assert.equal((await stream.body.getReader().read()).done, false);
        await wait(750);
        await mark("idleStart");
        await wait(idleMs);
        await mark("idleEnd");
      } finally {
        controller.abort();
      }
    },
    { preload: new URL("./resource-probe.mjs", import.meta.url) },
  );
  const files = (await readdir(fixture.root)).filter((file) => /^lite-profile-\d+\.json$/.test(file));
  const profiles = await Promise.all(
    files.map(async (file) => JSON.parse(await readFile(path.join(fixture.root, file), "utf8"))),
  );
  return resourceMetrics(profiles);
}
