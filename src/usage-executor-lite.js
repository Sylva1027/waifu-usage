import { createUsageExecutorClient } from "./usage-executor-client.js";
import { liteStorageOptions } from "./lite-storage.js";

// The parent and the re-forked child use the same Lite policy. A per-request
// timeout override does not shorten the worker's history verification lease.
const LITE_LIFECYCLE = Object.freeze({
  requestTimeoutMs: 900_000,
  idleTimeoutMs: 200,
  closeTimeoutMs: 5_000,
});

const RETAINED_FIELDS = [
  "status",
  "metadata",
  "homes",
  "warnings",
  "quotaSourceEvidenceSnapshot",
  "checkedAt",
  "lastCheckpoint",
];

/** @param {any} [options] @param {Omit<NonNullable<Parameters<typeof createUsageExecutorClient>[1]>, "workerFile" | "lifecycle">} [configuration] */
export function createUsageExecutor(options = {}, configuration = {}) {
  const client = createUsageExecutorClient(liteStorageOptions(options), {
    ...configuration,
    lifecycle: LITE_LIFECYCLE,
    // Keep Lite's limits last even if the parent was launched with larger heap flags.
    workerExecArgv: configuration.workerExecArgv ?? [
      ...process.execArgv,
      "--max-old-space-size=224",
      "--max-semi-space-size=4",
    ],
    workerFile: new URL("./usage-executor-lite.js", import.meta.url),
  });
  // The cache may come from another edition. Select the public record before
  // cloning it so foreign resolver objects never reach the child or the cache.
  const restore = client.restoreState;
  client.restoreState = (snapshot = {}) => {
    const record = snapshot?.state && typeof snapshot.state === "object" ? snapshot.state : snapshot;
    if (!record || typeof record !== "object") return;
    const retained = {};
    for (const key of RETAINED_FIELDS) if (Object.hasOwn(record, key)) retained[key] = record[key];
    restore(retained);
  };
  return client;
}

function createLiteExecutorRuntime() {
  return {
    backup: (_message, create) => create({ pricingCatalog: null, serviceTierSnapshot: null }),
  };
}

if (process.env.CODEX_USAGE_EXECUTOR_CHILD === "1") {
  const [{ UsageStore }, { runUsageExecutorProcess }] = await Promise.all([
    import("./usage-store-lite.js"),
    import("./usage-executor-worker.js"),
  ]);
  void runUsageExecutorProcess({
    lifecycle: LITE_LIFECYCLE,
    createStore: (options) => new UsageStore(options),
    createRuntime: createLiteExecutorRuntime,
  });
}
