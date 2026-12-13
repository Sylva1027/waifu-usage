# Upgrading and rollback

[简体中文](15-delivery-upgrade.md) · English

Download the current ZIP for your edition.

- [Waifu Usage v1.5](https://github.com/Sylva1027/waifu-usage/releases/download/v1.5/1.5-waifu.zip) · [Release notes](https://github.com/Sylva1027/waifu-usage/releases/tag/v1.5)
- [Agent Usage v1.0a](https://github.com/Sylva1027/waifu-usage/releases/download/v1.0a/1.0a-lite.zip) · [Release notes](https://github.com/Sylva1027/waifu-usage/releases/tag/v1.0a)

Waifu v1.5 requires Node.js `>=26.13.0 <27`. See [getting started](01-getting-started.en.md) for installation.

## Upgrade while preserving data

1. **Extract the new package to a new program directory.** Keep the old program for now; do not overwrite files in use.
2. **Stop the old instance.** For a foreground process, press `Ctrl+C` in its terminal. For a background instance, run `node src/cli.js stop` from the old directory; if it was started with `--state-file`, use the same argument when stopping. This command stops all instances in that registration file, so ensure they can all be stopped first.
3. **Back up after it stops.** Copy the entire `~/.codex-usage/` directory to a new backup location. Also preserve custom locations and external history as described below.
4. **Start from the new directory using the original options.** Both packages use `node src/cli.js run`; retain any custom home, port, or service registration file arguments. The existing index migrates automatically; initial preparation may take longer.
5. **Check before continuing.** Review sources and new records. Compare the same 92 days in Lite. In Waifu also check older months, pricing, and achievements. Keep the old program and the complete pre-upgrade backup until the new installation is stable.

Default startup:

```sh
node src/cli.js run --host 127.0.0.1 --port 3765
```

`~` is the current user's home. `--home-dir` affects default data and configuration locations; retain its previous value rather than pointing it at an empty directory for the upgrade. Do not delete the usage index or manually change the database version as a substitute for migration.

## What to preserve

The default `~/.codex-usage/` contains the usage index, source configuration, service registration, and Waifu pricing and achievement profiles. Stop the service before copying the entire directory, including any remaining SQLite `-wal` and `-shm` files.

Also back up custom usage databases, configuration files, and external history:

- **Main usage database:** it can contain indexed history already removed upstream; raw session logs alone are insufficient.
- **External cold packages and adjacent manifests:** retain the complete directories; the main SQLite file alone omits archived history.
- **Achievement profile:** `achievements.sqlite` by default; with a custom usage database, the program names the profile beside that database. It is not a rebuildable cache.
- **Compaction mapping and old and new packages:** after compaction, keep `compaction.json` and its referenced files until the rollback window ends.

History commands can create verifiable usage backups or complete bundles, but source configuration and other local files must still be preserved separately. See [backup and transfer](history-retention.en.md).

## Switch between Waifu and Lite

Stop the current instance, then start the other edition with the same `--home-dir`. When the current Lite source first sets up separate storage, it brings over the last **92 days** from `~/.codex-usage/usage-index.sqlite`, including indexed records whose original files have disappeared. Lite uses `~/.codex-usage/agent/active.sqlite` and keeps its own source list and quota settings in `agent/`. The old index and cold packages stay intact for Waifu.

The initial migration needs temporary disk space. Lite prepares and checks a copy before activating the new database. If a cold package is missing or fails verification, keep the original index and adjacent manifests. Restore the required files and retry. Include `agent/` in future backups of `~/.codex-usage/`.

Each edition now syncs independently. When you return to Waifu it can recover usage from available source logs. To keep records that exist only in Lite, [export a bundle](history-retention.en.md#export-and-import-a-complete-bundle) before they expire. Imported bundles open separately and do not automatically merge into Waifu's main database. Expired records cannot be recovered without source logs or a backup.

Lite preserves Waifu's price files, browser skin preferences, and achievement profiles. Achievement evaluation pauses while you use Lite. On return to Waifu, the original profile identity, activation time, earned dates and read state carry forward. Usage Waifu can verify counts toward achievements. Share and character achievements use actions recorded in the profile.

Both dashboards use the server machine's local timezone; the old UTC selection no longer affects dates. Lite uses a fixed dark theme. Waifu resumes its light/dark and character preferences. Raw timestamps and an achievement profile's fixed calendar retain their original values.

New Lite history packages use v3 without pricing; both editions continue to read v1, v2, and v3. Full achievement restoration is explicitly available in Waifu; see [history formats](history-retention.en.md#history-format-compatibility) and [achievement backups](achievements.en.md).

## Restore and roll back the program

History restore writes to a new target file or directory and does not switch a running service. To restore backed-up achievements with Waifu, explicitly add `--with-achievements`; ordinary restore only restores usage.

To return to an older program, stop the new instance and preserve its complete data first. Restore the **old program and complete pre-upgrade data copy** to a separate location. Do not let the old program open the upgraded active database directly. The old copy lacks records added or revised since upgrading, so retain the complete upgraded state too.

Archive compaction rollback switches references back using the current main database and original `compaction.json`; it is distinct from program rollback. See [compaction and rollback](history-retention.en.md#archive-compaction-and-rollback).

## Build from source

See [development](03-development.en.md#packaging) for dependencies, the Windows helper, and both packages. Release packages include the matching helper and build receipt; source developers can [build and check it](03-development.en.md#windows-helper).
