#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCliHelp, runCli } from "./cli-core.js";
import { liteStorageOptions } from "./lite-storage.js";

export { readServices, writeServices } from "./cli-core.js";

const entryFile = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(entryFile) === realpathSync(process.argv[1])) {
  runCli({
    edition: "lite",
    entryFile,
    help: createCliHelp("Agent Usage", "agent-usage", {
      aliases: ["waifu-usage", "waifu-agent-usage", "codex-usage", "cud"],
      errorCommand: "waifu-usage",
      defaultHistorySource: true,
    }),
    defaultMemoryMb: 512,
    validateArgs(args) {
      if (args.some((arg) => arg === "--with-achievements" || arg.startsWith("--with-achievements="))) {
        return "History backup restore failed: Full achievement restore requires the Waifu edition";
      }
    },
    loadServer: () => import("./server-lite.js"),
    loadStore: () => import("./usage-store-lite.js"),
    async loadReport() {
      const { buildUsageReport, toPublicUsageReport } = await import("./usage-sources.js");
      const { summarizeUsage } = await import("./usage-summary.js");
      return { buildUsageReport, toPublicUsageReport, summarizeUsage };
    },
    loadHistory: () => ({
      defaultDatabase: (options) => liteStorageOptions(options).databaseFile,
      async withActiveSource(source, file, exchange, work) {
        const { withLiteHistorySource } = await import("./lite-storage-migration.js");
        const { UsageStore } = await import("./usage-store-lite.js");
        return withLiteHistorySource(source, file, exchange, work, UsageStore);
      },
      options: { pricingCatalog: null, serviceTierSnapshot: null, serviceTierEvidenceFormat: "snapshot" },
      publicationOptions: () => ({ serviceTierEvidence: null }),
      loadExecutor: () => import("./usage-executor-lite.js"),
    }),
  }).catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
