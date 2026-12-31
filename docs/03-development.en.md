# Development guide

[简体中文](03-development.md) · English

The project uses Node.js ESM, SQ

## Environment and startup

Node.js `>=26.13.0 <27` is required. There are no production npm dependencies; development dependencies support type checking, formatting, and palette tools.

On Windows, use PowerShell 7 (`pwsh`) from the repository root:

```powershell
npm.cmd ci
node src/cli.js run --home-dir ./output/dev-home
```

The foreground command uses a development profile. To start and stop a background instance, run these commands with the same home.

```powershell
node src/cli.js dashboard --home-dir ./output/dev-home
node src/cli.js stop --home-dir ./output/dev-home
```

Current source builds put data, configuration and the service registry under `<home>/.waifu-usage/`. Use a new home to test first-run behavior. For an upgrade from v2.01, [back up the existing profile](15-delivery-upgrade.en.md) before running the new code with the same home.

Use `--host` or `HOST` to bind to a LAN address or hostname. With a wildcard bind, the CLI prints a loopback URL. LAN clients use the server machine's address and listening port. Direct LAN connections have no account authentication, so limit open bindings to trusted networks. Reverse proxies should validate the browser origin before forwarding Host and Origin for the backend address and port.

The package exposes `waifu-usage`, `codex-usage` and `cud`. Extracting the ZIP does not add commands to `PATH`.

## Code entry points

| Root directory | Contents |
| --- | --- |
| [src/](../src/) · [public/](../public/) | CLI, service and data processing; browser pages and shipped assets. |
| [native/](../native/) · [scripts/](../scripts/) | Windows helper source; build, packaging and verification scripts. |
| [test/](../test/) · [test-support/](../test-support/) | Tests, fixtures and independent reference implementations. |
| [docs/](README.en.md) · [.github/workflows/](../.github/workflows/) | Project documentation and CI or release workflows. |
| `authoring/` | Local artwork originals. Character PNGs go in `skins/light/` and `skins/dark/`. Badge originals and intake records go in `badges/`. |
| `output/` · `.tmp/` | Local build and verification output, and temporary working directories. Check `git worktree list` for worktrees registered under `.tmp/`. |

- [src/cli-core.js](../src/cli-core.js) starts and stops services. [src/server-core.js](../src/server-core.js) handles HTTP, refresh and history operations.
- [src/usage-sources.js](../src/usage-sources.js) and the `*-usage.js` adapters handle discovery, parsing, and event normalization. [src/usage-core.js](../src/usage-core.js) adds Waifu pricing to the shared usage reports.
- [src/usage-fact-store.js](../src/usage-fact-store.js): facts, migrations, sources, and indexes; [src/usage-reader.js](../src/usage-reader.js) queries published views.
- [src/usage-executor-client.js](../src/usage-executor-client.js): separate computation process; [src/waifu/](../src/waifu/) provides Waifu extensions.
- [src/history-archive.js](../src/history-archive.js) and [src/history-backup.js](../src/history-backup.js): history packages and backups; see [formats and operations](history-retention.en.md).
- [src/pricing.js](../src/pricing.js) and [public/pricing-models.js](../public/pricing-models.js): Waifu pricing and model mapping.
- [public/app.js](../public/app.js) loads the dashboard. [public/dashboard-runtime.js](../public/dashboard-runtime.js) handles interaction and refresh.
- See the [fixture notes](../test/fixtures/README.md) for test data sources and update procedures.

See [data sources](10-data-sources.en.md) for usage semantics and [skin maintenance](13-skins.en.md) for artwork and palettes. A new source must be connected to discovery, parsing, indexing, import labels, channel grouping, quota filtering, and both language dictionaries, with source and three-path consistency tests.

[src/profile.js](../src/profile.js) stages and checks upgrades. [The exchange test](../test/history-transfer.test.js) uses a fixed synthetic history package so that CI can check the format in an isolated checkout.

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

For browser tests, set `WAIFU_USAGE_PLAYWRIGHT_MODULE` to an installed Playwright `index.mjs`; `WAIFU_USAGE_EDGE_PATH` can specify Edge. Browser dependencies are for development only. Native behavior tests can use `Q6_TEST_HELPER` to select the helper; `WAIFU_USAGE_TEST_NATIVE_BUILD=1` enables build tests. See [CI](../.github/workflows/ci.yml) for commands and environment.

[Change classification](../scripts/ci-changes.mjs) checks new links and references to deleted files for documentation-only changes. For other pull requests, Integration runs affected tests and Core covers a fixed regression set. Changes without a known test mapping run the full suite.

Windows builds the native helper and one ZIP. Windows, Ubuntu and macOS check the same ZIP with the CLI, HTTP and both dashboard languages. POSIX tests cover history exchange, archive compaction, SQLite source stability and profile upgrades.

When the local authoring originals are available, run `node scripts/test.mjs "--test-name-pattern=^Author assets:" "test/skin-palette-review-*.test.js"` to check them.

With GitHub CLI authenticated, run `node scripts/ci-profile.mjs <run-id> [more-ids...]` to compare elapsed time, aggregate job seconds, queue waits and first failed steps on the first attempt. Use `--json` for step timelines. See the [CI guide](ci/README.md).

The [release candidate workflow](../.github/workflows/release.yml) matches the ZIP digest and three platform receipts. It retains the tested build for review without publishing a GitHub Release.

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

Use a new directory under `output/`. The default is `output/releases/`. The archive name follows `<releaseVersion>-waifu.zip`. A `-dev` suffix marks an unreleased build.

The ZIP contains the runtime, its assets, the Windows helper with build inputs and receipt, and required notices. Documentation, research, preview pages and authoring tools stay outside it. `release-manifest.json` and `acceptance-browser.json` sit beside the ZIP.

Use `skins:check` to verify release assets. To regenerate the asset manifest or verify the originals with `skins:check:sources`, provide the local PNGs described in [skin maintenance](13-skins.en.md). For installation and data migration, see [upgrading](15-delivery-upgrade.en.md).

## Historical records

- The [Node 26 audit and acceptance criteria](https://github.com/Sylva1027/waifu-usage/blob/98a56a6e0c93afe208f02177e0b98b205c903810/docs/node26-audit-remediation.md) include regression cases for source deduplication, pricing, and index migration.
- The Motion Glass [desktop acceptance report](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-implementation.md) and [material retirement inventory](https://github.com/Sylva1027/waifu-usage/blob/5736bc93a0e87ff210d2c39c39ea6d57f838a14b/docs/waifu-motion-glass-retirement.md) preserve the original measurements. Their `output/` paths refer to local artifacts from that run.
