import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { hasFlag, readOption } from "../cli-arguments.js";
import { loadPricingFile } from "../pricing-store.js";
import { loadServiceTierEvidence } from "../service-tier-evidence.js";
import { verifyHistoryBackup } from "../history-backup.js";
import { loadHistoryArchiveImport } from "../history-archive.js";

async function achievementFileForUsage(databaseFile) {
  const { achievementDatabaseFile } = await import("../achievement-foundation.js");
  const file = achievementDatabaseFile(databaseFile);
  try {
    return (await stat(file)).isFile() ? file : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function withAchievementBackup(databaseFile, work) {
  const achievementDatabaseFile = await achievementFileForUsage(databaseFile);
  if (!achievementDatabaseFile) return work({});
  const { withAchievementBackupLock } = await import("../achievement-backup.js");
  return withAchievementBackupLock(achievementDatabaseFile, () => work({ achievementDatabaseFile }));
}

export const waifuHistory = {
  options: {},
  loadExecutor: () => import("../usage-executor-waifu.js"),
  prepareBackup: loadPricingFile,
  withBackup: withAchievementBackup,
  publicationOptions(homeDir, operation) {
    const id = `cli-${operation}`;
    const label = operation === "export" ? "CLI export" : "CLI archive commit";
    const serviceTierEvidence = homeDir
      ? loadServiceTierEvidence([{ id, label, path: path.resolve(homeDir), kind: "main" }])
      : null;
    return { serviceTierEvidence };
  },
  restoreArgs: (args) => args.filter((value) => value !== "--with-achievements"),
  async restoreHistory({ args, bundle, verified, target, restore }) {
    const fullProfile = hasFlag(args, "--with-achievements");
    const homeDir = readOption(args, "--home-dir", homedir());
    const { achievementDatabaseFile } = fullProfile
      ? await import("../achievement-foundation.js")
      : { achievementDatabaseFile: null };
    const extension = fullProfile
      ? { achievementDatabaseFile: achievementDatabaseFile(bundle ? path.join(target, "runtime.sqlite") : target) }
      : {};
    const verifyCompleted = async () => {
      if (bundle) {
        const loaded = await loadHistoryArchiveImport(target);
        if (JSON.stringify(loaded.manifest) !== JSON.stringify(verified.manifest))
          throw new Error("Restore target does not match the original bundle");
        if (fullProfile) {
          const { verifyAchievementBackup } = await import("../achievement-backup.js");
          await verifyAchievementBackup(path.dirname(extension.achievementDatabaseFile), {
            ...verified.manifest.achievements,
            filename: path.basename(extension.achievementDatabaseFile),
          });
        }
      } else {
        const completed = await verifyHistoryBackup(target);
        if (completed.manifest.database.sha256 !== verified.manifest.database.sha256)
          throw new Error("Restore target does not match the original backup");
      }
    };
    const { runAchievementRestore } = await import("../achievement-restore.js");
    const completed = await runAchievementRestore({
      archiveFile: path.join(homeDir, ".codex-usage", "achievements.sqlite"),
      packageDigest: createHash("sha256").update(JSON.stringify(verified.manifest)).digest("hex"),
      target,
      fullProfile,
      restore: () => restore(extension),
      verifyCompleted,
    });
    if (completed.replayed) console.log("Restore already completed; achievement record replayed.");
    return {
      result: completed.result,
      warning: completed.achievementError ? `Achievement record pending: ${completed.achievementError}` : null,
    };
  },
};
