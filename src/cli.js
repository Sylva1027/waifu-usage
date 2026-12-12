#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCliHelp, runCli } from "./cli-core.js";

export { readServices, writeServices } from "./cli-core.js";

const entryFile = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(entryFile) === realpathSync(process.argv[1])) {
  runCli({
    edition: "waifu",
    entryFile,
    help: createCliHelp("Waifu Usage", "waifu-usage", { restoreUsageSuffix: " [--with-achievements]" }),
    defaultMemoryMb: 1024,
    loadServer: () => import("./server.js"),
    loadStore: () => import("./usage-store.js"),
    loadReport: () => import("./usage-core.js"),
    async prepareReport(options) {
      const { loadPricingFile } = await import("./pricing-store.js");
      await loadPricingFile(options);
    },
    async loadHistory() {
      const { waifuHistory } = await import("./waifu/cli-features.js");
      return waifuHistory;
    },
  }).catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
