import { createDashboardViewState } from "./dashboard-activity.js";

export function createDashboardState() {
  return {
    ...createDashboardViewState(),
    provisional: false,
    fingerprint: "",
    snapshotId: null,
    snapshotPending: false,
    autoRefreshTimer: null,
    usageLoadId: 0,
    autoRefreshEnabled: true,
    autoRefreshRunId: 0,
    autoRefreshCheckInFlight: false,
  };
}
