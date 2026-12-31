# Getting started

[简体中文](01-getting-started.md) · English

The Waifu Usage ZIP runs on Windows x64, Ubuntu 24.04 x64 and macOS 15 on Apple Silicon.

- **[Waifu Usage v2.01](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip)** · Usage, trends, cost estimates, light and dark themes, character skins, sharing, and achievements.

[Waifu v2.01 release](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2.01)

## Install and start

1. Install [Node.js 26](https://nodejs.org/dist/latest-v26.x/) (26.13.0 or a later 26.x release).
2. Extract the ZIP to a permanent folder. If upgrading, follow the [upgrade guide](15-delivery-upgrade.en.md) to back up your data first.
3. In the extracted folder, open a terminal and run the following command. The ZIP needs no build or dependency installation.

```sh
node src/cli.js dashboard
```

`dashboard` starts a background service and opens the URL in your browser. The published v2.01 ZIP tries 3765, then 3766–3770. The development build tries 3765, then the odd ports from 3767 to 3775. It remembers the last available port. An explicit `--port` or `PORT` takes precedence.

Run `node src/cli.js stop` to stop the background service. If you used `--state-file` to start it, pass the same path when stopping it.

To run in the foreground, use `node src/cli.js run` and open the URL it prints. Press `Ctrl+C` to stop.

## Windows desktop shortcut

Open PowerShell 7 (`pwsh`) in the installation folder.

```powershell
$entryFile = 'src/cli.js'
$shortcutName = 'Waifu Usage.lnk'
$appDir = (Resolve-Path -LiteralPath .).ProviderPath
$cliEntry = (Resolve-Path -LiteralPath (Join-Path $appDir $entryFile) -ErrorAction Stop).ProviderPath
$nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Path
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $desktop $shortcutName))
$shortcut.TargetPath = $nodePath
$shortcut.Arguments = '"{0}" dashboard' -f $cliEntry
$shortcut.WorkingDirectory = $appDir
$shortcut.Save()
```

Double-click the desktop shortcut to open the dashboard. If you move the installation folder, recreate the shortcut from its new location.

## Import sources

On first launch, select **Data Sources**. On an existing dashboard, choose **Edit** next to **Scanned Directories**. Select the sources you want and choose **Import**. If a source is missing, use **Add another location** to select the tool’s data directory. Choose a directory instead of an individual log or database file.

Import reads records, builds statistics, verifies them, and updates the dashboard. Closing the dialog does not cancel the import. Refresh the page to reconnect to its progress. Choose Today, Week, Month, or another range when it finishes. Waifu Usage interprets dates in the server machine's local timezone.

The dashboard counts confirmed sources only. Waifu checks for new records every 60 seconds by default. See [data sources](10-data-sources.en.md) for directories and the [dashboard guide](12-dashboard.en.md#auto-refresh-and-pause) for refresh controls.

## Where your data lives

The published v2.01 ZIP uses `~/.codex-usage/`. Current source builds use `~/.waifu-usage/`. Here `~` means the home directory of the account running the service.

Before starting a source build on the same account, stop v2.01 and [back up your data](15-delivery-upgrade.en.md). On first use, Waifu Usage copies its existing profile and leaves the original files in place.

For long-term storage or a new computer, see [backup and transfer](history-retention.en.md). Preserve the Waifu achievement profile as well; see [achievements](achievements.en.md).

## Run from source

For an isolated development profile, use the same home directory for startup and shutdown.

```sh
node src/cli.js dashboard --home-dir ./output/dev-home
node src/cli.js stop --home-dir ./output/dev-home
```

See the [development guide](03-development.en.md) for installation, tests and packaging.
