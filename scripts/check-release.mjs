import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { listenOnFetchPort } from "../test-support/fetch-port.mjs";
import {
  FIXTURE_EVENT_COUNT,
  FIXTURE_TOTAL_TOKENS,
  prepareReleaseFixture,
  releaseServerOptions,
} from "../test-support/release-fixture.mjs";
import { resolveBrowserRuntime } from "../test-support/browser-runtime.mjs";
import {
  ROOT,
  edition,
  defaultReleaseOutput,
  releaseMetadata,
  releaseOptions,
  validateManifest,
  extractChecked,
  nativeCheck,
  releaseDirectory,
  removeTemporary,
  sha256,
} from "./package-release.mjs";
import { releaseInputs } from "./release-dependencies.mjs";
import { assertEditionPayload, commonUsageContract } from "./release-contracts.mjs";

const exec = promisify(execFile);

async function checkNative(unpacked, work) {
  await nativeCheck(unpacked);
  const helper = path.join(unpacked, "native/windows-source-proof/bin/windows-source-proof.exe");
  const receipt = JSON.parse(await readFile(`${helper.slice(0, -4)}.build.json`, "utf8"));
  assert.equal((await readFile(helper)).length, receipt.bytes);
  const evidence = { receipt: "passed", target: receipt.target, bytes: receipt.bytes, sha256: receipt.sha256 };
  if (process.platform !== "win32") return { ...evidence, pairedLocks: "not-applicable" };
  const { WindowsSourceProof } = await import(pathToFileURL(path.join(unpacked, "src/usage-source-native.js")).href);
  const files = [path.join(work, `${edition}-native.sqlite`), path.join(work, `${edition}-native.json`)];
  const database = new DatabaseSync(files[0]);
  database.exec("CREATE TABLE fact(n INTEGER); INSERT INTO fact VALUES(14)");
  database.close();
  await writeFile(files[1], '{"fixture":"native-lock"}\n');
  const proof = new WindowsSourceProof(helper);
  let lease;
  try {
    lease = await proof.lockFiles(files);
    assert.ok(lease, "Packaged native helper must acquire real paired locks");
    assert.equal(await lease.check(), true);
    const reader = new DatabaseSync(files[0], { readOnly: true });
    try {
      assert.equal(reader.prepare("SELECT n FROM fact").get().n, 14);
    } finally {
      reader.close();
    }
    for (const file of files) {
      await assert.rejects(async () => {
        const writer = await open(file, "r+");
        await writer.close();
      }, /EPERM|EACCES|EBUSY/);
      await assert.rejects(rename(file, `${file}.moved`), /EPERM|EACCES|EBUSY/);
      await assert.rejects(unlink(file), /EPERM|EACCES|EBUSY/);
      await writeFile(`${file}.replacement`, "replacement");
      await assert.rejects(rename(`${file}.replacement`, file), /EPERM|EACCES|EBUSY/);
    }
    assert.equal(await lease.check(), true);
    await lease.close();
    assert.equal(await lease.check(), false);
    for (const file of files) {
      const writer = await open(file, "r+");
      await writer.close();
    }
    return {
      ...evidence,
      pairedLocks: "passed",
      denyWriteDeleteRenameReplace: "passed",
      released: "passed",
    };
  } finally {
    await lease?.close();
    proof.close();
  }
}

function isolatedEnvironment(homeDir) {
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, "AppData/Roaming"),
    LOCALAPPDATA: path.join(homeDir, "AppData/Local"),
  };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith("CODEX_USAGE_") ||
      ["CODEX_HOME", "CODEX_EXTRA_HOMES", "CLAUDE_CONFIG_DIR", "HERMES_HOME", "XDG_DATA_HOME"].includes(key)
    )
      delete env[key];
  }
  return env;
}

// Independently verify local midnight boundaries (including short/long DST days).
// The shared release fixture below deliberately keeps its explicit, unbounded DB.
async function checkCli(unpacked, work, databaseFile, browser, version, waifu) {
  const homeDir = path.join(work, `cli-home-${edition}`);
  const sessions = path.join(homeDir, ".codex/sessions");
  const totalTokens = 120_000;
  await mkdir(sessions, { recursive: true });
  await writeFile(
    path.join(sessions, "release.jsonl"),
    `${[
      { type: "session_meta", payload: { id: "release", source: "cli", cwd: homeDir } },
      { type: "turn_context", payload: { model: "gpt-6-sol" } },
      {
        type: "event_msg",
        timestamp: new Date().toISOString(),
        payload: {
          type: "token_count",
          info: {
            last_token_usage: {
              total_tokens: totalTokens,
              input_tokens: 100_000,
              cached_input_tokens: 40_000,
              output_tokens: 20_000,
              reasoning_output_tokens: 5_000,
            },
          },
        },
      },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n")}\n`,
  );
  const state = path.join(homeDir, "services-isolated.json");
  const entry = path.join(unpacked, "src/cli.js");
  const cli = (args, environment = {}) =>
    exec(
      process.execPath,
      [entry, ...args, ...(args[0] === "history" && args[1] === "verify" ? [] : ["--home-dir", homeDir])],
      {
        cwd: unpacked,
        env: { ...isolatedEnvironment(homeDir), ...environment },
        timeout: 30_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
  const help = await cli(["--help"]);
  assert.equal(help.stdout.includes("--with-achievements"), true);
  const coldDashboard = browser
    ? await waifu.checkWaifuColdDashboard({ browser, cli, state, sessions, entry, totalTokens })
    : null;
  const json = JSON.parse((await cli(["json"])).stdout);
  assert.equal(json.summary.totals.total, totalTokens);
  assert.equal(Object.hasOwn(json.summary, "costEstimate"), true);
  const summary = JSON.parse((await cli(["summary", "--json"])).stdout);
  assert.equal(summary.summary?.totals.total ?? summary.totals.total, totalTokens);
  const backup = path.join(work, `${edition}-backup.sqlite`);
  const restored = path.join(work, `${edition}-restored.sqlite`);
  await cli(["history", "backup", databaseFile, backup]);
  const { verifyHistoryBackup } = await import(pathToFileURL(path.join(unpacked, "src/history-backup.js")).href);
  const verified = await verifyHistoryBackup(backup);
  assert.equal(verified.manifest.programVersion, version);
  await cli(["history", "verify", backup]);
  await cli(["history", "restore", backup, restored]);
  const database = new DatabaseSync(restored, { readOnly: true });
  try {
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM events").get().n, FIXTURE_EVENT_COUNT);
  } finally {
    database.close();
  }
  let service;
  try {
    await cli(["gateway", "--host", "127.0.0.1", "--port", "0", "--state-file", state]);
    [service] = JSON.parse(await readFile(state, "utf8")).services;
    assert.equal(service.edition, edition);
    assert.equal(await realpath(service.entryFile), await realpath(entry));
    const response = await fetch(`${service.url}/api/usage?view=dashboard&preset=all`);
    assert.equal(response.status, 200);
    const dashboard = await response.json();
    assert.equal(dashboard.summary.totals.total, totalTokens);
  } finally {
    await cli(["stop", "--state-file", state]);
    if (service) assert.deepEqual(JSON.parse(await readFile(state, "utf8")).services, []);
  }
  return {
    help: "passed",
    json: "passed",
    summary: "passed",
    historyBackupVerifyRestore: "passed",
    backupProgramVersion: verified.manifest.programVersion,
    gatewayEditionEntryExecutorStop: "passed",
    ...(coldDashboard && { coldDashboard }),
  };
}

export async function checkRelease(output, { browserRequested = false } = {}) {
  const directory = await releaseDirectory(ROOT, output ?? defaultReleaseOutput());
  const manifest = JSON.parse(await readFile(path.join(directory, "release-manifest.json"), "utf8"));
  validateManifest(manifest);
  const parent = await realpath(tmpdir());
  const relative = path.relative(ROOT, parent);
  assert.ok(
    path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`),
    "Acceptance must unpack outside the repository",
  );
  const work = await mkdtemp(path.join(parent, "usage-release-check-"));
  const report = {
    version: manifest.version,
    releaseVersion: manifest.releaseVersion,
    platform: process.platform,
    architecture: process.arch,
    browser: "not-run",
    editions: {},
    status: "running",
  };
  let browser;
  try {
    const variant = manifest.variants[edition];
    const zip = path.join(directory, variant.filename);
    assert.equal(sha256(await readFile(zip)), variant.sha256);
    const unpacked = path.join(work, edition);
    await extractChecked(zip, unpacked, variant.files);
    assert.deepEqual(
      Object.keys(variant.files).sort(),
      Object.keys(await releaseInputs(unpacked)).sort(),
      `${edition} exact runtime closure`,
    );

    const metadata = await releaseMetadata(unpacked);
    for (const [key, value] of Object.entries(metadata))
      assert.deepEqual(variant[key], value, `${edition} metadata differs: ${key}`);
    const { checkWaifuFiles } = await import("./waifu-release-check.mjs");
    checkWaifuFiles(variant.files);
    report.editions[edition] = {
      name: metadata.name,
      version: variant.version,
      releaseVersion: variant.releaseVersion,
      zipSha256: variant.sha256,
      files: Object.keys(variant.files).length,
      native: await checkNative(unpacked, work),
      browser: [],
    };
    if (browserRequested) {
      const runtime = await resolveBrowserRuntime();
      assert.ok(runtime, "ENVIRONMENT_BLOCKED: Playwright/Edge unavailable");
      browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
    }
    let contract;
    const waifu = await import("./waifu-release-check.mjs");
    let server;
    const databaseFile = path.join(work, `${edition}-usage.sqlite`);
    try {
      const { createUsageServer } = await import(pathToFileURL(path.join(unpacked, "src/server.js")).href);
      const sources = await import(pathToFileURL(path.join(unpacked, "src/usage-sources.js")).href);
      const fixture = await prepareReleaseFixture(path.join(work, "fixture"), sources);
      server = createUsageServer({ ...releaseServerOptions(fixture), ...waifu.serverOptions, databaseFile });
      await listenOnFetchPort(server);
      const url = `http://127.0.0.1:${server.address().port}/`;
      const get = async (route) => {
        const response = await fetch(`${url}${route}`);
        const text = await response.text();
        assert.equal(response.status, 200, `${edition} ${route}: ${text}`);
        return JSON.parse(text);
      };
      const payload = await get("api/usage?preset=all&view=dashboard");
      assert.equal(payload.summary.totals.total, FIXTURE_TOTAL_TOKENS);
      assert.deepEqual(payload.summary.totals, {
        total: 242800,
        input: 204000,
        cached: 71100,
        output: 38800,
        reasoning: 8800,
      });
      assert.equal(payload.summary.cacheHitRate, 71100 / 204000);
      assertEditionPayload(payload);
      contract = commonUsageContract(payload);
      const timeline = await get("api/usage?preset=all&view=timeline");
      assertEditionPayload(timeline);
      assert.deepEqual(commonUsageContract(timeline), contract, "Timeline route must preserve the common contract");
      const frozen = await get("api/usage?preset=all&view=dashboard&freeze=1");
      assert.ok(frozen.snapshotId);
      const captured = await get(
        `api/usage?preset=all&view=dashboard&snapshot=${encodeURIComponent(frozen.snapshotId)}`,
      );
      assert.deepEqual(commonUsageContract(captured), contract, "Frozen common contract differs");
      const html = await fetch(url).then((response) => response.text());
      assert.match(html, new RegExp(`data-edition="${edition}"`));
      report.editions[edition].achievements = await waifu.checkWaifuFeatures(html, get);
      for (const file of Object.keys(await releaseInputs(unpacked, { browserOnly: true }))) {
        const response = await fetch(`${url}${file.slice(7)}`);
        assert.equal(response.status, 200, `${edition} missing runtime resource: ${file}`);
        assert.equal(sha256(Buffer.from(await response.arrayBuffer())), variant.files[file], file);
      }
      for (const route of ["api/pricing", "api/achievements", "share-card.js", "pricing-models.js"]) {
        const response = await fetch(`${url}${route}`);
        assert.equal(response.status, 200, `${edition} ${route}`);
      }
      for (const route of ["skin-palette-studio.html", "skin-palette-studio.js"]) {
        assert.equal((await fetch(url + route)).status, 404, edition + " exposed " + route);
      }
      report.editions[edition].totals = payload.summary.totals;
      report.editions[edition].contracts = "six-cards/timeline/periods/metadata/quota/freeze passed";
      if (browser) {
        const checkPage = waifu.checkWaifuPage;
        for (const [locale, viewport] of [
          ["zh-CN", { width: 1440, height: 900 }],
          ["en-US", { width: 1600, height: 950 }],
        ]) {
          report.editions[edition].browser.push(await checkPage(browser, url, locale, viewport));
        }
      }
      await server.close();
      server = null;
      report.editions[edition].cli = await checkCli(unpacked, work, databaseFile, browser, variant.version, waifu);
    } finally {
      await server?.close();
    }
    report.commonContractSha256 = sha256(JSON.stringify(contract));
    report.status = "passed";
    if (browserRequested) report.browser = "passed";
    return report;
  } catch (error) {
    report.status = "failed";
    report.error = error.stack;
    throw error;
  } finally {
    report.checkedAt = new Date().toISOString();
    try {
      await writeFile(
        path.join(directory, browserRequested ? "acceptance-browser.json" : "acceptance-http.json"),
        `${JSON.stringify(report, null, 2)}\n`,
      );
    } finally {
      try {
        await browser?.close();
      } finally {
        await removeTemporary(work, parent, "usage-release-check-");
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = releaseOptions(process.argv.slice(2), true);
  console.log(JSON.stringify(await checkRelease(options.output, options), null, 2));
}
