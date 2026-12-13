import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// Stable multi-source, multi-model input shared by release acceptance and the visual regression suite.
export const FIXTURE_LOG_SCHEMA = "codex-usage.project-log.v1";
export const FIXTURE_RANGE = Object.freeze({ start: "2026-09-26", end: "2026-10-03" });
export const FIXTURE_EVENT_COUNT = 12;
export const FIXTURE_TOTAL_TOKENS = 242800;

export const CHANNEL_PALETTE_CLI = "Palette CLI";
const CHANNEL_AURORA_CONSOLE = "Aurora Design System Console";
export const MODEL_GLM = "glm-5.3";
const MODEL_GPT = "gpt-5.6-sol";
const MODEL_CLAUDE = "claude-sonnet-4-6";
// 刻意不在任何本地默认价目表内：触发"缺价说明"场景（未知模型走最低价率兜底，
// priceMode = minimum-fallback-scenario），同时是一条可显示长名称。
export const FIXTURE_MISSING_PRICE_MODEL = "palette-fixture-missing-price-longcontext-model-x9";
const MODEL_MISSING_PRICE = FIXTURE_MISSING_PRICE_MODEL;

export const PROVIDER_PROFILES = Object.freeze({
  [MODEL_GPT]: Object.freeze({
    provider: "openai-codex",
    auth: "codex-oauth",
    api_surface: "chatgpt-codex-responses",
  }),
  [MODEL_CLAUDE]: Object.freeze({
    provider: "anthropic-compatible",
    auth: "api-key",
    api_surface: "anthropic-messages",
  }),
  [MODEL_GLM]: Object.freeze({
    provider: "openai",
    auth: "api-key",
    api_surface: "openai-chat-completions",
  }),
  [MODEL_MISSING_PRICE]: Object.freeze({
    provider: "openai",
    auth: "api-key",
    api_surface: "openai-chat-completions",
  }),
});

// 固定静态数据（版本化）：时间戳/模型/渠道/用量全部写死，不依赖当前日期。
// tokens = [input, cached, output, reasoning]；total = input + output（cached ⊆ input）。
export const EVENT_SPECS = Object.freeze([
  {
    at: "2026-09-26T01:10:00.000Z",
    source: "palette-cli",
    channel: CHANNEL_PALETTE_CLI,
    model: MODEL_GLM,
    cwdInProject: "src/importer",
    sessionId: "sess-glm-nightly",
    requestId: "req-2026-09-26-001",
    tokens: [12000, 4000, 2500, 600],
  },
  {
    at: "2026-09-26T09:40:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_GPT,
    cwdInProject: "apps/console",
    sessionId: "sess-aurora-batch-nightly-rerank-eval-2026-09-26-a",
    tokens: [9000, 1500, 1800, 300],
  },
  {
    at: "2026-09-27T02:25:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_CLAUDE,
    cwdInProject: "packages/design-tokens",
    sessionId: "sess-aurora-sonnet-refactor-layout-engine-2026-09-27-b",
    requestId: "req-2026-09-27-002",
    tokens: [22000, 8000, 3600, 900],
    serviceTier: "priority",
  },
  {
    at: "2026-09-27T15:05:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_GLM,
    cwdInProject: "apps/console/src/adapters",
    sessionId: "sess-glm-nightly",
    tokens: [7500, 1200, 1400],
  },
  {
    at: "2026-09-28T04:55:00.000Z",
    source: "palette-cli",
    channel: CHANNEL_PALETTE_CLI,
    model: MODEL_GPT,
    cwdInProject: "src",
    sessionId: "sess-palette-gpt-long",
    requestId: "req-2026-09-28-003",
    tokens: [30000, 12500, 5200, 1500],
    serviceTier: "standard",
  },
  {
    at: "2026-09-28T19:30:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_MISSING_PRICE,
    cwdInProject: "packages/preview-renderer",
    sessionId: "sess-aurora-unpriced-experimental-longcontext-preview-run-c",
    tokens: [5400, 0, 900],
  },
  {
    at: "2026-09-29T08:15:00.000Z",
    source: "palette-cli",
    channel: CHANNEL_PALETTE_CLI,
    model: MODEL_CLAUDE,
    cwdInProject: "src/summarize",
    sessionId: "sess-palette-sonnet-docs",
    tokens: [18000, 6600, 4100, 1100],
  },
  {
    at: "2026-09-30T03:45:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_GLM,
    cwdInProject: "apps/console/src/views",
    sessionId: "sess-aurora-glm-view-assembly-d",
    tokens: [9800, 2300, 1600],
  },
  {
    at: "2026-10-01T11:20:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_GPT,
    cwdInProject: "apps/console",
    sessionId: "sess-aurora-gpt-large-context-migration-2026-10-01-e",
    requestId: "req-2026-10-01-004",
    tokens: [46000, 21000, 8800, 2400],
    serviceTier: "standard",
  },
  {
    at: "2026-10-01T22:05:00.000Z",
    source: "palette-cli",
    channel: CHANNEL_PALETTE_CLI,
    model: MODEL_MISSING_PRICE,
    cwdInProject: "src",
    sessionId: "sess-palette-unpriced-f",
    tokens: [3300, 0, 700],
  },
  {
    at: "2026-10-02T06:50:00.000Z",
    source: "aurora-console",
    channel: CHANNEL_AURORA_CONSOLE,
    model: MODEL_CLAUDE,
    cwdInProject: "packages/design-tokens/src",
    sessionId: "sess-aurora-sonnet-token-audit-2026-10-02-g",
    tokens: [27000, 9000, 5300, 1300],
  },
  {
    at: "2026-10-03T00:30:00.000Z",
    source: "palette-cli",
    channel: CHANNEL_PALETTE_CLI,
    model: MODEL_GLM,
    cwdInProject: "src/importer",
    sessionId: "sess-glm-day-h",
    requestId: "req-2026-10-03-005",
    tokens: [14000, 5000, 2900, 700],
  },
]);

export function buildUsage([input, cached, output, reasoning]) {
  const entry = { total: input + output, input, cached, output };
  if (reasoning > 0) entry.reasoning = reasoning;
  return entry;
}

export function buildEventRow(spec, projectRoot) {
  return {
    schema_version: FIXTURE_LOG_SCHEMA,
    timestamp: spec.at,
    source: spec.source,
    channel: spec.channel,
    ...PROVIDER_PROFILES[spec.model],
    project_root: projectRoot,
    cwd: `${projectRoot}/${spec.cwdInProject}`,
    session_id: spec.sessionId,
    ...(spec.requestId ? { request_id: spec.requestId } : {}),
    model: spec.model,
    usage: buildUsage(spec.tokens),
    ...(spec.serviceTier ? { service_tier: spec.serviceTier } : {}),
  };
}

// Callers own the temporary root. Release checks supply the unpacked edition's source reader.
export async function prepareReleaseFixture(rootDir, { discoverUsageSources, sourceId }, eventSpecs = EVENT_SPECS) {
  const homeDir = path.join(rootDir, "home");
  const projectDir = path.join(rootDir, "palette-workspace");
  const unavailablePath = path.join(rootDir, "unavailable-project");
  const pickedPath = path.join(rootDir, "picked-project");
  const importStoreFile = path.join(homeDir, ".codex-usage", "imports.json");
  const databaseFile = path.join(homeDir, ".codex-usage", "usage-index.sqlite");
  await mkdir(path.join(homeDir, ".codex", "sessions"), { recursive: true });
  await mkdir(path.join(projectDir, ".codex-usage"), { recursive: true });
  await mkdir(unavailablePath, { recursive: true });
  await mkdir(pickedPath, { recursive: true });
  await mkdir(path.dirname(importStoreFile), { recursive: true });
  const rows = eventSpecs.map((spec) => buildEventRow(spec, projectDir));
  await writeFile(
    path.join(projectDir, ".codex-usage", "usage.jsonl"),
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
  const imports = await discoverUsageSources({ homeDir, env: {}, importDirs: [projectDir] });
  imports.sort((a, b) => Number(b.kind === "project-log") - Number(a.kind === "project-log"));
  imports.push({
    path: unavailablePath,
    id: sourceId("extra", unavailablePath),
    kind: "extra",
    label: "Unavailable project",
    imported: true,
  });
  await writeFile(importStoreFile, `${JSON.stringify({ version: 2, imports }, null, 2)}\n`);
  return { homeDir, importStoreFile, databaseFile, unavailablePath, pickedPath };
}

export function releaseServerOptions(fixture) {
  return {
    homeDir: fixture.homeDir,
    importStoreFile: fixture.importStoreFile,
    databaseFile: fixture.databaseFile,
    env: {},
    automaticDiscoveryEnabled: false,
    pickDirectory: async () => fixture.pickedPath,
  };
}
