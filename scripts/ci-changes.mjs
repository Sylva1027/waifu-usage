import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";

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
    paths: /^src\/(?:server(?:-core|-lite)?|waifu\/server-features|usage-executor(?:-worker|-client|-protocol|-waifu|-lite)?|waifu\/usage-executor-runtime|history-(?:archive(?:-compaction)?|backup|compact))\.js$/,
    tests: ["history-cold-freeze-api", "history-cold-snapshot-cleanup"],
  },
  {
    paths: /^public\/(?:index\.html|(?:app(?:-state)?|dashboard-(?:render|runtime)|(?:waifu-)?locale|i18n)\.js)$/,
    tests: ["i18n"],
  },
  { paths: /^public\/(?:(?:waifu-)?locale|i18n)\.js$/, tests: ["locale-boundary"] },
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
];

// These domains already have a Windows PR acceptance suite. New or unclassified shared code falls back to full.
function coveredDomain(file) {
  return isDocumentation(file) || nonNativeText.test(file) ||
    /^public\/(?:assets\/|dev\/|skin-ambient\/|lite\/)/.test(file) ||
    /^public\/(?:achievement-[\w-]+|share-[\w-]+|waifu-(?:frame-glass|achievement-[\w-]+|notice-scene|visuals-core))\.(?:js|css)$/.test(file) ||
    /^src\/(?:achievement-[\w-]+|omp-[\w-]+|cli(?:-core|-lite)?)\.js$/.test(file) ||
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

const base = process.env.CI_BASE_SHA ?? "";
let changed;
if (/^[0-9a-f]{40}$/i.test(base) && !/^0+$/.test(base)) {
  const object = base + "^{commit}";
  if (git("cat-file", "-e", object) !== null || git("fetch", "--no-tags", "--depth=1", "origin", base) !== null) {
    changed = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--")?.split("\0").filter(Boolean);
  }
}

const docsOnly = Boolean(changed?.length && changed.every(isDocumentation));
const native = !changed?.length || changed.some(needsNative);
if (docsOnly) {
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

const trackedTests = git("ls-tree", "--name-only", "-r", "-z", "HEAD", "--", "test");
const plan = docsOnly ? { mode: "docs" } : windowsPlan(trackedTests === null ? null : changed, new Set(trackedTests?.split("\0")));
const outputs = `docs-only=${docsOnly}\nnative=${native}\npr-mode=${plan.mode}\ntest-plan=${JSON.stringify(plan)}\n`;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs);
else process.stdout.write(outputs);
