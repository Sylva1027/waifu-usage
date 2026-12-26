import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { liteOwnedFiles, liteRuntimeFiles } from "./lite/runtime-files.mjs";

const markdown = /^(?:(?:docs\/(?!validation\/).+)|README(?:\.en)?|native\/windows-source-proof\/README)\.md$/i;
const docsImage = /^docs\/images\/.+\.(?:avif|gif|jpe?g|png|svg|webp)$/i;
const nonNativeText = /^(?:docs\/(?:validation\/.+\.md|images\/.+\.LICENSE\.txt)|CREDITS\.md|LICENSE)$/i;
const browserPresentation = /^public\/(?:dev\/.+|.+\.(?:avif|css|gif|html|ico|jpe?g|png|svg|webp|woff2?))$/i;
const standaloneTest = /^test\/[^/]+\.test\.js$/i;
const nativeTest = /(?:archive|source|hermes|native|windows|usage-(?:core|store|record|fact|executor)|cli|server|final-status)/i;

function isDocumentation(file) {
  return markdown.test(file) || docsImage.test(file);
}

function needsNative(file) {
  if (isDocumentation(file) || nonNativeText.test(file) || browserPresentation.test(file)) return false;
  // Shared modules can reach Native indirectly, including modules in public/ and test-support/.
  return !standaloneTest.test(file) || nativeTest.test(file);
}

// Authorize a narrower lane only for known exclusive inputs. Most source files,
// the native helper, cross-edition tests and the release machinery exercise both.
function owner(file) {
  if (liteOwnedFiles.has(file)) return "lite";
  if (liteRuntimeFiles.includes(file)) return "both";
  if (
    /^lite\/(?:package\.json|toolchain\/package(?:-lock)?\.json)$/.test(file) ||
    /^scripts\/lite\/(?:benchmark|check-candidate|export-source|metrics|resource-probe)\.mjs$/.test(file) ||
    /^test-support\/lite-(?:browser|cli|dependencies)\.mjs$/.test(file) ||
    /^test\/lite-(?:benchmark|browser-contract|data-compatibility|dependencies|frontend|isolation|release|release-inputs|server|retention|storage|rolling-summary|timeline|usage-store)\.test\.js$/.test(file)
  ) return "lite";
  if (
    /^src\/(?:waifu\/|(?:achievement-[\w-]+|cli|server|usage-store|usage-executor(?:-waifu)?)\.js$)/.test(file) ||
    /^test\/skin-palette-[\w.-]+\.test\.js$/.test(file) ||
    /^public\/(?:assets\/|dev\/|(?:achievement-|waifu-|skin-|skins\.|share-|overview-trend)|(?:app(?:-state)?\.js|index\.html|styles\.css)$)/.test(file) ||
    /^scripts\/(?:waifu-|skin-palette\/|motion-glass\/|prepare-skin-assets\.mjs$)/.test(file)
  ) return "waifu";
  return "both";
}

function productPlan(changed, mode, { pullRequest, liteOnly: forceLite }) {
  if (mode === "docs") return { windows: [], editions: [] };
  const owners = new Set(changed?.filter((file) => !isDocumentation(file)).map(owner));
  const liteOnly = forceLite || (owners.size === 1 && owners.has("lite"));
  const waifuOnly = !liteOnly && owners.size === 1 && owners.has("waifu");
  // Each edition builds and accepts its own Windows ZIP. Only the mixed
  // checkout needs the additional regression jobs, independent of ZIP consumers.
  if (liteOnly) return { windows: [], editions: ["lite"] };
  const windows = pullRequest && mode === "selected"
    ? ["Integration", "Core"]
    : ["Integration", "Full-1", "Full-2", "Browser-1", "Browser-2"];
  return { windows, editions: waifuOnly ? ["waifu"] : ["waifu", "lite"] };
}

// Browser always checks the shipped palettes, actual legend contrast and live data.
// Tool fixtures additionally exercise candidate generation, capture retries and review.
function paletteScope(changed, selectedPR) {
  if (!changed?.length) return "tools";
  let scope = "base";
  for (const file of changed) {
    const product = owner(file);
    if (isDocumentation(file) || nonNativeText.test(file) || product === "lite") continue;
    if (
      /^public\/(?:skin-(?:accent-ink|assets\.json$|bootstrap|palette|picker|ui)|skins\.)/.test(file) ||
      /^public\/(?:assets\/(?:fonts|skins|glass)\/|.*\.woff2?$)/.test(file)
    ) {
      return "tools";
    }
    // Selected PRs already run the entire edited test file.
    if (!selectedPR && file.startsWith("test/skin-palette-")) return "tools";
    if (file.startsWith("public/") || file === "scripts/motion-glass/controls.js") {
      scope = "ui";
      continue;
    }
    if ((file.startsWith("test/") && file.endsWith(".test.js")) || file.startsWith("native/windows-source-proof/")) continue;
    if (
      file.startsWith("src/") &&
      (product === "waifu" || liteRuntimeFiles.includes(file) || contracts.some(({ paths }) => paths.test(file)))
    ) continue;
    // Includes palette scripts, shared fixtures, CI changes and unknown inputs.
    return "tools";
  }
  return scope;
}

function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

function localTargets(file, content) {
  const prose = content
    .replace(/\r\n/g, "\n")
    .replace(/^[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]{0,3}\1[ \t]*$|`+[^`\n]*`+/gm, "");
  const targets = new Set();
  // shortcut: checks Markdown file paths and ignores anchors and raw HTML, expand if docs adopt a Markdown parser.
  const links = /(?:\]\(\s*|^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(?:<([^>\n]+)>|((?:\\[()]|\([^()\s]*\)|[^()\s\\])+)(?=[\s)]|$))/gm;
  for (const match of prose.matchAll(links)) {
    const url = (match[1] ?? match[2]).split(/[?#]/, 1)[0];
    if (!url || /^(?:[a-z][\w+.-]*:|\/)/i.test(url)) continue;
    const target = decodeURIComponent(url.replace(/\\([()])/g, "$1").replace(/%(?![0-9a-f]{2})/gi, "%25"));
    targets.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)).replace(/\/$/, ""));
  }
  return targets;
}

const focusTest = "runtime-status-visual";
// A test can belong to more than one contract. Route on the production entry points as well as their shared implementations.
const contracts = [
  {
    paths: /^src\/(?:waifu\/)?(?:history-quote-inputs|usage-(?:all-summary(?:-store)?|core|fact-store|history-(?:query|projection-store)|metadata-store|query|reader|rollups|summary(?:-groups|-cache(?:-core|-lite)?)?))\.js$/,
    tests: ["history-dashboard-sql", "history-summary-projection"],
  },
  { paths: /^src\/(?:waifu\/)?usage-(?:core|summary)\.js$/, tests: ["usage-core", "overview-trend-data"] },
  { paths: /^src\/usage-summary-cache(?:-core|-lite)?\.js$/, tests: ["usage-summary-cache"] },
  {
    paths: /^src\/usage-fact-store\.js$/,
    tests: ["q2-usage-projection", "q3-published-projection", "usage-store"],
  },
  {
    paths: /^src\/(?:server(?:-core|-lite|-usage|-http|-history)?|waifu\/server-features|usage-executor(?:-worker|-client|-protocol|-waifu|-lite)?|waifu\/usage-executor-runtime|history-(?:archive(?:-compaction)?|backup|compact))\.js$/,
    tests: ["history-cold-freeze-api", "history-cold-snapshot-cleanup"],
  },
  {
    paths: /^src\/(?:server-(?:core|lite|usage|http)|usage-executor-(?:client|worker)|usage-fact-store)\.js$/,
    tests: ["antigravity-store-refresh"],
  },
  { paths: /^src\/server-(?:usage|http|core|lite)\.js$/, tests: ["server", "indexed-dashboard"] },
  { paths: /^src\/server-history\.js$/, tests: ["history-archive-api", "history-cold-dashboard-api"] },
  { paths: /^src\/waifu\/usage-watch\.js$/, tests: ["source-wake", "pending-source-worker"] },
  {
    paths: /^public\/(?:index\.html|(?:app(?:-state)?|dashboard-(?:render|runtime)|(?:waifu-)?locale|i18n)\.js)$/,
    tests: ["i18n"],
  },
  { paths: /^public\/(?:(?:waifu-)?locale|i18n)\.js$/, tests: ["locale-boundary"] },
  { paths: /^public\/(?:app(?:-state)?|dashboard-runtime)\.js$/, tests: ["app-autorefresh"] },
  {
    paths: /^public\/dashboard-activity\.js$/,
    tests: ["lite-frontend", "app-autorefresh", "i18n", "runtime-activity-app", "source-imports-browser", focusTest],
  },
  {
    paths: /^public\/(?:index\.html|styles\.css|(?:app(?:-state)?|dashboard-(?:render|view-utils)|usage-(?:dashboard-state|metrics)|waifu-timeline|pricing-(?:models|directory)|(?:waifu-)?locale|i18n)\.js)$/,
    tests: ["cost-currency-browser"],
  },
  { paths: /^public\/overview-trend(?:-data)?\.js$/, tests: ["overview-trend-data"] },
  {
    paths: /^(?:public\/(?:index\.html|(?:app(?:-state)?|dashboard-(?:render|runtime)|refresh-button|overview-trend|waifu-motion-controls|skin-ui)\.js|(?:styles|skins|overview-trend|waifu-motion-glass|achievement-notice)\.css)|scripts\/motion-glass\/controls\.js)$/,
    tests: [focusTest],
  },
  { paths: /^test-support\/skin-palette-fixture\.mjs$/, tests: ["cost-currency-browser", focusTest] },
  // Dedicated suites below are not part of any fixed Windows batch, so a lone change must select them.
  {
    paths: /^public\/lite\/(?:(?:app(?:-state)?|runtime|timeline(?:-view)?)\.js|index\.html|(?:styles|backdrop)\.css)$/,
    tests: ["lite-frontend"],
  },
  {
    paths: /^public\/skin-ambient(?:\.js|\/[\w./-]+)$/,
    tests: ["waifu-ambient-browser"],
  },
  { paths: /^src\/achievement-evaluate-calendar\.js$/, tests: ["achievement-evaluate-calendar"] },
  { paths: /^src\/achievement-evaluate-cumulative\.js$/, tests: ["achievement-evaluate-cumulative"] },
  { paths: /^src\/achievement-evaluate-operations\.js$/, tests: ["achievement-evaluate-operations"] },
  { paths: /^src\/achievement-evaluator\.js$/, tests: ["achievement-evaluator"] },
  { paths: /^src\/achievement-incremental\.js$/, tests: ["achievement-runtime"] },
  { paths: /^public\/share-metrics\.js$/, tests: ["share-metrics", "share-landscape"] },
  { paths: /^public\/share-card-data\.js$/, tests: ["share-card-data"] },
  { paths: /^public\/share-landscape\.js$/, tests: ["share-landscape"] },
  // share-card.js embeds this CSS into the PNG; both suites render and assert a 1440x1080 landscape card.
  { paths: /^public\/share-landscape\.css$/, tests: ["share-landscape", "share-dialog"] },
  // Remaining domain members route to the suite that imports or drives them; members without such a suite fall back to full.
  { paths: /^public\/achievement-content\.js$/, tests: ["achievement-content"] },
  { paths: /^public\/achievement-detail(?:\.js|\.css)$/, tests: ["achievement-detail"] },
  { paths: /^public\/achievement-dialog(?:\.js|\.css)$/, tests: ["achievement-dialog-browser"] },
  { paths: /^public\/achievement-events\.js$/, tests: ["achievement-events"] },
  { paths: /^public\/achievement-list\.js$/, tests: ["achievement-list"] },
  { paths: /^public\/achievement-notice\.js$/, tests: ["achievement-notice"] },
  { paths: /^public\/achievement-share-card\.js$/, tests: ["achievement-dialog-browser"] },
  { paths: /^public\/achievement-unread\.js$/, tests: ["achievement-unread"] },
  // share-card.js renders both layouts; share-ranges-browser imports it and asserts twelve real PNGs.
  { paths: /^public\/share-card\.js$/, tests: ["share-ranges-browser"] },
  { paths: /^public\/share-dialog\.js$/, tests: ["share-dialog"] },
  { paths: /^public\/waifu-achievement-badge\.js$/, tests: ["achievement-dialog-browser"] },
  { paths: /^public\/waifu-achievement-notice-effect\.js$/, tests: ["achievement-notification-browser"] },
  { paths: /^public\/waifu-frame-glass\.js$/, tests: ["waifu-motion-glass-browser"] },
  { paths: /^src\/achievement-backup-format\.js$/, tests: ["achievement-backup-format"] },
  { paths: /^src\/achievement-backup\.js$/, tests: ["achievement-backup", "achievement-backup-format"] },
  { paths: /^src\/achievement-calendar\.js$/, tests: ["achievement-adapters"] },
  { paths: /^src\/achievement-catalog\.js$/, tests: ["achievement-content", "achievement-evaluator"] },
  { paths: /^src\/achievement-facts\.js$/, tests: ["achievement-facts"] },
  { paths: /^src\/achievement-format-descriptor\.js$/, tests: ["achievement-backup-format"] },
  { paths: /^src\/achievement-foundation\.js$/, tests: ["achievement-foundation"] },
  { paths: /^src\/achievement-free-policy\.js$/, tests: ["achievement-adapters"] },
  { paths: /^src\/achievement-hermes-source\.js$/, tests: ["achievement-foundation"] },
  { paths: /^src\/achievement-identity\.js$/, tests: ["achievement-adapters"] },
  { paths: /^src\/achievement-operations\.js$/, tests: ["achievement-operations"] },
  { paths: /^src\/achievement-restore\.js$/, tests: ["achievement-restore"] },
  { paths: /^src\/achievement-runtime\.js$/, tests: ["achievement-runtime"] },
  { paths: /^src\/achievement-store\.js$/, tests: ["achievement-store"] },
  { paths: /^src\/cli-core\.js$/, tests: ["cli-editions"] },
  { paths: /^src\/cli-(?:arguments|history)\.js$/, tests: ["cli", "cli-editions", "history-cli"] },
  { paths: /^src\/cli-lite\.js$/, tests: ["cli", "cli-editions"] },
  { paths: /^src\/cli\.js$/, tests: ["cli"] },
  { paths: /^src\/omp-source\.js$/, tests: ["omp-source"] },
  { paths: /^src\/omp-usage\.js$/, tests: ["omp-usage"] },
];

// Only non-code, assets and the native proof folder may skip selection without a contract.
// Every achievement/share/waifu/omp/cli module is routed above or falls back to full.
function coveredDomain(file) {
  return isDocumentation(file) || nonNativeText.test(file) ||
    /^public\/(?:assets\/|dev\/)/.test(file) ||
    /^native\/windows-source-proof\//.test(file);
}

function windowsPlan(changed, trackedTests) {
  const files = new Set();
  let focus = false;
  const log = (path, scope) => {
    if (process.env.GITHUB_OUTPUT) console.log("Windows PR scope", JSON.stringify(path), "=>", scope);
  };
  for (const file of changed ?? []) {
    const testFile = file.startsWith("test/") && file.endsWith(".test.js");
    const removedTest = testFile && !trackedTests.has(file);
    if (testFile && !removedTest && /^test\/(?:[\w-][\w. -]*\/)*[\w-][\w. -]*\.test\.js$/.test(file)) {
      files.add(file);
      log(file, "changed test");
      continue;
    }
    let matched = false;
    for (const { paths, tests } of contracts) {
      if (!paths.test(file) && !(removedTest && tests.some((name) => file === "test/" + name + ".test.js"))) continue;
      matched = true;
      log(file, tests.join(", "));
      for (const name of tests) {
        const target = "test/" + name + ".test.js";
        if (changed.includes(target) && !trackedTests.has(target)) continue;
        if (name === focusTest) focus = true;
        else files.add(target);
      }
    }
    if (!matched && !coveredDomain(file)) {
      log(file, "full");
      return { mode: "full" };
    }
  }
  if (!changed?.length) return { mode: "full" };
  return { mode: "selected", files: [...files].sort(), focus: focus && !files.has("test/" + focusTest + ".test.js") };
}

function changedPaths(base) {
  if (!/^[0-9a-f]{40}$/i.test(base) || /^0+$/.test(base)) return null;
  const object = base + "^{commit}";
  if (git("cat-file", "-e", object) !== null || git("fetch", "--no-tags", "--depth=1", "origin", base) !== null) {
    return git("diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--")?.split("\0").filter(Boolean);
  }
  return null;
}

function checkDocumentation(base, changed) {
  const tracked = git("ls-tree", "--name-only", "-r", "-z", "HEAD")?.split("\0").filter(Boolean);
  if (!tracked) throw new Error("Unable to read tracked documentation paths");
  const paths = new Set(["."]);
  for (const file of tracked) {
    paths.add(file);
    for (let dir = path.posix.dirname(file); !paths.has(dir); dir = path.posix.dirname(dir)) paths.add(dir);
  }
  const removed = changed.filter((file) => !paths.has(file));
  const markdownFiles = (removed.length ? tracked : changed).filter((file) => paths.has(file) && markdown.test(file));
  for (const file of markdownFiles) {
    const headText = git("show", "HEAD:" + file);
    if (headText === null) throw new Error("Unable to read " + file);
    const baseLinks = changed.includes(file) && localTargets(file, git("show", base + ":" + file) ?? "");
    for (const target of localTargets(file, headText)) {
      if (paths.has(target)) continue;
      if ((baseLinks && !baseLinks.has(target)) || removed.some((name) => name === target || name.startsWith(target + "/"))) {
        console.error(file + " references a missing path: " + target);
        process.exitCode = 1;
      }
    }
  }
}

export function classifyChanges(changed, trackedTests, options) {
  const docsOnly = Boolean(changed?.length && changed.every(isDocumentation));
  const native = !changed?.length || changed.some(needsNative);
  const selection = docsOnly ? { mode: "docs" } : windowsPlan(changed, trackedTests);
  const palette = paletteScope(changed, options.pullRequest && selection.mode === "selected");
  const plan = palette === "tools" ? { mode: "full" } : selection;
  const products = productPlan(changed, plan.mode, options);
  return { docsOnly, native, plan, products, palette };
}

if (import.meta.main) {
  const base = process.env.CI_BASE_SHA ?? "";
  const tracked = git("ls-tree", "--name-only", "-r", "-z", "HEAD", "--", "test");
  const changed = tracked === null ? null : changedPaths(base);
  const { docsOnly, native, plan, products, palette } = classifyChanges(changed, new Set(tracked?.split("\0")), {
    pullRequest: process.env.GITHUB_EVENT_NAME === "pull_request",
    liteOnly: process.env.CI_LITE_ONLY === "true",
  });
  if (docsOnly) checkDocumentation(base, changed);
  const outputs = `docs-only=${docsOnly}\nnative=${native}\npr-mode=${plan.mode}\ntest-plan=${JSON.stringify(plan)}\nproducts=${JSON.stringify(products)}\npalette=${palette}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs);
  else process.stdout.write(outputs);
}
