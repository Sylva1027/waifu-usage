import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, open, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { automaticPricingFile } from "../src/pricing-store.js";
import { readServices, writeServices } from "../src/cli.js";
import { discoverUsageSources } from "../src/usage-core.js";

function jsonl(rows) {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

async function makeFixtureHome(at = Date.parse("2026-05-01T02:01:00.000Z")) {
  const fakeHome = await mkdtemp(path.join(tmpdir(), "codex-cli-"));
  const sessionDir = path.join(fakeHome, ".codex", "sessions", "2026", "05", "01");
  await mkdir(sessionDir, { recursive: true });
  await writeFile(
    path.join(sessionDir, "rollout.jsonl"),
    jsonl([
      {
        timestamp: new Date(at - 60_000).toISOString(),
        type: "session_meta",
        payload: { id: "cli-run-1", source: "cli", originator: "codex-tui", cwd: "/work/cli" },
      },
      {
        timestamp: new Date(at).toISOString(),
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              total_tokens: 77,
              input_tokens: 60,
              cached_input_tokens: 10,
              output_tokens: 17,
              reasoning_output_tokens: 3,
            },
          },
        },
      },
    ]),
  );
  // CLI lifecycle tests use a fresh pricing cache instead of depending on the public network.
  const timestamp = new Date().toISOString();
  const pricingCache = automaticPricingFile({ homeDir: fakeHome });
  await mkdir(path.dirname(pricingCache), { recursive: true });
  await writeFile(
    pricingCache,
    JSON.stringify({
      priceAttemptedAt: timestamp,
      priceUpdatedAt: timestamp,
      exchangeRateAttemptedAt: timestamp,
      exchangeRateUpdatedAt: timestamp,
    }),
  );
  await writeFile(
    path.join(fakeHome, ".codex-usage", "imports.json"),
    JSON.stringify({ version: 2, imports: await discoverUsageSources({ homeDir: fakeHome, env: {} }) }),
  );
  return fakeHome;
}

function waitForServerUrl(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for server URL. Output: ${output}`));
    }, 10_000);

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited before ready: ${code}. Output: ${output}`));
    });
  });
}

function waitForExit(child) {
  if (child.exitCode !== null) {
    return Promise.resolve(child.exitCode);
  }
  return new Promise((resolve) => child.once("exit", resolve));
}

function isolatedEnv(homeDir) {
  // Keep CLI integration tests from reading the developer's real ~/.codex-usage state.
  const environment = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(homeDir, "AppData", "Local"),
  };
  for (const key of Object.keys(environment))
    if (
      /^(?:CODEX_HOME|CODEX_USAGE_(?:HOMES|IMPORT_DIRS|.*_HOMES)|HERMES_HOME|HERMES_DATA_DIR_SUFFIX|CLAUDE_CONFIG_DIR|XDG_DATA_HOME)$/.test(
        key,
      )
    )
      delete environment[key];
  return environment;
}

function runCli(args, env = process.env, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [options.entryFile ?? "src/cli.js", ...args], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      output += text;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(options.stdoutOnly ? stdout : output);
      } else {
        reject(new Error(`cli exited with ${code}: ${output}`));
      }
    });
  });
}

test("json export keeps a large project log's events and totals", async (t) => {
  const homeDir = await mkdtemp(path.join(tmpdir(), "codex-cli-project-export-"));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  const project = path.join(homeDir, "project");
  const folder = path.join(project, ".codex-usage");
  await mkdir(folder, { recursive: true });
  const eventCount = 150_000;
  const row = {
    timestamp: "2026-11-03T01:00:00Z",
    session_id: "large",
    model: "gpt-6-sol",
    usage: { total_tokens: 1, input_tokens: 1, output_tokens: 0 },
  };
  await writeFile(
    path.join(folder, "usage.jsonl"),
    jsonl(Array.from({ length: eventCount }, (_, index) => ({ ...row, request_id: String(index) }))),
  );
  const output = path.join(homeDir, "report.json");
  const stdout = await open(output, "w");
  try {
    const result = spawnSync(process.execPath, ["src/cli.js", "json", "--home-dir", homeDir], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: { ...isolatedEnv(homeDir), CODEX_USAGE_IMPORT_DIRS: project },
      stdio: ["ignore", stdout.fd, "pipe"],
      encoding: "utf8",
      windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    await stdout.close();
  }
  // Count the event entries while reading the large pretty-printed JSON incrementally.
  let events = 0;
  let inEvents = false;
  let remainingJson = "";
  for await (const line of (await open(output)).readLines()) {
    if (line === '    "events": [') {
      inEvents = true;
      remainingJson += '    "events": [\n';
      continue;
    }
    if (inEvents && (line === "    ]," || line === "    ]")) inEvents = false;
    if (!inEvents) remainingJson += `${line}\n`;
    else if (line === "      {") events++;
  }
  const { report, summary } = JSON.parse(remainingJson);
  assert.equal(events, eventCount);
  assert.equal(report.sessions[0].total.total, eventCount);
  assert.equal(summary.totals.total, eventCount);
});

async function waitFor(predicate, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

test("service registry writes stay fully readable while replacing the file", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-cli-registry-atomic-"));
  const stateFile = path.join(root, "services.json");
  const previous = [{ pid: 1, url: "http://127.0.0.1:1", shutdownToken: "previous" }];
  const next = Array.from({ length: 2_000 }, (_, index) => ({
    pid: index + 2,
    url: `http://127.0.0.1:${index + 2}`,
    shutdownToken: "x".repeat(1024),
  }));

  try {
    await writeServices(stateFile, previous);
    let writeSettled = false;
    const write = writeServices(stateFile, next).finally(() => {
      writeSettled = true;
    });
    const reader = waitFor(async () => {
      const services = await readServices(stateFile);
      if (services.length === next.length) {
        assert.equal(services.at(-1).pid, next.at(-1).pid);
        return true;
      }
      assert.deepEqual(services, previous);
      return writeSettled;
    });
    const [writeResult, readerResult] = await Promise.allSettled([write, reader]);
    if (writeResult.status === "rejected") throw writeResult.reason;
    if (readerResult.status === "rejected") throw readerResult.reason;
    assert.equal(readerResult.value, true, "registry reader timed out");
    assert.deepEqual(await readServices(stateFile), next);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("failed service registry replacement preserves the previous complete file", {
  skip: process.platform !== "win32",
}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-cli-registry-failure-"));
  const stateFile = path.join(root, "services.json");
  const previous = [{ pid: 1, url: "http://127.0.0.1:1", shutdownToken: "previous" }];

  try {
    await writeServices(stateFile, previous);
    await chmod(stateFile, 0o444);
    let writeSettled = false;
    const write = writeServices(stateFile, [{ pid: 2, url: "http://127.0.0.1:2" }]).finally(() => {
      writeSettled = true;
    });
    const reader = waitFor(async () => {
      assert.deepEqual(await readServices(stateFile), previous);
      return writeSettled;
    });
    const [writeResult, readerResult] = await Promise.allSettled([write, reader]);
    assert.equal(writeResult.status, "rejected");
    assert.equal(readerResult.status, "fulfilled");
    assert.equal(readerResult.value, true, "registry reader timed out");
    assert.deepEqual(await readServices(stateFile), previous);
  } finally {
    await chmod(stateFile, 0o666);
    await rm(root, { recursive: true, force: true });
  }
});

test("service registry parsing still reports malformed JSON", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codex-cli-registry-parse-"));
  const stateFile = path.join(root, "services.json");

  try {
    await writeFile(stateFile, '{"services":');
    await assert.rejects(readServices(stateFile), SyntaxError);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli run starts a local usage server", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const child = spawn(
    process.execPath,
    ["src/cli.js", "run", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
    {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: isolatedEnv(homeDir),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  try {
    const url = await waitForServerUrl(child);
    const usage = await fetch(`${url}/api/usage`).then((response) => response.json());
    assert.equal(usage.summary.totals.total, 77);
  } finally {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      await waitForExit(child);
    }
  }
});

test("cli summary --json returns lightweight summary metadata without full report", async () => {
  const homeDir = await makeFixtureHome();

  const output = await runCli(["summary", "--json", "--home-dir", homeDir], isolatedEnv(homeDir), { stdoutOnly: true });
  const parsed = JSON.parse(output);

  assert.equal(parsed.summary.totals.total, 77);
  assert.equal(parsed.metadata.eventCount, 1);
  // M4.3 返工1（复核 §1）：原来只检查**单数** `parsed.report === undefined`，
  // 所以用**复数** `reports` 导出全部事件仍会假绿。这里改为钉住完整顶层键集合。
  assert.deepEqual(Object.keys(parsed).sort(), ["metadata", "summary"], "轻量摘要必须恰好输出 metadata 与 summary");
  assert.equal(parsed.report, undefined);
  assert.equal(parsed.reports, undefined);
  assert.equal(parsed.results, undefined);
  // 摘要**不得**携带任何完整历史报告：事件明细只可能出现在 `report(s)` 里
  assert.ok(!output.includes('"events"'), "摘要输出不得包含完整事件数组");
  assert.ok(!output.includes('"rollout'), "摘要输出不得包含会话文件名");
  assert.ok((await stat(path.join(homeDir, ".codex-usage", "usage-index.sqlite"))).size > 0);
});

test("cli gateway starts a background usage server and returns", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  let url = "";

  try {
    const output = await runCli(
      ["gateway", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
      isolatedEnv(homeDir),
    );
    const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    assert.ok(match, output);
    url = match[0];

    const usage = await fetch(`${url}/api/usage`).then((response) => response.json());
    assert.equal(usage.summary.totals.total, 77);
  } finally {
    await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
  }
});

test("Waifu gateway registers its default heap budget and honors an explicit restart budget", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const env = isolatedEnv(homeDir);
  delete env.CODEX_USAGE_MEMORY_MB;
  const args = ["--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile];

  try {
    await runCli(["gateway", ...args], env);
    const [initial] = await readServices(stateFile);
    assert.ok(initial.nodeExecArgv.includes("--max-old-space-size=1024"));
    await runCli(["restart", "--memory-mb", "640", ...args], { ...env, CODEX_USAGE_MEMORY_MB: "384" });
    const [restarted] = await readServices(stateFile);
    assert.ok(restarted.nodeExecArgv.includes("--max-old-space-size=640"));
  } finally {
    await runCli(["stop", "--state-file", stateFile], env);
  }
});

test("cli stop waits for accepted shutdown cleanup beyond five seconds", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createServer } from 'node:http';
       const server = createServer((request, response) => {
         response.writeHead(202).end();
         server.close();
         setTimeout(() => process.exit(0), 6000);
       });
       server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    const url = await waitForServerUrl(child);
    await writeFile(stateFile, JSON.stringify({ services: [{ pid: child.pid, url, shutdownToken: "fixture-token" }] }));
    const output = await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
    assert.match(output, /Stopped 1 Waifu Usage service/);
    assert.equal(await waitForExit(child), 0);
    assert.deepEqual(JSON.parse(await readFile(stateFile, "utf8")).services, []);
  } finally {
    if (child.exitCode === null) child.kill();
    await waitForExit(child);
  }
});

test("cli stop shuts down a service on a port blocked by fetch", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createServer } from 'node:http';
       const ports = [1720, 6000, 6665, 6666, 6667, 6668, 6669, 10080];
       const server = createServer((request, response) => {
         if (request.method !== 'POST' || request.url !== '/internal/shutdown' ||
             request.headers['x-codex-usage-shutdown-token'] !== 'fixture-token') {
           response.writeHead(403).end();
           return;
         }
         response.writeHead(202).end();
         server.close(() => process.exit(0));
       });
       const listen = () => server.listen(ports.shift(), '127.0.0.1');
       server.on('error', (error) => {
         if (error.code === 'EADDRINUSE' && ports.length) listen();
         else throw error;
       });
       server.on('listening', () => console.log('http://127.0.0.1:' + server.address().port));
       listen();`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const exited = waitForExit(child);
  try {
    const url = await waitForServerUrl(child);
    await assert.rejects(fetch(url), (error) => error.cause?.message === "bad port");
    await writeServices(stateFile, [{ pid: child.pid, url, shutdownToken: "fixture-token" }]);
    const output = await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
    assert.match(output, /Stopped 1 Waifu Usage service/);
    assert.equal(await exited, 0);
    assert.deepEqual(await readServices(stateFile), []);
  } finally {
    if (child.exitCode === null && !child.killed) child.kill();
    await exited;
  }
});

test("cli restart stops existing services and starts a new gateway", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  // Keep the process identity: Windows can reuse a detached gateway's PID after exit.
  const first = spawn(
    process.execPath,
    ["src/cli.js", "run", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
    {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: isolatedEnv(homeDir),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const firstExit = waitForExit(first);

  try {
    await waitForServerUrl(first);
    assert.equal(first.exitCode, null);
    const [firstService] = await readServices(stateFile);

    const restartOutput = await runCli(
      ["restart", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
      isolatedEnv(homeDir),
    );
    assert.match(restartOutput, /Stopped 1 Waifu Usage service/);
    const restartMatch = restartOutput.match(
      /Waifu Usage gateway restarted: (http:\/\/127\.0\.0\.1:\d+) \(pid (\d+)\)/,
    );
    assert.ok(restartMatch, restartOutput);
    const restartUrl = restartMatch[1];
    const restartPid = Number(restartMatch[2]);

    assert.equal(first.exitCode, 0, "restart must return after the original service exits normally");
    const usage = await fetch(`${restartUrl}/api/usage`).then((response) => response.json());
    assert.equal(usage.summary.totals.total, 77);

    const state = JSON.parse(await readFile(stateFile, "utf8"));
    assert.deepEqual(
      state.services.map((service) => service.pid),
      [restartPid],
    );
    assert.notEqual(state.services[0].shutdownToken, firstService.shutdownToken);
  } finally {
    if (first.exitCode === null && !first.killed) first.kill("SIGTERM");
    await firstExit;
    await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
  }
});

test("cli run recovers from a stale service lock", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const lockDir = `${stateFile}.lock`;
  await mkdir(lockDir, { recursive: true });
  const oldDate = new Date(Date.now() - 60_000);
  await utimes(lockDir, oldDate, oldDate);

  const child = spawn(
    process.execPath,
    ["src/cli.js", "run", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
    {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: isolatedEnv(homeDir),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  try {
    const url = await waitForServerUrl(child);
    const usage = await fetch(`${url}/api/usage`).then((response) => response.json());
    assert.equal(usage.summary.totals.total, 77);
  } finally {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      await waitForExit(child);
    }
  }
});

test("cli dashboard starts a background service and prints the dashboard URL", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");

  try {
    const output = await runCli(
      [
        "dashboard",
        "--no-open",
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--home-dir",
        homeDir,
        "--state-file",
        stateFile,
      ],
      isolatedEnv(homeDir),
    );
    const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    assert.ok(match, output);

    const usage = await fetch(`${match[0]}/api/usage`).then((response) => response.json());
    assert.equal(usage.summary.totals.total, 77);
  } finally {
    await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
  }
});

test("cli dashboard reuses the fallback address when its default port is occupied", async () => {
  const host = process.platform === "darwin" ? "::1" : "127.0.0.3";
  const hostname = host === "::1" ? "[::1]" : host;
  const occupiedUrl = `http://${hostname}:3765`;
  const occupied = createServer((_request, response) => response.end("unrelated local service"));
  const homeDir = await makeFixtureHome(Date.now());
  const stateFile = path.join(homeDir, "services.json");
  const env = { ...isolatedEnv(homeDir), PORT: "" };
  const dashboard = ["dashboard", "--no-open", "--host", host, "--home-dir", homeDir, "--state-file", stateFile];
  const runLite = (args, environment = env) => runCli(args, environment, { entryFile: "src/cli-lite.js" });
  const stop = () => runLite(["stop", "--state-file", stateFile]);
  const closeOccupied = () => new Promise((resolve) => occupied.close(resolve));

  try {
    const listening = once(occupied, "listening");
    occupied.listen(3765, host);
    await listening;

    await assert.rejects(runLite([...dashboard, "--port", "3765"]), /cli exited with 1:[\s\S]*3765/);
    await assert.rejects(runLite(dashboard, { ...env, PORT: "3765" }), /cli exited with 1:[\s\S]*3765/);
    assert.deepEqual(await readServices(stateFile), []);

    const outputs = (await Promise.allSettled([runLite(dashboard), runLite(dashboard)])).map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    const services = await readServices(stateFile);
    assert.equal(services.length, 1, "simultaneous launches must register one service");
    const [service] = services;
    assert.ok(service.port >= 3766 && service.port <= 3770, service.url);
    assert.equal(service.url, `http://${hostname}:${service.port}`);
    for (const output of outputs) assert.ok(output.includes(service.url), output);

    const html = await fetch(service.url);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /<html [^>]*data-edition="lite"/);
    const usageResponse = await fetch(`${service.url}/api/usage?preset=all`);
    const usage = await usageResponse.json();
    assert.equal(usageResponse.status, 200, JSON.stringify(usage));
    assert.equal(usage.summary.totals.total, 77);
    assert.equal(await fetch(occupiedUrl).then((response) => response.text()), "unrelated local service");

    await stop();
    await closeOccupied();
    assert.ok((await runLite(dashboard)).includes(service.url), "a fresh launch should retain the fallback port");
  } finally {
    await Promise.all([stop(), occupied.listening && closeOccupied()]);
  }
});

test("cli -d opens the dashboard", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");

  try {
    const output = await runCli(
      ["-d", "--no-open", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
      isolatedEnv(homeDir),
    );
    assert.match(output, /Waifu Usage dashboard/);
    assert.match(output, /http:\/\/127\.0\.0\.1:(\d+)/);
  } finally {
    await runCli(["stop", "--state-file", stateFile], isolatedEnv(homeDir));
  }
});

test("cli stop terminates all running usage services from the state file", async () => {
  const homeDir = await makeFixtureHome();
  const stateFile = path.join(homeDir, "services.json");
  const children = [0, 1].map(() =>
    spawn(
      process.execPath,
      ["src/cli.js", "run", "--host", "127.0.0.1", "--port", "0", "--home-dir", homeDir, "--state-file", stateFile],
      {
        cwd: path.resolve(import.meta.dirname, ".."),
        env: isolatedEnv(homeDir),
        stdio: ["ignore", "pipe", "pipe"],
      },
    ),
  );

  try {
    await Promise.all(children.map((child) => waitForServerUrl(child)));

    const stop = spawn(process.execPath, ["src/cli.js", "stop", "--state-file", stateFile], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: isolatedEnv(homeDir),
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stopOutput = await new Promise((resolve, reject) => {
      let output = "";
      stop.stdout.on("data", (chunk) => {
        output += chunk.toString();
      });
      stop.stderr.on("data", (chunk) => {
        output += chunk.toString();
      });
      stop.on("exit", (code) => {
        if (code === 0) {
          resolve(output);
        } else {
          reject(new Error(`stop exited with ${code}: ${output}`));
        }
      });
    });

    assert.match(stopOutput, /Stopped 2 Waifu Usage service/);
    const exitCodes = await Promise.all(children.map((child) => waitForExit(child)));
    assert.deepEqual(exitCodes, [0, 0]);
  } finally {
    for (const child of children) {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
        await waitForExit(child);
      }
    }
  }
});
