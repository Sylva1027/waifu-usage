import { stat } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { formatNumber, hasFlag, readOption, reportOptions, withoutOption } from "./cli-arguments.js";
import {
  planHistoryArchive,
  prepareHistoryArchiveCommit,
  publishHistoryArchiveBundle,
  publishHistoryArchiveImport,
  restoreHistoryArchiveBundle,
  verifyPublishedHistoryArchiveBundle,
} from "./history-archive.js";
import { createHistoryBackup, restoreHistoryBackup, verifyHistoryBackup } from "./history-backup.js";
import { AGENT_DATABASE_ID } from "./usage-sql.js";

function checkMaintenanceSource(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare("PRAGMA application_id").get().application_id === AGENT_DATABASE_ID)
      throw Object.assign(new Error("Archive maintenance is unavailable for a rolling Agent Usage index"), {
        code: "LITE_ARCHIVE_UNAVAILABLE",
      });
  } finally {
    db.close();
  }
}

export async function runHistoryCommand(args, { help, loadStore, policy }) {
  const {
    options: historyOptions,
    loadExecutor,
    prepareBackup,
    publicationOptions,
    withBackup = (_file, work) => work({}),
  } = policy;
  function publicationArgs(args) {
    const fields = withoutOption(args, "--home-dir");
    if (fields.length === 2 && policy.defaultDatabase) fields.splice(1, 0, policy.defaultDatabase(reportOptions(args)));
    return fields;
  }

  async function withSource(file, exchange, work) {
    const source = new DatabaseSync(file, { readOnly: true });
    try {
      if (policy.withActiveSource && source.prepare("PRAGMA application_id").get().application_id === AGENT_DATABASE_ID)
        return await policy.withActiveSource(source, file, exchange, work);
      return await work(source);
    } finally {
      source.close();
    }
  }
  async function verifyHistoryCommand(args) {
    const [subcommand, databaseFile, ...extra] = args;
    if (subcommand !== "verify" || !databaseFile || extra.length > 0) {
      console.error(help.historyUsage("verify"));
      process.exitCode = 1;
      return;
    }

    try {
      if (policy.defaultDatabase && (await stat(databaseFile)).isDirectory()) {
        await verifyPublishedHistoryArchiveBundle(databaseFile);
        console.log("History bundle verified.");
        return;
      }
      const verified = await verifyHistoryBackup(databaseFile);
      console.log("History backup verified.");
      console.log(`Schema: ${verified.manifest.schemaVersion}`);
      console.log("Tables:");
      for (const [table, evidence] of Object.entries(verified.manifest.tables).sort(([left], [right]) =>
        left.localeCompare(right),
      )) {
        console.log(`- ${table}: ${formatNumber(evidence.rows)}`);
      }
      const captured = verified.manifest.serviceTierEvidence;
      console.log(
        captured === null
          ? "Service-tier evidence: not captured"
          : `Service-tier evidence: captured (${formatNumber(captured.snapshot.threads.length)} threads)`,
      );
    } catch (error) {
      console.error(
        `History backup verification failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    }
  }

  async function backupHistoryCommand(args) {
    const [subcommand, sourceFile, destinationFile, ...extra] = publicationArgs(args);
    if (subcommand !== "backup" || !sourceFile || !destinationFile || extra.length > 0) {
      console.error(help.historyUsage("backup"));
      process.exitCode = 1;
      return;
    }

    try {
      await prepareBackup?.(reportOptions(args));
      await withSource(sourceFile, false, (source) =>
        withBackup(sourceFile, (extension) =>
          createHistoryBackup(source, destinationFile, { ...historyOptions, ...extension }),
        ),
      );
      console.log("History backup created.");
      console.log(`Database: ${path.resolve(destinationFile)}`);
      console.log("Service-tier evidence: not captured");
      console.log("Source database was not modified.");
    } catch (error) {
      console.error(
        `History backup creation failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    }
  }

  async function restoreHistoryCommand(args) {
    const filtered = withoutOption(args, "--home-dir");
    const [subcommand, packageFile, destinationFile, ...extra] = policy.restoreArgs?.(filtered) ?? filtered;
    if (subcommand !== "restore" || !packageFile || !destinationFile || extra.length > 0) {
      console.error(help.historyUsage("restore"));
      process.exitCode = 1;
      return;
    }

    try {
      const bundle = (await stat(packageFile)).isDirectory();
      const verified = bundle
        ? await verifyPublishedHistoryArchiveBundle(packageFile)
        : await verifyHistoryBackup(packageFile);
      const target = path.resolve(destinationFile);
      const restore = (extension = {}) =>
        bundle
          ? restoreHistoryArchiveBundle(packageFile, target, { ...historyOptions, ...extension })
          : restoreHistoryBackup(packageFile, target, undefined, { ...historyOptions, ...extension });
      const completed = policy.restoreHistory
        ? await policy.restoreHistory({ args, bundle, verified, target, restore })
        : { result: await restore() };
      const restored = completed.result;
      console.log("History backup restored.");
      console.log(`Database: ${restored?.restoredTo || restored?.runtimeFile || target}`);
      if (restored?.manifestFile) console.log(`Manifest: ${restored.manifestFile}`);
      if (completed.warning) console.error(completed.warning);
      console.log("Online service was not switched.");
    } catch (error) {
      console.error(
        `History backup restore failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    }
  }

  async function exportHistoryCommand(args) {
    const [subcommand, sourceFile, destinationDirectory, ...extra] = publicationArgs(args);
    if (subcommand !== "export" || !sourceFile || !destinationDirectory || extra.length > 0) {
      console.error(help.historyUsage("export"));
      process.exitCode = 1;
      return;
    }

    try {
      const options = reportOptions(args);
      await prepareBackup?.(options);
      const publication = publicationOptions(options.homeDir, "export");
      const published = await withSource(sourceFile, true, (source) =>
        withBackup(sourceFile, (extension) =>
          publishHistoryArchiveBundle(source, destinationDirectory, {
            ...historyOptions,
            ...publication,
            ...extension,
          }),
        ),
      );
      console.log("History bundle exported.");
      console.log(`Directory: ${published.directory}`);
      console.log(`Manifest: ${published.manifestFile}`);
      console.log(`Completion marker: ${published.markerFile}`);
      console.log("Source database was not modified.");
    } catch (error) {
      console.error(
        `History bundle export failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    }
  }

  async function importHistoryCommand(args) {
    const [subcommand, sourceDirectory, destinationDirectory, ...extra] = args;
    if (subcommand !== "import" || !sourceDirectory || !destinationDirectory || extra.length > 0) {
      console.error(help.historyUsage("import"));
      process.exitCode = 1;
      return;
    }

    try {
      const imported = await publishHistoryArchiveImport(sourceDirectory, destinationDirectory, historyOptions);
      console.log("History bundle imported.");
      console.log(`Runtime: ${imported.runtimeFile}`);
      console.log(`Bundle: ${imported.bundleDirectory}`);
      console.log(`Import marker: ${imported.markerFile}`);
      console.log("Online service was not switched.");
    } catch (error) {
      console.error(
        `History bundle import failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    }
  }

  async function compactHistoryCommand(args) {
    const [, sourceFile, directory, ...extra] = args;
    if (!sourceFile || !directory || extra.some((arg) => arg !== "--rollback") || extra.length > 1) {
      console.error(help.historyUsage("compact"));
      process.exitCode = 1;
      return;
    }
    const { UsageStore } = await loadStore();
    const store = new UsageStore({ databaseFile: path.resolve(sourceFile) });
    try {
      if (!(await stat(sourceFile)).isFile()) throw new Error("Archive maintenance requires an existing database file");
      checkMaintenanceSource(sourceFile);
      const { compactRegisteredHistory } = await import("./history-archive-compaction.js");
      const result = await compactRegisteredHistory(store, directory, {
        ...historyOptions,
        rollback: extra.includes("--rollback"),
      });
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(`History archive maintenance failed: ${error?.code ? `${error.code}: ` : ""}${error.message}`);
      process.exitCode = 1;
    } finally {
      store.close();
    }
  }

  async function archiveHistoryCommand(args) {
    const [subcommand, sourceFile, ...archiveArgs] = args;
    if (subcommand !== "archive" || !sourceFile) {
      console.error(help.errorText);
      process.exitCode = 1;
      return;
    }

    let source;
    let executor;
    try {
      const dryRun = archiveArgs.length === 1 && archiveArgs[0] === "--dry-run";
      if (!dryRun) {
        if (!hasFlag(archiveArgs, "--commit") && !hasFlag(archiveArgs, "--backup")) {
          console.error(help.historyUsage("dryRun"));
          process.exitCode = 1;
          return;
        }
        const candidateFile = readOption(archiveArgs, "--commit");
        const backupDirectory = readOption(archiveArgs, "--backup");
        const remaining = withoutOption(
          withoutOption(withoutOption(archiveArgs, "--commit"), "--backup"),
          "--home-dir",
        );
        if (!candidateFile || !backupDirectory || remaining.length > 0) {
          console.error(help.historyUsage("commit"));
          process.exitCode = 1;
          return;
        }

        const options = reportOptions(args);
        const { createUsageExecutor } = await loadExecutor();
        await prepareBackup?.(options);
        const publication = publicationOptions(options.homeDir, "archive-commit");
        checkMaintenanceSource(sourceFile);
        source = new DatabaseSync(sourceFile, { readOnly: true });
        const plan = await prepareHistoryArchiveCommit(source, candidateFile);
        const published = await publishHistoryArchiveBundle(source, backupDirectory, {
          ...historyOptions,
          ...publication,
        });
        await verifyPublishedHistoryArchiveBundle(published.directory);
        source.close();
        source = null;

        executor = createUsageExecutor({ ...options, databaseFile: path.resolve(sourceFile) });
        await executor.open();
        const committed = await executor.commitHistoryArchiveEvents(plan);
        console.log("History archive committed.");
        console.log(`Backup: ${published.directory}`);
        console.log(`Manifest: ${published.manifestFile}`);
        console.log(`Completion marker: ${published.markerFile}`);
        console.log(`Segment: ${committed.segmentId}`);
        console.log(`Deleted events: ${formatNumber(committed.deletedEventCount)}`);
        console.log(`Replay: ${committed.replay ? "yes" : "no"}`);
        console.log("Online service was not switched.");
        return;
      }

      checkMaintenanceSource(sourceFile);
      source = new DatabaseSync(sourceFile, { readOnly: true });
      const plan = planHistoryArchive(source, { asOf: Date.now() });
      console.log("History archive dry-run.");
      console.log(`Eligible: ${plan.eligible ? "yes" : "no"}`);
      console.log(`Reason: ${plan.reason}`);
      console.log(`Events: ${formatNumber(plan.eventCount)}`);
      console.log(`Cold events: ${formatNumber(plan.coldEventCount)}`);
      console.log(`Cutoff local: ${new Date(plan.cutoffMs).toLocaleString()}`);
      console.log(`Cutoff epoch ms: ${plan.cutoffMs}`);
    } catch (error) {
      console.error(
        `History archive ${archiveArgs[0] === "--dry-run" ? "dry-run" : "commit"} failed: ${error?.code ? `${error.code}: ` : ""}${error?.message ?? String(error)}`,
      );
      process.exitCode = 1;
    } finally {
      source?.close();
      await executor?.close();
    }
  }

  if (args[0] === "backup") {
    await backupHistoryCommand(args);
  } else if (args[0] === "restore") {
    await restoreHistoryCommand(args);
  } else if (args[0] === "export") {
    await exportHistoryCommand(args);
  } else if (args[0] === "import") {
    await importHistoryCommand(args);
  } else if (args[0] === "archive") {
    await archiveHistoryCommand(args);
  } else if (args[0] === "compact") {
    await compactHistoryCommand(args);
  } else {
    await verifyHistoryCommand(args);
  }
}
