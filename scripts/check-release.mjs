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
import { ENTRY_OVERRIDES, isLiteForbidden, releaseInputs } from "./release-dependencies.mjs";
import { assertEditionPayload, commonUsageContract } from "./release-contracts.mjs";

const exec = promisify(execFile);

async function checkNative(unpacked, work, edition) {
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
export function assertLiteRetention(payload) {
  const window = payload.metadata?.retention;
  assert.equal(window?.days, 92);
  const today = new Date(window.asOf);
  assert.ok(Number.isFinite(today.getTime()));
  const midnight = (offset) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const date = (value) =>
    [value.getFullYear(), value.getMonth() + 1, value.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  assert.equal(window.startDate, date(midnight(-91)));
  assert.equal(window.startMs, midnight(-91).getTime());
  assert.equal(window.endDate, date(today));
  assert.equal(window.nextChangeAt, midnight(1).toISOString());
  assert.equal(payload.summary.range.coverage, "full");
}

async function checkCli(unpacked, work, edition, databaseFile, browser, version, waifu) {
  const homeDir = path.join(work, `cli-home-${edition}`);
  const sessions = path.join(homeDir, ".codex/sessions");
  const totalTokens = 120_000;
  await mkdir(sessions, { recursive: true });
  await writeFile(
    path.join(sessions, "release.jsonl"),
    `${[
      { type: "session_meta", payload: { id: "release", source: "cli", cwd: homeDir } },
      { type: "turn_context", payload: { model: "gpt-6-sol" } },
      ...(edition === "lite"
        ? [
            {
              type: "event_msg",
              timestamp: new Date(Date.now() - 120 * 86_400_000).toISOString(),
              payload: { type: "token_count", info: { last_token_usage: { total_tokens: 37 } } },
            },
          ]
        : []),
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
  assert.equal(help.stdout.includes("--with-achievements"), edition === "waifu");
  const coldDashboard =
    browser && waifu
      ? await waifu.checkWaifuColdDashboard({ browser, cli, state, sessions, entry, totalTokens })
      : null;
  const json = JSON.parse((await cli(["json"])).stdout);
  assert.equal(json.summary.totals.total, totalTokens);
  assert.equal(Object.hasOwn(json.summary, "costEstimate"), edition === "waifu");
  const summary = JSON.parse((await cli(["summary", "--json"])).stdout);
  assert.equal(summary.summary?.totals.total ?? summary.totals.total, totalTokens);
  if (edition === "lite") {
    assertLiteRetention(summary);
    assert.equal(json.report.events.length, 1);
    const active = new DatabaseSync(path.join(homeDir, ".codex-usage/agent/active.sqlite"), { readOnly: true });
    try {
      assert.equal(active.prepare("SELECT COUNT(*) AS n FROM events").get().n, 1);
      assert.equal(active.prepare("SELECT total FROM events").get().total, totalTokens);
    } finally {
      active.close();
    }
    const nativeBackup = path.join(work, "lite-active-backup.sqlite");
    await cli(["history", "backup", nativeBackup]);
    await cli(["history", "verify", nativeBackup]);
  }
  const backup = path.join(work, `${edition}-backup.sqlite`);
  const restored = path.join(work, `${edition}-restored.sqlite`);
  await cli(["history", "backup", databaseFile, backup]);
  const { verifyHistoryBackup } = await import(pathToFileURL(path.join(unpacked, "src/history-backup.js")).href);
  const verified = await verifyHistoryBackup(backup);
  assert.equal(verified.manifest.programVersion, version);
  if (edition === "lite") {
    assert.equal(verified.manifest.pricing, null);
    assert.equal(verified.manifest.formatVersion, 3);
  }
  await cli(["history", "verify", backup]);
  await cli(["history", "restore", backup, restored]);
  const database = new DatabaseSync(restored, { readOnly: true });
  try {
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM events").get().n, FIXTURE_EVENT_COUNT);
    if (edition === "lite") {
      const archive = await import(pathToFileURL(path.join(unpacked, "src/history-archive.js")).href);
      const candidate = path.join(work, "lite-candidate.sqlite");
      const range = database.prepare("SELECT MIN(timestamp_ms) startMs, MAX(timestamp_ms) + 1 endMs FROM events").get();
      // No explicit history options. The packaged Lite defaults must also work without a pricing module.
      await archive.createHistoryArchiveCandidate(database, candidate, range);
      const checked = await archive.verifyHistoryArchiveCandidate(candidate);
      assert.equal(checked.candidate.events.rows, FIXTURE_EVENT_COUNT);
      assert.equal(checked.manifest.programVersion, version);
      assert.equal(checked.manifest.formatVersion, 3);
      assert.equal(checked.manifest.pricing, null);
    }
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
    if (edition === "lite") {
      assertLiteRetention(dashboard);
      const published = await fetch(`${service.url}/api/usage?view=dashboard&preset=all&published=1`);
      assert.equal(published.status, 200);
      const payload = await published.json();
      assertLiteRetention(payload);
      assert.equal(payload.summary.totals.total, totalTokens);
    }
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
    ...(edition === "lite" && {
      defaultArchive: "v3 without pricing passed",
      activeProfile: { days: 92, expiredEvents: "excluded", backupVerify: "passed", published: "passed" },
    }),
    gatewayEditionEntryExecutorStop: "passed",
    ...(coldDashboard && { coldDashboard }),
  };
}

async function checkLitePage(browser, url, locale, viewport) {
  const context = await browser.newContext({ locale, viewport, timezoneId: "Asia/Shanghai" });
  const errors = [],
    forbiddenRequests = [];
  await context.addInitScript(() => {
    localStorage.setItem("codexUsageTheme", "light");
    localStorage.setItem("codexUsageAutoRefresh", "on");
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", (request) => {
    const { origin, pathname, searchParams } = new URL(request.url());
    if (
      origin !== new URL(url).origin ||
      request.method() !== "GET" ||
      isLiteForbidden(`public${pathname}`) ||
      /^(?:\/api\/(?:pricing|achievements|status)|\/overview-trend)/.test(pathname) ||
      (pathname === "/api/usage-events" && searchParams.get("watch") !== "0") ||
      (pathname === "/api/usage" && (searchParams.get("published") !== "1" || searchParams.has("freeze")))
    )
      forbiddenRequests.push(request.url());
  });
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const [all] = await Promise.all([
      page.waitForResponse((response) => {
        const target = new URL(response.url());
        return target.pathname === "/api/usage" && target.searchParams.get("preset") === "all";
      }),
      page.locator('[data-preset="all"]').click(),
    ]);
    assert.equal(all.status(), 200);
    assert.equal((await all.json()).summary.totals.total, FIXTURE_TOTAL_TOKENS);
    await page.waitForFunction(
      (total) => document.querySelector("#totalTokens")?.title === total,
      FIXTURE_TOTAL_TOKENS.toLocaleString("en-US"),
    );
    assert.equal(await page.locator("html").getAttribute("data-edition"), "lite");
    assert.equal(await page.title(), "Agent Usage");
    assert.equal(await page.locator(".topbar > h1").textContent(), "Agent Usage");
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    assert.equal(await page.locator(".metrics > .metric").count(), 6);
    assert.equal(
      await page.locator("#themeToggle, #shareToggle, #skinToggle, #achievementToggle, #updatePricingButton").count(),
      0,
    );
    assert.equal(await page.locator("[data-timeline-mode]").count(), 2);
    await page.locator('[data-timeline-mode="model"]').click();
    await page.locator('[data-timeline-mode="channel"]').click();
    await page.locator("#addImportButton").click();
    await page.locator("#importDialog").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator("#importDialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator("html").getAttribute("lang"), locale);
    await page.locator("#languageToggle").click();
    assert.equal(await page.locator("html").getAttribute("lang"), locale === "zh-CN" ? "en-US" : "zh-CN");
    assert.deepEqual(forbiddenRequests, []);
    assert.deepEqual(errors, []);
    return {
      locale,
      viewport,
      sixCards: "passed",
      timelineModes: "passed",
      sourceDialog: "passed",
      forbiddenRequests,
      errors,
    };
  } finally {
    await context.close();
  }
}

export async function checkRelease(output, { browserRequested = false, edition: selection } = {}) {
  const directory = await releaseDirectory(ROOT, output ?? defaultReleaseOutput(selection));
  const manifest = JSON.parse(await readFile(path.join(directory, "release-manifest.json"), "utf8"));
  const editions = validateManifest(manifest, selection);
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
    coreSha256: manifest.coreSha256,
    browser: "not-run",
    editions: {},
    status: "running",
  };
  let browser, fixture;
  try {
    for (const edition of editions) {
      const variant = manifest.variants[edition];
      const zip = path.join(directory, variant.filename);
      assert.equal(sha256(await readFile(zip)), variant.sha256);
      const unpacked = path.join(work, edition);
      await extractChecked(zip, unpacked, variant.files);
      assert.deepEqual(
        Object.keys(variant.files).sort(),
        Object.keys(await releaseInputs(edition, unpacked, { packaged: true })).sort(),
        `${edition} exact runtime closure`,
      );
      const packaged = JSON.parse(await readFile(path.join(unpacked, "package.json"), "utf8"));
      const metadata = await releaseMetadata(edition, unpacked);
      for (const [key, value] of Object.entries(metadata))
        assert.deepEqual(variant[key], value, `${edition} metadata differs: ${key}`);
      if (edition === "lite") {
        for (const [canonical, concrete] of Object.entries(ENTRY_OVERRIDES)) {
          // CLI is copied as the real entry; server/executor named dependencies are also retained.
          if (canonical !== "package.json" && concrete !== "src/cli-lite.js")
            assert.deepEqual(
              await readFile(path.join(unpacked, canonical)),
              await readFile(path.join(unpacked, concrete)),
            );
        }
        for (const file of Object.keys(variant.files)) assert.equal(isLiteForbidden(file), false, file);
      } else {
        const { checkWaifuFiles } = await import("./waifu-release-check.mjs");
        checkWaifuFiles(variant.files);
      }
      report.editions[edition] = {
        name: packaged.name,
        version: variant.version,
        releaseVersion: variant.releaseVersion,
        zipSha256: variant.sha256,
        files: Object.keys(variant.files).length,
        native: await checkNative(unpacked, work, edition),
        browser: [],
      };
    }
    if (browserRequested) {
      const runtime = await resolveBrowserRuntime();
      assert.ok(runtime, "ENVIRONMENT_BLOCKED: Playwright/Edge unavailable");
      browser = await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true });
    }
    const contracts = {};
    for (const edition of editions) {
      const variant = manifest.variants[edition];
      const waifu = edition === "waifu" ? await import("./waifu-release-check.mjs") : null;
      const unpacked = path.join(work, edition);
      const databaseFile = path.join(work, `${edition}-usage.sqlite`);
      const previous = { NODE_OPTIONS: process.env.NODE_OPTIONS, LITE_BOUNDARY_PROBE: process.env.LITE_BOUNDARY_PROBE };
      let server, hooks, probe;
      try {
        if (edition === "lite") {
          const { createLiteBoundaryProbe, installLiteBoundaryProbe } = await import(
            "../test-support/lite-boundary-probe.mjs"
          );
          probe = createLiteBoundaryProbe(work);
          hooks = installLiteBoundaryProbe(probe.config);
          process.env.NODE_OPTIONS = probe.env.NODE_OPTIONS;
          process.env.LITE_BOUNDARY_PROBE = probe.env.LITE_BOUNDARY_PROBE;
        }
        const { createUsageServer } = await import(pathToFileURL(path.join(unpacked, "src/server.js")).href);
        // One shared set of immutable input files and source IDs, separate databases per product.
        if (!fixture) {
          const sources = await import(pathToFileURL(path.join(unpacked, "src/usage-sources.js")).href);
          fixture = await prepareReleaseFixture(path.join(work, "fixture"), sources);
        }
        server = createUsageServer({ ...releaseServerOptions(fixture), ...waifu?.serverOptions, databaseFile });
        await listenOnFetchPort(server);
        const url = `http://127.0.0.1:${server.address().port}/`;
        const get = async (route) => {
          const response = await fetch(`${url}${route}`);
          const text = await response.text();
          assert.equal(response.status, 200, `${edition} ${route}: ${text}`);
          return JSON.parse(text);
        };
        // Compare both products from a cold index before any Lite-specific acquisition.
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
        assertEditionPayload(edition, payload);
        contracts[edition] = commonUsageContract(payload);
        const timeline = await get("api/usage?preset=all&view=timeline");
        assertEditionPayload(edition, timeline);
        assert.deepEqual(
          commonUsageContract(timeline),
          contracts[edition],
          "Timeline route must preserve the common contract",
        );
        const frozen = await get("api/usage?preset=all&view=dashboard&freeze=1");
        assert.ok(frozen.snapshotId);
        const captured = await get(
          `api/usage?preset=all&view=dashboard&snapshot=${encodeURIComponent(frozen.snapshotId)}`,
        );
        assert.deepEqual(commonUsageContract(captured), contracts[edition], "Frozen common contract differs");
        if (edition === "lite") {
          const refresh = await fetch(`${url}api/usage/refresh`, { method: "POST" });
          assert.equal(refresh.status, 200);
          assert.ok((await refresh.json()).checkedAt);
          const published = await get("api/usage?preset=all&view=dashboard&published=1");
          assertEditionPayload(edition, published);
          assert.equal(published.snapshotId, undefined);
          // The published index reports active homes; cold discovery also describes empty sources.
          const refreshed = commonUsageContract(published);
          for (const key of ["summary", "periods", "quota"])
            assert.deepEqual(refreshed[key], contracts[edition][key], `Manual refresh changed ${key}`);
          assert.equal(refreshed.metadata.eventCount, FIXTURE_EVENT_COUNT);
          assert.equal(refreshed.metadata.sessionCount, contracts[edition].metadata.sessionCount);
          report.editions[edition].published = "manual refresh and published usage passed";
        }
        const html = await fetch(url).then((response) => response.text());
        assert.match(html, new RegExp(`data-edition="${edition}"`));
        if (edition === "lite") {
          assert.equal((html.match(/class="metric"/g) || []).length, 6);
          assert.doesNotMatch(
            html,
            /id="(?:themeToggle|shareToggle|skinToggle|achievementToggle|updatePricingButton)"/,
          );
        } else {
          report.editions[edition].achievements = await waifu.checkWaifuFeatures(html, get);
        }
        for (const file of Object.keys(await releaseInputs(edition, unpacked, { packaged: true, browserOnly: true }))) {
          const response = await fetch(`${url}${file.slice(7)}`);
          assert.equal(response.status, 200, `${edition} missing runtime resource: ${file}`);
          assert.equal(sha256(Buffer.from(await response.arrayBuffer())), variant.files[file], file);
        }
        for (const route of ["api/pricing", "api/achievements", "share-card.js", "pricing-models.js"]) {
          const response = await fetch(`${url}${route}`);
          assert.equal(response.status, edition === "lite" ? 404 : 200, `${edition} ${route}`);
        }
        for (const route of ["skin-palette-studio.html", "skin-palette-studio.js"]) {
          assert.equal((await fetch(url + route)).status, 404, edition + " exposed " + route);
        }
        report.editions[edition].totals = payload.summary.totals;
        report.editions[edition].contracts = "six-cards/timeline/periods/metadata/quota/freeze passed";
        if (browser) {
          const checkPage = waifu?.checkWaifuPage ?? checkLitePage;
          for (const [locale, viewport] of [
            ["zh-CN", { width: 1440, height: 900 }],
            ["en-US", { width: 1600, height: 950 }],
          ]) {
            report.editions[edition].browser.push(await checkPage(browser, url, locale, viewport));
          }
        }
        await server.close();
        server = null;
        report.editions[edition].cli = await checkCli(
          unpacked,
          work,
          edition,
          databaseFile,
          browser,
          variant.version,
          waifu,
        );
        if (probe) {
          const evidence = probe.read();
          // The test harness and Playwright run in the controller. Product edges and all descendants
          // must stay within this exact unpacked manifest, even in a Lite-only checkout.
          const allowed = new Set(
            Object.keys(variant.files).map((file) => pathToFileURL(path.join(unpacked, file)).href),
          );
          for (const entry of evidence) {
            if (entry.url?.startsWith("node:")) continue;
            const productEdge = entry.kind === "resolve" && allowed.has(entry.parentURL);
            const descendant = entry.kind === "load" && entry.pid !== process.pid;
            if (productEdge || descendant) assert.ok(allowed.has(entry.url), `Outside packaged Lite: ${entry.url}`);
          }
          assert.ok(
            evidence.some(
              (entry) =>
                entry.kind === "load" && allowed.has(entry.url) && entry.url.endsWith("/src/usage-executor-lite.js"),
            ),
            "Probe must observe the real Lite executor",
          );
          assert.ok(
            evidence.some((entry) => entry.role === "child" && entry.kind === "load"),
            "Probe must observe executor/gateway descendants",
          );
          report.editions[edition].moduleBoundary = {
            forbidden: 0,
            processes: new Set(evidence.map((entry) => entry.pid)).size,
            loads: evidence.filter((entry) => entry.kind === "load").length,
          };
        }
      } finally {
        await server?.close();
        hooks?.close();
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    }
    if (editions.length === 2) {
      assert.deepEqual(
        contracts.lite,
        contracts.waifu,
        "Packaged common six-card/timeline/period/metadata contracts differ",
      );
    }
    report.commonContractSha256 = sha256(JSON.stringify(contracts[editions[0]]));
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
