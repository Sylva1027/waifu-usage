import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, mkdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classifyChanges } from "../scripts/ci-changes.mjs";

const script = fileURLToPath(new URL("../scripts/ci-changes.mjs", import.meta.url));

test("CI routes pure docs, code, native changes and unavailable bases without hiding new broken links", (t) => {
  const parent = realpathSync(tmpdir());
  const repo = mkdtempSync(path.join(parent, "waifu-ci-scope-"));
  t.after(() => {
    assert.equal(path.dirname(realpathSync(repo)), parent);
    rmSync(repo, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const write = (file, text) => {
    const absolute = path.join(repo, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
  };
  const commit = () => {
    git("add", "--all");
    git(
      "-c",
      "user.name=CI",
      "-c",
      "user.email=ci@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  };
  const check = (base, event = "pull_request", liteOnly = false) =>
    spawnSync(process.execPath, [script], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        CI_BASE_SHA: base,
        GITHUB_OUTPUT: "",
        GITHUB_EVENT_NAME: event,
        CI_LITE_ONLY: String(liteOnly),
      },
    });
  const products = (result) => {
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.match(/^products=(.+)$/m)[1]);
  };
  const lite = { windows: [], editions: ["lite"] };
  const waifu = { windows: ["Integration", "Core"], editions: ["waifu"] };
  const waifuFull = { windows: ["Integration", "Full-1", "Full-2", "Browser-1", "Browser-2"], editions: ["waifu"] };
  const both = { windows: waifu.windows, editions: ["waifu", "lite"] };
  const allSuites = { windows: waifuFull.windows, editions: ["waifu", "lite"] };
  const assertScope = (base, docsOnly, native, label, expectedPlan) => {
    const result = check(base);
    assert.equal(result.status, 0, result.stderr);
    const [docs, helper, mode, json] = result.stdout.trimEnd().split("\n");
    assert.equal(docs, `docs-only=${docsOnly}`, label);
    assert.equal(helper, `native=${native}`, label);
    const plan = JSON.parse(json.slice("test-plan=".length));
    assert.equal(mode, `pr-mode=${plan.mode}`, label);
    if (expectedPlan) assert.deepEqual(plan, expectedPlan, label);
    return result;
  };

  git("init", "--quiet");
  git("config", "core.autocrlf", "false");
  write("README.md", "Previously broken [link](missing.md).\n");
  write("docs/images/panel screenshot.png", "fixture");
  write("docs/notes(v1).md", "# Version one");
  // Keep actual Git history for the rename and deletion cases below.
  write("test/history-summary-projection.test.js", "baseline fixture\n");
  write("src/achievement-evaluate-calendar.js", "baseline fixture\n");
  const base = commit();
  const full = { mode: "full" };
  assert.deepEqual(products(assertScope("", false, true, "missing base", full)), allSuites);
  assertScope("1".repeat(40), false, true, "unavailable base", full);
  assert.deepEqual(products(assertScope(base, false, true, "empty diff", full)), allSuites);
  assert.deepEqual(products(check("", "workflow_dispatch", true)), lite);
  for (const event of ["schedule", "workflow_dispatch"]) {
    const result = check("", event);
    assert.deepEqual(products(result), allSuites);
    assert.match(result.stdout, /^palette=tools$/m);
  }

  write(
    "README.md",
    "Previously broken [link](missing.md).\n![Panel](<docs/images/panel screenshot.png>)\n[Notes](docs/notes(v1).md)\n",
  );
  const docs = commit();
  // CI checks documentation against the Git tree even when images aren't checked out.
  git("sparse-checkout", "set", "--no-cone", "*.md");
  assert.equal(existsSync(path.join(repo, "docs/images/panel screenshot.png")), false);
  const docResult = assertScope(base, true, false, "documentation fast path", { mode: "docs" });
  assert.deepEqual(products(docResult), { windows: [], editions: [] });
  git("sparse-checkout", "disable");

  unlinkSync(path.join(repo, "docs/images/panel screenshot.png"));
  commit();
  const removed = check(docs);
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /missing path: docs\/images\/panel screenshot\.png/);

  write("README.md", "[New broken link](bad-path.md)\n");
  const badLink = commit();
  const broken = check(docs);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /missing path: bad-path\.md/);

  write("docs/validation/fixture.md", "# Runtime fixture\n");
  let previous = commit();
  assertScope(badLink, false, false, "validation fixture");

  // Check each rule independently, then round-trip the group through Git and the CLI.
  const classify = (files) => classifyChanges(files, new Set(files), { pullRequest: true });
  function checkPaths(files, native) {
    for (const file of files) {
      const scope = classify([file]);
      assert.equal(scope.docsOnly, false, file);
      assert.equal(scope.native, native, file);
      write(file, "fixture\n");
    }
    const current = commit();
    assertScope(previous, false, native, files.join());
    previous = current;
  }

  checkPaths(["CREDITS.md", "public/lite/index.html", "public/dev/preview.js", "test/lite-frontend.test.js"], false);
  checkPaths(
    [
      "src/usage-store.js",
      "src/history-backup.js",
      "src/history-compact.js",
      "test-support/fetch-port.mjs",
      "public/usage-fields.js",
      "test/history-archive-native-lock.test.js",
      ".gitattributes",
      "new-tooling/config.json",
    ],
    true,
  );

  git("mv", "src/history-backup.js", "docs/history-backup.md");
  const renamed = commit();
  assertScope(previous, false, true, "native path renamed into docs");

  unlinkSync(path.join(repo, "src/history-compact.js"));
  commit();
  assertScope(renamed, false, true, "native path deleted");

  function change(files) {
    const before = git("rev-parse", "HEAD");
    for (const file of files) write(file, before);
    commit();
    return check(before);
  }
  // Exercise the route table directly. Renames, deletions, missing bases and
  // workflow outputs still go through the CLI against the real Git fixture.
  const planFor = (files) => classify(files).plan;
  const selected = (files, focus = false) => ({ mode: "selected", files: files.sort(), focus });
  const sql = ["test/history-dashboard-sql.test.js", "test/history-summary-projection.test.js"];
  const cold = ["test/history-cold-freeze-api.test.js", "test/history-cold-snapshot-cleanup.test.js"];
  const dashboard = ["test/cost-currency-browser.test.js", "test/i18n.test.js"];
  const importedSource = "test/antigravity-store-refresh.test.js";
  const autoRefresh = "test/app-autorefresh.test.js";
  assert.deepEqual(planFor(["public/dev/preview.js"]), selected([]));
  for (const file of ["src/server-http.js", "src/server-usage.js"]) {
    assert.deepEqual(
      planFor([file]),
      selected([...cold, importedSource, "test/server.test.js", "test/indexed-dashboard.test.js"]),
    );
  }
  assert.deepEqual(
    planFor(["src/server-history.js"]),
    selected([...cold, "test/history-archive-api.test.js", "test/history-cold-dashboard-api.test.js"]),
  );
  assert.deepEqual(
    planFor(["src/waifu/usage-watch.js"]),
    selected(["test/source-wake.test.js", "test/pending-source-worker.test.js"]),
  );
  assert.deepEqual(planFor(["src/usage-all-summary-store.js", sql[1]]), selected([...sql]));
  assert.deepEqual(
    planFor(["src/usage-executor-worker.js", "public/index.html"]),
    selected([...cold, ...dashboard, importedSource], true),
  );
  assert.deepEqual(planFor(["public/dashboard-runtime.js"]), selected([dashboard[1], autoRefresh], true));
  assert.deepEqual(
    planFor(["public/dashboard-activity.js"]),
    selected(
      [
        dashboard[1],
        autoRefresh,
        "test/lite-frontend.test.js",
        "test/runtime-activity-app.test.js",
        "test/source-imports-browser.test.js",
      ],
      true,
    ),
  );
  assert.deepEqual(
    planFor(["src/usage-fact-store.js"]),
    selected([
      ...sql,
      importedSource,
      "test/q2-usage-projection.test.js",
      "test/q3-published-projection.test.js",
      "test/usage-store.test.js",
    ]),
  );
  const visual = "test/runtime-status-visual.test.js";
  assert.deepEqual(planFor(["public/app.js", visual]), selected([...dashboard, autoRefresh, visual]));
  // Dedicated suites route their production entries even though none is present in a fixed Windows batch.
  for (const [file, expected] of [
    ["public/lite/app.js", ["test/lite-frontend.test.js"]],
    ["public/lite/app-state.js", ["test/lite-frontend.test.js"]],
    ["public/lite/runtime.js", ["test/lite-frontend.test.js"]],
    ["public/lite/timeline.js", ["test/lite-frontend.test.js"]],
    ["public/lite/timeline-view.js", ["test/lite-frontend.test.js"]],
    ["public/lite/backdrop.css", ["test/lite-frontend.test.js"]],
    ["public/lite/index.html", ["test/lite-frontend.test.js"]],
    ["public/lite/styles.css", ["test/lite-frontend.test.js"]],
    ["src/achievement-evaluate-calendar.js", ["test/achievement-evaluate-calendar.test.js"]],
    ["src/achievement-evaluate-cumulative.js", ["test/achievement-evaluate-cumulative.test.js"]],
    ["src/achievement-evaluate-operations.js", ["test/achievement-evaluate-operations.test.js"]],
    ["src/achievement-evaluator.js", ["test/achievement-evaluator.test.js"]],
    ["src/achievement-incremental.js", ["test/achievement-runtime.test.js"]],
    ["public/share-metrics.js", ["test/share-metrics.test.js", "test/share-landscape.test.js"]],
    ["public/share-card-data.js", ["test/share-card-data.test.js"]],
    ["public/share-landscape.js", ["test/share-landscape.test.js"]],
    ["public/skin-ambient/grok/scene.js", ["test/waifu-ambient-browser.test.js"]],
    ["public/skin-ambient.js", ["test/waifu-ambient-browser.test.js"]],
  ])
    assert.deepEqual(planFor([file]), selected(expected), file);
  // Members with a real importer suite route there instead of the old blanket domain shortcut.
  for (const [file, expected] of [
    ["src/achievement-calendar.js", ["test/achievement-adapters.test.js"]],
    ["src/achievement-facts.js", ["test/achievement-facts.test.js"]],
    ["src/achievement-free-policy.js", ["test/achievement-adapters.test.js"]],
    ["src/achievement-hermes-source.js", ["test/achievement-foundation.test.js"]],
    ["src/achievement-identity.js", ["test/achievement-adapters.test.js"]],
    ["public/achievement-detail.css", ["test/achievement-detail.test.js"]],
    ["public/achievement-detail.js", ["test/achievement-detail.test.js"]],
    ["public/achievement-dialog.css", ["test/achievement-dialog-browser.test.js"]],
    ["public/achievement-list.js", ["test/achievement-list.test.js"]],
    ["public/achievement-content.js", ["test/achievement-content.test.js"]],
    ["public/achievement-events.js", ["test/achievement-events.test.js"]],
    ["public/achievement-notice.js", ["test/achievement-notice.test.js"]],
    ["public/achievement-unread.js", ["test/achievement-unread.test.js"]],
    ["public/achievement-share-card.js", ["test/achievement-dialog-browser.test.js"]],
    ["public/share-card.js", ["test/share-ranges-browser.test.js"]],
    ["public/share-dialog.js", ["test/share-dialog.test.js"]],
    ["public/share-landscape.css", ["test/share-landscape.test.js", "test/share-dialog.test.js"]],
    ["public/waifu-achievement-badge.js", ["test/achievement-dialog-browser.test.js"]],
    ["public/waifu-achievement-notice-effect.js", ["test/achievement-notification-browser.test.js"]],
    ["public/waifu-frame-glass.js", ["test/waifu-motion-glass-browser.test.js"]],
    ["src/achievement-backup-format.js", ["test/achievement-backup-format.test.js"]],
    ["src/achievement-backup.js", ["test/achievement-backup-format.test.js", "test/achievement-backup.test.js"]],
    ["src/achievement-catalog.js", ["test/achievement-content.test.js", "test/achievement-evaluator.test.js"]],
    ["src/achievement-format-descriptor.js", ["test/achievement-backup-format.test.js"]],
    ["src/achievement-foundation.js", ["test/achievement-foundation.test.js"]],
    ["src/achievement-operations.js", ["test/achievement-operations.test.js"]],
    ["src/achievement-restore.js", ["test/achievement-restore.test.js"]],
    ["src/achievement-runtime.js", ["test/achievement-runtime.test.js"]],
    ["src/achievement-store.js", ["test/achievement-store.test.js"]],
    ["src/omp-source.js", ["test/omp-source.test.js"]],
    ["src/omp-usage.js", ["test/omp-usage.test.js"]],
  ])
    assert.deepEqual(planFor([file]), selected(expected), file);
  // cli* stays routed: cli.test.js and cli-editions.test.js both run in the Integration batch.
  for (const [file, expected] of [
    ["src/cli.js", ["test/cli.test.js"]],
    ["src/cli-core.js", ["test/cli-editions.test.js"]],
    ["src/cli-history.js", ["test/cli-editions.test.js", "test/cli.test.js", "test/history-cli.test.js"]],
    ["src/cli-arguments.js", ["test/cli-editions.test.js", "test/cli.test.js", "test/history-cli.test.js"]],
    ["src/cli-lite.js", ["test/cli-editions.test.js", "test/cli.test.js"]],
  ])
    assert.deepEqual(planFor([file]), selected(expected), file);
  // No importer suite exists for these, so the domain shortcut is gone and they fall back to the full suite.
  for (const file of [
    "src/omp-ledger.js",
    "src/omp-usage-identity.js",
    "public/achievement-share-art.js",
    "public/achievement-share-card.css",
    "public/achievement-share-conditions.js",
    "public/waifu-notice-scene.js",
    "public/waifu-visuals-core.js",
  ])
    assert.deepEqual(planFor([file]), full, file);
  // achievement-notice.css is driven through the focus contract instead of the removed blanket shortcut.
  assert.deepEqual(planFor(["public/achievement-notice.css"]), selected([], true));
  assert.deepEqual(
    planFor([
      "public/lite/app.js",
      "src/achievement-evaluate-calendar.js",
      "public/share-metrics.js",
      "public/skin-ambient/grok/scene.js",
    ]),
    selected([
      "test/lite-frontend.test.js",
      "test/achievement-evaluate-calendar.test.js",
      "test/share-metrics.test.js",
      "test/share-landscape.test.js",
      "test/waifu-ambient-browser.test.js",
    ]),
  );
  const patternOnly = "test/usage-source-prefix-publication.test.js";
  const nested = "test/scenarios/with space.test.js";
  assert.deepEqual(planFor([nested, patternOnly]), selected([nested, patternOnly]));
  const beforeRemoval = git("rev-parse", "HEAD");
  unlinkSync(path.join(repo, "src/achievement-evaluate-calendar.js"));
  commit();
  assert.deepEqual(
    JSON.parse(check(beforeRemoval).stdout.match(/^test-plan=(.+)$/m)[1]),
    selected(["test/achievement-evaluate-calendar.test.js"]),
    "removing a routed module still selects its regression",
  );
  const beforeRename = git("rev-parse", "HEAD");
  git("mv", sql[1], "test/new-projection.test.js");
  commit();
  assertScope(
    beforeRename,
    false,
    false,
    "route both sides of a rename",
    selected([sql[0], "test/new-projection.test.js"]),
  );
  for (const file of [
    "package-lock.json",
    ".github/workflows/ci.yml",
    "test-support/fetch-port.mjs",
    "src/unknown.js",
    "test/[wild].test.js",
  ]) {
    assert.deepEqual(planFor([file]), full, file);
  }

  // Only files exercised outside the checkout may select standalone Lite.
  const beforeLite = git("rev-parse", "HEAD");
  assert.deepEqual(
    products(
      change([
        "lite/package.json",
        "lite/toolchain/package-lock.json",
        "src/cli-lite.js",
        "src/usage-projection-owner.js",
        "public/lite/runtime.js",
        "test/lite-release.test.js",
        "test-support/lite-cli.mjs",
        "scripts/lite/benchmark.mjs",
        "scripts/lite/check-candidate.mjs",
        "docs/lite.md",
      ]),
    ),
    lite,
  );
  assert.deepEqual(products(check(beforeLite, "push")), lite);
  const beforeWaifu = git("rev-parse", "HEAD");
  assert.deepEqual(
    products(change(["public/skins.js", "src/waifu/usage-reader.js", "src/achievement-runtime.js"])),
    waifuFull,
  );
  assert.deepEqual(products(check(beforeWaifu, "push")), waifuFull);
  assert.deepEqual(products(check(beforeLite, "push")), allSuites);
  for (const file of [
    "src/usage-reader.js",
    "src/achievement-backup-format.js",
    "src/achievement-format-descriptor.js",
    "public/dashboard-activity.js",
    "test/lite-cross-edition-store.test.js",
    "test/lite-new-contract.test.js",
    "native/windows-source-proof/src/main.rs",
  ]) {
    assert.deepEqual(classify([file]).products, both, file);
  }
  for (const file of [
    "scripts/lite/runtime-files.mjs",
    "scripts/lite/stability.mjs",
    "scripts/package-release.mjs",
    "scripts/check-release.mjs",
    "src/unclassified.js",
  ]) {
    assert.deepEqual(classify([file]).products, allSuites, file);
  }
  const beforeMove = git("rev-parse", "HEAD");
  git("mv", "src/cli-lite.js", "src/waifu/cli-legacy.js");
  commit();
  assert.deepEqual(products(check(beforeMove)), allSuites, "cross-product rename");

  const solver = ["test/skin-palette-solver.test.js"];
  assert.deepEqual(planFor(solver), selected([...solver]));
  assert.equal(classifyChanges(solver, new Set(solver), { pullRequest: false }).palette, "tools");
  for (const [files, expectedProducts, palette] of [
    [["src/usage-sql.js"], allSuites, "base"],
    [["src/usage-store.js"], waifuFull, "base"],
    [["src/usage-reader.js"], both, "base"],
    [["public/lite/styles.css"], lite, "base"],
    [["public/styles.css"], waifu, "ui"],
    [["public/source-view.js", "src/usage-sql.js"], allSuites, "ui"],
    [["test/skin-palette-quality.test.js"], waifu, "base"],
    [["public/skin-assets.json"], waifuFull, "tools"],
    [["public/skin-ambient/grok/scene.js"], waifu, "ui"],
    [["test/skin-palette-solver.test.js", "src/usage-sql.js"], allSuites, "tools"],
    [["scripts/skin-palette/capture.mjs"], waifuFull, "tools"],
    [["public/assets/fonts/new.woff2"], waifuFull, "tools"],
    [["public/styles.css", "public/skins.js"], waifuFull, "tools"],
    [["new-tooling/config.json"], allSuites, "tools"],
  ]) {
    const scope = classify(files);
    assert.deepEqual(scope.products, expectedProducts, files.join());
    assert.equal(scope.palette, palette, files.join());
  }
});

test("Windows full batches partition the test tree without losing product checks", {
  skip: process.platform !== "win32",
}, () => {
  // Capture the runner's real arguments, then expand its globs with the same Node version as CI.
  const batches = classifyChanges(null, new Set(), { pullRequest: true }).products.windows;
  const commands = execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `
    $ErrorActionPreference = 'Stop'
    function Write-TestArguments { $global:LASTEXITCODE = 0; ConvertTo-Json -InputObject $args -Compress }
    Set-Alias -Name node -Value Write-TestArguments -Scope Local
    $env:CI_SHARED_SELECTED = 'false'
    foreach ($scope in 'base', 'ui', 'tools') {
      $env:CI_PALETTE = $scope
      foreach ($suite in '${batches.join("', '")}') {
        ./scripts/ci-windows-tests.ps1 $suite 6>$null
      }
    }
  `,
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const all = globSync("test/**/*.test.js").map((file) => file.replaceAll("\\", "/"));
  const authorOnly = /^test\/skin-palette-review-production-(context|isolated)\.integration\.test\.js$/;
  const tools = /^test\/skin-palette-(review-.+|production-index|report|solver|keyboard-step)\.test\.js$/;
  for (const scope of ["base", "ui", "tools"]) {
    const [integration, full, full2, browser, browser2] = commands.splice(0, batches.length);
    assert.ok(!integration.some((arg) => arg.startsWith("--test-shard=")));
    for (const [first, second] of [
      [full, full2],
      [browser, browser2],
    ]) {
      assert.deepEqual(
        first.filter((arg) => arg.startsWith("--test-shard=")),
        ["--test-shard=1/2"],
      );
      assert.deepEqual(
        second,
        first.map((arg) => (arg === "--test-shard=1/2" ? "--test-shard=2/2" : arg)),
      );
    }
    const files = [...integration, ...full, ...browser]
      .filter((arg) => arg.endsWith(".test.js"))
      .flatMap((pattern) => globSync(pattern))
      .map((file) => file.replaceAll("\\", "/"));
    const expected = all.filter((file) => !authorOnly.test(file) && (scope === "tools" || !tools.test(file)));
    assert.deepEqual(files.sort(), expected.sort(), scope);
    assert.ok(full.includes("--test-skip-pattern=^Author assets:"));
    const skip = browser.find((arg) => arg.startsWith("--test-skip-pattern="))?.split("=")[1];
    assert.equal(Boolean(skip && new RegExp(skip).test("Palette tool: M4.2")), scope !== "tools");
    assert.equal(Boolean(skip && new RegExp(skip).test("M5.2.C-D2b3：真实 Edge")), scope === "base");
  }
  assert.equal(commands.length, 0);
});

test("Windows selected batches keep changed tests, native checks and cross-edition coverage disjoint", {
  skip: process.platform !== "win32",
}, () => {
  const files = [
    "test/cli-editions.test.js",
    "test/lite-cross-edition-store.test.js",
    "test/usage-source-acquisition.test.js",
    "test/history-dashboard-sql.test.js",
    "test/waifu-ambient-browser.test.js",
    "test/achievement-dialog-browser.test.js",
  ];
  const result = execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `
    $ErrorActionPreference = 'Stop'
    function Write-TestArguments { $global:LASTEXITCODE = 0; ConvertTo-Json -InputObject $args -Compress }
    Set-Alias -Name node -Value Write-TestArguments -Scope Local
    Set-Alias -Name npm.cmd -Value Write-TestArguments -Scope Local
    foreach ($shared in 'true','false') {
      $env:CI_SHARED_SELECTED = $shared
      foreach ($suite in 'Selected','Integration','Core','CoreBatch','CoreDialog','Native') {
        Write-Output "batch $shared $suite"
        ./scripts/ci-windows-tests.ps1 $suite 6>$null
      }
    }
    `,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        CI_TEST_PLAN: JSON.stringify({ mode: "selected", files, focus: false }),
        CI_NATIVE: "true",
        CI_PALETTE: "ui",
      },
    },
  );
  const commands = new Map();
  let batch;
  for (const line of result.trim().split(/\r?\n/)) {
    if (line.startsWith("batch ")) {
      batch = [];
      commands.set(line.slice(6), batch);
    } else batch.push(JSON.parse(line));
  }
  for (const shared of [true, false]) {
    const integration = commands.get(`${shared} Integration`);
    const core = commands.get(`${shared} Core`);
    const batch = commands.get(`${shared} CoreBatch`);
    const dialog = commands.get(`${shared} CoreDialog`);
    assert.deepEqual(core, [...batch, ...dialog]);
    assert.equal(dialog.length, 1);
    assert.ok(dialog[0].includes("test/achievement-dialog-browser.test.js"));
    assert.ok(dialog[0].includes("--test-concurrency=1"));
    assert.ok(batch[0].includes("test/source-wake.test.js"));
    assert.ok(batch[0].includes("--test-concurrency=4"));
    const selected = commands.get(`${shared} Selected`);
    const native = commands.get(`${shared} Native`);
    const all = [...integration, ...core, ...selected, ...native];
    const count = (file) => all.filter((cmd) => cmd.includes(file)).length;
    assert.equal(count("test:lite:interop"), Number(shared));
    assert.equal(count("test/history-archive-compaction-*.test.js"), Number(shared));
    assert.equal(count("test/sqlite-source-stability.test.js"), Number(shared));
    assert.equal(count(files[0]), Number(!shared));
    assert.equal(count(files[1]), Number(!shared));
    assert.ok(native[0].includes(files[2]));
    assert.ok(selected.some((cmd) => cmd.includes(files[3]) && cmd.includes("--test-concurrency=4")));
    assert.ok(selected.some((cmd) => cmd.includes(files[4]) && cmd.includes("--test-concurrency=1")));
    for (const file of files.slice(2)) assert.equal(count(file), 1, file);
    assert.ok(selected.some((cmd) => cmd.includes("test/skin-palette-quality.test.js")));
  }
});
