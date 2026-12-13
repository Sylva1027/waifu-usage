# 开发指南

简体中文 · [English](03-development.en.md)

项目使用 Node.js ESM、SQLite 和浏览器原生 JavaScript。v1.5 的包版本为 `1.5.0`，发布标识 `releaseVersion` 为 `1.5`。

## 环境与启动

运行要求为 Node.js `>=26.13.0 <27`。运行时没有生产 npm 依赖；开发依赖用于类型检查、格式检查和配色工具。

Windows 使用 PowerShell 7（`pwsh`），在仓库根目录执行：

```powershell
npm.cmd ci
node src/cli.js run
```

源码 `src/cli.js` 默认运行 Waifu，`npm run serve` 使用同一入口。开发 Lite 可运行：

```powershell
node src/cli-lite.js run --port 3766 --home-dir ./output/lite-home --state-file ./output/lite-services.json
```

并行实例使用独立端口、用户数据根目录和服务注册文件。`--home-dir` 会影响默认数据与配置位置，不只是筛选来源。正式运行包的两版入口均为 `node src/cli.js run`。

`--host` 或 `HOST` 可以绑定局域网地址或主机名。通配绑定时，CLI 打印本机访问地址，局域网客户端使用服务机器的实际地址和监听端口。局域网直连没有账户认证，开放绑定限于受信任网络。反向代理需先校验浏览器端来源，再按后端监听地址和端口转发 Host 与 Origin。

主命令为 `waifu-usage`，也可继续使用 `waifu-agent-usage`、`codex-usage` 和 `cud`。既有 `.codex-usage` 数据目录、`CODEX_USAGE_*` 环境变量与浏览器偏好继续沿用。

## 代码入口

- [src/cli-core.js](../src/cli-core.js)、[src/server-core.js](../src/server-core.js)：共享 CLI、HTTP、刷新与历史操作；各版入口组合自己的功能。
- [src/usage-core.js](../src/usage-core.js)和各 `*-usage.js`：来源发现、解析和标准事件。
- [src/usage-fact-store.js](../src/usage-fact-store.js)：事实、迁移、来源与索引；[src/usage-reader.js](../src/usage-reader.js)负责已提交视图的查询。
- [src/usage-executor-client.js](../src/usage-executor-client.js)：独立计算进程；[src/waifu/](../src/waifu/)提供 Waifu 扩展。
- [src/history-archive.js](../src/history-archive.js)、[src/history-backup.js](../src/history-backup.js)：历史包和备份；[格式与操作](history-retention.md)。
- [src/pricing.js](../src/pricing.js)、[public/pricing-models.js](../public/pricing-models.js)：Waifu 计价与价格模型映射。
- [public/app.js](../public/app.js)、[public/lite/](../public/lite/)：两版页面；[public/dashboard-runtime.js](../public/dashboard-runtime.js)提供共享交互。
- [test/](../test/)与 [test-support/](../test-support/)：测试和独立参考数据。

用量口径见[数据来源](10-data-sources.md)，角色资源与配色见[皮肤维护](13-skins.md)。新增来源需同时接入发现、解析、索引、导入标签、渠道归组、额度筛选和中英文字典，并补来源及三路一致性测试。

Lite 的页面、样式和用量后端独立组合；公共模块不依赖 Waifu 的计价、分享或成就运行时。历史格式验证仍须保留旧包声明的附件。冻结与导入 reader 查询固定视图，来源采集和投影准备由相应 owner 执行。

## 检查与测试

```powershell
npm.cmd run typecheck
npm.cmd run lint -- --error-on-warnings
npm.cmd run format:check
npm.cmd run skins:check

# 选择受影响的测试
node scripts/test.mjs test/usage-core.test.js test/usage-store.test.js

# 完整测试
npm.cmd test -- --test-reporter=spec --test-concurrency=4 --test-timeout=720000
```

测试使用 Node 内置 `node:test`。以退出码及通过、失败、跳过汇总判断结果。使用隔离 home 和 fixture，避免读写日常用量数据库。

浏览器测试通过 `AGENT_USAGE_PLAYWRIGHT_MODULE` 指定已安装 Playwright 的 `index.mjs`，可用 `AGENT_USAGE_EDGE_PATH` 指定 Edge。浏览器依赖只用于开发。原生行为测试可用 `Q6_TEST_HELPER` 指定助手，构建测试由 `AGENT_USAGE_TEST_NATIVE_BUILD=1` 启用。完整命令与环境见 [CI](../.github/workflows/ci.yml)。

纯文档 PR 由[变更检查脚本](../scripts/ci-changes.mjs)核对新增的 Markdown 链接和已删除文件的引用。[CI 工作流](../.github/workflows/ci.yml)对 Lite 专属改动独立导出源码、运行测试和验包。涉及共享逻辑或无法确定归属时会检查两版。手动选择 `edition=lite` 可以单独运行 Lite 检查。

需要全量检查 Waifu 的 PR 会并行运行 Windows 核心测试和浏览器回归。`test (26.13.0)` 汇总该 PR 的所有 Windows 任务。浏览器回归保留正式皮肤的对比度和交互检查。修改调色板工具、配色定义或皮肤素材时，CI 还会检查候选生成、重试和评审流程。每周检查、手动选择 `edition=both` 和双版发布候选也包含这些测试。依赖本地原稿或历史证据的用例可在素材齐备时用 `node scripts/test.mjs "--test-name-pattern=^Author assets:" "test/skin-palette-review-*.test.js"` 运行。

[候选工作流](../.github/workflows/release.yml)默认验收双包。仅验收 Lite 时运行 `gh workflow run release.yml --ref <tag> -f edition=lite`。候选沿用 Windows 构建的 ZIP，并核对 Windows、Ubuntu、macOS 的解包回执、跨版互读和短时稳定性。两小时长稳与回滚步骤见 [Lite 验收说明](../scripts/lite/README.md)。工作流只生成候选，正式发布另行审批。

界面以桌面鼠标键盘操作为主，检查大屏、并排窗口和窄窗口，保留键盘导航、焦点恢复及减少动态效果支持。机制和费用解释放在用户展开的详情中。

## Windows 助手

构建需要 PowerShell 7、Rust/Cargo 和 Windows 主机工具链所需的链接器：

```powershell
npm.cmd run native:build
npm.cmd run native:check
```

产物为 `native/windows-source-proof/bin/windows-source-proof.exe` 和相邻的 `windows-source-proof.build.json`，两者一起分发。`native:check` 只读校验源码与二进制摘要，不需要 Rust；普通运行也不调用编译器。

助手利用已有 NTFS 变更日志加速来源核验，并提供归档读取租约。缺少来源证明时回退到内容核验；显式归档压实需要可用的文件租约。助手不会启用系统 journal。更多构建参数见[助手说明](../native/windows-source-proof/README.md)。

## 打包

在完成检查并准备好匹配的 Windows 助手后执行：

```powershell
npm.cmd run native:check
npm.cmd run package:release -- output/releases-v1.5
npm.cmd run package:check -- output/releases-v1.5 --browser
```

输出目录须为 `output/` 下尚不存在的新目录。打包命令生成 `1.5-waifu.zip` 与 `1.5-lite.zip` 供验收。v1.5 发布附件为 `1.5-waifu.zip`。

打包脚本收集实际依赖、各版页面资源、许可和 Windows 助手，不包含用户数据、开发依赖或作者 PNG。生成的 `release-manifest.json` 保存 ZIP 与逐文件 SHA-256。`package:check` 校验实际解包内容并运行隔离 HTTP 检查，`--browser` 追加浏览器检查；省略该参数只运行包与 HTTP 检查。

发布资源检查用 `skins:check`；只有重生成作者素材时才需要额外 PNG，见[皮肤维护](13-skins.md)。用户安装与数据迁移见[升级说明](15-delivery-upgrade.md)。
