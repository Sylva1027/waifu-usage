import { createUsageFactStoreClass } from "./usage-fact-store.js";
import { UsageProjectionOwner } from "./usage-projection-owner.js";
import { liteStorageOptions } from "./lite-storage.js";
import { assertActiveDatabase, initializeLiteDatabase } from "./lite-storage-migration.js";

export { STORE_SCHEMA_VERSION } from "./usage-fact-store.js";
const FactStore = createUsageFactStoreClass(UsageProjectionOwner);

export class UsageStore extends FactStore {
  constructor(options = {}) {
    const resolved = liteStorageOptions(options);
    super(resolved);
    this.storageProfile = resolved;
    this.rollingRetention = resolved.liteActive;
    // Pass the snapshot's window with the private file on every worker start.
    // Closing an idle worker never advances the frozen reader's clock.
    if (!this.rollingRetention && resolved.frozenRetention) this.retention = resolved.frozenRetention;
  }

  assertDatabaseRole() {
    if (this.rollingRetention && this.databaseFile !== ":memory:")
      assertActiveDatabase(this.database, this.databaseFile);
  }

  assertArchiveMaintenance() {
    if (this.rollingRetention)
      throw Object.assign(new Error("Archive maintenance is unavailable for a rolling Agent Usage index"), {
        code: "LITE_ARCHIVE_UNAVAILABLE",
      });
  }

  async registerHistoryArchiveCandidate(candidateFile, manifestFile = undefined) {
    this.assertArchiveMaintenance();
    return super.registerHistoryArchiveCandidate(candidateFile, manifestFile);
  }

  async commitHistoryArchiveEvents(plan) {
    this.assertArchiveMaintenance();
    return super.commitHistoryArchiveEvents(plan);
  }

  async ensureHistoryProjectionTracking() {
    this.assertArchiveMaintenance();
    return super.ensureHistoryProjectionTracking();
  }

  async open() {
    if (this.database) return;
    if (!this.rollingRetention || this.databaseFile === ":memory:") return super.open();
    this.opening ??= initializeLiteDatabase(this.storageProfile, FactStore)
      .then(() => super.open())
      .finally(() => {
        this.opening = null;
      });
    return this.opening;
  }
}
