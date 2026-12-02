import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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
  const check = (base) =>
    spawnSync(process.execPath, [script], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, CI_BASE_SHA: base, GITHUB_OUTPUT: "" },
    });
  const assertScope = (base, docsOnly, native, label, expectedPlan) => {
    const result = check(base);
    assert.equal(result.status, 0, result.stderr);
    const [docs, helper, mode, json] = result.stdout.trimEnd().split("\n");
    assert.equal(docs, `docs-only=${docsOnly}`, label);
    assert.equal(helper, `native=${native}`, label);
    const plan = JSON.parse(json.slice("test-plan=".length));
    assert.equal(mode, `pr-mode=${plan.mode}`, label);
    if (expectedPlan) assert.deepEqual(plan, expectedPlan, label);
    return plan;
  };

  git("init", "--quiet");
  git("config", "core.autocrlf", "false");
  write("README.md", "Previously broken [link](missing.md).\n");
  write("docs/images/panel screenshot.png", "fixture");
  write("docs/notes(v1).md", "# Version one");
  const base = commit();
  const full = { mode: "full" };
  assertScope("", false, true, "missing base", full);
  assertScope("1".repeat(40), false, true, "unavailable base", full);
  assertScope(base, false, true, "empty diff", full);

  write(
    "README.md",
    "Previously broken [link](missing.md).\n![Panel](<docs/images/panel screenshot.png>)\n[Notes](docs/notes(v1).md)\n",
  );
  const docs = commit();
  assertScope(base, true, false, "documentation fast path", { mode: "docs" });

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

  for (const file of ["CREDITS.md", "public/lite/index.html", "public/dev/preview.js", "test/lite-frontend.test.js"]) {
    write(file, "fixture\n");
    const current = commit();
    assertScope(previous, false, false, file);
    previous = current;
  }

  for (const file of [
    "src/usage-store.js",
    "src/history-backup.js",
    "src/history-compact.js",
    "test-support/fetch-port.mjs",
    "public/usage-fields.js",
    "test/history-archive-native-lock.test.js",
    ".gitattributes",
    "new-tooling/config.json",
  ]) {
    write(file, "fixture\n");
    const current = commit();
    assertScope(previous, false, true, file);
    previous = current;
  }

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
  function planFor(files) {
    const result = change(files);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.match(/^test-plan=(.+)$/m)[1]);
  }
  const selected = (files, focus = false) => ({ mode: "selected", files: files.sort(), focus });
  const sql = ["test/history-dashboard-sql.test.js", "test/history-summary-projection.test.js"];
  const cold = ["test/history-cold-freeze-api.test.js", "test/history-cold-snapshot-cleanup.test.js"];
  const dashboard = ["test/cost-currency-browser.test.js", "test/i18n.test.js"];
  assert.deepEqual(planFor(["public/dev/preview.js"]), selected([]));
  assert.deepEqual(planFor(["src/usage-all-summary-store.js", sql[1]]), selected([...sql]));
  assert.deepEqual(
    planFor(["src/usage-executor-worker.js", "public/index.html"]),
    selected([...cold, ...dashboard], true),
  );
  const visual = "test/runtime-status-visual.test.js";
  assert.deepEqual(planFor(["public/app.js", visual]), selected([...dashboard, visual]));
  const patternOnly = "test/usage-source-prefix-publication.test.js";
  const nested = "test/scenarios/with space.test.js";
  assert.deepEqual(planFor([nested, patternOnly]), selected([nested, patternOnly]));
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
});
