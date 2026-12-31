# Development guide

[简体中文](03-development.md) · English

The project uses Node.js ESM, SQLite, and native browser JavaScript. See [package.json](../package.json) for development commands. Lite manages its own product version in [lite/package.json](../lite/package.json).

## Environment and startup

Node.js `>=26.13.0 <27` is required. There are no production npm dependencies; development dependencies support type checking, formatting, and palette tools.

On Windows, use PowerShell 7 (`pwsh`) from the repository root:

```powershell
npm.cmd ci
node src/cli.js run
```

The `src/cli.js` source entry runs Waifu by default; `npm run serve` uses the same entry. To develop Lite:

```powershell
node src/cli-lite.js run --port 3766 --home-dir ./output/lite-home --state-file ./output/lite-services.json
```

Parallel instances need separate ports, data roots, and service registration files. `--home-dir` affects default data and configuration locations, not just source selection. Both release packages use `node src/cli.js run`.

Use `--host` or `HOST` to bind to a LAN address or hostname. With a wildcard bind, the CLI prints a loopback URL. LAN clients use the server machine's address and listening port. Direct LAN connections have no account authentication, so limit open bindings to trusted networks. Reverse proxies should validate the browser origin before forwarding Host and Origin for the backend address and port.

Waifu uses `waifu-usage` and Lite uses `agent-usage`. Both retain the `waifu-agent-usage`, `codex-usage`, and `cud` aliases. Extracting a ZIP does not add the commands to `PATH`.

## Code entry points

| Root directory | Contents |
| --- | --- |
| [src/](../src/) · [public/](../public/) | CLI, service and data processing; browser pages and shipped assets. |
| [native/](../native/) · [scripts/](../scripts/) | Windows helper source; build, packaging and verification scripts. |
| [test/](../test/) · [test-support/](../test-support/) | Tests, fixtures and independent reference implementations. |
| [docs/](README.en.md) · [.github/workflows/](../.github/workflows/) | Project documentation and CI or release workflows. |
| `authoring/` | Local artwork originals. Character PNGs go in `skins/light/` and `skins/dark/`. Badge originals and intake records go in `badges/`. |
| `output/` · `.tmp/` | Local build and verification output, and temporary working directories. Check `git worktree list` for worktrees registered under `.tmp/`. |

- [src/cli-core.js](../src/cli-core.js) and [src/server-core.js](../src/server-core.js): shared CLI, HTTP, refresh, and history operations; edition entries assemble their own features.
- [src/usage-sources.js](../src/usage-sources.js) and the `*-usage.js` adapters handle discovery, parsing, and event normalization. [src/usage-core.js](../src/usage-core.js) adds Waifu pricing to the shared usage reports.
- [src/usage-fact-store.js](../src/usage-fact-store.js): facts, migrations, sources, and indexes; [src/usage-reader.js](../src/usage-reader.js) queries published views.
- [src/usage-executor-client.js](../src/usage-executor-client.js): separate computation process; [src/waifu/](../src/waifu/) provides Waifu extensions.
- [src/history-archive.js](../src/history-archive.js) and [src/history-backup.js](../src/history-backup.js): history packages and backups; see [formats and operations](history-retention.en.md).
- [src/pricing.js](../src/pricing.js) and [public/pricing-models.js](../public/pricing-models.js): Waifu pricing and model mapping.
- [public/app.js](../public/app.js) and [public/lite/](../public/lite/): the edition interfaces; [public/dashboard-runtime.js](../public/dashboard-runtime.js) provides shared interaction.
- See the [fixture notes](../test/fixtures/README.md) for test data sources and update procedures.

See [data sources](10-data-sources.en.md) for usage semantics and [skin maintenance](13-skins.en.md) for artwork and palettes. A new source must be connected to discovery, parsing, indexing, import labels, channel grouping, quota filtering, and both language dictionaries, with source and three-path consistency tests.

Lite's page, styles, and usage backend are assembled independently; shared modules do not depend on Waifu's pricing, sharing, or achievement runtimes. History format validation must still preserve attachments declared in older packages. Frozen and imported instances read statistics from fixed views.

## Checks and tests

The executor owns the write connection and coalesces concurrent sync requests. The UI reads published views. If the executor crashes, pending requests receive a retryable `EXECUTOR_EXITED` error and the next request triggers one restart. Calling `close()` more than once is supported. See the [executor isolation](../test/w1-executor.test.js), [published view](../test/q3-published-projection.test.js), and [recovery tests](../test/w3-fault.test.js).

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run visuals:build:runtime -- --check
npm.cmd run format:check
npm.cmd run skins:check

# Run affected tests
node scripts/test.mjs test/usage-core.test.js test/usage-store.test.js

# Full suite
npm.cmd test -- --test-reporter=spec --test-concurrency=4 --test-timeout=720000
```

Tests use Node's built-in `node:test`. Check the exit code and pass, failure, and skip counts. Use isolated homes and fixtures to avoid reading or writing everyday usage data.

When replaying a historical experiment that cites `tools/out`, use its recorded snapshot in an isolated copy and verify the hashes. Read-only SQLite connections can still create WAL sidecar files. For parallel changes, use a branch and worktree per task. Coordinate staging and commits in one session and compare `git diff --cached` with the tested changes before committing.

For browser tests, set `AGENT_USAGE_PLAYWRIGHT_MODULE` to an installed Playwright `index.mjs`; `AGENT_USAGE_EDGE_PATH` can specify Edge. Browser dependencies are for development only. Native behavior tests can use `Q6_TEST_HELPER` to select the helper; `AGENT_USAGE_TEST_NATIVE_BUILD=1` enables build tests. See [CI](../.github/workflows/ci.yml) for commands and environment.

For documentation-only PRs, the [change checker](../scripts/ci-changes.mjs) checks new Markdown links and references to removed files. The PR check can then finish without a Windows runner. Lite-only changes export the source outside the checkout and use a separate toolchain for tests, packaging and acceptance. Shared and unclassified changes exercise both editions. Select `edition=lite` for a manual Lite run.

Windows builds the helper and ZIP for each selected edition, checks the build receipt and exercises the ZIP in a real browser. Windows regressions then run alongside Ubuntu and macOS acceptance. Each POSIX host checks the same ZIPs that Windows built. Dual-edition jobs verify Lite in isolation before installing Waifu dependencies and testing interoperability. The `test (26.13.0)` PR check requires successful classification and all selected Windows jobs to pass.

On selected PRs, Integration starts with the tests for the changed files while Core runs the fixed regressions. Core runs the achievement dialog browser test in a separate step after the server tests to reduce contention during shutdown. Full Waifu runs use Integration, two Full shards and two Browser shards. For example, run `./scripts/ci-windows-tests.ps1 Full-1` in PowerShell 7 to reproduce one shard, or omit the number to run the whole group. See [CI](../.github/workflows/ci.yml) for the palette scope and native helper environment. Browser regressions cover contrast and interaction on shipped skins. Changes to palette tools, color definitions or skin assets also exercise candidate generation, retries and review. Weekly runs, manual runs with `edition=both` and dual-edition release candidates include these tests too. To check local originals or archived evidence when available, run `node scripts/test.mjs "--test-name-pattern=^Author assets:" "test/skin-palette-review-*.test.js"`.

With GitHub CLI authenticated, run `node scripts/ci-profile.mjs <run-id> [more-ids...]` to compare elapsed time, aggregate job seconds, queue waits and first failed steps on the first attempt. Use `--json` for step timelines. The [CI study](ci/2026-12-26.md) describes the sample, calculations and reproduction steps in Chinese.

The [release candidate workflow](../.github/workflows/release.yml) checks both packages by default. For a standalone Lite candidate, run `gh workflow run release.yml --ref <tag> -f edition=lite`. It reuses the Windows-built ZIP, checks acceptance receipts from Windows, Ubuntu and macOS, and exercises cross-edition compatibility and a short stability run. See the [Lite guide](../scripts/lite/README.md) for the two-hour runs and rollback steps. Publication requires separate approval.

Test the dashboard in desktop windows with ample horizontal space. Check mouse and keyboard interaction, focus restoration, and reduced motion. Metric cards signal records visually. Dates, periods, and comparisons belong in details or accessible descriptions. Keep explanations of calculations and costs in details the user can open. Check the exported share PNG separately at phone reading size.

## Windows helper

Building requires PowerShell 7, Rust/Cargo, and the Windows host toolchain's linker:

```powershell
npm.cmd run native:build
npm.cmd run native:check
```

The outputs are `native/windows-source-proof/bin/windows-source-proof.exe` and the adjacent `windows-source-proof.build.json`; distribute them together. `native:check` verifies source and binary hashes read-only and does not require Rust. Normal operation does not invoke a compiler.

The helper uses an existing NTFS change journal to accelerate source verification and provides archive read leases. Without source proof, verification falls back to content checks; explicit archive compaction requires available file leases. The helper does not enable the system journal. See the [helper guide](../native/windows-source-proof/README.md) for build options.

## Packaging

After checks pass and the matching Windows helper is ready:

```powershell
npm.cmd run native:check
npm.cmd run package:release -- output/releases-check
npm.cmd run package:check -- output/releases-check --browser
```

The output must be a new directory under `output/`. The two-edition build generates `2.01-waifu.zip` and `2.0-lite.zip`. To build and check only Agent Usage v2, run `npm.cmd run package:lite` followed by `npm.cmd run package:lite:check -- --browser`. These commands default to `output/releases-lite/`.

The packager collects actual dependencies, edition assets, the license, and the Windows helper; it excludes user data, development dependencies, and authoring PNGs. `release-manifest.json` records ZIP and per-file SHA-256 hashes. `package:check` verifies the extracted packages and runs isolated HTTP checks; `--browser` adds browser checks.

Use `skins:check` to verify release assets. To regenerate the asset manifest or verify the originals with `skins:check:sources`, provide the local PNGs described in [skin maintenance](13-skins.en.md). For installation and data migration, see [upgrading](15-delivery-upgrade.en.md).

## Historical records

- The [Node 26 audit and acceptance criteria](https://github.com/Sylva1027/waifu-usage/blob/98a56a6e0c93afe208f02177e0b98b205c903810/docs/node26-audit-remediation.md) include regression cases for source deduplication, pricing, and index migration.
- The Motion Glass [desktop acceptance report](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-implementation.md) and [material retirement inventory](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-retirement.md) preserve the original measurements. Their `output/` paths refer to local artifacts from that run.
