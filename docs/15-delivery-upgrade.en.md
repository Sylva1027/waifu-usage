# Upgrading and rollback

[简体中文](15-delivery-upgrade.md) · English

The published ZIP still uses `~/.codex-usage/`. The current development branch uses `~/.waifu-usage/`. The directory change will apply to the next packaged release.

- [Waifu Usage v2.01](https://github.com/Sylva1027/waifu-usage/releases/download/waifu-v2.01/2.01-waifu.zip) · [Release notes](https://github.com/Sylva1027/waifu-usage/releases/tag/waifu-v2.01)

Waifu Usage requires Node.js `>=26.13.0 <27`. For a new installation, see [getting started](01-getting-started.en.md).

## Upgrade while preserving data

1. **Extract the new package to a new program directory.** Keep the old program for now; do not overwrite files in use.
2. **Stop the old version.** Press `Ctrl+C` for a foreground process or run `node src/cli.js stop` in the old installation folder. Reuse any explicit `--state-file`. The v2.01 stop command can stop all services registered in that file.
3. **Back up the profile.** After all writers have stopped, copy the complete data directory to a new location. Include the custom files and external packages listed below.
4. **Start from the new folder.** Reuse the original `--home-dir` and any explicit ports and paths. Use the foreground command below to see startup messages. The first run may take longer while the index is checked.
5. **Compare before continuing.** Check recent and older totals, sources, quota settings, prices, achievement dates and any archived months. Keep the old installation and the backup.

Run in the foreground to check the first startup.

```sh
node src/cli.js run
```

`~` is the current user's home. `--home-dir` affects default data and configuration locations; retain its previous value rather than pointing it at an empty directory for the upgrade. Do not delete the usage index or manually change the database version as a substitute for migration.

## What to preserve

Use the data directory for the version you are backing up. Stop the service first. Keep SQLite companions including any `-wal` and `-shm` files with their database.

Also back up custom usage databases, configuration files, and external history:

- **Main usage database:** it can contain indexed history already removed upstream; raw session logs alone are insufficient.
- **External cold packages and adjacent manifests:** retain the complete directories; the main SQLite file alone omits archived history.
- **Achievement profile:** `achievements.sqlite` by default; with a custom usage database, the program names the profile beside that database. It is not a rebuildable cache.
- **Compaction mapping and old and new packages:** after compaction, keep `compaction.json` and its referenced files until the rollback window ends.

History commands can create verifiable usage backups or complete bundles, but source configuration and other local files must still be preserved separately. See [backup and transfer](history-retention.en.md).

## First run after v2.01

Within the same home directory, the current source build stages a copy of the usage index, source list, quota settings, pricing files and achievements. It checks the database copies, external history and whether the originals changed during copying. After the checks pass, it publishes the staged directory. It leaves the originals in place. Allow room for a second copy.

The upgrade also copies restore records from `.achievement-restores/`. Retrying the same restore checks the existing target without writing it again. A backup of the old default index uses the old profile’s prices. A backup of the new index uses the new profile’s prices.

Registered archives keep their original paths. Leave the archive files and manifests in place even if they are inside the old directory. Keep project logs at `.codex-usage/usage.jsonl`. Old service registrations, locks and unrelated directories are excluded from the copy. Explicit database locations are preserved.

If the new index already exists, it takes precedence. The program does not merge two indexes. If a service is still running, storage is full, a file fails verification or the destination is incomplete, keep both directories. Resolve the reported problem and retry. For a partial destination, move it aside only after making a backup.

The development build records services under `<home>/.waifu-usage/services.json`. For a custom home or service file, pass the same `--home-dir` or `--state-file` when stopping.

## Restore and roll back the program

History restore writes to a new target file or directory and does not switch a running service. To restore backed-up achievements with Waifu, explicitly add `--with-achievements`; ordinary restore only restores usage.

To return to an older program, stop the new instance and preserve its complete data first. Restore the **old program and complete pre-upgrade data copy** to a separate location. Do not let the old program open the upgraded active database directly. The old copy lacks records added or revised since upgrading, so retain the complete upgraded state too.

Archive compaction rollback switches references back using the current main database and original `compaction.json`; it is distinct from program rollback. See [compaction and rollback](history-retention.en.md#archive-compaction-and-rollback).

## Build from source

The [development guide](03-development.en.md#packaging) covers dependencies, the matching Windows helper, and packaging.
