# Windows test batches share their file lists so a PR only adds missing coverage.
param([Parameter(Mandatory)][ValidateSet('Integration', 'Core', 'CoreBatch', 'CoreDialog', 'Selected', 'Native', 'Full', 'Full-1', 'Full-2', 'Browser', 'Browser-1', 'Browser-2', 'Interop')][string]$Suite)
$ErrorActionPreference = 'Stop'

$integration = @(
  'test/cli.test.js', 'test/cli-editions.test.js', 'test/achievement-integration-browser.test.js',
  'test/achievement-notification-api.test.js', 'test/achievement-notification-browser.test.js',
  'test/dashboard-navigation-browser.test.js', 'test/share-dialog.test.js',
  'test/lite-server.test.js', 'test/dashboard-cold-start-browser.test.js',
  'test/lite-isolation.test.js', 'test/lite-browser-contract.test.js',
  # Executor crash and recovery use short HTTP deadlines.
  'test/live-publication-progress.test.js'
)
$core = @(
  'test/ci-changes.test.js', 'test/source-wake.test.js',
  'test/dashboard-runtime.test.js', 'test/lite-cross-edition-store.test.js',
  'test/lite-dependencies.test.js', 'test/lite-data-compatibility.test.js', 'test/lite-benchmark.test.js',
  'test/lite-usage-store.test.js', 'test/lite-release.test.js', 'test/lite-release-inputs.test.js',
  'test/lite-retention.test.js', 'test/lite-storage.test.js', 'test/lite-rolling-summary.test.js',
  'test/three-path-parity.test.js', 'test/omp-usage.test.js', 'test/omp-source.test.js', 'test/omp-ledger.test.js',
  'test/omp-integration.test.js', 'test/jsonl-source-bounded.test.js', 'test/usage-record-connection.test.js',
  'test/history-archive-api.test.js',
  'test/waifu-motion-glass-browser.test.js', 'test/waifu-glass-windows-browser.test.js', 'test/package-release.test.js'
)
$q5 = 'test/q5-refresh-delivery.test.js'
$native = @(
  'test/usage-source-acquisition.test.js', 'test/usage-source-additions.test.js',
  'test/usage-source-coalescing.test.js', 'test/usage-source-directory.test.js', 'test/final-status-version.test.js',
  'test/usage-source-acquisition-server.test.js', 'test/history-archive-native-lock.test.js', 'test/windows-source-build.test.js'
)
$dialog = 'test/achievement-dialog-browser.test.js'
$browser = @(
  $dialog, 'test/skin-palette-preview.test.js',
  'test/skin-palette-quality.test.js', 'test/ui-geometry.test.js',
  # The real model list has a short deadline. Keep it out of the four-worker batch.
  'test/waifu-inspection-browser.test.js'
)
$timing = @('--test-reporter=./scripts/test-file-timing.mjs', '--test-reporter-destination=stdout', '--test-reporter-destination=stdout')
# Both shards use exactly the same glob and filters. Node partitions the
# sorted file list. Plain Full and Browser still run the entire batch locally.
if ($Suite -match '^(Full|Browser)-([12])$') {
  $Suite = $Matches[1]
  $timing += "--test-shard=$($Matches[2])/2"
}
$timeout = '--test-timeout=720000'
$searchDecoration = '^M5\.2\.C-D2b3：真实 Edge'
$authorOnly = @(
  'test/skin-palette-review-production-context.integration.test.js',
  'test/skin-palette-review-production-isolated.integration.test.js'
)
$skipAuthor = '--test-skip-pattern=^Author assets:'

function Invoke-Tests([string[]]$Files, [string[]]$Options) {
  if (!$Files.Count) { return }
  Write-Host "node scripts/test.mjs --test-reporter=spec $Options $Files"
  node scripts/test.mjs --test-reporter=spec @Options @Files
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

function Invoke-InteropTests {
  npm.cmd run test:lite:interop
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Invoke-Tests @('test/history-archive-compaction-*.test.js', 'test/sqlite-source-stability.test.js') @('--test-concurrency=1')
}

# Keep the local Core command equivalent to the two sequential CI steps.
$batches = if ($Suite -eq 'Core') { 'CoreBatch', 'CoreDialog' } else { $Suite }
switch ($batches) {
  'Interop' { Invoke-InteropTests }
  'Integration' {
    # The shared selected lane runs cli-editions and cross-edition-store in Interop.
    if ($env:CI_SHARED_SELECTED -eq 'true') { $integration = $integration -ne 'test/cli-editions.test.js' }
    Invoke-Tests $integration (@('--test-concurrency=1', $timeout) + $timing)
    # Integration has more headroom than Core on selected PRs.
    if ($env:CI_SHARED_SELECTED -eq 'true') { Invoke-InteropTests }
  }
  'Native' { Invoke-Tests $native @('--test-concurrency=1') }
  'CoreBatch' {
    if ($env:CI_SHARED_SELECTED -eq 'true') { $core = $core -ne 'test/lite-cross-edition-store.test.js' }
    Invoke-Tests $core (@('--test-concurrency=4') + $timing)
    Invoke-Tests $q5
    Invoke-Tests 'test/usage-source-prefix-publication.test.js' '--test-name-pattern=^ZCode 1000-event history'
  }
  # Software rendering in this file competes with short server deadlines in CoreBatch.
  'CoreDialog' { Invoke-Tests $dialog (@('--test-concurrency=1') + $timing) }
  'Browser' {
    $options = @('--test-concurrency=1', $timeout) + $timing
    if ($env:CI_PALETTE -in 'base', 'ui') {
      $skip = '^Palette tool:'
      if ($env:CI_PALETTE -eq 'base') { $skip += "|$searchDecoration" }
      $options += "--test-skip-pattern=$skip"
    }
    Invoke-Tests $browser $options
  }
  'Full' {
    $exclude = ($integration + $browser + $authorOnly).ForEach({ [IO.Path]::GetFileNameWithoutExtension($_).Replace('.test', '') })
    if ($env:CI_PALETTE -in 'base', 'ui') {
      $exclude += @('skin-palette-review-*', 'skin-palette-production-index', 'skin-palette-report', 'skin-palette-solver', 'skin-palette-keyboard-step')
    }
    $separate = $exclude -join '|'
    Invoke-Tests "test/{!($separate),*/**/*}.test.js" (@('--test-concurrency=4', $timeout, $skipAuthor) + $timing)
  }
  'Selected' {
    $plan = ConvertFrom-Json -AsHashtable -InputObject $env:CI_TEST_PLAN
    if ($plan.mode -cne 'selected' -or $plan.files -isnot [array] -or $plan.focus -isnot [bool]) { throw 'Invalid CI test plan' }
    $covered = $core + $dialog + $integration + $q5 + $authorOnly
    if ($env:CI_NATIVE -eq 'true') { $covered += $native }
    $files = foreach ($file in $plan.files) {
      if ($file -isnot [string] -or $file -cnotmatch '\Atest/(?:[\w-][\w. -]*/)*[\w-][\w. -]*\.test\.js\z' -or
          !(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Invalid selected test file: $file" }
      if ($file -cnotin $covered) { $file } else { Write-Host "Covered by a fixed Windows batch: $file" }
    }
    $files = @($files | Sort-Object -CaseSensitive -Unique)
    $serial = @($files | Where-Object { $_ -in $browser -or $_ -match '(?:browser|visual)\.test\.js$' })
    Invoke-Tests @($files | Where-Object { $_ -notin $serial }) (@('--test-concurrency=4', $timeout, $skipAuthor) + $timing)
    Invoke-Tests $serial (@('--test-concurrency=1', $timeout) + $timing)
    if ($env:CI_PALETTE -eq 'ui' -and 'test/skin-palette-quality.test.js' -notin $files) {
      Invoke-Tests 'test/skin-palette-quality.test.js' "--test-name-pattern=$searchDecoration"
    }

    $visual = 'test/runtime-status-visual.test.js'
    if ($plan.focus -and $visual -notin $files) {
      $report = Join-Path $env:RUNNER_TEMP "runtime-focus-$([guid]::NewGuid()).xml"
      Invoke-Tests $visual @('--test-skip-pattern=^(?!1920 zh-CN light classic$)[0-9]+ ',
        '--test-reporter=junit', '--test-reporter-destination=stdout', "--test-reporter-destination=$report")
      [xml]$result = Get-Content -Raw -LiteralPath $report
      $hits = $result.SelectNodes('//testcase[@name="1920 zh-CN light classic" and not(skipped) and not(failure) and not(error)]')
      if ($hits.Count -ne 1) { throw 'Expected one passing 1920 zh-CN light classic keyboard scenario' }
    }
  }
}
