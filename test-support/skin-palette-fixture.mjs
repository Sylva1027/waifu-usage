import { discoverUsageSources, sourceId } from "../src/usage-sources.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sha256Canonical } from "../scripts/skin-palette/contracts.mjs";
import {
  CHANNEL_PALETTE_CLI,
  EVENT_SPECS,
  FIXTURE_LOG_SCHEMA,
  FIXTURE_RANGE,
  FIXTURE_TOTAL_TOKENS,
  MODEL_GLM,
  PROVIDER_PROFILES,
  buildEventRow,
  buildUsage,
  prepareReleaseFixture,
  releaseServerOptions,
} from "./release-fixture.mjs";

export { FIXTURE_EVENT_COUNT, FIXTURE_MISSING_PRICE_MODEL } from "./release-fixture.mjs";
export { FIXTURE_LOG_SCHEMA, FIXTURE_RANGE, FIXTURE_TOTAL_TOKENS };

export const FIXTURE_DIRECTORY_PREFIX = "skin-palette-fixture-";
export const FIXTURE_VERSION = 3;
export const FIXTURE_LONG_NAME_MIN_LENGTH = 20;
export const FIXTURE_LONG_NAME_EVENT_MIN_COUNT = 8;

const TIMELINE_WARNING_EVENT_SPEC = Object.freeze({
  at: "1860-01-01T00:00:00.000Z",
  source: "palette-cli",
  channel: CHANNEL_PALETTE_CLI,
  model: MODEL_GLM,
  cwdInProject: "src/importer",
  sessionId: "sess-d8s1-timeline-range-186001",
  requestId: "req-d8s1-timeline-range-186001",
  tokens: [1, 0, 0],
});
const TIMELINE_WARNING_EVENT_SPECS = Object.freeze([...EVENT_SPECS, TIMELINE_WARNING_EVENT_SPEC]);
const TIMELINE_WARNING_FIXTURE_RANGE = Object.freeze({ start: "1860-01-01", end: FIXTURE_RANGE.end });
const LOGICAL_IMPORT_PATHS = Object.freeze(["$PROJECT_ROOT", "$UNAVAILABLE_PROJECT_ROOT"]);

// 摘要覆盖固定事件、空 main 来源布局与已保存导入项，不包含随机临时路径。
function logicalContentDescriptor() {
  return {
    fixtureVersion: FIXTURE_VERSION,
    logSchema: FIXTURE_LOG_SCHEMA,
    range: FIXTURE_RANGE,
    imports: LOGICAL_IMPORT_PATHS.map((logicalPath) => ({ path: logicalPath })),
    sourceHomes: [
      {
        kind: "main",
        homePath: "$HOME/.codex",
        sessionsPath: "$HOME/.codex/sessions",
        sessionFiles: [],
        quotaSnapshots: [],
      },
    ],
    events: EVENT_SPECS.map((spec) => ({
      timestamp: spec.at,
      source: spec.source,
      channel: spec.channel,
      model: spec.model,
      providerProfile: PROVIDER_PROFILES[spec.model],
      cwdInProject: spec.cwdInProject,
      sessionId: spec.sessionId,
      requestId: spec.requestId ?? null,
      serviceTier: spec.serviceTier ?? null,
      usage: buildUsage(spec.tokens),
    })),
  };
}

export function getPaletteFixtureHash() {
  return sha256Canonical(logicalContentDescriptor());
}

export function getTimelineWarningFixtureHashDescriptor() {
  return {
    schema: "codex-usage.skin-palette.timeline-warning-fixture.v1",
    variant: { name: "timeline-range-warning", version: 1 },
    baseFixtureHash: getPaletteFixtureHash(),
    fixtureVersion: FIXTURE_VERSION,
    logSchema: FIXTURE_LOG_SCHEMA,
    range: TIMELINE_WARNING_FIXTURE_RANGE,
    imports: LOGICAL_IMPORT_PATHS.map((logicalPath) => ({ path: logicalPath })),
    usageLog: TIMELINE_WARNING_EVENT_SPECS.map((spec) => buildEventRow(spec, "$PROJECT_ROOT")),
  };
}

export function getTimelineWarningFixtureHash() {
  return sha256Canonical(getTimelineWarningFixtureHashDescriptor());
}

async function removeFixtureRoot(rootDir) {
  const resolved = path.resolve(rootDir);
  const tempRoot = path.resolve(tmpdir());
  if (resolved === tempRoot || !resolved.startsWith(`${tempRoot}${path.sep}`)) {
    throw new Error(`拒绝清理：fixture 目录不在系统临时目录内（${resolved}）`);
  }
  if (!path.basename(resolved).startsWith(FIXTURE_DIRECTORY_PREFIX)) {
    throw new Error(`拒绝清理：缺少 ${FIXTURE_DIRECTORY_PREFIX} 前缀（${path.basename(resolved)}）`);
  }
  await rm(resolved, { force: true, maxRetries: 3, recursive: true, retryDelay: 100 });
}

/**
 * 创建隔离合成 fixture。返回 `{ homeDir, importStoreFile, databaseFile,
 * pickedPath, fixtureHash, close }`；所有写入都落在同一个临时目录内。
 * 消费方用 `createPaletteServerOptions(fixture)` 接线 `createUsageServer`，
 * 并在调用 `fixture.close()` 之前先自行关闭所建 server。
 */
async function createFixture(eventSpecs, fixtureHash) {
  const rootDir = await mkdtemp(path.join(tmpdir(), FIXTURE_DIRECTORY_PREFIX));
  let fixture;
  try {
    fixture = await prepareReleaseFixture(rootDir, { discoverUsageSources, sourceId }, eventSpecs);
  } catch (error) {
    try {
      await removeFixtureRoot(rootDir);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Fixture creation and temporary-directory cleanup both failed.");
    }
    throw error;
  }

  let closed = false;
  return {
    ...fixture,
    fixtureHash,
    async close() {
      if (closed) return;
      // 删除成功后才置位：失败时保持未关闭状态，下次调用可重试。
      await removeFixtureRoot(rootDir);
      closed = true;
    },
  };
}

export async function createPaletteFixture() {
  return createFixture(EVENT_SPECS, getPaletteFixtureHash());
}

export async function createTimelineWarningFixture() {
  return createFixture(TIMELINE_WARNING_EVENT_SPECS, getTimelineWarningFixtureHash());
}

// Glass tests sample one immutable dashboard with auto-refresh paused.
export async function prepareFrozenPaletteDashboard(server) {
  const url = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${url}/api/usage?preset=all&view=dashboard&freeze=1`);
  if (!response.ok) throw new Error(`Palette fixture usage request failed: HTTP ${response.status}`);
  const { summary, snapshotId } = await response.json();
  if (summary.totals.total !== FIXTURE_TOTAL_TOKENS || !snapshotId) {
    throw new Error("Palette fixture snapshot is incomplete");
  }
  return { url, snapshotId };
}

export async function reuseFrozenPaletteSnapshot(page, snapshotId) {
  await page.route("**/api/usage?*", (route) => {
    const request = new URL(route.request().url());
    if (request.searchParams.get("freeze") !== "1") return route.continue();
    request.searchParams.delete("freeze");
    request.searchParams.set("snapshot", snapshotId);
    return route.continue({ url: request.href });
  });
}

export async function fillPaletteDashboard(page) {
  const usageReady = () => page.evaluate(async () => (await import("/app.js")).activeUsageLoadDone);
  await usageReady();
  await page.locator('#presetButtons button[data-preset="all"]').click();
  await usageReady();
  await page.locator('#presetButtons [data-preset="all"][aria-pressed="true"]').waitFor();
  await page.waitForSelector("#detailList .bar-row");
}

// 推荐的 createUsageServer 接线：env 清空、关闭自动计价发现（无外网），
// 目录选择走固定 pickedPath（浏览器流程不弹系统对话框）。
export function createPaletteServerOptions(fixture) {
  return {
    ...releaseServerOptions(fixture),
    pricingRefreshSchedulerEnabled: false,
    pricingFetcher: async () => new Response("Offline palette fixture", { status: 503 }),
  };
}
